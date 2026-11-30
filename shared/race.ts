import type { Replay, RepoInfo } from './replay';

// Two repos on one chart. Each is a line of commits, files or bytes over time; the race lines them up
// either by date (who was bigger in 2020) or by age (who grew faster in its first years), and says when
// the lead changed hands.

export type RaceMeasure = 'commits' | 'files' | 'bytes';
export type RaceAlign = 'date' | 'age';

export interface RaceLine {
  owner: string;
  name: string;
  /** what the race calls it: the repo's name, or owner/name when both repos share a name */
  label: string;
  /** first commit and newest commit, unix seconds */
  t0: number;
  t1: number;
  /** when its real work starts (see workStart), so stray early commits don't stretch a race by decades */
  start: number;
  /** [unix seconds, value], oldest first, starting at 0 on the first commit */
  pts: [number, number][];
}

const MAX_POINTS = 600;
// names that say nothing without their owner (vuejs/core, not "core")
const GENERIC = new Set(['core', 'main', 'app', 'web', 'site', 'api', 'server', 'client', 'docs', 'lib', 'sdk', 'src', 'monorepo', 'platform', 'engine', 'framework']);

export function raceLine(replay: Replay, measure: RaceMeasure): RaceLine {
  const { repo } = replay;
  const t0 = repo.firstAt, t1 = Math.max(repo.headAt, repo.firstAt + 1);
  let pts: [number, number][];
  if (measure === 'commits') {
    // the running total, thinned to a few hundred points so long histories stay light
    const every = Math.max(1, Math.ceil(replay.timeline.length / MAX_POINTS));
    let sum = 0;
    pts = [];
    replay.timeline.forEach((row, i) => {
      sum += row[1];
      if (i % every === every - 1 || i === replay.timeline.length - 1) pts.push([Math.min(Math.max(row[0], t0), t1), sum]);
    });
  } else {
    pts = replay.snapshots.map((s): [number, number] => [s.at, measure === 'bytes' ? s.bytes : s.files]);
  }
  return lineFrom(repo, pts, workStart(replay.timeline, t0));
}

/**
 * When a repo's real work starts. A few histories open with stray commits years before the rest (Go's with
 * jokes dated 1972 to 1988): a gap of over three years in the commits, before even a hundredth of them,
 * means the work starts after it. Otherwise it starts at the first commit.
 */
export function workStart(timeline: [number, number, ...number[]][], t0: number): number {
  // a long history is kept as time slices, many of them empty; only the ones with commits count here
  const rows = timeline.filter((r) => r[1] > 0);
  const total = rows.reduce((s, r) => s + r[1], 0);
  let before = 0, start = t0;
  // the last such gap counts: Go's strays are themselves spread over years (1972, then 1988)
  for (let i = 0; i + 1 < rows.length; i++) {
    before += rows[i][1];
    if (before > total * 0.01) break;
    if (rows[i + 1][0] - rows[i][0] > 3 * 365.25 * 86400) start = rows[i + 1][0];
  }
  return start;
}

/** A line from points already read, [unix seconds, value]: for the server, which has no full replay. */
export function lineFrom(repo: Pick<RepoInfo, 'owner' | 'name' | 'firstAt' | 'headAt'>, points: [number, number][], start = repo.firstAt): RaceLine {
  const t0 = repo.firstAt, t1 = Math.max(repo.headAt, repo.firstAt + 1);
  const pts = points.map(([t, v]): [number, number] => [Math.min(Math.max(t, t0), t1), v]);
  // times can repeat (commits made in the same second, or dated oddly); keep them in order
  pts.sort((a, b) => a[0] - b[0]);
  if (!pts.length || pts[0][0] > t0) pts.unshift([t0, 0]);
  return { start: Math.min(Math.max(start, t0), t1), owner: repo.owner, name: repo.name, label: raceLabel(repo.owner, repo.name), t0, t1, pts };
}

/** What a race calls a repo: its name, or owner/name when the name says nothing on its own. */
export function raceLabel(owner: string, name: string): string {
  return GENERIC.has(name.toLowerCase()) ? `${owner}/${name}` : name;
}

/** Gives both lines a label; repos with the same name (two forks of "core") are told apart by owner. */
export function labelled(a: RaceLine, b: RaceLine): [RaceLine, RaceLine] {
  if (a.name.toLowerCase() !== b.name.toLowerCase()) return [a, b];
  return [{ ...a, label: `${a.owner}/${a.name}` }, { ...b, label: `${b.owner}/${b.name}` }];
}

/** The line's value at time t: nothing before its first commit, its last value after its newest. */
export function valueAt(line: RaceLine, t: number): number {
  const p = line.pts;
  if (t < line.t0 || !p.length) return 0;
  if (t >= p[p.length - 1][0]) return p[p.length - 1][1];
  let lo = 0, hi = p.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const [ta, va] = p[lo], [tb, vb] = p[hi];
  return tb > ta ? va + ((vb - va) * (t - ta)) / (tb - ta) : vb;
}

export interface Race {
  a: RaceLine;
  b: RaceLine;
  align: RaceAlign;
  /** the shared axis: unix seconds by date, seconds since each repo's first commit by age */
  x0: number;
  x1: number;
  /** a line's own time at a point on the axis */
  timeOf: (line: RaceLine, x: number) => number;
}

export function race(a: RaceLine, b: RaceLine, align: RaceAlign): Race {
  [a, b] = labelled(a, b);
  if (align === 'date') {
    return { a, b, align, x0: Math.min(a.start, b.start), x1: Math.max(a.t1, b.t1), timeOf: (_, x) => x };
  }
  return { a, b, align, x0: 0, x1: Math.max(a.t1 - a.start, b.t1 - b.start, 1), timeOf: (line, x) => line.start + x };
}

/** Both values at a point on the axis. A repo that hasn't started yet, or has run out of history, holds. */
export function valuesAt(r: Race, x: number): [number, number] {
  return [valueAt(r.a, r.timeOf(r.a, x)), valueAt(r.b, r.timeOf(r.b, x))];
}

export interface RaceEvent {
  x: number;
  kind: 'start' | 'lead' | 'end';
  /** with `code` marks around names, as the replay's captions */
  caption: string;
  /** short, for the flag on the chart */
  label: string;
}

const SAMPLES = 800;

/**
 * What happened in the race: when the second repo starts (by date), each time the lead changes hands
 * (holding for at least a fortieth of the race, so a brief tie doesn't count), and when the younger repo
 * runs out of history (by age).
 */
export function raceEvents(r: Race): RaceEvent[] {
  const out: RaceEvent[] = [];
  const span = r.x1 - r.x0;
  const name = (l: RaceLine) => `\`${l.label}\``;
  if (r.align === 'date' && r.a.start !== r.b.start) {
    const [first, later] = r.a.start < r.b.start ? [r.a, r.b] : [r.b, r.a];
    const years = (later.start - first.start) / (365.25 * 86400);
    if (years >= 0.1) out.push({ x: later.start, kind: 'start', caption: `${name(later)} starts, ${ago(years)} after ${name(first)}`, label: `${later.label} starts` });
  }
  const hold = span / 40;
  let leader: 0 | 1 | null = null;
  let since = -Infinity;
  let candidate: 0 | 1 | null = null;
  for (let i = 0; i <= SAMPLES; i++) {
    const x = r.x0 + (span * i) / SAMPLES;
    const [va, vb] = valuesAt(r, x);
    if (!va && !vb) continue;
    const now: 0 | 1 = va >= vb ? 0 : 1;
    if (leader === null) {
      leader = now;
      continue;
    }
    if (now === leader) {
      candidate = null;
      continue;
    }
    if (candidate !== now) {
      candidate = now;
      since = x;
    }
    if (x - since >= hold) {
      const [win, lose] = now === 0 ? [r.a, r.b] : [r.b, r.a];
      out.push({ x: since, kind: 'lead', caption: `${name(win)} overtakes ${name(lose)}`, label: `${win.label} leads` });
      leader = now;
      candidate = null;
    }
  }
  if (r.align === 'age') {
    const ageA = r.a.t1 - r.a.start, ageB = r.b.t1 - r.b.start;
    if (Math.abs(ageA - ageB) > span / 20) {
      const young = ageA < ageB ? r.a : r.b;
      out.push({ x: Math.min(ageA, ageB), kind: 'end', caption: `${name(young)} is only ${ago((young.t1 - young.start) / (365.25 * 86400))} old: this is today`, label: `${young.label} today` });
    }
  }
  return out.sort((p, q) => p.x - q.x);
}

function ago(years: number): string {
  if (years < 1) {
    const months = Math.max(1, Math.round(years * 12));
    return `${months} ${months === 1 ? 'month' : 'months'}`;
  }
  const y = Math.round(years * 2) / 2;
  return `${y % 1 ? y.toFixed(1) : y} ${y === 1 ? 'year' : 'years'}`;
}

/** The caption at a point: a recent event, else who is ahead and by how much. */
export function raceCaption(r: Race, events: RaceEvent[], x: number): string {
  let latest: RaceEvent | null = null;
  for (const e of events) if (e.x <= x) latest = e;
  if (latest && x - latest.x <= (r.x1 - r.x0) / 8) return latest.caption;
  const [va, vb] = valuesAt(r, x);
  if (!va && !vb) return '';
  if (!va || !vb) return `Only \`${(va ? r.a : r.b).label}\` so far`;
  const [lead, other, hi, lo] = va >= vb ? [r.a, r.b, va, vb] : [r.b, r.a, vb, va];
  const times = hi / lo;
  return times >= 1.95 ? `\`${lead.label}\` is ${times >= 9.5 ? Math.round(times) : +times.toFixed(1)} times the size of \`${other.label}\`` : `\`${lead.label}\` is ahead of \`${other.label}\``;
}
