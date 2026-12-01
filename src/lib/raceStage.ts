import { niceMax, THEMES, type ThemeName } from '../../shared/chart';
import { valuesAt, type Race, type RaceEvent } from '../../shared/race';

// The race's picture: both repos drawn left to right up to the playhead, a soft area under each, their
// names and numbers riding the tips, and a flag wherever the lead changed hands. Like the replay's stage,
// it keeps the scale between frames so it can grow smoothly.

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
interface Box { x: number; y: number; w: number; h: number }

const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const YEAR = 365.25 * 86400;
const STEPS = 220;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

export class RaceStage {
  pointer: { x: number; y: number } | null = null;
  private yMax = 0;

  constructor(readonly race: Race, readonly events: RaceEvent[], readonly value: (n: number) => string, readonly short: (n: number) => string) {}

  /** Axis position as words: a date, or how old both repos are. */
  when(x: number): string {
    if (this.race.align === 'date') {
      const d = new Date(x * 1000);
      return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    }
    const years = x / YEAR;
    if (years < 1) {
      const m = Math.floor(years * 12);
      return m <= 0 ? 'First month' : `${m} ${m === 1 ? 'month' : 'months'} in`;
    }
    const y = Math.floor(years * 10) / 10;
    return `${y % 1 ? y.toFixed(1) : y} ${y === 1 ? 'year' : 'years'} in`;
  }

  draw(ctx: Ctx, box: Box, x: number, opts: { theme: ThemeName; ending?: boolean }) {
    const th = THEMES[opts.theme];
    const r = this.race;
    const colours = [th.series[0], th.series[1]];
    const x0 = box.x, x1 = box.x + box.w - Math.min(150, box.w * 0.3);
    const yTop = box.y + 34, yBase = box.y + box.h - 28;
    const span = Math.max(r.x1 - r.x0, 1);
    const X = (a: number) => x0 + ((a - r.x0) / span) * (x1 - x0);
    const now = clamp(x, r.x0, r.x1);

    // the scale grows with whichever repo is ahead so far
    let peak = 1;
    for (let i = 0; i <= 40; i++) peak = Math.max(peak, ...valuesAt(r, r.x0 + ((now - r.x0) * i) / 40));
    const want = niceMax(peak * 1.12);
    this.yMax = this.yMax ? this.yMax + (want - this.yMax) * 0.1 : want;
    const Y = (v: number) => yBase - (v / this.yMax) * (yBase - yTop);

    ctx.save();
    ctx.beginPath(); ctx.rect(box.x, box.y, box.w, box.h); ctx.clip();
    ctx.textBaseline = 'alphabetic';

    // grid and axis
    const step = niceMax(this.yMax / 3);
    ctx.lineWidth = 1;
    for (let g = step; g < this.yMax; g += step) {
      const y = Math.round(Y(g)) + 0.5;
      ctx.strokeStyle = th.grid; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
      this.text(ctx, this.short(g), x0 + 2, y - 5, 11, 500, th.muted);
    }
    ctx.strokeStyle = th.faint; ctx.beginPath(); ctx.moveTo(x0, yBase + 0.5); ctx.lineTo(x1, yBase + 0.5); ctx.stroke();
    // where the date rides along the axis, so no year is drawn under it
    const pill = opts.ending ? null : (() => {
      const dw = this.measure(ctx, this.when(now), 11.5, 700) + 14;
      const dx = clamp(X(now) - dw / 2, x0, x1 - dw);
      return [dx - 4, dx + dw + 4];
    })();
    for (const [at, label] of this.ticks(x1 - x0)) {
      const tx = X(at);
      ctx.strokeStyle = th.faint; ctx.beginPath(); ctx.moveTo(tx + 0.5, yBase); ctx.lineTo(tx + 0.5, yBase + 4); ctx.stroke();
      // a year too near either end would be cut in half; its tick is enough
      const half = this.measure(ctx, label, 11, 500) / 2;
      if (tx - half >= box.x && tx + half <= box.x + box.w && !(pill && tx + half > pill[0] && tx - half < pill[1])) this.text(ctx, label, tx, yBase + 18, 11, 500, th.muted, 'center');
    }

    // each repo: an area that fades to the baseline, then its line on top
    // each line starts at its own first commit (by date, the younger one starts part way along)
    const lines = [0, 1].map((k) => {
      const line = k ? r.b : r.a;
      const from = r.align === 'date' ? Math.max(r.x0, line.start) : r.x0;
      const pts: [number, number][] = [];
      if (from > now) return pts;
      for (let i = 0; i <= STEPS; i++) {
        const a = from + ((now - from) * i) / STEPS;
        pts.push([X(a), Y(valuesAt(r, a)[k])]);
      }
      return pts;
    });
    lines.forEach((pts, k) => {
      if (!pts.length) return;
      const g = ctx.createLinearGradient(0, yTop, 0, yBase);
      g.addColorStop(0, rgba(colours[k], th.fill * 0.9));
      g.addColorStop(1, rgba(colours[k], 0));
      ctx.beginPath();
      ctx.moveTo(pts[0][0], yBase);
      for (const [px, py] of pts) ctx.lineTo(px, py);
      ctx.lineTo(pts[pts.length - 1][0], yBase);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();
    });
    ctx.lineJoin = 'round';
    lines.forEach((pts, k) => {
      if (!pts.length) return;
      for (const [w, c] of [[5, th.surface], [2.5, colours[k]]] as const) {
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke();
      }
    });

    // flags for what has happened so far, in two rows so neighbours don't collide
    let row = 0;
    for (const e of this.events) {
      if (e.x > now) continue;
      const fx = X(e.x), ly = box.y + 12 + (row++ % 2) * 15;
      ctx.strokeStyle = th.muted; ctx.globalAlpha = 0.6; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(fx + 0.5, ly + 4); ctx.lineTo(fx + 0.5, yBase); ctx.stroke();
      ctx.globalAlpha = 1;
      const w = this.measure(ctx, e.label, 11, 700);
      const lx = clamp(fx + 4, x0, box.x + box.w - w - 4);
      ctx.fillStyle = th.surface; ctx.globalAlpha = 0.85; ctx.fillRect(lx - 2, ly - 10, w + 4, 14); ctx.globalAlpha = 1;
      this.text(ctx, e.label, lx, ly, 11, 700, th.ink);
    }

    // the playhead and the date
    const px = X(now);
    if (!opts.ending) {
      ctx.strokeStyle = th.ink; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(px, yTop - 6); ctx.lineTo(px, yBase); ctx.stroke();
      const d = this.when(now), dw = this.measure(ctx, d, 11.5, 700) + 14;
      const dx = clamp(px - dw / 2, x0, x1 - dw);
      ctx.fillStyle = th.ink; ctx.beginPath(); ctx.roundRect(dx, yBase + 4, dw, 19, 9.5); ctx.fill();
      this.text(ctx, d, dx + dw / 2, yBase + 17.5, 11.5, 700, th.surface, 'center');
    }

    // the tips: a dot on each line, and the name and number beside the chart, kept apart
    const vals = valuesAt(r, now);
    const tips = [0, 1].map((k) => ({ k, y: Y(vals[k]), v: vals[k] })).sort((p, q) => p.y - q.y);
    if (tips[1].y - tips[0].y < 36) {
      const mid = (tips[0].y + tips[1].y) / 2;
      tips[0].y = mid - 18; tips[1].y = mid + 18;
    }
    for (const t of tips) {
      const line = t.k === 0 ? r.a : r.b;
      const ty = Y(t.v);
      if (!lines[t.k].length) continue;
      ctx.fillStyle = th.surface; ctx.beginPath(); ctx.arc(px, ty, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = colours[t.k]; ctx.beginPath(); ctx.arc(px, ty, 4, 0, Math.PI * 2); ctx.fill();
      // the names ride beside the playhead, and settle in the margin at the end
      const lx = Math.min(px + 14, box.x + box.w - 120), ly = clamp(t.y, yTop + 6, yBase - 18);
      ctx.fillStyle = colours[t.k]; ctx.beginPath(); ctx.roundRect(lx - 6, ly - 11, 4, 28, 2); ctx.fill();
      let name = line.label;
      while (name.length > 4 && this.measure(ctx, name, 13, 700) > box.x + box.w - lx - 4) name = `${name.slice(0, -2)}…`;
      this.text(ctx, name, lx + 2, ly, 13, 700, th.ink);
      this.text(ctx, this.value(t.v), lx + 2, ly + 15, 12, 500, th.muted);
    }

    // pointing at the chart reads both repos off at that point
    const p = this.pointer;
    if (p && p.x >= x0 && p.x <= px && p.y >= yTop && p.y <= yBase) {
      const at = r.x0 + ((p.x - x0) / (x1 - x0)) * span;
      const v = valuesAt(r, at);
      ctx.save(); ctx.setLineDash([3, 3]); ctx.strokeStyle = th.muted; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(p.x + 0.5, yTop); ctx.lineTo(p.x + 0.5, yBase); ctx.stroke(); ctx.restore();
      const lines2: [string, string, string | null][] = [[this.when(at), '', null], [r.a.label, this.value(v[0]), colours[0]], [r.b.label, this.value(v[1]), colours[1]]];
      lines2.slice(1).forEach(([, , c], k) => {
        ctx.fillStyle = th.surface; ctx.beginPath(); ctx.arc(p.x, Y(v[k]), 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = c!; ctx.beginPath(); ctx.arc(p.x, Y(v[k]), 3, 0, Math.PI * 2); ctx.fill();
      });
      this.tip(ctx, th, p.x, yTop + 6, lines2, box.x + box.w);
    }
    ctx.restore();
  }

  /** Year marks along the bottom, as many as fit. */
  private ticks(width: number): [number, string][] {
    const r = this.race, span = r.x1 - r.x0;
    const years = span / YEAR;
    const every = [1, 2, 5, 10, 20].find((e) => (years / e) * 56 <= width) ?? 20;
    const out: [number, string][] = [];
    if (r.align === 'date') {
      const y0 = new Date(r.x0 * 1000).getUTCFullYear() + 1, y1 = new Date(r.x1 * 1000).getUTCFullYear();
      for (let y = y0; y <= y1; y++) if ((y - y0) % every === 0) out.push([Date.UTC(y, 0, 1) / 1000, String(y)]);
    } else {
      for (let y = every; y * YEAR < span; y += every) out.push([y * YEAR, `${y} ${y === 1 ? 'yr' : 'yrs'}`]);
    }
    return out;
  }

  private tip(ctx: Ctx, th: (typeof THEMES)[ThemeName], x: number, y: number, lines: [string, string, string | null][], xMax: number) {
    const pad = 8, lh = 17;
    const w = Math.max(...lines.map(([a, b], i) => this.measure(ctx, a, 12, i ? 500 : 700) + this.measure(ctx, b, 12, 600) + 24 + (i ? 12 : 0)));
    const h = lines.length * lh + pad * 1.4;
    const bx = x + 12 + w > xMax ? x - 12 - w : x + 12;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.12)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 3;
    ctx.fillStyle = th.surface; ctx.beginPath(); ctx.roundRect(bx, y, w, h, 6); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = th.faint; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(bx + 0.5, y + 0.5, w - 1, h - 1, 6); ctx.stroke();
    lines.forEach(([a, b, c], i) => {
      const ly = y + pad + lh * i + 11;
      let lx = bx + pad;
      if (c) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(lx + 4, ly - 4, 4, 0, Math.PI * 2); ctx.fill(); lx += 12; }
      this.text(ctx, a, lx, ly, 12, i ? 500 : 700, th.ink);
      if (b) this.text(ctx, b, bx + w - pad, ly, 12, 600, th.muted, 'right');
    });
  }

  private text(ctx: Ctx, s: string, x: number, y: number, size: number, weight: number, color: string, align: CanvasTextAlign = 'left') {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  }

  private measure(ctx: Ctx, s: string, size: number, weight: number) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    return ctx.measureText(s).width;
  }
}
