import { ARRIVE, cardFrame, KEY_CHARS, shorten, cardTitle, countCss, countTicks, enterCss, fadeCss, fmt, FOOTER, HEADER, hides, keyPct as pct, monthYear, THEMES, wording, type CardLook, type ChartModel, type LightSnapshot } from './chart';
import { loopOf } from './cardOptions';

// The README card in its graph style: the repo in the middle, each top-level folder a dot joined to it,
// and the folders inside the biggest ones around them, like a note graph. Dots grow with their folder's
// files as the loop plays. Like the chart card it is one SVG with CSS animation and nothing else, and it
// is laid out without a simulation (angles by size) so the server can draw it in a millisecond or two.

const W = 800;
const H = 400;
const KEYS = 24;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MAX_TOP = 36;
const MAX_INNER = 90;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const radius = (files: number) => Math.min(34, 2.5 + Math.pow(Math.max(files, 0), 0.33) * 1.6);

/** Files per folder two levels down ("packages/svelte"), from the newest snapshot's file list. */
export function innerFolders(paths: string[], entries: [number | string, number, number][]): [string, number][] {
  const m = new Map<string, number>();
  for (const [p, , files] of entries) {
    const path = typeof p === 'number' ? paths[p] : p;
    const parts = path.split('/');
    if (parts.length < 3) continue;
    const key = `${parts[0]}/${parts[1]}`;
    m.set(key, (m.get(key) ?? 0) + files);
  }
  return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

export function graphCardSvg(model: ChartModel, snapshots: LightSnapshot[], inner: [string, number][], opts: CardLook): string {
  const th = THEMES[opts.theme];
  const still = opts.speed === 'still';
  const { loop: LOOP, draw: DRAW } = loopOf(opts.speed);
  const words = wording(model);
  const span = Math.max(model.t1 - model.t0, 1);
  const frac = (t: number) => ((t - model.t0) / span) * (DRAW / LOOP);
  const colour = (top: string) => {
    const k = model.series.indexOf(top);
    return k >= 0 ? th.series[k] : th.other;
  };
  let css = `text{font-family:${FONT}}.m{fill:${th.muted}}.i{fill:${th.ink}}.h{paint-order:stroke;stroke:${th.surface};stroke-width:4px;stroke-linejoin:round}.g{transform-box:fill-box;transform-origin:center}`;
  // the animation goes in `anim`; `rest` is how everything looks once it has played
  let anim = '';
  let n = 0;
  const passing: string[] = [];
  let rest = '';

  // every top-level folder that ever held files, with when it appeared and how big it got
  const tops = new Map<string, { first: number; max: number; last: number; series: number[] }>();
  snapshots.forEach((s, i) => {
    for (const [k, v] of s.counts) {
      if (k === '(files)' || v <= 0) continue;
      let e = tops.get(k);
      if (!e) tops.set(k, (e = { first: s.at, max: 0, last: 0, series: new Array(snapshots.length).fill(0) }));
      e.max = Math.max(e.max, v);
      e.series[i] = v;
    }
  });
  const finalOf = (k: string) => snapshots.at(-1)?.counts.get(k) ?? 0;
  const list = [...tops].map(([name, e]) => ({ name, ...e, last: finalOf(name) }))
    .sort((a, b) => b.max - a.max || (a.name < b.name ? -1 : 1)).slice(0, MAX_TOP);
  // around the ring big, small, big, small, so the small ones sit between the big ones instead of in a clump;
  // each gets an even share of the ring plus a share by size
  const total = list.reduce((s, f) => s + Math.sqrt(f.max), 0) || 1;
  const order: typeof list = [];
  for (let i = 0, j = list.length - 1; i <= j; i++, j--) {
    order.push(list[i]);
    if (j !== i) order.push(list[j]);
  }
  const cx = W / 2, cy = 222, rx = 240, ry = 82;
  let angle = -Math.PI / 2;
  const at = new Map<string, { x: number; y: number; a: number }>();
  for (const f of order) {
    const share = ((Math.sqrt(f.max) / total) * 0.6 + (1 / list.length) * 0.4) * Math.PI * 2;
    const a = angle + share / 2;
    angle += share;
    // big dots at the top or bottom of the ring are nudged in, clear of the title and the key
    const r = radius(f.max);
    at.set(f.name, { x: cx + Math.cos(a) * rx, y: Math.min(H - 66 - r, Math.max(96 + r, cy + Math.sin(a) * ry)), a });
  }

  // grows through the snapshots: a few keyframes of scale for each dot
  const sample = Array.from({ length: KEYS + 1 }, (_, i) => model.t0 + (span * i) / KEYS);
  // the frames before something starts; left out when it starts the loop, since a repeated 0% leaves a ghost in Chrome
  const before = (a: number, style: string) => (a > 0.0001 ? `0%,${pct(a - 0.0001)}{${style}}` : '');
  const valueAt = (series: number[], t: number) => {
    let v = 0;
    snapshots.forEach((s, i) => { if (s.at <= t) v = series[i]; });
    return v;
  };
  const grow = (series: number[], max: number, first: number) => {
    const name = `d${n++}`;
    const R = radius(max);
    // it arrives a little bigger than it is and settles, then grows with its folder
    const a = frac(first), v1 = valueAt(series, first);
    let frames = `${before(a, 'transform:scale(0);opacity:0')}${pct(a)}{transform:scale(0);opacity:1;animation-timing-function:${ARRIVE}}`;
    frames += `${pct(a + 0.018)}{transform:scale(${((radius(v1) / R) * 1.3).toFixed(3)});opacity:1}`;
    for (const t of sample) {
      if (frac(t) <= a + 0.03) continue;
      const v = valueAt(series, t);
      frames += `${pct(frac(t))}{transform:scale(${(radius(v) / R).toFixed(3)});opacity:${v > 0 ? 1 : 0}}`;
    }
    const end = `transform:scale(${(radius(series.at(-1) ?? 0) / R).toFixed(3)});opacity:${(series.at(-1) ?? 0) > 0 ? 1 : 0}`;
    anim += `@keyframes ${name}{${frames}100%{${end}}}.${name}{animation:${name} ${LOOP}s linear infinite}`;
    rest += `.${name}{${end}}`;
    return name;
  };
  // shown while the folder holds files: it can empty out and come back
  const present = (series: number[], first: number) => {
    const name = `p${n++}`;
    let frames = before(frac(first), 'opacity:0');
    snapshots.forEach((s, i) => { if (s.at >= first) frames += `${pct(frac(s.at))}{opacity:${series[i] > 0 ? 1 : 0}}`; });
    const end = (series.at(-1) ?? 0) > 0 ? 1 : 0;
    anim += `@keyframes ${name}{${frames}100%{opacity:${end}}}.${name}{animation:${name} ${LOOP}s step-end infinite}`;
    rest += `.${name}{opacity:${end}}`;
    return name;
  };
  const appear = (first: number) => {
    const name = `a${n++}`;
    anim += `@keyframes ${name}{${before(frac(first), 'opacity:0')}${pct(frac(first) + 0.02)},100%{opacity:1}}.${name}{animation:${name} ${LOOP}s linear infinite}`;
    return name;
  };
  // a link draws itself out from where it starts
  const reach = (first: number) => {
    const name = `e${n++}`;
    anim += enterCss(name, LOOP, frac(first), 0.03, 'stroke-dasharray:1;stroke-dashoffset:1', 'stroke-dasharray:1;stroke-dashoffset:0');
    return name;
  };
  // a ring goes out from a dot as it arrives; it is hidden unless the animation shows it
  const ripple = (x: number, y: number, r: number, colour: string, first: number) => {
    const name = `r${n++}`;
    const a = frac(first);
    anim += `@keyframes ${name}{${before(a, 'opacity:0;transform:scale(1)')}${pct(a)}{opacity:0.7;transform:scale(1);animation-timing-function:${ARRIVE}}${pct(Math.min(a + 0.07, 0.99))},100%{opacity:0;transform:scale(2.6)}}.${name}{animation:${name} ${LOOP}s linear infinite;transform-box:fill-box;transform-origin:center}`;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="${colour}" stroke-width="2" opacity="0" class="${name}"/>`;
  };
  // names rise into place under their dots
  const rise = (first: number) => {
    const name = `l${n++}`;
    anim += enterCss(name, LOOP, frac(first) + 0.02, 0.04, 'opacity:0;transform:translateY(5px)', 'opacity:1;transform:translateY(0)');
    return name;
  };

  let edges = '', dots = '', labels = '';
  const innerByTop = new Map<string, [string, number][]>();
  for (const [path, files] of inner.slice(0, MAX_INNER)) {
    const top = path.split('/')[0];
    if (!at.has(top)) continue;
    let l = innerByTop.get(top);
    if (!l) innerByTop.set(top, (l = []));
    l.push([path, files]);
  }
  for (const f of list) {
    const p = at.get(f.name)!;
    const show = present(f.series, f.first);
    edges += `<g class="${show}"><line x1="${cx}" y1="${cy}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="${th.faint}" pathLength="1" class="${reach(f.first)}"/></g>`;
    // the folders inside fan out beyond their parent, away from the middle
    const kids = innerByTop.get(f.name) ?? [];
    kids.forEach(([path, files], j) => {
      const spread = Math.min(1.4, 0.24 * kids.length);
      const a = p.a + (kids.length > 1 ? (j / (kids.length - 1) - 0.5) * spread : 0);
      const d = 30 + radius(f.max) + (j % 2) * 14;
      const kx = p.x + Math.cos(a) * d * 1.5, ky = Math.min(H - 66, Math.max(98, p.y + Math.sin(a) * d * 0.7));
      const kidAt = f.first + (model.t1 - f.first) * (0.15 + 0.04 * j);
      const kidShow = f.last > 0 ? appear(kidAt) : present(f.series, f.first);
      edges += `<g class="${kidShow}"><line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${kx.toFixed(1)}" y2="${ky.toFixed(1)}" stroke="${th.faint}" pathLength="1" class="${reach(f.last > 0 ? kidAt : f.first)}"/></g>`;
      dots += `<circle cx="${kx.toFixed(1)}" cy="${ky.toFixed(1)}" r="${(radius(files) * 0.8).toFixed(1)}" fill="${colour(f.name)}" class="${kidShow}"><title>${esc(words.part(path))}: ${fmt(files)} ${words.unit}</title></circle>`;
    });
    dots += ripple(p.x, p.y, radius(valueAt(f.series, f.first)) + 3, colour(f.name), f.first);
    dots += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${radius(f.max).toFixed(1)}" fill="${colour(f.name)}" class="g ${grow(f.series, f.max, f.first)}"><title>${esc(words.part(f.name))}: ${fmt(f.last)} ${words.unit}</title></circle>`;
  }
  // names for the biggest folders, under their dots, skipping any that would sit on another
  const taken: number[][] = [];
  for (const f of hides(opts, 'labels') ? [] : [...list].sort((a, b) => b.last - a.last).slice(0, 10)) {
    if (f.last <= 0) continue;
    const p = at.get(f.name)!;
    const name = shorten(words.part(f.name), 34);
    // folders fan out away from the middle; under a dot in the lower half they'd cover its name, so it goes on top
    const above = p.y > cy && (innerByTop.get(f.name)?.length ?? 0) > 0;
    const w = name.length * 8.2, y = above ? p.y - radius(f.max) - 9 : p.y + radius(f.max) + 17;
    // a name near the side moves in so it stays on the card
    const x = Math.min(W - 28 - w / 2, Math.max(28 + w / 2, p.x));
    const box = [x - w / 2, y - 13, x + w / 2, y + 4];
    if (taken.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) continue;
    taken.push(box);
    labels += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="14" font-weight="600" text-anchor="middle" class="i h ${rise(f.first)}">${esc(name)}</text>`;
  }
  // a faint orbit under the ring of folders gives the layout its shape before they arrive
  const orbit = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="${th.faint}" stroke-opacity="0.6" stroke-dasharray="2 6"/>`;
  const root = `<circle cx="${cx}" cy="${cy}" r="14" fill="${th.ink}" fill-opacity="0.1"/><circle cx="${cx}" cy="${cy}" r="8" fill="${th.ink}" stroke="${th.surface}" stroke-width="2"/><text x="${cx}" y="${cy + 26}" font-size="15" font-weight="700" text-anchor="middle" class="i h">${esc(model.name)}</text>`;

  // the count and date in the corner, changing with each snapshot, as on the chart card
  let head = '';
  if (!hides(opts, 'title')) {
    head += cardTitle(model);
    head += `<text x="28" y="76" font-size="17" class="m">${words.graph}, ${monthYear(model.t0)} to ${monthYear(model.t1)}</text>`;
  }
  let counts = '';
  for (const { row: r, a, b } of hides(opts, 'count') ? [] : countTicks(model.rows, (r) => frac(r.at))) {
    const name = `t${n++}`;
    if (b !== undefined) passing.push(name);
    anim += countCss(name, LOOP, a, b);
    counts += `<g class="${name}"><text x="${W - 28}" y="48" font-size="28" font-weight="600" class="i" text-anchor="end">${fmt(r.files)}</text><text x="${W - 28}" y="76" font-size="17" class="m" text-anchor="end">${words.unit} ${words.when} ${monthYear(r.at)}</text></g>`;
  }

  // the whole graph is drawn for a 400 tall card; without the header it moves up, without the key the card ends sooner
  const lift = hides(opts, 'title') && hides(opts, 'count') ? HEADER : 0;
  const h = H - lift - (hides(opts, 'legend') ? FOOTER : 0);
  let legend = '';
  if (!hides(opts, 'legend')) {
    let lx = 28;
    for (let k = 0; k < model.series.length; k++) {
      const label = shorten(words.part(model.series[k]), KEY_CHARS);
      const w = 18 + label.length * 8 + 18;
      if (lx + w > W - 130) break;
      legend += `<circle cx="${lx + 6}" cy="${h - 35}" r="6" fill="${th.series[k]}"/><text x="${lx + 18}" y="${h - 30}" font-size="15" class="m">${esc(label)}</text>`;
      lx += w;
    }
    legend += `<text x="${W - 28}" y="${h - 30}" font-size="15" class="m" text-anchor="end">repo-replay</text>`;
  }

  const hidden = passing.length ? `${passing.map((c) => `.${c}`).join(',')}{opacity:0}` : '';
  // a still card is the finished graph and the latest count; so is a moving one with motion turned off
  css += still ? rest + hidden : `${anim}${fadeCss(LOOP)}@media (prefers-reduced-motion:reduce){*{animation:none!important}${rest}${hidden}}`;
  const label = model.person
    ? `${model.name}: their repos as a graph, ${monthYear(model.t0)} to ${monthYear(model.t1)}`
    : `${model.owner}/${model.name}: its folders as a graph, ${monthYear(model.t0)} to ${monthYear(model.t1)}`;
  const chart = `${orbit}<g stroke-width="1">${edges}</g>${dots}${root}${labels}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${css}</style>${cardFrame(opts, W, h)}<g${still ? '' : ' class="fo"'}>${lift ? `<g transform="translate(0 -${lift})">${chart}</g>` : chart}${counts}</g>${head}${legend}</svg>`;
}
