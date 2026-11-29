import type { Moment, Replay, RepoInfo } from './replay';
import { loopOf, type CardOptions, type CardPart, type CardSpeed } from './cardOptions';

// The growth chart: files in the project over time, stacked by top-level folder, with milestones.
// One layout feeds both the README card (a self-contained SVG) and the player on the site.

export const SERIES_MAX = 6;

/** Validated categorical slots (adjacent pairs pass colour-blind checks on GitHub's light and dark). */
export const THEMES = {
  light: {
    surface: '#ffffff', ink: '#1f2328', muted: '#59636e', faint: '#d1d9e0', grid: '#eef1f4',
    series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'], other: '#9aa4ae', fill: 0.36,
  },
  dark: {
    surface: '#0d1117', ink: '#e6edf3', muted: '#9198a1', faint: '#3d444d', grid: '#1b2129',
    series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'], other: '#6e7681', fill: 0.22,
  },
} as const;
export type ThemeName = keyof typeof THEMES;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthYear = (t: number) => {
  const d = new Date(t * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Captions mark folder names with backticks; a chart label shows them plainly. */
export const plain = (s: string) => s.replace(/`/g, '');

/** "packages" for packages/svelte/src/, "(files)" for a file at the top level or the overflow entry. */
export function topFolder(path: string): string {
  const slash = path.indexOf('/');
  return slash > 0 ? path.slice(0, slash) : '(files)';
}

/** What the chart stacks: how many files, or how many bytes they hold. */
export type Measure = 'files' | 'bytes';

/** Files (or bytes) per top-level folder in each snapshot. */
export function folderCounts(replay: Replay, measure: Measure = 'files'): Map<string, number>[] {
  const at = measure === 'bytes' ? 1 : 2;
  return replay.snapshots.map((s) => {
    const m = new Map<string, number>();
    for (const e of s.entries) {
      const k = topFolder(replay.paths[e[0]]);
      m.set(k, (m.get(k) ?? 0) + e[at]);
    }
    return m;
  });
}

/** 1,234,567 bytes as "1.2 MB": the sizes the page and the cards show. */
export function bytesText(n: number): string {
  if (n < 1000) return `${Math.round(n)} B`;
  const [v, u] = n < 1e6 ? [n / 1e3, 'KB'] : n < 1e9 ? [n / 1e6, 'MB'] : [n / 1e9, 'GB'];
  return `${v < 10 ? +v.toFixed(1) : Math.round(v)} ${u}`;
}

/** What the chart and the milestones need from one snapshot. */
export interface LightSnapshot {
  at: number;
  files: number;
  truncated: boolean;
  counts: Map<string, number>;
}

export function lightSnapshots(replay: Replay, measure: Measure = 'files'): LightSnapshot[] {
  const counts = folderCounts(replay, measure);
  return replay.snapshots.map((s, i) => ({ at: s.at, files: measure === 'bytes' ? s.bytes : s.files, truncated: s.truncated, counts: counts[i] }));
}

export interface ChartRow {
  at: number;
  files: number;
  /** files per series, then "other" last */
  v: number[];
}

export interface ChartModel {
  owner: string;
  name: string;
  /** a person's replay: commits stacked by repo, rather than a repo's files stacked by folder */
  person?: boolean;
  t0: number;
  t1: number;
  series: string[];
  rows: ChartRow[];
  maxFiles: number;
  moments: Moment[];
}

/** The words the cards use for what they count. */
export function wording(model: Pick<ChartModel, 'owner' | 'name' | 'person'>) {
  return model.person
    ? { part: (s: string) => s, unit: 'commits', when: 'by', over: 'Commits over time', graph: 'Their repos', title: model.name, prefix: '' }
    : { part: (s: string) => `${s}/`, unit: 'files', when: 'in', over: 'Files over time', graph: 'Its folders', title: `${model.owner}/${model.name}`, prefix: `${model.owner}/` };
}

/** The name at the top of a card: the owner muted, the repo (or the person) bold. */
export function cardTitle(model: Pick<ChartModel, 'owner' | 'name' | 'person'>): string {
  const w = wording(model);
  return `<text x="28" y="48" font-size="28" font-weight="600" class="i">${esc(w.prefix)}<tspan font-weight="700">${esc(model.name)}</tspan></text>`;
}

/**
 * The chart of files, or of bytes. Sizes keep the folders and colours that files picked (`series`), so a
 * folder stays the same colour when the measure changes.
 */
export function chartModel(replay: Replay, moments: Moment[] = replay.moments, measure: Measure = 'files', series?: string[]): ChartModel {
  return chartModelFrom(replay.repo, lightSnapshots(replay, measure), moments, series);
}

export function chartModelFrom(repo: RepoInfo, snapshots: LightSnapshot[], moments: Moment[], keep?: string[]): ChartModel {
  const counts = snapshots.map((s) => s.counts);
  const t0 = repo.firstAt;
  const t1 = Math.max(repo.headAt, t0 + 1);
  // the folders that held the most files for the longest (files x time) get the colours
  const weight = new Map<string, number>();
  snapshots.forEach((s, i) => {
    const dt = s.at - (i ? snapshots[i - 1].at : t0);
    for (const [k, n] of counts[i]) if (k !== '(files)' && !k.startsWith('.')) weight.set(k, (weight.get(k) ?? 0) + n * Math.max(dt, 1));
  });
  const series = keep ?? [...weight].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, SERIES_MAX).map(([k]) => k);
  // the chart starts from nothing at the first commit, unless a snapshot of the first commit exists
  const rows: ChartRow[] = snapshots[0]?.at <= t0 ? [] : [{ at: t0, files: 0, v: new Array(series.length + 1).fill(0) }];
  snapshots.forEach((s, i) => {
    const v = series.map((k) => counts[i].get(k) ?? 0);
    v.push(s.files - v.reduce((a, b) => a + b, 0));
    // two snapshots can share a time when commits carry the same date; keep the later one
    if (rows.length > 0 && rows[rows.length - 1].at === Math.max(s.at, t0) && rows[rows.length - 1].files > 0) rows.pop();
    rows.push({ at: Math.max(s.at, t0), files: s.files, v });
  });
  return {
    owner: repo.owner,
    name: repo.name,
    t0,
    t1,
    series,
    rows,
    maxFiles: Math.max(1, ...rows.map((r) => r.files)),
    moments: moments.filter((m) => m.at >= t0 && m.at <= t1),
  };
}

export function niceMax(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const shortNum = (n: number) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : String(n));

/** The row in force at time t: the latest snapshot at or before it. */
export function rowAt(model: ChartModel, t: number): ChartRow {
  let r = model.rows[0];
  for (const row of model.rows) if (row.at <= t) r = row;
  return r;
}

export interface Layout {
  width: number;
  plot: { x: number; y: number; w: number; h: number };
  yMax: number;
  X: (t: number) => number;
  Y: (v: number) => number;
  bands: { key: number; points: string }[];
  edges: { key: number; points: string }[];
  grid: { y: number; label: string }[];
  years: { x: number; label: string }[];
  flags: { at: number; x: number; y: number; ly: number; anchor: 'start' | 'end'; when: string; text: string }[];
  ends: { key: number; y: number; label: string; value: number }[];
}

/**
 * Points along a smooth curve through (xs, ys), as the page's live ticker draws it: a monotone cubic, so
 * it never overshoots a real count. Points come about every 4 px, so long histories stay as they are and
 * short ones stop looking like a row of straight lines. Two curves with the same xs get the same x points.
 */
export function smoothRun(xs: number[], ys: number[]): [number, number][] {
  const n = xs.length;
  if (n < 3) return xs.map((x, i) => [x, ys[i]]);
  const d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { const dx = xs[i + 1] - xs[i]; d.push(dx ? (ys[i + 1] - ys[i]) / dx : 0); }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  const out: [number, number][] = [[xs[0], ys[0]]];
  for (let i = 0; i < n - 1; i++) {
    const h = xs[i + 1] - xs[i];
    const steps = Math.max(1, Math.min(8, Math.round(h / 4)));
    for (let j = 1; j <= steps; j++) {
      const s = j / steps, s2 = s * s, s3 = s2 * s;
      const y = (2 * s3 - 3 * s2 + 1) * ys[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * ys[i + 1] + (s3 - s2) * h * m[i + 1];
      out.push([xs[i] + h * s, y]);
    }
  }
  return out;
}

/**
 * Geometry for a chart `width` wide. `top` is where the milestone strip starts; `gutter` is the room on the
 * right for the end labels. Narrow charts label milestones with their year only.
 */
export function layout(model: ChartModel, opts: { width: number; top: number; height: number; gutter: number; left?: number }): Layout {
  const left = opts.left ?? 66;
  const plot = { x: left, y: opts.top + 70, w: Math.max(80, opts.width - left - opts.gutter), h: opts.height };
  const yMax = niceMax(model.maxFiles * 1.08);
  const X = (t: number) => plot.x + ((t - model.t0) / (model.t1 - model.t0)) * plot.w;
  const Y = (v: number) => plot.y + plot.h - (v / yMax) * plot.h;
  const pt = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`;

  const bands: Layout['bands'] = [];
  const edges: Layout['edges'] = [];
  const base = model.rows.map(() => 0);
  const keys = model.series.length + 1;
  const xs = model.rows.map((r) => X(r.at));
  const line = (p: [number, number][]) => p.map(([x, y]) => pt(x, y)).join(' ');
  for (let k = 0; k < keys; k++) {
    const tops = model.rows.map((r, i) => base[i] + r.v[k]);
    if (model.rows.every((r) => r.v[k] === 0)) continue;
    bands.push({ key: k, points: `${line(smoothRun(xs, tops.map(Y)))} ${line(smoothRun(xs, base.map(Y)).reverse())}` });
    // the top edge only where the folder has files, so an absent folder leaves no line on the baseline
    let seg: number[] = [];
    const flush = () => {
      if (seg.length > 1) edges.push({ key: k, points: line(smoothRun(seg.map((i) => xs[i]), seg.map((i) => Y(tops[i])))) });
      seg = [];
    };
    model.rows.forEach((r, i) => {
      const live = r.v[k] > 0 || (model.rows[i - 1]?.v[k] ?? 0) > 0 || (model.rows[i + 1]?.v[k] ?? 0) > 0;
      if (live) seg.push(i);
      else flush();
    });
    flush();
    tops.forEach((v, i) => (base[i] = v));
  }

  const grid: Layout['grid'] = [];
  const step = niceMax(model.maxFiles / 2.2);
  for (let g = step; g <= yMax; g += step) grid.push({ y: Y(g), label: shortNum(g) });

  const years: Layout['years'] = [];
  const y0 = new Date(model.t0 * 1000).getUTCFullYear();
  const y1 = new Date(model.t1 * 1000).getUTCFullYear();
  const span = y1 - y0;
  // about 46 px per year label; skip years until they fit
  const every = [1, 2, 4, 5, 10, 20].find((e) => (span / e) * 46 <= plot.w) ?? 20;
  for (let y = y0 + 1; y <= y1; y += every) years.push({ x: X(Date.UTC(y, 0, 1) / 1000), label: String(y) });
  if (years.length === 0) {
    // a history inside one calendar year gets its first and last month instead
    years.push({ x: X(model.t0), label: monthYear(model.t0) }, { x: X(model.t1), label: monthYear(model.t1) });
  }

  // milestone labels sit in up to three rows above the plot. A placement works when no two labels in a row
  // touch, no guide line runs through a label in a lower row, and no line from above crosses one. With at
  // most a handful of milestones every arrangement can be tried; keep the one showing the most, lowest first.
  const compact = opts.width < 600;
  const rowsY = [plot.y - 14, plot.y - 36, plot.y - 58];
  const cands = model.moments.map((m) => {
    const x = X(m.at);
    const when = String(new Date(m.at * 1000).getUTCFullYear());
    // the chart names the first half of a long milestone; the caption on the page says all of it
    const text = compact ? '' : plain(m.label ?? m.caption.split(' and ')[0]);
    const width = (when.length + text.length + 1) * 8.4;
    const anchor: 'start' | 'end' = x + width > opts.width - 8 ? 'end' : 'start';
    return { at: m.at, x, y: Y(rowAt(model, m.at).files), when, text, anchor, l: anchor === 'end' ? x - width : x - 2, r: anchor === 'end' ? x + 2 : x + width };
  });
  const clash = (a: (typeof cands)[number], ra: number, b: (typeof cands)[number], rb: number) => {
    if (ra === rb) return !(a.r + 14 < b.l || a.l - 14 > b.r);
    const [hi, lo] = ra > rb ? [a, b] : [b, a];
    return hi.x >= lo.l - 6 && hi.x <= lo.r + 6;
  };
  let best: number[] = cands.map(() => -1);
  let bestScore = -1;
  const pick: number[] = [];
  const walk = (i: number) => {
    if (i === cands.length) {
      const shown = pick.filter((r) => r >= 0).length;
      const score = shown * 100 - pick.reduce((n, r) => n + Math.max(r, 0), 0);
      if (score > bestScore) [bestScore, best] = [score, [...pick]];
      return;
    }
    for (const r of [0, 1, 2, -1]) {
      if (r >= 0 && pick.some((pr, j) => pr >= 0 && clash(cands[i], r, cands[j], pr))) continue;
      pick.push(r);
      walk(i + 1);
      pick.pop();
    }
  };
  if (cands.length <= 8) walk(0);
  const flags: Layout['flags'] = cands
    .map((c, i) => ({ c, r: best[i] }))
    .filter(({ r }) => r >= 0)
    .map(({ c, r }) => ({ at: c.at, x: c.x, y: c.y, ly: rowsY[r], anchor: c.anchor, when: c.when, text: c.text }));

  const last = model.rows[model.rows.length - 1];
  let ends: Layout['ends'] = [];
  let cum = 0;
  last.v.forEach((v, k) => {
    if (v > 0 && v / last.files >= 0.015) ends.push({ key: k, y: Y(cum + v / 2), value: v, label: k === model.series.length ? 'other' : wording(model).part(model.series[k]) });
    cum += v;
  });
  // names are 40 apart; when more folders than fit end up close together, the smallest lose their names
  // rather than climbing out of the chart into the count above it
  const GAP = 40;
  // the lowest name's number sits 18 below it, which must stay clear of the dates under the chart
  const room = Math.floor((plot.h - 18) / GAP) + 1;
  if (ends.length > room) {
    const keep = new Set([...ends].sort((a, b) => b.value - a.value).slice(0, room));
    ends = ends.filter((e) => keep.has(e));
  }
  ends.sort((a, b) => b.y - a.y);
  if (ends.length) ends[0].y = Math.min(ends[0].y, plot.y + plot.h - 18);
  for (let i = 1; i < ends.length; i++) if (ends[i - 1].y - ends[i].y < GAP) ends[i].y = ends[i - 1].y - GAP;
  if (ends.length && ends[ends.length - 1].y < plot.y) {
    ends[ends.length - 1].y = plot.y;
    for (let i = ends.length - 2; i >= 0; i--) ends[i].y = Math.max(ends[i].y, ends[i + 1].y + GAP);
  }

  return { width: opts.width, plot, yMax, X, Y, bands, edges, grid, years, flags, ends };
}

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;

/** The class that carries a series' colour; "o" is other. */
export const slot = (model: ChartModel, k: number) => (k === model.series.length ? 'o' : `s${k + 1}`);

function colours(theme: ThemeName) {
  const th = THEMES[theme];
  return (model: ChartModel, k: number) => (k === model.series.length ? th.other : th.series[k]);
}

/** How a milestone part shows: extra classes, and attributes (a still card hides what hasn't happened yet). */
export type Reveal = (at: number, part: 'lead' | 'dot' | 'label') => { c: string; a: string };

/** Shared drawing of grid, bands, edges and milestones. `reveal` decides when each milestone part shows. */
function drawChart(model: ChartModel, L: Layout, theme: ThemeName, reveal: Reveal): { grid: string; data: string; flags: string } {
  const th = THEMES[theme];
  const col = colours(theme);
  let grid = '';
  for (const g of L.grid) {
    grid += `<line x1="${L.plot.x}" x2="${L.plot.x + L.plot.w}" y1="${g.y.toFixed(1)}" y2="${g.y.toFixed(1)}" class="gr" stroke="${th.grid}"/>`;
    grid += `<text x="${L.plot.x - 10}" y="${(g.y + 5).toFixed(1)}" font-size="14" text-anchor="end" class="m">${g.label}</text>`;
  }
  const baseY = L.plot.y + L.plot.h + 0.5;
  grid += `<line x1="${L.plot.x}" x2="${L.plot.x + L.plot.w}" y1="${baseY}" y2="${baseY}" class="ax" stroke="${th.faint}"/>`;
  for (const y of L.years) {
    grid += `<line x1="${y.x.toFixed(1)}" x2="${y.x.toFixed(1)}" y1="${L.plot.y + L.plot.h}" y2="${L.plot.y + L.plot.h + 4}" class="ax" stroke="${th.faint}"/>`;
    grid += `<text x="${y.x.toFixed(1)}" y="${L.plot.y + L.plot.h + 22}" font-size="15" text-anchor="middle" class="m">${y.label}</text>`;
  }
  // each band fades towards the baseline, so the stack reads as layers and the top edges carry the colour
  let data = '<defs>';
  for (const b of L.bands) {
    const c = col(model, b.key);
    data += `<linearGradient id="f${b.key}" gradientUnits="userSpaceOnUse" x1="0" y1="${L.plot.y}" x2="0" y2="${L.plot.y + L.plot.h}"><stop offset="0" stop-color="${c}" stop-opacity="${(th.fill * 1.5).toFixed(2)}"/><stop offset="1" stop-color="${c}" stop-opacity="${(th.fill * 0.45).toFixed(2)}"/></linearGradient>`;
  }
  data += '</defs>';
  for (const b of L.bands) data += `<polygon points="${b.points}" class="band ${slot(model, b.key)}" fill="url(#f${b.key})"/>`;
  for (const e of L.edges) {
    data += `<polyline points="${e.points}" class="gap" fill="none" stroke="${th.surface}" stroke-width="4" stroke-linejoin="round"/>`;
    data += `<polyline points="${e.points}" class="edge ${slot(model, e.key)}" fill="none" stroke="${col(model, e.key)}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  let lines = '', dots = '', labels = '';
  for (const f of L.flags) {
    // drawn from the dot up to its label, so it can grow out of the line
    const l = reveal(f.at, 'lead'), d = reveal(f.at, 'dot'), t = reveal(f.at, 'label');
    lines += `<line x1="${f.x.toFixed(1)}" x2="${f.x.toFixed(1)}" y1="${(f.y - 5).toFixed(1)}" y2="${f.ly + 5}" pathLength="1" class="lead${l.c}" stroke="${th.muted}" stroke-opacity="0.7"${l.a}/>`;
    dots += `<circle cx="${f.x.toFixed(1)}" cy="${f.y.toFixed(1)}" r="4.5" class="dot${d.c}" fill="${th.ink}" stroke="${th.surface}" stroke-width="2"${d.a}/>`;
    const tx = f.anchor === 'end' ? f.x - 6 : f.x + 6;
    labels += `<text x="${tx.toFixed(1)}" y="${f.ly}" font-size="16" text-anchor="${f.anchor}" class="i h${t.c}"${t.a}><tspan font-weight="600">${esc(f.when)}</tspan>${f.text ? `<tspan class="m"> ${esc(f.text)}</tspan>` : ''}</text>`;
  }
  return { grid, data, flags: lines + dots + labels };
}

/** The ease the cards arrive with: quick, then settling. */
export const ARRIVE = 'cubic-bezier(0.16,1,0.3,1)';

/**
 * Keyframes that bring something in at loop fraction `a` over `d`: from `from` to `to`, holding `to` to the
 * end of the loop. `mid` is an optional stop halfway (a small overshoot).
 */
export function enterCss(name: string, loop: number, a: number, d: number, from: string, to: string, mid?: string): string {
  const b = Math.min(a + d, 1);
  // nothing before the start when it starts the loop: a repeated 0% leaves a ghost of it in Chrome
  return `@keyframes ${name}{${a > 0.0001 ? `0%,${keyPct(a - 0.0001)}{${from}}` : ''}${keyPct(a)}{${from};animation-timing-function:${ARRIVE}}${mid ? `${keyPct(a + (b - a) * 0.45)}{${mid}}` : ''}${keyPct(b)},100%{${to}}}.${name}{animation:${name} ${loop}s linear infinite}`;
}

/**
 * One count's stretch of the loop, a to b: it rises into place, and just before the next one is due it
 * rises away, so the numbers roll like a counter and two are never on screen together.
 */
export function countCss(name: string, loop: number, a: number, b?: number): string {
  const gap = (b ?? 1) - a;
  const rin = Math.min(0.012, gap * 0.4), rout = Math.min(0.008, gap * 0.3);
  const enter = `${keyPct(a)}{opacity:0;transform:translateY(10px);animation-timing-function:${ARRIVE}}${keyPct(a + rin)}{opacity:1;transform:translateY(0)}`;
  const before = a > 0.0001 ? `0%,${keyPct(a - 0.0001)}{opacity:0}` : '';
  const frames = b === undefined
    ? `${before}${enter}100%{opacity:1;transform:translateY(0)}`
    : `${before}${enter}${keyPct(b - rout)}{opacity:1;transform:translateY(0)}${keyPct(b - 0.0001)}{opacity:0;transform:translateY(-8px)}${keyPct(b)},100%{opacity:0}`;
  return `@keyframes ${name}{${frames}}.${name}{animation:${name} ${loop}s linear infinite}`;
}

/** The finished card dims away in the last half second of the loop, so it starts over without a jump. */
export const fadeCss = (loop: number) => {
  const out = keyPct(1 - 0.45 / loop);
  return `@keyframes fo{0%,${out}{opacity:1}100%{opacity:0}}.fo{animation:fo ${loop}s ease-in infinite}`;
};

function baseCss(theme: ThemeName) {
  const th = THEMES[theme];
  return `text{font-family:${FONT}}.m{fill:${th.muted}}.i{fill:${th.ink}}.h{paint-order:stroke;stroke:${th.surface};stroke-width:5px;stroke-linejoin:round}`;
}

/** A loop fraction as a keyframe offset, the way the cards write them. */
export const keyPct = (x: number) => `${Math.min(100, Math.max(0, x * 100)).toFixed(2)}%`;

/**
 * Which snapshot counts get their own stretch of a card's loop, and when (loop fractions a to b; the last
 * runs to the end). Snapshots minutes apart can start in the same hundredth of a percent; their keyframes
 * then contradict each other and browsers fade the count in from the start of the loop, so two counts show
 * at once. Of snapshots that start at the same written offset only the last is kept.
 */
export function countTicks<T>(rows: T[], start: (row: T) => number): { row: T; a: number; b?: number }[] {
  const kept: { row: T; a: number }[] = [];
  rows.forEach((row, i) => {
    const a = i === 0 ? 0 : start(row);
    if (kept.length && keyPct(kept[kept.length - 1].a) === keyPct(a)) kept.pop();
    kept.push({ row, a });
  });
  return kept.map((k, i) => ({ ...k, b: kept[i + 1]?.a }));
}

const CARD_W = 800;
const CARD_H = 400;
/** A generous width for one character at 16 px in GitHub's fonts, so a name never runs past its room. */
const CHAR = 8.8;
const MAX_GUTTER = 270;
/** Names in the key along the bottom are cut to this, so one long name doesn't push the rest off it. */
export const KEY_CHARS = 20;

/** The name cut to `max` characters with an ellipsis when it is longer. */
export const shorten = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, Math.max(1, max - 1))}…`);

/** How a card looks, from its address. Everything but the theme is optional. */
export interface CardLook {
  theme: ThemeName;
  speed?: CardSpeed;
  hide?: CardPart[];
  clear?: boolean;
  border?: boolean;
}

/** The frame both card styles share: the background (or none), an optional border, and the room taken off. */
export function cardFrame(look: CardLook, w: number, h: number): string {
  const th = THEMES[look.theme];
  if (look.border) return `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="6" fill="${look.clear ? 'none' : th.surface}" stroke="${th.faint}"/>`;
  return look.clear ? '' : `<rect width="${w}" height="${h}" fill="${th.surface}"/>`;
}

export const lookOf = (o: CardOptions): CardLook => ({ theme: o.dark ? 'dark' : 'light', speed: o.speed, hide: o.hide, clear: o.clear, border: o.border });

export const hides = (look: CardLook, part: CardPart) => look.hide?.includes(part) ?? false;

/** Room the header takes when it shows: the title on the left, the count on the right. */
export const HEADER = 64;
/** Room the key and the credit take at the bottom. */
export const FOOTER = 36;

/**
 * The README card: one SVG with no scripts or outside files, so GitHub's image proxy can serve it.
 * CSS animation draws the history left to right and holds it (8.5 s of a 12 s loop at normal speed).
 * `at` (0..1) freezes one moment instead, for a still image; speed "still" is the finished card.
 */
export function cardSvg(model: ChartModel, opts: CardLook & { at?: number }): string {
  const th = THEMES[opts.theme];
  const { loop: LOOP, draw: DRAW } = loopOf(opts.speed);
  const noHeader = hides(opts, 'title') && hides(opts, 'count');
  const noFlags = hides(opts, 'milestones');
  const lift = (noHeader ? HEADER : 0) + (noFlags ? 50 : 0);
  const H = CARD_H - lift - (hides(opts, 'legend') ? FOOTER : 0);
  const shown = noFlags ? { ...model, moments: [] } : model;
  // the names at the right end get the room the longest needs, up to a point; longer names are cut short
  const names = [...model.series.map((k) => wording(model).part(k)), 'other'];
  const gutter = hides(opts, 'labels') ? 28 : Math.min(MAX_GUTTER, Math.max(188, Math.max(...names.map((n) => n.length)) * CHAR + 30));
  const L = layout(shown, { width: CARD_W, top: 92 - lift, height: 158, gutter });
  const at = opts.at ?? (opts.speed === 'still' ? 1 : undefined);
  const frozen = at !== undefined;
  const nowT = frozen ? model.t0 + (at as number) * (model.t1 - model.t0) : model.t1;
  const D = DRAW / LOOP;
  // the playhead moves fast through the early years and slows as it reaches today: x = ease(time)
  const ease = (u: number) => 0.45 * u + 0.55 * (1 - (1 - u) ** 3);
  const unease = (x: number) => {
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (ease(m) < x) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const frac = (t: number) => unease(Math.min(1, Math.max(0, (t - model.t0) / (model.t1 - model.t0)))) * D;
  let css = baseCss(opts.theme);
  let n = 0;
  // shown for only part of the loop; with motion turned off these must stay hidden
  const passing: string[] = ['ph', 'pu'];
  const pct = keyPct;
  // a still card: is loop fraction a (to b) showing at the frozen moment?
  const now = frozen ? frac(nowT) : 0;
  const stillShows = (a: number, b?: number) => now >= a - 1e-9 && now < (b ?? 2);
  const reveal: Reveal = (t, part) => {
    const a = frac(t);
    if (frozen) return { c: '', a: stillShows(a) ? '' : ' opacity="0"' };
    const name = `w${n++}`;
    if (part === 'dot') css += enterCss(name, LOOP, a, 0.03, 'opacity:0;transform:scale(0)', 'opacity:1;transform:scale(1)', 'opacity:1;transform:scale(1.5)') + `.${name}{transform-box:fill-box;transform-origin:center}`;
    else if (part === 'lead') css += enterCss(name, LOOP, a, 0.035, 'stroke-dasharray:1;stroke-dashoffset:1', 'stroke-dasharray:1;stroke-dashoffset:0');
    else css += enterCss(name, LOOP, a + 0.012, 0.035, 'opacity:0;transform:translateY(6px)', 'opacity:1;transform:translateY(0)');
    return { c: ` ${name}`, a: '' };
  };
  const drawn = drawChart(shown, L, opts.theme, reveal);

  // the top of the stack, as drawn, to put the playhead's dot on
  const xs = model.rows.map((r) => L.X(r.at));
  const ridge = smoothRun(xs, model.rows.map((r) => L.Y(r.files)));
  const ridgeAt = (x: number) => {
    let k = 0;
    while (k < ridge.length - 1 && ridge[k + 1][0] < x) k++;
    const [x0, y0] = ridge[k], [x1, y1] = ridge[Math.min(k + 1, ridge.length - 1)];
    return x1 === x0 ? y1 : y0 + ((y1 - y0) * (Math.min(Math.max(x, x0), x1) - x0)) / (x1 - x0);
  };
  const endX = L.plot.x + L.plot.w, endY = L.Y(model.rows[model.rows.length - 1].files);

  let data = drawn.data;
  const top = L.plot.y - 4, coverH = L.plot.h + 5, coverW = L.plot.w + 4;
  if (frozen) {
    const x = L.X(nowT);
    if ((at as number) < 1) {
      data += `<rect x="${x.toFixed(1)}" y="${top}" width="${(endX - x + 4).toFixed(1)}" height="${coverH}" fill="${th.surface}"/>`;
      data += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${L.plot.y - 2}" y2="${L.plot.y + L.plot.h}" stroke="${th.ink}" stroke-width="1.5"/>`;
    }
  } else {
    // the cover slides off the chart along the eased path; the dot rides the top of the stack with it
    const STEPS = 48;
    let cv = '', hy = '';
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS, x = ease(u);
      cv += `${pct(u * D)}{transform:translateX(${(x * coverW).toFixed(1)}px)}`;
      hy += `${pct(u * D)}{transform:translateY(${ridgeAt(L.plot.x + x * L.plot.w).toFixed(1)}px)}`;
    }
    css += `@keyframes cv{${cv}100%{transform:translateX(${coverW}px)}}.cv{animation:cv ${LOOP}s linear infinite}`;
    css += `@keyframes hy{${hy}100%{transform:translateY(${endY.toFixed(1)}px)}}.hy{animation:hy ${LOOP}s linear infinite}`;
    css += `@keyframes ph{0%,${pct(D - 0.004)}{opacity:1}${pct(D)},100%{opacity:0}}.ph{animation:ph ${LOOP}s linear infinite}`;
    // when the playhead reaches today it lands: a ring goes out from the last point, which stays marked
    css += `@keyframes pu{0%,${pct(D - 0.0001)}{opacity:0;transform:scale(1)}${pct(D)}{opacity:0.6;transform:scale(1);animation-timing-function:${ARRIVE}}${pct(Math.min(D + 0.09, 0.97))},100%{opacity:0;transform:scale(4)}}.pu{animation:pu ${LOOP}s linear infinite;transform-box:fill-box;transform-origin:center}`;
    data += `<g class="cv"><rect x="${L.plot.x}" y="${top}" width="${coverW}" height="${coverH}" fill="${th.surface}"/><g class="ph"><line x1="${L.plot.x}" x2="${L.plot.x}" y1="${L.plot.y - 2}" y2="${L.plot.y + L.plot.h}" stroke="${th.ink}" stroke-width="1.5" stroke-opacity="0.5"/><g class="hy"><circle cx="${L.plot.x}" cy="0" r="10" fill="${th.ink}" fill-opacity="0.12"/><circle cx="${L.plot.x}" cy="0" r="4.5" fill="${th.ink}" stroke="${th.surface}" stroke-width="2"/></g></g></g>`;
    data += `<circle cx="${endX.toFixed(1)}" cy="${endY.toFixed(1)}" r="5" fill="none" stroke="${th.ink}" stroke-width="1.5" class="pu" opacity="0"/>`;
  }
  // the last point stays marked once the playhead has landed there
  const rest = frozen ? (stillShows(D) ? '' : ' opacity="0"') : (() => {
    const name = `w${n++}`;
    css += enterCss(name, LOOP, D, 0.025, 'opacity:0;transform:scale(0)', 'opacity:1;transform:scale(1)') + `.${name}{transform-box:fill-box;transform-origin:center}`;
    return ` class="${name}"`;
  })();
  data += `<circle cx="${endX.toFixed(1)}" cy="${endY.toFixed(1)}" r="4" fill="${th.ink}" stroke="${th.surface}" stroke-width="2"${rest}/>`;
  // milestones go above the cover, so it never hides a dot sitting right at the playhead
  data += drawn.flags;

  const words = wording(model);
  let head = '';
  if (!hides(opts, 'title')) {
    head += cardTitle(model);
    head += `<text x="28" y="76" font-size="17" class="m">${words.over}, ${monthYear(model.t0)} to ${monthYear(model.t1)}</text>`;
  }
  let counts = '';
  if (!hides(opts, 'count')) {
    for (const { row: r, a, b } of countTicks(model.rows, (r) => frac(r.at))) {
      let attr: string;
      if (frozen) attr = stillShows(a, b) ? '' : ' opacity="0"';
      else {
        const name = `w${n++}`;
        if (b !== undefined) passing.push(name);
        css += countCss(name, LOOP, a, b);
        attr = ` class="${name}"`;
      }
      counts += `<g${attr}><text x="${CARD_W - 28}" y="48" font-size="28" font-weight="600" class="i" text-anchor="end">${fmt(r.files)}</text><text x="${CARD_W - 28}" y="76" font-size="17" class="m" text-anchor="end">${words.unit} ${words.when} ${monthYear(r.at)}</text></g>`;
    }
  }

  let ends = '';
  if (!hides(opts, 'labels')) {
    // the names arrive one after another, top to bottom, once the line is drawn
    [...L.ends].sort((p, q) => p.y - q.y).forEach((e, i) => {
      let attr = '', cls = 'i';
      if (frozen) attr = stillShows(D - 0.001) ? '' : ' opacity="0"';
      else {
        const name = `w${n++}`;
        css += enterCss(name, LOOP, D + 0.01 + i * 0.012, 0.04, 'opacity:0;transform:translateX(-8px)', 'opacity:1;transform:translateX(0)');
        cls += ` ${name}`;
      }
      ends += `<text x="${endX + 12}" y="${(e.y + 5).toFixed(1)}" font-size="16" class="${cls}"${attr}>${esc(shorten(e.label, Math.floor((gutter - 30) / CHAR)))}<title>${esc(e.label)}</title><tspan class="m" x="${endX + 12}" dy="18">${fmt(e.value)}</tspan></text>`;
    });
  }

  const col = colours(opts.theme);
  let legend = '';
  if (!hides(opts, 'legend')) {
    let lx = 28;
    for (let k = 0; k <= model.series.length; k++) {
      if (model.rows.every((r) => r.v[k] === 0)) continue;
      const label = k === model.series.length ? 'other' : shorten(words.part(model.series[k]), KEY_CHARS);
      const w = 18 + label.length * 8 + 18;
      if (lx + w > CARD_W - 130) break;
      legend += `<rect x="${lx}" y="${H - 41}" width="12" height="12" rx="3" fill="${col(model, k)}"/><text x="${lx + 18}" y="${H - 30}" font-size="15" class="m">${esc(label)}</text>`;
      lx += w;
    }
    legend += `<text x="${CARD_W - 28}" y="${H - 30}" font-size="15" class="m" text-anchor="end">repo-replay</text>`;
  }

  if (!frozen) {
    css += fadeCss(LOOP);
    css += `@media (prefers-reduced-motion:reduce){*{animation:none!important}.cv{transform:translateX(${coverW}px)}${passing.map((c) => `.${c}`).join(',')}{opacity:0}}`;
  }
  const moving = (s: string) => (frozen ? s : `<g class="fo">${s}</g>`);
  const label = model.person
    ? `${model.name}: commits on GitHub from ${monthYear(model.t0)} to ${monthYear(model.t1)}`
    : `${model.owner}/${model.name}: files in the project from ${monthYear(model.t0)} to ${monthYear(model.t1)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${H}" viewBox="0 0 ${CARD_W} ${H}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${css}</style>${cardFrame(opts, CARD_W, H)}${drawn.grid}${moving(data + counts + ends)}${head}${legend}</svg>`;
}

/** The card for a repo nobody has replayed yet: same frame, one line saying how to make it. */
export function placeholderSvg(owner: string, name: string, look: CardLook, site: string, person = false): string {
  const th = THEMES[look.theme];
  const who = person ? name : `${owner}/${name}`;
  const label = `${who} on repo-replay`;
  const H = CARD_H - (hides(look, 'legend') ? FOOTER : 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${H}" viewBox="0 0 ${CARD_W} ${H}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${baseCss(look.theme)}</style>${cardFrame(look, CARD_W, H)}`
    + (hides(look, 'title') ? '' : cardTitle({ owner, name, person }))
    + `<line x1="66" x2="${CARD_W - 28}" y1="${H - 71.5}" y2="${H - 71.5}" stroke="${th.faint}"/>`
    + `<text x="${CARD_W / 2}" y="${H / 2 - 6}" font-size="20" text-anchor="middle" class="i">${person ? 'No replay of this profile yet.' : 'No replay of this project yet.'}</text>`
    + `<text x="${CARD_W / 2}" y="${H / 2 + 26}" font-size="17" text-anchor="middle" class="m">Open ${esc(site)}/${esc(who)} once to make it.</text>`
    + (hides(look, 'legend') ? '' : `<text x="${CARD_W - 28}" y="${H - 30}" font-size="15" class="m" text-anchor="end">repo-replay</text>`)
    + '</svg>';
}
