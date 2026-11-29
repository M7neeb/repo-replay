import { profileChart } from '../../shared/profileModel';
import { WEEK, type Profile } from '../../shared/profile';
import type { ChartModel } from '../../shared/chart';
import type { GraphNode, StageData } from './stage';

// A person's replay on the stage: the chart from profileChart, and for the graph the person in the
// middle with organisations around them.

const MAX_REPOS = 120;

export interface ProfileView {
  model: ChartModel;
  data: StageData;
  /** short names, same order as profile.committed */
  names: string[];
}

export function profileView(p: Profile): ProfileView {
  const { model, names, ats, perRow, t0, firstWeek } = profileChart(p);
  const series = model.series;
  const top = series.length;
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
  // like a note graph: each repo GitHub described opens into its top folders, growing with the repo
  const repoNode = new Map<number, number>();
  nodes.forEach((n, i) => { if (n.depth >= 1 && labels.has(n)) repoNode.set(repos.find((r) => r.repo === n.path)!.k, i); });
  for (const r of repos) {
    const d = p.details?.[r.repo];
    const at = repoNode.get(r.k);
    if (!d || at === undefined || !d.folders.length) continue;
    const total = d.folders.reduce((sum, [, n]) => sum + Math.max(n, 1), 0);
    for (const [name, n] of d.folders) {
      const share = Math.max(n, 1) / total;
      const node: GraphNode = { path: `${r.repo}/${name}`, parent: at, depth: nodes[at].depth + 1, key: nodes[at].key, files: perRow.map((c) => c[r.k] * share) };
      labels.set(node, `${name}/`);
      nodes.push(node);
    }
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
