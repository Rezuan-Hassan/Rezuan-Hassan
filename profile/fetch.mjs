import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_DIR = path.join(__dirname, 'data');
const OUTPUT_PATH = path.join(DATA_DIR, 'github.json');
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

const USER_QUERY = `
  query ProfileSummary($login: String!, $from: DateTime!, $to: DateTime!, $after: String) {
    user(login: $login) {
      followers {
        totalCount
      }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              weekday
            }
          }
        }
      }
      repositories(
        ownerAffiliations: OWNER
        isFork: false
        privacy: PUBLIC
        first: 100
        after: $after
        orderBy: { field: PUSHED_AT, direction: DESC }
      ) {
        totalCount
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          name
          stargazerCount
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
              }
            }
          }
        }
      }
    }
  }
`;

async function graphqlRequest(token, query, variables) {
  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'rezuan-hassan-profile-cards',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${response.statusText}`);
  }

  const payload = await response.json();
  if (payload.errors && payload.errors.length > 0) {
    const messages = payload.errors.map((err) => err.message).join('; ');
    throw new Error(`GitHub GraphQL errors: ${messages}`);
  }
  return payload.data;
}

function computeStreaks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let runLen = 0;
  let runStart = null;

  for (const day of sorted) {
    if (day.contributionCount > 0) {
      if (runLen === 0) runStart = day.date;
      runLen += 1;
      if (runLen > longest) {
        longest = runLen;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      runLen = 0;
      runStart = null;
    }
  }

  let current = 0;
  let currentStart = null;
  let currentEnd = null;

  if (sorted.length > 0) {
    let idx = sorted.length - 1;
    // Allow today to still be 0 without breaking an active streak from yesterday.
    if (sorted[idx].contributionCount === 0 && idx > 0) {
      idx -= 1;
    }
    if (sorted[idx].contributionCount > 0) {
      currentEnd = sorted[idx].date;
      while (idx >= 0 && sorted[idx].contributionCount > 0) {
        current += 1;
        currentStart = sorted[idx].date;
        idx -= 1;
      }
    }
  }

  return {
    current: { count: current, start: currentStart, end: currentEnd },
    longest: { count: longest, start: longestStart, end: longestEnd },
  };
}

async function main() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token) {
    console.log('No GITHUB_TOKEN found. Skipping GitHub data fetch.');
    return;
  }

  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const login = config.username;

  const toDate = new Date();
  const fromDate = new Date(toDate);
  fromDate.setUTCDate(fromDate.getUTCDate() - 365);

  let after = null;
  let hasNextPage = true;
  let userMeta = null;
  const allRepos = [];

  while (hasNextPage) {
    const data = await graphqlRequest(token, USER_QUERY, {
      login,
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      after,
    });

    if (!data?.user) {
      throw new Error(`GitHub user "${login}" was not found.`);
    }

    if (!userMeta) {
      userMeta = {
        followers: data.user.followers.totalCount,
        contributionsCollection: data.user.contributionsCollection,
        repoCount: data.user.repositories.totalCount,
      };
    }

    allRepos.push(...data.user.repositories.nodes);
    hasNextPage = data.user.repositories.pageInfo.hasNextPage;
    after = data.user.repositories.pageInfo.endCursor;
  }

  const totalStars = allRepos.reduce((sum, repo) => sum + (repo.stargazerCount || 0), 0);
  const languageSizes = new Map();

  for (const repo of allRepos) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node?.name;
      if (!name || !edge.size) continue;
      languageSizes.set(name, (languageSizes.get(name) || 0) + edge.size);
    }
  }

  const totalBytes = [...languageSizes.values()].reduce((sum, bytes) => sum + bytes, 0);
  const languages = [...languageSizes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, bytes]) => ({
      name,
      bytes,
      percent: totalBytes > 0 ? Number(((bytes / totalBytes) * 100).toFixed(1)) : 0,
    }));

  const cc = userMeta.contributionsCollection;
  const weeks = cc.contributionCalendar.weeks.map((week) =>
    week.contributionDays.map((day) => ({
      date: day.date,
      contributionCount: day.contributionCount,
      weekday: day.weekday,
    })),
  );
  const flatDays = weeks.flat();
  const streaks = computeStreaks(flatDays);

  const output = {
    username: login,
    isSample: false,
    fetchedAt: toDate.toISOString(),
    range: {
      from: flatDays[0]?.date || fromDate.toISOString().slice(0, 10),
      to: flatDays[flatDays.length - 1]?.date || toDate.toISOString().slice(0, 10),
    },
    stats: {
      commits: cc.totalCommitContributions,
      pullRequests: cc.totalPullRequestContributions,
      issues: cc.totalIssueContributions,
      stars: totalStars,
      repos: userMeta.repoCount,
      followers: userMeta.followers,
    },
    languages,
    contributions: {
      total: cc.contributionCalendar.totalContributions,
      weeks,
      currentStreak: streaks.current,
      longestStreak: streaks.longest,
    },
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(
    `Fetched GitHub data for ${login}: ${output.contributions.total} contributions, ${output.stats.repos} repos, ${output.stats.stars} stars.`,
  );
}

main().catch((err) => {
  console.error('Failed to fetch GitHub data:', err.message);
  process.exit(1);
});
