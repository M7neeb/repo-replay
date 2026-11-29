import type { GitHub } from './github';
import { GitHubError, toSeconds } from './github';
import { MAX_YEARS, WEEK, yearStart, type ProfileRepo, type RepoDetail, type RepoWeeks, type UserHeader, type YearHeader } from '../shared/profile';

export const USER = `query User($login: String!) {
  rateLimit { remaining resetAt }
  user(login: $login) {
    login name createdAt
    followers { totalCount }
    repositories(ownerAffiliations: [OWNER], privacy: PUBLIC, first: 100, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes { name createdAt stargazerCount forkCount isFork primaryLanguage { name } }
    }
    contributionsCollection { contributionYears }
  }
}`;

// Commits come as one entry per repo per day. A busy repo has more than 100 days in a year, so a year can
// take a few pages; `after` applies to every repo in the list at once.
export const YEAR = `query Year($login: String!, $from: DateTime!, $to: DateTime!, $after: String) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions totalPullRequestContributions totalIssueContributions
      totalPullRequestReviewContributions restrictedContributionsCount
      commitContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner isPrivate }
        contributions(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { occurredAt commitCount }
        }
      }
    }
  }
}`;

const MAX_PAGES = 4;

interface UserData {
  rateLimit: { remaining: number; resetAt: string } | null;
  user: {
    login: string;
    name: string | null;
    createdAt: string;
    followers: { totalCount: number };
    repositories: { totalCount: number; nodes: { name: string; createdAt: string; stargazerCount: number; forkCount: number; isFork: boolean; primaryLanguage: { name: string } | null }[] };
    contributionsCollection: { contributionYears: number[] };
  } | null;
}

interface YearData {
  user: {
    contributionsCollection: {
      totalCommitContributions: number;
      totalPullRequestContributions: number;
      totalIssueContributions: number;
      totalPullRequestReviewContributions: number;
      restrictedContributionsCount: number;
      commitContributionsByRepository: {
        repository: { nameWithOwner: string; isPrivate: boolean };
        contributions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { occurredAt: string; commitCount: number }[] };
      }[];
    };
  } | null;
}

export async function readUser(gh: GitHub, login: string, now: number): Promise<{ user: UserHeader; remaining: number | null; resetAt: number | null }> {
  const data = await gh.graphql<UserData>(USER, { login });
  const u = data.user;
  if (!u) throw new GitHubError('not_found', 'No such user');
  const repos: ProfileRepo[] = u.repositories.nodes.map((r) => ({
    name: r.name,
    createdAt: toSeconds(r.createdAt),
    stars: r.stargazerCount,
    forks: r.forkCount,
    fork: r.isFork,
    language: r.primaryLanguage?.name ?? null,
  }));
  const thisYear = new Date(now * 1000).getUTCFullYear();
  const years = [...new Set(u.contributionsCollection.contributionYears)].filter((y) => y >= 2008 && y <= thisYear).sort((a, b) => a - b).slice(-MAX_YEARS);
  return {
    user: {
      kind: 'user',
      login: u.login,
      name: u.name,
      createdAt: toSeconds(u.createdAt),
      followers: u.followers.totalCount,
      publicRepos: u.repositories.totalCount,
      repos,
      years,
      readAt: now,
    },
    remaining: data.rateLimit?.remaining ?? null,
    resetAt: data.rateLimit ? toSeconds(data.rateLimit.resetAt) : null,
  };
}

/** One year of a person's public work: commits per repo per week, and the year's totals. */
export async function readYear(gh: GitHub, login: string, year: number, now: number): Promise<{ header: YearHeader; repos: RepoWeeks[] }> {
  const from = new Date(yearStart(year) * 1000).toISOString();
  const end = Math.min(yearStart(year + 1) - 1, now);
  const to = new Date(end * 1000).toISOString();
  const weeks = Math.ceil((yearStart(year + 1) - yearStart(year)) / WEEK);
  const perRepo = new Map<string, number[]>();
  let totals: NonNullable<YearData['user']>['contributionsCollection'] | null = null;
  let after: string | null = null;
  let privateListed = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data: YearData = await gh.graphql<YearData>(YEAR, { login, from, to, after });
    const c = data.user?.contributionsCollection;
    if (!c) throw new GitHubError('not_found', 'No such user');
    totals ??= c;
    let next: string | null = null;
    let agreed = true;
    for (const r of c.commitContributionsByRepository) {
      // a private repo's name never leaves the server; it only counts towards what was placed
      if (r.repository.isPrivate) {
        for (const n of r.contributions.nodes) privateListed += n.commitCount;
      } else {
        let list = perRepo.get(r.repository.nameWithOwner);
      if (!list) perRepo.set(r.repository.nameWithOwner, (list = new Array<number>(weeks).fill(0)));
        for (const n of r.contributions.nodes) {
          const w = Math.floor((toSeconds(n.occurredAt) - yearStart(year)) / WEEK);
          if (w >= 0 && w < weeks) list[w] += n.commitCount;
        }
      }
      if (r.contributions.pageInfo.hasNextPage) {
        // the next page is only safe to ask for when every repo that has one stopped at the same place
        if (next !== null && next !== r.contributions.pageInfo.endCursor) agreed = false;
        next = r.contributions.pageInfo.endCursor;
      }
    }
    if (!next || !agreed) break;
    after = next;
  }
  const c = totals!;
  const listed = [...perRepo.values()].reduce((s, l) => s + l.reduce((a, b) => a + b, 0), 0);
  const unplaced = Math.max(0, c.totalCommitContributions - listed - privateListed);
  const repos: RepoWeeks[] = [...perRepo].filter(([, l]) => l.some((n) => n > 0)).map(([repo, l]) => {
    while (l.length && l[l.length - 1] === 0) l.pop();
    return [repo, l];
  });
  return {
    header: {
      kind: 'year',
      login,
      year,
      readAt: now,
      commits: c.totalCommitContributions,
      pullRequests: c.totalPullRequestContributions,
      issues: c.totalIssueContributions,
      reviews: c.totalPullRequestReviewContributions,
      private: c.restrictedContributionsCount,
      unplaced,
    },
    repos,
  };
}

interface RepoFields {
  nameWithOwner: string;
  isPrivate: boolean;
  languages: { edges: { size: number; node: { name: string; color: string | null } }[] };
  object: { entries?: { name: string; type: string; object: { entries?: { type: string }[] } | null }[] } | null;
}

/** One query for several repos: each repo's top folders (and what they hold) and its languages. */
export function reposQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$o${i}: String!, $n${i}: String!`).join(', ');
  const fields = 'nameWithOwner isPrivate languages(first: 6, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } } '
    + 'object(expression: "HEAD:") { ... on Tree { entries { name type object { ... on Tree { entries { type } } } } } }';
  const repos = Array.from({ length: count }, (_, i) => `r${i}: repository(owner: $o${i}, name: $n${i}) { ${fields} }`).join('\n  ');
  return `query Repos(${vars}) {\n  ${repos}\n}`;
}

const MAX_FOLDERS = 14;

/** What each repo is made of. Private repos and ones GitHub can't find are left out. */
export async function readRepos(gh: GitHub, repos: string[]): Promise<RepoDetail[]> {
  const variables: Record<string, string> = {};
  repos.forEach((r, i) => {
    const [owner, name] = r.split('/');
    variables[`o${i}`] = owner;
    variables[`n${i}`] = name;
  });
  const data = await gh.graphql<Record<string, RepoFields | null>>(reposQuery(repos.length), variables);
  const out: RepoDetail[] = [];
  repos.forEach((_, i) => {
    const r = data[`r${i}`];
    if (!r || r.isPrivate) return;
    const folders = (r.object?.entries ?? [])
      .filter((e) => e.type === 'tree' && !e.name.startsWith('.'))
      .map((e): [string, number] => [e.name, e.object?.entries?.length ?? 0])
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, MAX_FOLDERS);
    const languages = r.languages.edges.map((e): [string, number, string | null] => [e.node.name, e.size, e.node.color]);
    out.push({ repo: r.nameWithOwner, folders, languages });
  });
  return out;
}
