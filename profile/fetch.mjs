import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(await readFile(path.join(HERE, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('No GITHUB_TOKEN set — skipping the fetch. Cards will use sample data.');
  process.exit(0);
}

const now = new Date();
const from = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);

const QUERY = `query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, first: 100) {
      totalCount
      nodes {
        name
        stargazerCount
        primaryLanguage { name }
        languages(first: 12, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name } }
        }
      }
    }
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount } }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    authorization: `bearer ${token}`,
    'content-type': 'application/json',
    'user-agent': `${cfg.username}-profile-cards`,
  },
  body: JSON.stringify({
    query: QUERY,
    variables: { login: cfg.username, from: from.toISOString(), to: now.toISOString() },
  }),
});

if (!res.ok) {
  console.error(`GitHub GraphQL returned ${res.status} ${res.statusText}`);
  console.error((await res.text()).slice(0, 800));
  process.exit(1);
}

const payload = await res.json();
if (payload.errors) {
  console.error('GitHub GraphQL errors:', JSON.stringify(payload.errors).slice(0, 800));
  process.exit(1);
}
const user = payload.data?.user;
if (!user) {
  console.error('GitHub GraphQL returned no data.user');
  process.exit(1);
}

const langTotals = new Map();
for (const repo of user.repositories.nodes) {
  for (const edge of repo.languages?.edges ?? []) {
    const name = edge.node.name;
    langTotals.set(name, (langTotals.get(name) ?? 0) + edge.size);
  }
}

const languages = [...langTotals.entries()]
  .map(([name, size]) => ({ name, size }))
  .sort((a, b) => b.size - a.size);

const weeks = user.contributionsCollection.contributionCalendar.weeks.map((w) =>
  w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))
);

const days = weeks.flat();

// longest streak: consecutive days with count > 0
let longest = { days: 0, start: null, end: null };
let run = 0;
let runStart = null;
for (const d of days) {
  if (d.count > 0) {
    if (run === 0) runStart = d.date;
    run += 1;
    if (run > longest.days) longest = { days: run, start: runStart, end: d.date };
  } else {
    run = 0;
    runStart = null;
  }
}

// current streak: walk back from the end, allowing today to be empty
let current = { days: 0, start: null, end: null };
let i = days.length - 1;
if (i >= 0 && days[i].count === 0) i -= 1;
if (i >= 0 && days[i].count > 0) {
  const end = days[i].date;
  let n = 0;
  let start = end;
  for (; i >= 0 && days[i].count > 0; i -= 1) {
    n += 1;
    start = days[i].date;
  }
  current = { days: n, start, end };
}

const data = {
  fetchedAt: new Date().toISOString(),
  login: cfg.username,
  followers: user.followers.totalCount,
  repoCount: user.repositories.totalCount,
  stars: user.repositories.nodes.reduce((n, r) => n + r.stargazerCount, 0),
  commits: user.contributionsCollection.totalCommitContributions,
  pullRequests: user.contributionsCollection.totalPullRequestContributions,
  issues: user.contributionsCollection.totalIssueContributions,
  totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
  languages,
  repos: user.repositories.nodes.map((r) => ({
    name: r.name,
    stars: r.stargazerCount,
    language: r.primaryLanguage?.name ?? null,
  })),
  calendar: { weeks },
  streaks: { current, longest },
};

await mkdir(path.join(HERE, 'data'), { recursive: true });
await writeFile(path.join(HERE, 'data', 'github.json'), JSON.stringify(data, null, 2) + '\n');
console.log(
  `Fetched ${data.login}: ${data.repoCount} repos, ${data.totalContributions} contributions, ` +
    `${languages.length} languages → profile/data/github.json`
);
