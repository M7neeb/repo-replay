import { SERIES_MAX, type ChartModel, type ChartRow } from '../../shared/chart';
import { WEEK, type Profile } from '../../shared/profile';
import type { Moment } from '../../shared/replay';
import type { GraphNode, StageData } from './stage';

// A person's replay drawn with the same stage as a repo's: commits instead of files, repos instead of
// folders, and in the graph the person in the middle with organisations around them.

const MAX_REPOS = 120;
const DAY = 86400;

export interface ProfileView {
  model: ChartModel;
  data: StageData;
  /** short names, same order as profile.committed */
  names: string[];
}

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
  cand.push({ at: p.committed[firstIdx].first, kind: 'first-commit', data: {}, caption: `First public commit, to \`${names[firstIdx]}\``, label: 'First commit', pri: 0 });
  p.committed.forEach((r, i) => {
    if (i === firstIdx || r.commits < total * 0.03) return;
    const mine = own.get(r.repo.toLowerCase());
    const started = mine && mine.createdAt >= r.first - 14 * DAY;
    cand.push({ at: r.first, kind: 'repo', data: { repo: r.repo }, caption: started ? `Starts \`${names[i]}\`` : `First commit to \`${names[i]}\``, label: `${started ? 'Starts' : 'Joins'} ${names[i]}`, pri: 2 });
  });
  // the repo with the most commits so far, week by week
  const cum = p.byRepo.map(() => 0);
  let lead = -1;
  p.weeks.forEach((_, w) => {
    p.byRepo.forEach((list, k) => (cum[k] += list[w]));
    if (!cum.some((c) => c > 0)) return;
    const k = cum.indexOf(Math.max(...cum));
    if (lead >= 0 && k !== lead) cand.push({ at: p.week0 + (w + 1) * WEEK, kind: 'lead', data: { repo: p.committed[k].repo }, caption: `\`${names[k]}\` overtakes \`${names[lead]}\``, label: `${names[k]} leads`, pri: 1 });
    lead = k;
  });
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

export function profileView(p: Profile): ProfileView {
  const names = shortNames(p.committed.map((r) => r.repo));
  const firstWeek = Math.max(0, p.weeks.findIndex((n) => n > 0));
  const t0 = p.week0 + firstWeek * WEEK;
  const t1 = Math.max(p.years.at(-1)?.readAt ?? t0 + WEEK, t0 + WEEK);
  const top = Math.min(SERIES_MAX, p.committed.length);
  const series = names.slice(0, top);
  const rows: ChartRow[] = [{ at: t0, files: 0, v: new Array(top + 1).fill(0) }];
  const cum = p.byRepo.map(() => 0);
  const ats: number[] = [];
  const perRow: number[][] = [];
  for (let w = firstWeek; w < p.weeks.length; w++) {
    p.byRepo.forEach((list, k) => (cum[k] += list[w]));
    const at = Math.min(p.week0 + (w + 1) * WEEK, t1);
    const v = cum.slice(0, top);
    const all = cum.reduce((a, b) => a + b, 0);
    v.push(all - v.reduce((a, b) => a + b, 0));
    rows.push({ at, files: all, v });
    ats.push(at);
    perRow.push(cum.slice());
  }
  const moments = profileMoments(p, names, t0, t1);
  const model: ChartModel = {
    owner: p.login,
    name: p.login,
    t0,
    t1,
    series,
    rows,
    maxFiles: Math.max(1, rows[rows.length - 1].files),
    moments,
  };

  // the graph: organisations with two or more repos become hubs; the rest hang off the person directly
  const repos = p.committed.slice(0, MAX_REPOS).map((r, k) => ({ ...r, k, owner: r.repo.split('/')[0] }));
  const perOwner = new Map<string, number>();
  for (const r of repos) if (r.owner.toLowerCase() !== p.login.toLowerCase()) perOwner.set(r.owner, (perOwner.get(r.owner) ?? 0) + 1);
  const hubs = [...perOwner].filter(([, n]) => n > 1).map(([o]) => o);
  const nodes: GraphNode[] = [];
  const hubIndex = new Map<string, number>();
  for (const o of hubs) {
    hubIndex.set(o, nodes.length);
    const members = repos.filter((r) => r.owner === o);
    nodes.push({ path: o, parent: -1, depth: 1, key: series.length, files: perRow.map((c) => members.reduce((s, r) => s + c[r.k], 0)) });
  }
  const labels = new Map<GraphNode, string>();
  for (const r of repos) {
    const hub = hubIndex.get(r.owner);
    const node: GraphNode = { path: r.repo, parent: hub ?? -1, depth: hub === undefined ? 1 : 2, key: r.k < top ? r.k : series.length, files: perRow.map((c) => c[r.k]) };
    labels.set(node, names[r.k]);
    nodes.push(node);
  }
  const data: StageData = {
    model,
    bins: p.weeks.slice(firstWeek),
    week0: t0,
    binLen: WEEK,
    ats,
    nodes,
    names: [...series, 'other'],
    rootName: p.login,
    nodeName: (n) => labels.get(n) ?? n.path,
  };
  return { model, data, names };
}
