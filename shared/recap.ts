import { WEEK, yearStart, type Profile } from './profile';
import { shortNames } from './profileModel';

// A person's year in a few plain facts: the numbers GitHub counted, where the commits went, when the year
// was busiest and how it compares with the year before. The page, the video's last frames and the share
// picture all say the same things, so they all come from here.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface Recap {
  year: number;
  /** the year is still going: "so far" rather than "in" */
  ongoing: boolean;
  commits: number;
  pullRequests: number;
  issues: number;
  reviews: number;
  repos: number;
  /** the repos with the most commits this year, short names, most first */
  top: { name: string; repo: string; commits: number }[];
  /** repos that got their first commit ever this year */
  newRepos: string[];
  busiestMonth: { name: string; commits: number } | null;
  busiestWeek: { at: number; commits: number } | null;
  /** weeks with at least one commit, of the weeks the year has had so far */
  activeWeeks: number;
  weeks: number;
  /** the most weeks in a row with commits */
  longestRun: number;
  /** this year's commits against last year's: 0.5 is half as many again, -0.2 a fifth fewer */
  change: number | null;
}

export function recap(p: Profile): Recap | null {
  if (p.year === undefined) return null;
  const year = p.year;
  const start = yearStart(year), end = yearStart(year + 1);
  const header = p.years.find((y) => y.year === year);
  const readAt = header?.readAt ?? end;
  const ongoing = readAt < end;
  // the weeks of the year that have begun by the time it was read
  const weeks = Math.min(p.weeks.length, Math.ceil((Math.min(readAt, end) - start) / WEEK));
  const counts = p.weeks.slice(0, weeks);

  const names = shortNames(p.committed.map((r) => r.repo));
  const top = p.committed.slice(0, 3).map((r, k) => ({ name: names[k], repo: r.repo, commits: r.commits }));
  const newRepos = p.committed
    .map((r, k) => ({ first: p.everFirst?.[r.repo] ?? r.first, name: names[k] }))
    .filter((r) => r.first >= start && r.first < end)
    .map((r) => r.name);

  // each week goes to the month its middle day falls in
  const perMonth = new Array<number>(12).fill(0);
  counts.forEach((n, w) => {
    perMonth[new Date((start + w * WEEK + 3.5 * 86400) * 1000).getUTCMonth()] += n;
  });
  const bestMonth = perMonth.indexOf(Math.max(...perMonth));
  const bestWeek = counts.indexOf(Math.max(0, ...counts));

  let run = 0, longestRun = 0;
  for (const n of counts) {
    run = n > 0 ? run + 1 : 0;
    longestRun = Math.max(longestRun, run);
  }
  const commits = header?.commits ?? counts.reduce((a, b) => a + b, 0);
  const before = p.previousCommits;
  return {
    year,
    ongoing,
    commits,
    pullRequests: header?.pullRequests ?? 0,
    issues: header?.issues ?? 0,
    reviews: header?.reviews ?? 0,
    repos: p.committed.length,
    top,
    newRepos,
    busiestMonth: perMonth[bestMonth] > 0 ? { name: MONTHS[bestMonth], commits: perMonth[bestMonth] } : null,
    busiestWeek: bestWeek >= 0 && counts[bestWeek] > 0 ? { at: start + bestWeek * WEEK, commits: counts[bestWeek] } : null,
    activeWeeks: counts.filter((n) => n > 0).length,
    weeks,
    longestRun,
    // a change from nothing, or from a handful, says little
    change: before && before >= 10 ? commits / before - 1 : null,
  };
}

const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString('en-US')} ${x === 1 ? one : many}`;

/** "twice as many", "a third more", "40% fewer": how a change reads in a sentence. */
export function changeWords(change: number): string {
  if (change >= 0.95) {
    const times = change + 1;
    return times < 2.5 ? 'twice as many as' : `${Math.round(times)} times as many as`;
  }
  const pct = Math.round(Math.abs(change) * 100);
  if (pct < 5) return 'about as many as';
  return `${pct}% ${change > 0 ? 'more than' : 'fewer than'}`;
}

/**
 * The recap as short lines, each one fact with its number marked by **. Leaves out what is empty, so a
 * quiet year still reads well.
 */
export function recapLines(r: Recap): string[] {
  const lines: string[] = [];
  const when = r.ongoing ? `${r.year} so far` : `In ${r.year}`;
  const which = r.ongoing ? 'so far' : `in ${r.year}`;
  lines.push(`${when}: **${n(r.commits, 'commit')}** to **${n(r.repos, 'repo')}**`);
  if (r.change !== null) lines.push(`That's **${changeWords(r.change)}** ${r.year - 1}`);
  if (r.top[0]) lines.push(`Top repo: **${r.top[0].name}**, ${n(r.top[0].commits, 'commit')}`);
  if (r.newRepos.length) lines.push(r.newRepos.length === 1 ? `New this year: **${r.newRepos[0]}**` : `**${r.newRepos.length} new repos**, starting with ${r.newRepos.slice(0, 2).join(' and ')}`);
  if (r.busiestMonth) lines.push(`Busiest month: **${r.busiestMonth.name}**, ${n(r.busiestMonth.commits, 'commit')}`);
  if (r.longestRun > 1) lines.push(`Longest run: **${r.longestRun} weeks in a row** with commits`);
  lines.push(`Active in **${r.activeWeeks} of ${r.weeks} weeks** ${which}`);
  const extras = [r.pullRequests && n(r.pullRequests, 'pull request'), r.reviews && n(r.reviews, 'review'), r.issues && n(r.issues, 'issue')].filter(Boolean);
  if (extras.length) lines.push(`Also **${extras.join(', ')}**`);
  return lines;
}

/**
 * The languages a person writes in: each of their busiest repos' languages, weighted by how many of the
 * person's commits went to that repo. Shares add up to 1; the smallest are folded into "Other".
 */
export function languageShares(p: Profile, keep = 5): { name: string; share: number; color: string | null }[] {
  if (!p.details) return [];
  const commits = new Map(p.committed.map((r) => [r.repo, r.commits]));
  const weight = new Map<string, { w: number; color: string | null }>();
  let total = 0;
  for (const d of Object.values(p.details)) {
    const c = commits.get(d.repo) ?? 0;
    const bytes = d.languages.reduce((s, l) => s + l[1], 0);
    if (!c || !bytes) continue;
    total += c;
    for (const [name, b, color] of d.languages) {
      const e = weight.get(name) ?? { w: 0, color };
      e.w += (c * b) / bytes;
      weight.set(name, e);
    }
  }
  if (!total) return [];
  const list = [...weight].map(([name, e]) => ({ name, share: e.w / total, color: e.color })).sort((a, b) => b.share - a.share || (a.name < b.name ? -1 : 1));
  const top = list.slice(0, keep);
  const rest = list.slice(keep).reduce((s, l) => s + l.share, 0);
  // a repo's languages GitHub didn't list (its first six only) leave a gap, which counts as other too
  const missing = 1 - list.reduce((s, l) => s + l.share, 0);
  if (rest + missing > 0.005) top.push({ name: 'Other', share: rest + missing, color: null });
  return top;
}
