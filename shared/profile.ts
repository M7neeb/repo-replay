// A profile replay: everything a person did in public on GitHub, year by year. The server reads one
// year per call (so each call stays inside the free plan's limits), signs what it read, and the page
// puts the years together. The saved copy is the signed pieces themselves, like a repo replay's.

export const PROFILE_FORMAT = 1;

export interface ProfileRepo {
  name: string;
  /** unix seconds */
  createdAt: number;
  stars: number;
  forks: number;
  fork: boolean;
  language: string | null;
}

export interface UserHeader {
  kind: 'user';
  login: string;
  name: string | null;
  /** unix seconds the account was made */
  createdAt: number;
  followers: number;
  publicRepos: number;
  /** their own public repos, most starred first, up to 100 */
  repos: ProfileRepo[];
  /** the years with any contributions, oldest first */
  years: number[];
  /** when this was read, unix seconds */
  readAt: number;
}

/** One repo's commits in a year, a number per week from 1 January. */
export type RepoWeeks = [nameWithOwner: string, weeks: number[]];

export interface YearHeader {
  kind: 'year';
  login: string;
  year: number;
  readAt: number;
  commits: number;
  pullRequests: number;
  issues: number;
  reviews: number;
  /** contributions to private repos, as GitHub counts them when the person allows it; no names */
  private: number;
  /** commits GitHub counted but did not list by day (very busy years); they are in the totals only */
  unplaced: number;
}

/** What a repo is made of, for the graph and the languages: its top folders and its languages by size. */
export interface RepoDetail {
  repo: string;
  /** top-level folders, with how many things (files and folders) each holds directly */
  folders: [name: string, entries: number][];
  /** languages, most code first: name, bytes, GitHub's colour for it */
  languages: [name: string, bytes: number, color: string | null][];
}

export interface ReposHeader {
  kind: 'repos';
  login: string;
  readAt: number;
}

/** At most this many repos are looked into, the ones with the most commits. */
export const DETAIL_REPOS = 12;

export interface YearData {
  repos: RepoWeeks[];
}

export const WEEK = 7 * 86400;
/**
 * A saved profile younger than this is used as it is; an older one is read again. Six hours, so work
 * done in the morning is on the person's card by the afternoon.
 */
export const PROFILE_FRESH_SECONDS = 6 * 3600;
export const MAX_YEARS = 25;
const COPY_MIN = 20;

export const yearStart = (year: number) => Date.UTC(year, 0, 1) / 1000;

export function profileKey(login: string): string {
  return `profile:v1:${login.toLowerCase()}`;
}

export class ProfileError extends Error {}

export interface Profile {
  login: string;
  name: string | null;
  createdAt: number;
  followers: number;
  publicRepos: number;
  stars: number;
  repos: ProfileRepo[];
  years: YearHeader[];
  /** every repo they committed to, most commits first */
  committed: { repo: string; commits: number; first: number }[];
  /**
   * Repos whose commits are exactly another repo's, week for week (translation copies, mirrors). GitHub
   * counts them again; the replay shows them once, under the repo they copy.
   */
  copies: { repo: string; of: string; commits: number }[];
  /** set when this is one year of the person's history rather than all of it */
  year?: number;
  /** for one year: when each repo got its first commit ever, so the year can tell new repos from old */
  everFirst?: Record<string, number>;
  /** for one year: the commits GitHub counted the year before, when that year is known */
  previousCommits?: number;
  /** when the saved copy this came from was built, unix seconds (server side only) */
  savedAt?: number;
  /** what the busiest repos are made of, when it was read */
  details?: Record<string, RepoDetail>;
  /** commits per week from week0, all repos together */
  weeks: number[];
  week0: number;
  /** for each repo in `committed`, its commits per week from week0 */
  byRepo: number[][];
  totals: { commits: number; pullRequests: number; issues: number; reviews: number; private: number; unplaced: number };
}

/** Puts a user piece and its year pieces together. Throws when a year is missing, repeated or from another read. */
export function assembleProfile(user: UserHeader, years: (YearHeader & YearData)[]): Profile {
  const want = new Set(user.years);
  const seen = new Set<number>();
  for (const y of years) {
    if (y.login.toLowerCase() !== user.login.toLowerCase()) throw new ProfileError('year from another person');
    if (!want.has(y.year) || seen.has(y.year)) throw new ProfileError('year out of place');
    seen.add(y.year);
  }
  if (seen.size !== want.size) throw new ProfileError('years missing');
  const sorted = [...years].sort((a, b) => a.year - b.year);
  const first = sorted[0]?.year ?? new Date(user.readAt * 1000).getUTCFullYear();
  const week0 = yearStart(first);
  // up to when it was read, or to the end of the last year for a year that is over
  const lastYear = sorted.at(-1)?.year ?? first;
  const last = Math.max(Math.min(user.readAt, yearStart(lastYear + 1)), week0 + WEEK);
  const count = Math.ceil((last - week0) / WEEK);
  const weeks = new Array<number>(count).fill(0);
  const repoIndex = new Map<string, number>();
  const byRepo: number[][] = [];
  const firstAt: number[] = [];
  for (const y of sorted) {
    // A year's weeks start on its own 1 January, which falls on a different weekday each year. Each is
    // put in the week it starts in, rounding down, so nothing lands after the moment it was read (rounding
    // to the nearest could push the last few days past the end and lose them).
    const weekOf = (i: number) => Math.floor((yearStart(y.year) + i * WEEK - week0) / WEEK);
    for (const [repo, list] of y.repos) {
      let k = repoIndex.get(repo);
      if (k === undefined) {
        k = byRepo.length;
        repoIndex.set(repo, k);
        byRepo.push(new Array<number>(count).fill(0));
        firstAt.push(Infinity);
      }
      list.forEach((n, i) => {
        const w = weekOf(i);
        if (n <= 0 || w < 0 || w >= count) return;
        byRepo[k][w] += n;
        weeks[w] += n;
        firstAt[k] = Math.min(firstAt[k], week0 + w * WEEK);
      });
    }
  }
  const all = [...repoIndex].map(([repo, k]) => ({ repo, k, commits: byRepo[k].reduce((a, b) => a + b, 0), first: firstAt[k] }))
    .filter((r) => r.commits > 0)
    .sort((a, b) => b.commits - a.commits || (a.repo < b.repo ? -1 : 1));
  // a handful of commits can match by chance; a real copy repeats a long history week for week
  const copies: Profile['copies'] = [];
  // the commit count and first week rule most repos out cheaply; only repos that share both are compared week by week
  const shapes = new Map<string, number[]>();
  const committed = all.filter((r) => {
    if (r.commits < COPY_MIN) return true;
    const shape = `${r.commits}:${r.first}`;
    const same = shapes.get(shape);
    if (!same) {
      shapes.set(shape, [r.k]);
      return true;
    }
    const twin = same.find((k) => byRepo[k].every((n, w) => n === byRepo[r.k][w]));
    if (twin === undefined) {
      same.push(r.k);
      return true;
    }
    const of = [...repoIndex].find(([, k]) => k === twin)![0];
    copies.push({ repo: r.repo, of, commits: r.commits });
    byRepo[r.k].forEach((n, w) => (weeks[w] -= n));
    return false;
  });
  const sum = (f: (y: YearHeader) => number) => sorted.reduce((s, y) => s + f(y), 0);
  return {
    login: user.login,
    name: user.name,
    createdAt: user.createdAt,
    followers: user.followers,
    publicRepos: user.publicRepos,
    stars: user.repos.reduce((s, r) => s + r.stars, 0),
    repos: user.repos,
    years: sorted.map(({ kind, login, year, readAt, commits, pullRequests, issues, reviews, private: p, unplaced }) => ({ kind, login, year, readAt, commits, pullRequests, issues, reviews, private: p, unplaced })),
    committed: committed.map(({ repo, commits, first }) => ({ repo, commits, first })),
    copies,
    weeks,
    week0,
    byRepo: committed.map((r) => byRepo[r.k]),
    totals: {
      commits: sum((y) => y.commits),
      pullRequests: sum((y) => y.pullRequests),
      issues: sum((y) => y.issues),
      reviews: sum((y) => y.reviews),
      private: sum((y) => y.private),
      unplaced: sum((y) => y.unplaced),
    },
  };
}

export type ProfilePiece = UserHeader | (YearHeader & YearData) | (ReposHeader & { repos: RepoDetail[] });

/**
 * The profile from its pieces: all of it, or one year of it. A year knows when each of its repos got its
 * first commit ever and how many commits the year before had, which its recap compares against.
 */
export function profileFromPieces(pieces: ProfilePiece[], year?: number): Profile {
  const user = pieces.find((p): p is UserHeader => p.kind === 'user');
  if (!user) throw new ProfileError('no user');
  const years = pieces.filter((p): p is YearHeader & YearData => p.kind === 'year');
  const all = assembleProfile(user, years);
  const found = pieces.find((p): p is ReposHeader & { repos: RepoDetail[] } => p.kind === 'repos' && p.login.toLowerCase() === user.login.toLowerCase());
  const details = found ? Object.fromEntries(found.repos.map((r) => [r.repo, r])) : undefined;
  all.details = details;
  if (year === undefined) return all;
  const one = years.find((y) => y.year === year);
  if (!one) throw new ProfileError('year out of place');
  const p = assembleProfile({ ...user, years: [year] }, [one]);
  p.year = year;
  p.details = details;
  p.everFirst = Object.fromEntries(all.committed.map((r) => [r.repo, r.first]));
  const before = years.find((y) => y.year === year - 1);
  if (before) p.previousCommits = before.commits;
  return p;
}
