import { SERIES_MAX, type ChartModel, type ChartRow, type LightSnapshot } from './chart';
import { WEEK, yearStart, type Profile } from './profile';
import type { Moment } from './replay';

// A person's replay as a chart model: commits instead of files, repos instead of folders. The page, the
// README card and the share picture all start from this.

const DAY = 86400;

/** "svelte" rather than "sveltejs/svelte", unless two repos share a name. */
export function shortNames(repos: string[]): string[] {
  const count = new Map<string, number>();
  for (const r of repos) count.set(r.split('/')[1], (count.get(r.split('/')[1]) ?? 0) + 1);
  return repos.map((r) => (count.get(r.split('/')[1])! > 1 ? r : r.split('/')[1]));
}

/** The story of a profile: first commit, the repos that matter starting, the lead changing hands, the busiest week. */
export function profileMoments(p: Profile, names: string[], t0: number, t1: number): Moment[] {
  const total = p.committed.reduce((s, r) => s + r.commits, 0);
  if (!total) return [];
  const own = new Map(p.repos.map((r) => [`${p.login}/${r.name}`.toLowerCase(), r]));
  const cand: (Moment & { pri: number })[] = [];
  const firstIdx = p.committed.reduce((best, r, i) => (r.first < p.committed[best].first ? i : best), 0);
  // one year of a history starts with that year's first commit, not the person's first ever
  cand.push(p.year === undefined
    ? { at: p.committed[firstIdx].first, kind: 'first-commit', data: {}, caption: `First public commit, to \`${names[firstIdx]}\``, label: 'First commit', pri: 0 }
    : { at: p.committed[firstIdx].first, kind: 'first-commit', data: {}, caption: `First commit of ${p.year}, to \`${names[firstIdx]}\``, label: `${p.year} starts`, pri: 0 });
  p.committed.forEach((r, i) => {
    if (i === firstIdx || r.commits < total * 0.03) return;
    // in one year, a repo worked on before that year is no news
    const first = p.everFirst?.[r.repo] ?? r.first;
    if (first < r.first - 7 * DAY) return;
    const mine = own.get(r.repo.toLowerCase());
    const started = mine && mine.createdAt >= r.first - 14 * DAY;
    cand.push({ at: r.first, kind: 'repo', data: { repo: r.repo }, caption: started ? `Starts \`${names[i]}\`` : `First commit to \`${names[i]}\``, label: `${started ? 'Starts' : 'Joins'} ${names[i]}`, pri: 2 });
  });
  // the repo with the most commits so far, week by week
  // (only a repo that gained commits this week can take the lead, so only those are compared)
  const cum = new Array<number>(p.byRepo.length).fill(0);
  let lead = -1;
  for (let w = 0; w < p.weeks.length; w++) {
    if (!p.weeks[w]) continue;
    let k = lead;
    for (let r = 0; r < p.byRepo.length; r++) {
      const n = p.byRepo[r][w];
      if (!n) continue;
      cum[r] += n;
      if (k < 0 || cum[r] > cum[k] || (cum[r] === cum[k] && r < k)) k = r;
    }
    if (lead >= 0 && k !== lead) cand.push({ at: p.week0 + (w + 1) * WEEK, kind: 'lead', data: { repo: p.committed[k].repo }, caption: `\`${names[k]}\` overtakes \`${names[lead]}\``, label: `${names[k]} leads`, pri: 1 });
    lead = k;
  }
  const busiest = p.weeks.indexOf(Math.max(...p.weeks));
  cand.push({ at: p.week0 + busiest * WEEK, kind: 'busiest', data: {}, caption: `Busiest week: ${p.weeks[busiest].toLocaleString('en-US')} commits`, label: 'Busiest week', pri: 1 });
  // keep the most important when two land close together
  const gap = (t1 - t0) / 14;
  const kept: (Moment & { pri: number })[] = [];
  for (const m of cand.sort((a, b) => a.pri - b.pri || a.at - b.at)) {
    if (m.at < t0 || m.at > t1) continue;
    if (!kept.some((k) => Math.abs(k.at - m.at) < gap)) kept.push(m);
  }
  return kept.sort((a, b) => a.at - b.at).map(({ pri: _, ...m }) => m);
}

export interface ProfileChart {
  model: ChartModel;
  /** short names, same order as profile.committed */
  names: string[];
  /** time of each row after the first, and every repo's commits so far at that time */
  ats: number[];
  perRow: number[][];
  t0: number;
  firstWeek: number;
}

/** The chart, one row per week; `everyWeeks` keeps only every so many weeks (plus the last), for cards. */
export function profileChart(p: Profile, everyWeeks = 1): ProfileChart {

  const names = shortNames(p.committed.map((r) => r.repo));
  const firstWeek = Math.max(0, p.weeks.findIndex((n) => n > 0));
  const t0 = p.week0 + firstWeek * WEEK;
  const lastYear = p.years.at(-1);
  // a year that is over ends on 31 December, however long ago it was read
  const t1 = Math.max(lastYear ? Math.min(lastYear.readAt, yearStart(lastYear.year + 1)) : t0 + WEEK, t0 + WEEK);
  const top = Math.min(SERIES_MAX, p.committed.length);
  const series = names.slice(0, top);
  const rows: ChartRow[] = [{ at: t0, files: 0, v: new Array(top + 1).fill(0) }];
  const cum = new Array<number>(p.byRepo.length).fill(0);
  const ats: number[] = [];
  const perRow: number[][] = [];
  let all = 0;
  for (let w = firstWeek; w < p.weeks.length; w++) {
    if (p.weeks[w]) for (let r = 0; r < p.byRepo.length; r++) cum[r] += p.byRepo[r][w];
    all += p.weeks[w];
    if ((w - firstWeek + 1) % everyWeeks !== 0 && w !== p.weeks.length - 1) continue;
    const at = Math.min(p.week0 + (w + 1) * WEEK, t1);
    const v = cum.slice(0, top);
    v.push(all - v.reduce((a, b) => a + b, 0));
    rows.push({ at, files: all, v });
    ats.push(at);
    perRow.push(cum.slice());
  }
  const moments = profileMoments(p, names, t0, t1);
  const model: ChartModel = {
    owner: p.login,
    name: p.login,
    person: true,
    t0,
    t1,
    series,
    rows,
    maxFiles: Math.max(1, rows[rows.length - 1].files),
    moments,
  };

  return { model, names, ats, perRow, t0, firstWeek };
}

// a card animates through at most this many points in time, so years of weekly rows stay small
const CARD_ROWS = 60;

/** The chart thinned out for a README card or share picture. */
export const cardChart = (p: Profile): ProfileChart => profileChart(p, Math.max(1, Math.ceil(p.weeks.length / CARD_ROWS)));

/** For the graph card: every repo's commits so far at each row, under its short name. */
export function profileSnapshots(c: ProfileChart): LightSnapshot[] {
  return c.ats.map((at, i) => ({ at, files: c.model.rows[i + 1].files, truncated: false, counts: new Map(c.perRow[i].map((n, k) => [c.names[k], n] as [string, number]).filter(([, n]) => n > 0)) }));
}

/**
 * For the graph card: each described repo's top folders as "repo/folder", sized by the repo's commits
 * shared out by how much each folder holds, so they grow with the repo on the card as on the page.
 */
export function profileInner(p: Profile, c: ProfileChart): [string, number][] {
  const out: [string, number][] = [];
  p.committed.forEach((r, k) => {
    const d = p.details?.[r.repo];
    const name = c.names[k];
    if (!d || !d.folders.length || name.includes('/')) return;
    const total = d.folders.reduce((s, [, n]) => s + Math.max(n, 1), 0);
    for (const [folder, n] of d.folders) out.push([`${name}/${folder}`, Math.max(1, Math.round((r.commits * Math.max(n, 1)) / total))]);
  });
  return out.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}
