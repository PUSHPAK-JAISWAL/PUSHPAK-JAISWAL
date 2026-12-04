// Builds the dynamic parts of the profile README.
//   node scripts/build.mjs
// Reads : GitHub API (REST + GraphQL), .oss-proof/certificate.json, README.template.md
// Writes: assets/stats.svg, assets/languages.svg, assets/streak.svg, README.md
// No dependencies. Needs Node 18+ (global fetch).

import fs from 'node:fs';
import path from 'node:path';

const USER = process.env.GH_USER || 'PUSHPAK-JAISWAL';
const TOKEN = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const MOCK = process.env.MOCK_FILE ? JSON.parse(fs.readFileSync(process.env.MOCK_FILE, 'utf8')) : null;
const ROOT = process.cwd();
const FEATURED_COUNT = 6;

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => (n == null ? '-' : n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n));
const enc = encodeURIComponent;

async function api(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'profile-readme-builder',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function safe(label, fn, fallback = null) {
  try {
    return await fn();
  } catch (e) {
    console.warn(`[warn] ${label}: ${e.message}`);
    return fallback;
  }
}

// deterministic daily shuffle, so the README changes once a day but is stable within a day
function seeded(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const LANG = {
  Java: ['ED8B00', 'openjdk', '#ED8B00'],
  Python: ['3776AB', 'python', '#3776AB'],
  TypeScript: ['3178C6', 'typescript', '#3178C6'],
  JavaScript: ['F7DF1E', 'javascript', '#F7DF1E'],
  Kotlin: ['7F52FF', 'kotlin', '#7F52FF'],
  V: ['5D87BF', 'v', '#5D87BF'],
  C: ['00599C', 'c', '#6E9BD1'],
  'C++': ['00599C', 'cplusplus', '#F34B7D'],
  Shell: ['89E051', 'gnubash', '#89E051'],
  Go: ['00ADD8', 'go', '#00ADD8'],
  'Jupyter Notebook': ['F37626', 'jupyter', '#F37626'],
  HTML: ['E34F26', 'html5', '#E34F26'],
  CSS: ['1572B6', 'css3', '#8f6bd6'],
  Dart: ['0175C2', 'dart', '#00B4AB'],
  Rust: ['000000', 'rust', '#DEA584'],
  PHP: ['777BB4', 'php', '#777BB4'],
  TeX: ['3D6117', 'latex', '#3D6117'],
  Verilog: ['848484', '', '#b2b7f8'],
};
const langColor = (n) => (LANG[n] ? LANG[n][2] : '#8b93b8');
const langBadge = (n) => {
  const [c, logo] = LANG[n] || ['555555', ''];
  const label = n.replace(/-/g, '--').replace(/ /g, '%20').replace(/\+/g, '%2B');
  return `<img src="https://img.shields.io/badge/${label}-${c}?style=flat-square${logo ? `&logo=${logo}&logoColor=white` : ''}" alt="${esc(n)}"/>`;
};

const TOPIC_BADGES = {
  'spring-boot': ['Spring Boot', '6DB33F', 'springboot'], springboot: ['Spring Boot', '6DB33F', 'springboot'],
  fastapi: ['FastAPI', '009688', 'fastapi'], flask: ['Flask', '000000', 'flask'], django: ['Django', '092E20', 'django'],
  react: ['React', '20232A', 'react'], nextjs: ['Next.js', '000000', 'nextdotjs'], 'react-native': ['React Native', '20232A', 'react'],
  nodejs: ['Node.js', '339933', 'nodedotjs'], express: ['Express', '000000', 'express'], tailwindcss: ['Tailwind', '06B6D4', 'tailwindcss'],
  docker: ['Docker', '2496ED', 'docker'], kafka: ['Kafka', '231F20', 'apachekafka'], postgresql: ['PostgreSQL', '4169E1', 'postgresql'],
  mongodb: ['MongoDB', '47A248', 'mongodb'], mysql: ['MySQL', '4479A1', 'mysql'], selenium: ['Selenium', '43B02A', 'selenium'],
  tensorflow: ['TensorFlow', 'FF6F00', 'tensorflow'], pytorch: ['PyTorch', 'EE4C2C', 'pytorch'], opencv: ['OpenCV', '5C3EE8', 'opencv'],
  'machine-learning': ['Machine Learning', '2E8B57', 'scikitlearn'], 'github-actions': ['GitHub Actions', '2088FF', 'githubactions'],
  maven: ['Maven', 'C71A36', 'apachemaven'], kotlin: ['Kotlin', '7F52FF', 'kotlin'], android: ['Android', '3DDC84', 'android'],
};

// ---------------------------------------------------------------- data
async function loadData() {
  if (MOCK) return MOCK;

  const user = await api(`https://api.github.com/users/${USER}`);

  const repos = [];
  for (let page = 1; page < 10; page++) {
    const chunk = await api(`https://api.github.com/users/${USER}/repos?per_page=100&type=owner&sort=pushed&page=${page}`);
    repos.push(...chunk);
    if (chunk.length < 100) break;
  }

  const own = repos.filter((r) => !r.fork && !r.archived);
  const languages = {};
  await Promise.all(
    own.slice(0, 80).map((r) =>
      safe(`languages ${r.name}`, async () => {
        languages[r.name] = await api(`https://api.github.com/repos/${USER}/${r.name}/languages`);
      }),
    ),
  );

  const count = async (q) => (await api(`https://api.github.com/search/issues?q=${enc(q)}&per_page=1`)).total_count;
  const prs = await safe('prs', () => count(`author:${USER} type:pr`));
  const mergedPrs = await safe('merged prs', () => count(`author:${USER} type:pr is:merged`));
  const issues = await safe('issues', () => count(`author:${USER} type:issue`));

  const gql = await safe('graphql', async () => {
    const query = `query($login:String!){user(login:$login){contributionsCollection{
      totalCommitContributions restrictedContributionsCount totalPullRequestReviewContributions
      contributionCalendar{totalContributions weeks{contributionDays{contributionCount date}}}}}}`;
    const r = await api('https://api.github.com/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables: { login: USER } }),
    });
    if (r.errors) throw new Error(JSON.stringify(r.errors).slice(0, 200));
    return r.data.user.contributionsCollection;
  });

  return { user, repos, languages, prs, mergedPrs, issues, gql };
}

function computeStreak(gql) {
  const days = gql?.contributionCalendar?.weeks?.flatMap((w) => w.contributionDays) ?? [];
  if (!days.length) return null;
  const today = new Date().toISOString().slice(0, 10);
  const list = days.filter((d) => d.date <= today).sort((a, b) => a.date.localeCompare(b.date));
  let longest = 0, run = 0;
  for (const d of list) {
    run = d.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  let i = list.length - 1;
  if (i >= 0 && list[i].contributionCount === 0) i--; // today may not have a contribution yet
  for (; i >= 0 && list[i].contributionCount > 0; i--) current++;
  return { total: gql.contributionCalendar.totalContributions, current, longest };
}

// ---------------------------------------------------------------- SVG cards
const T = { bg1: '#1a1b27', bg2: '#16161f', border: '#2f3350', title: '#70a5fd', text: '#a9b1d6', accent: '#bf91f3', value: '#38bdae', dim: '#6b7394' };
const FONT = "'Segoe UI', Ubuntu, 'Helvetica Neue', Arial, sans-serif";

function card(w, h, title, body, extraCss = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${T.bg1}"/><stop offset="1" stop-color="${T.bg2}"/></linearGradient>
  <linearGradient id="ac" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#70a5fd"/><stop offset="1" stop-color="#bf91f3"/></linearGradient>
</defs>
<style>
  text{font-family:${FONT}}
  .t{font-size:17px;font-weight:700;fill:url(#ac)}
  .l{font-size:13px;fill:${T.text}}
  .v{font-size:14px;font-weight:700;fill:${T.value}}
  .fade{animation:fade .7s ease backwards}
  .grow{transform-box:fill-box;transform-origin:left center;animation:grow 1.1s cubic-bezier(.2,.8,.2,1) backwards}
  @keyframes fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
  @keyframes grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
  @keyframes pulse{0%,100%{opacity:1}50%{opacity:.55}}
  ${extraCss}
</style>
<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="10" fill="url(#bg)" stroke="${T.border}"/>
<text x="22" y="32" class="t">${esc(title)}</text>
${body}
</svg>
`;
}

function statsSvg(s) {
  const rows = [
    ['Total stars earned', s.stars, '#e3b341'],
    ['Commits (past year)', s.commits, '#38bdae'],
    ['Pull requests', s.prs, '#bf91f3'],
    ['Merged pull requests', s.merged, '#8a5bff'],
    ['Issues opened', s.issues, '#f7768e'],
    ['Code reviews (past year)', s.reviews, '#70a5fd'],
    ['Public repositories', s.repos, '#ff9e64'],
  ];
  const body = rows
    .map(([label, val, color], i) => {
      const y = 62 + i * 25;
      return `<g class="fade" style="animation-delay:${i * 90}ms"><circle cx="30" cy="${y - 5}" r="4.5" fill="${color}"/><text x="46" y="${y}" class="l">${esc(label)}</text><text x="398" y="${y}" class="v" text-anchor="end">${fmt(val)}</text></g>`;
    })
    .join('\n');
  return card(420, 62 + rows.length * 25 + 8, `${s.name}'s GitHub Stats`, body);
}

function languagesSvg(langs) {
  const top = langs.slice(0, 8);
  const total = top.reduce((a, b) => a + b.bytes, 0) || 1;
  const barW = 376, x0 = 22;
  let x = x0;
  const segs = top
    .map((l, i) => {
      const w = Math.max(2, (l.bytes / total) * barW);
      const seg = `<rect class="grow" style="animation-delay:${i * 120}ms" x="${x.toFixed(1)}" y="48" width="${w.toFixed(1)}" height="10" fill="${langColor(l.name)}"/>`;
      x += w;
      return seg;
    })
    .join('\n');
  const legend = top
    .map((l, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const lx = 22 + col * 192, ly = 90 + row * 25;
      const pct = ((l.bytes / total) * 100).toFixed(1);
      return `<g class="fade" style="animation-delay:${300 + i * 80}ms"><circle cx="${lx + 5}" cy="${ly - 4}" r="5" fill="${langColor(l.name)}"/><text x="${lx + 18}" y="${ly}" class="l">${esc(l.name)}</text><text x="${lx + 178}" y="${ly}" class="v" text-anchor="end" style="font-size:12px">${pct}%</text></g>`;
    })
    .join('\n');
  const h = 90 + Math.ceil(top.length / 2) * 25 + 4;
  return card(420, Math.max(h, 190), 'Most Used Languages', `<clipPath id="r"><rect x="${x0}" y="48" width="${barW}" height="10" rx="5"/></clipPath><g clip-path="url(#r)">${segs}</g>\n${legend}`);
}

function streakSvg(st) {
  const cols = [
    [st.total, 'Contributions, past year', '#70a5fd'],
    [st.current, 'Current streak (days)', '#ff9e64'],
    [st.longest, 'Longest streak (days)', '#bf91f3'],
  ];
  const body = cols
    .map(([n, label, color], i) => {
      const cx = 110 + i * 220;
      return `<g class="fade" style="animation-delay:${i * 150}ms"><text x="${cx}" y="84" text-anchor="middle" style="font-size:34px;font-weight:800;fill:${color}">${fmt(n)}</text><text x="${cx}" y="110" text-anchor="middle" class="l">${esc(label)}</text></g>`;
    })
    .join('\n');
  const dividers = [220, 440].map((x) => `<line x1="${x}" y1="56" x2="${x}" y2="116" stroke="${T.border}"/>`).join('');
  return card(
    660,
    136,
    'Contribution Streak',
    `${dividers}${body}`,
  );
}

// ---------------------------------------------------------------- README pieces
function featuredHtml(repos, rnd) {
  const skip = /^(test|tests|scripts|cli|contracts|webview|data-loader-\d+|PUSHPAK-JAISWAL)$/i;
  const eligible = repos.filter((r) => !r.fork && !r.archived && !r.private && r.description && !skip.test(r.name));
  const ranked = eligible
    .map((r) => ({ r, score: r.stargazers_count * 3 + (Date.now() - new Date(r.pushed_at)) / -864e5 / 30 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(FEATURED_COUNT * 2, 12))
    .map((x) => x.r);
  const picks = shuffle(ranked, rnd).slice(0, FEATURED_COUNT);
  const emojis = ['🚀', '🧪', '🛠️', '🎯', '🔬', '🎮', '🧩', '📦', '⚡', '🌱', '🧠', '🔭'];
  const cell = (r) => {
    const emoji = emojis[Math.floor(rnd() * emojis.length)];
    const desc = r.description.length > 120 ? r.description.slice(0, 117).trimEnd() + '...' : r.description;
    return `<td width="50%" valign="top">
<b><a href="${esc(r.html_url)}">${emoji} ${esc(r.name)}</a></b><br>
${esc(desc)}<br>
${r.language ? langBadge(r.language) + ' ' : ''}<img src="https://img.shields.io/github/stars/${USER}/${enc(r.name)}?style=flat-square&logo=github" alt="stars"/>
</td>`;
  };
  let out = '<table>\n';
  for (let i = 0; i < picks.length; i += 2) {
    out += `<tr>\n${cell(picks[i])}\n${picks[i + 1] ? cell(picks[i + 1]) : '<td></td>'}\n</tr>\n`;
  }
  return out + '</table>';
}

function readOss() {
  const file = path.join(ROOT, '.oss-proof', 'certificate.json');
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')).payload;
}

function ossPieces(oss) {
  if (!oss) return { prs: '0', projects: '0', grade: '-', score: '-', badges: '', mix: '', mergedInto: '', recent: 'open source projects', busiest: 'open source' };
  const c = oss.counts, s = oss.stats;
  const badges = [
    ['Merged PRs', c.mergedFound, '2ea44f'],
    ['Projects', c.foundProjects, '8a5bff'],
    ['Lines added', fmt(s.additions), '00b4d8'],
    ['Median time to merge', `${s.medianDaysToMerge} days`, 'ff9f1c'],
    ['Maintainers', s.maintainers, 'ff4df0'],
  ]
    .map(([k, v, col]) => `<img src="https://img.shields.io/badge/${enc(k).replace(/-/g, '--')}-${enc(String(v)).replace(/-/g, '--')}-${col}?style=flat-square" alt="${esc(k)}"/>`)
    .join(' ');
  const mix = oss.languages.filter((l) => l.prs > 0).slice(0, 5).map((l) => `${l.name.replace('Jupyter Notebook', 'Jupyter')} ${Math.round(l.share)}%`).join(' · ');
  const repos = [...oss.repos];
  const byPrs = [...repos].sort((a, b) => b.prs - a.prs || b.stars - a.stars).slice(0, 5);
  const byStars = [...repos].filter((r) => !byPrs.includes(r)).sort((a, b) => b.stars - a.stars).slice(0, 3);
  const link = (r) => `[${r.repo.split('/')[1]}](https://github.com/${r.repo})`;
  const mergedInto = [...byPrs.map((r) => `${link(r)} (${r.prs} PR${r.prs > 1 ? 's' : ''})`), ...byStars.map((r) => `${link(r)} ${fmt(r.stars)}★`)].join(' · ');
  const recentList = [...repos].sort((a, b) => b.last.localeCompare(a.last)).slice(0, 3).map(link);
  const recent = recentList.length > 1 ? `${recentList.slice(0, -1).join(', ')} and ${recentList.at(-1)}` : recentList[0] || 'open source projects';
  const busiest = byPrs[0] ? `${link(byPrs[0])} (${byPrs[0].prs} merged PRs)` : 'open source';
  return { prs: String(c.mergedFound), projects: String(c.foundProjects), grade: oss.grade, score: String(oss.score), badges, mix, mergedInto, recent, busiest };
}

function topicRow(repos) {
  const seen = new Map();
  for (const r of repos) for (const t of r.topics || []) if (TOPIC_BADGES[t]) seen.set(t, TOPIC_BADGES[t]);
  if (!seen.size) return '';
  const badges = [...seen.values()]
    .map(([name, color, logo]) => `<img src="https://img.shields.io/badge/${enc(name).replace(/-/g, '--')}-${color}?style=flat-square&logo=${logo}&logoColor=white" alt="${esc(name)}"/>`)
    .join('\n');
  return `**Tagged in my repos**<br>\n${badges}`;
}

// ---------------------------------------------------------------- main
const data = await loadData();
const { user, repos, languages: perRepoLangs } = data;
const gql = data.gql;
const publicRepos = repos.filter((r) => !r.private);
const own = publicRepos.filter((r) => !r.fork);

const bytes = {};
for (const langs of Object.values(perRepoLangs)) for (const [k, v] of Object.entries(langs)) bytes[k] = (bytes[k] || 0) + v;
const langList = Object.entries(bytes).map(([name, b]) => ({ name, bytes: b })).sort((a, b) => b.bytes - a.bytes);

const stats = {
  name: (user.name || USER).split(' ')[0],
  stars: own.reduce((a, r) => a + r.stargazers_count, 0),
  commits: gql ? gql.totalCommitContributions + gql.restrictedContributionsCount : null,
  reviews: gql ? gql.totalPullRequestReviewContributions : null,
  prs: data.prs,
  merged: data.mergedPrs,
  issues: data.issues,
  repos: user.public_repos,
};

fs.mkdirSync(path.join(ROOT, 'assets'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'assets/stats.svg'), statsSvg(stats));
if (langList.length) fs.writeFileSync(path.join(ROOT, 'assets/languages.svg'), languagesSvg(langList));
const streak = computeStreak(gql);
if (streak) fs.writeFileSync(path.join(ROOT, 'assets/streak.svg'), streakSvg(streak));

const today = new Date().toISOString().slice(0, 10);
const rnd = seeded(process.env.RANDOM_SEED || today);
const oss = ossPieces(readOss());

// dynamic language badges: own repos by bytes + languages used in merged PRs
const SKIP_LANGS = new Set(['HTML', 'CSS', 'MDX', 'TeX', 'Verilog']);
const langNames = [];
for (const l of langList) if (!SKIP_LANGS.has(l.name)) langNames.push(l.name);
for (const l of readOss()?.languages ?? []) if (l.prs > 0 && !SKIP_LANGS.has(l.name) && !langNames.includes(l.name)) langNames.push(l.name);
const topLangs = langNames.slice(0, 10);

const typing = [
  'Student | Aspiring Full-Stack & AI/ML Developer',
  `${oss.prs} merged open-source PRs across ${oss.projects} projects 🚀`,
  topLangs.slice(0, 4).join(' • '),
  'Spring Boot • FastAPI • React • Selenium',
].filter(Boolean).map(enc).join(';');

const vars = {
  typing_lines: typing,
  oss_prs: oss.prs,
  oss_projects: oss.projects,
  oss_grade: oss.grade,
  oss_score: oss.score,
  oss_badges: oss.badges,
  oss_mix: oss.mix,
  oss_merged_into: oss.mergedInto,
  oss_recent: oss.recent,
  oss_busiest: oss.busiest,
  tech_languages: topLangs.map(langBadge).join('\n'),
  topic_row: topicRow(publicRepos),
  featured: featuredHtml(own, rnd),
  followers: String(user.followers),
  updated: today,
};

const tpl = fs.readFileSync(path.join(ROOT, 'README.template.md'), 'utf8');
const out = tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => {
  if (!(k in vars)) throw new Error(`Unknown placeholder ${m} in README.template.md`);
  return vars[k];
});
fs.writeFileSync(path.join(ROOT, 'README.md'), out);
console.log(`Built README.md for ${USER}: ${langList.length} languages, ${own.length} own repos, streak=${streak ? 'yes' : 'no'}, oss=${oss.prs} PRs`);
