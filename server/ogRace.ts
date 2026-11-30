import { fmt, niceMax, THEMES } from '../shared/chart';
import { valuesAt, type Race } from '../shared/race';
import { brand, OG_H, OG_W } from './og';
import { loadGlyphs, Raster, rgb } from './raster';

// The picture for a shared race link: both repos' files over the years on one chart, in the replay's
// share-picture style, so a chat shows who is ahead before anyone taps.

const S = OG_W / 800;
const th = THEMES.light;
const C = { surface: rgb(th.surface), ink: rgb(th.ink), muted: rgb(th.muted), faint: rgb(th.faint), grid: rgb(th.grid), a: rgb(th.series[0]), b: rgb(th.series[1]) };
const STEPS = 260;
const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${+(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : String(Math.round(n)));
const ascii = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 3)}...`);

export async function ogRacePng(r: Race): Promise<Uint8Array> {
  const g = new Raster(OG_W, OG_H, C.surface, await loadGlyphs());
  const left = 66 * S, right = (800 - 180) * S, top = 112 * S, base = 352 * S;
  const span = Math.max(r.x1 - r.x0, 1);
  const X = (x: number) => left + ((x - r.x0) / span) * (right - left);
  let peak = 1;
  for (let i = 0; i <= STEPS; i++) peak = Math.max(peak, ...valuesAt(r, r.x0 + (span * i) / STEPS));
  const yMax = niceMax(peak * 1.1);
  const Y = (v: number) => base - (v / yMax) * (base - top);

  // the pair, each name in its line's colour, and what is shown
  const la = ascii(r.a.label, 22), lb = ascii(r.b.label, 22);
  let x = 28 * S;
  x += g.text(la, x, 48 * S, 'b42', C.a);
  x += g.text('  vs  ', x, 48 * S, 'r26', C.muted);
  g.text(lb, x, 48 * S, 'b42', C.b);
  const y0 = new Date(r.x0 * 1000).getUTCFullYear(), y1 = new Date(r.x1 * 1000).getUTCFullYear();
  g.text(`Files in each project, ${y0} to ${y1}`, 28 * S, 78 * S, 'r26', C.muted);

  const step = niceMax(yMax / 3);
  for (let v = step; v < yMax; v += step) {
    g.rect(left, Y(v) - 0.75, right, Y(v) + 0.75, C.grid);
    g.text(short(v), left - 10 * S, Y(v) + 5 * S, 'r22', C.muted, 'end');
  }
  g.rect(left, base, right, base + 1.5, C.faint);
  const years = y1 - y0;
  const every = [1, 2, 5, 10, 20].find((e) => (years / e) * 70 <= right - left) ?? 20;
  for (let y = y0 + 1; y <= y1; y++) {
    if ((y - y0 - 1) % every) continue;
    const tx = X(Date.UTC(y, 0, 1) / 1000);
    g.rect(tx - 0.75, base, tx + 0.75, base + 6, C.faint);
    g.text(String(y), tx, base + 22 * S, 'r22', C.muted, 'middle');
  }

  // each line from where its work starts: a soft area, then the line over it
  const lines = [r.a, r.b].map((line, k) => {
    const from = Math.max(r.x0, line.start);
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i <= STEPS; i++) {
      const at = from + ((r.x1 - from) * i) / STEPS;
      xs.push(X(at));
      ys.push(Y(valuesAt(r, at)[k]));
    }
    return { xs, ys, c: k ? C.b : C.a };
  });
  // the bigger area first; the smaller one is painted over a clean background, so the colours never mix
  const order = [...lines].sort((p, q) => Math.min(...p.ys) - Math.min(...q.ys));
  for (const l of order) {
    g.band(l.xs, l.ys, l.xs.map(() => base), C.surface, 1);
    g.band(l.xs, l.ys, l.xs.map(() => base), l.c, th.fill * 0.6);
  }
  for (const l of lines) {
    const pts = l.xs.map((px, i): [number, number] => [px, l.ys[i]]);
    g.polyline(pts, 5 * S, C.surface);
    g.polyline(pts, 2.5 * S, l.c);
  }

  // where each ends: a dot, then its name and number beside the chart, kept apart
  const ends = [0, 1].map((k) => {
    const v = valuesAt(r, r.x1)[k];
    return { k, v, y: Y(v), c: k ? C.b : C.a, name: ascii(k ? r.b.label : r.a.label, 16) };
  }).sort((p, q) => p.y - q.y);
  if (ends[1].y - ends[0].y < 52) {
    const mid = (ends[0].y + ends[1].y) / 2;
    ends[0].y = mid - 26; ends[1].y = mid + 26;
  }
  for (const e of ends) {
    const dotY = Y(e.v);
    g.disc(right, dotY, 7, C.surface);
    g.disc(right, dotY, 5, e.c);
    const ly = Math.min(Math.max(e.y, top + 10), base - 24);
    g.roundRect(right + 14, ly - 18, 6, 44, 3, e.c);
    g.text(e.name, right + 28, ly, 'r24', C.ink);
    g.text(`${fmt(e.v)} files`, right + 28, ly + 26, 'r22', C.muted);
  }
  brand(g);
  return g.png();
}

