import { fmt, monthYear, rowAt, THEMES, wording, type ChartModel, type ThemeName } from '../../shared/chart';
import type { Stage } from './stage';
import { captionAt, captionParts } from './playback';
import { RECAP_AFTER } from './saveTiming';

// One frame of the saved video: a square that reads well on a phone, with the same picture as the page
// (live ticker or graph) under the repo's name, count and caption.

export const VIDEO_SIZE = 1080;

/**
 * Square for chats and X; tall (9:16) for Reels, TikTok and Shorts. On a tall video those apps lay their own
 * buttons over the top and bottom, so the replay sits in the middle and the margins hold only the site's name.
 */
export const FORMATS = {
  square: { w: 1080, h: 1080, top: 0, bottom: 28 },
  tall: { w: 1080, h: 1920, top: 250, bottom: 420 },
} as const;
export type VideoFormat = keyof typeof FORMATS;
export { RECAP_AFTER } from './saveTiming';
const S = 2;
const PAD = 72;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace`;
const CHART_Y = 440;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Frame {
  model: ChartModel;
  stage: Stage;
  commits: number;
  theme: ThemeName;
  /** seconds the replay itself lasts, for the milestone pulse */
  duration: number;
  /** what follows the dates under the name ("1,234 commits"); the repo's commits when left out */
  about?: string;
  /** the caption at a time; a repo's milestones and folders when left out */
  caption?: (t: number) => string;
  format?: VideoFormat;
  /** for a year in review: its heading and recap lines (numbers marked with **), shown at the end */
  recap?: { title: string; lines: string[] };
}

/** The text in at most `size` px, smaller if it would not fit `width`. */
function fitFont(ctx: Ctx, text: string, weight: number, size: number, width: number): number {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const w = ctx.measureText(text).width;
  return w > width ? Math.floor((size * width) / w) : size;
}

/**
 * Draws the replay as it stands at `progress` (0 to 1); `now` is the frame's time in ms and `after` the
 * seconds since the replay finished (0 until then). Frames go in order.
 */
export function drawFrame(ctx: Ctx, f: Frame, progress: number, now: number, after = 0) {
  const box = FORMATS[f.format ?? 'square'];
  const th = THEMES[f.theme];
  ctx.fillStyle = th.surface;
  ctx.fillRect(0, 0, box.w, box.h);
  ctx.save();
  ctx.translate(0, box.top);
  drawReplay(ctx, f, progress, now, box.h - box.top - box.bottom);
  ctx.restore();
  if (box.top) {
    // the tall video's bottom margin carries the site's address, where the apps leave room for a caption
    ctx.font = `600 34px ${FONT}`;
    ctx.fillStyle = th.muted;
    ctx.textAlign = 'center';
    ctx.fillText('repo-replay.pages.dev', box.w / 2, box.h - box.bottom + 120);
    ctx.textAlign = 'left';
  }
  if (f.recap && after > RECAP_AFTER) drawRecap(ctx, f, after - RECAP_AFTER);
}

function drawReplay(ctx: Ctx, f: Frame, progress: number, now: number, height: number) {
  const { model } = f;
  const th = THEMES[f.theme];
  const p = Math.min(1, Math.max(0, progress));
  const t = model.t0 + p * (model.t1 - model.t0);
  const row = rowAt(model, t);
  const W = VIDEO_SIZE;

  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  // the site's mark and name
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = th.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(PAD + 3, 70);
  ctx.lineTo(PAD + 30, 70);
  ctx.stroke();
  ctx.strokeStyle = th.series[0];
  ctx.lineWidth = 3.3;
  ctx.beginPath();
  [[4.5, 65.5], [10.5, 58], [16.5, 61], [22.5, 52], [28.5, 46]].forEach(([x, y], i) => (i ? ctx.lineTo(PAD + x, y) : ctx.moveTo(PAD + x, y)));
  ctx.stroke();
  ctx.font = `600 28px ${FONT}`;
  ctx.fillStyle = th.muted;
  ctx.fillText('repo-replay', PAD + 44, 72);

  // name, span, count
  const words = wording(model);
  const size = fitFont(ctx, words.title, 700, 56, W - PAD * 2);
  ctx.font = `600 ${size}px ${FONT}`;
  ctx.fillStyle = th.muted;
  ctx.fillText(words.prefix, PAD, 150);
  const ownerW = words.prefix ? ctx.measureText(words.prefix).width : 0;
  ctx.font = `700 ${size}px ${FONT}`;
  ctx.fillStyle = th.ink;
  ctx.fillText(model.name, PAD + ownerW, 150);
  ctx.font = `400 30px ${FONT}`;
  ctx.fillStyle = th.muted;
  const about = f.about ?? `${fmt(f.commits)} ${f.commits === 1 ? 'commit' : 'commits'}`;
  ctx.fillText(`${monthYear(model.t0)} to ${monthYear(model.t1)} · ${about}`, PAD, 198);

  const count = `${fmt(row.files)} ${row.files === 1 ? words.unit.slice(0, -1) : words.unit}`;
  const countSize = fitFont(ctx, count, 700, 100, W - PAD * 2 - 260);
  ctx.font = `700 ${countSize}px ${FONT}`;
  ctx.fillStyle = th.ink;
  ctx.fillText(count, PAD, 318);
  const countW = ctx.measureText(count).width;
  ctx.font = `400 36px ${FONT}`;
  ctx.fillStyle = th.muted;
  ctx.fillText(`${words.when} ${monthYear(row.at)}`, PAD + countW + 22, 318);

  drawCaption(ctx, (f.caption ?? ((at) => captionAt(model, at)))(t), th);

  // the picture itself, from the same stage the page draws, at twice the scale so its labels read in a chat
  ctx.save();
  ctx.translate(PAD - 8, CHART_Y);
  ctx.scale(S, S);
  f.stage.draw(ctx, { x: 0, y: 0, w: (W - PAD * 2 + 16) / S, h: (height - CHART_Y) / S }, t, now, { theme: f.theme, ending: p >= 1, duration: f.duration });
  ctx.restore();
}

/**
 * The caption's size: 40 px, or smaller down to 28 px so it fits on one line. A second line would run
 * into the labels along the top of the chart.
 */
export function captionSize(ctx: Ctx, words: { text: string; code: boolean }[], width: number): number {
  let text = 0, pads = 0;
  for (const word of words) {
    ctx.font = word.code ? `600 36px ${MONO}` : `500 40px ${FONT}`;
    text += ctx.measureText(word.text).width;
    if (word.code) pads += 20;
  }
  // the boxes around names keep their padding at any size
  return text + pads <= width ? 40 : Math.max(28, Math.floor((40 * (width - pads)) / text));
}

function drawCaption(ctx: Ctx, caption: string, th: (typeof THEMES)[ThemeName]) {
  if (!caption) return;
  const width = VIDEO_SIZE - PAD * 2;
  const words = captionParts(caption).flatMap((part) => part.text.split(/(?<= )/).filter(Boolean).map((text) => ({ text, code: part.code })));
  const size = captionSize(ctx, words, width);
  const lines: { text: string; code: boolean; w: number }[][] = [[]];
  let used = 0;
  for (const word of words) {
    ctx.font = word.code ? `600 ${size * 0.9}px ${MONO}` : `500 ${size}px ${FONT}`;
    const w = ctx.measureText(word.text.trimEnd()).width + (word.code ? 20 : 0);
    const gap = word.text.endsWith(' ') ? ctx.measureText(' ').width : 0;
    if (used + w > width && lines[lines.length - 1].length) {
      if (lines.length === 2) break;
      lines.push([]);
      used = 0;
    }
    lines[lines.length - 1].push({ text: word.text.trimEnd(), code: word.code, w });
    used += w + gap;
  }
  lines.forEach((line, i) => {
    let x = PAD;
    // a second line, when even the smallest size needs one, stays clear of the chart's top labels
    const y = (lines.length > 1 ? 372 : 384) + i * Math.round(size * 1.2);
    for (const word of line) {
      if (word.code) {
        ctx.fillStyle = th.grid;
        ctx.strokeStyle = th.faint;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, y - size * 0.86, word.w, size * 1.12, 8);
        ctx.fill();
        ctx.stroke();
        ctx.font = `600 ${size * 0.9}px ${MONO}`;
        ctx.fillStyle = th.ink;
        ctx.fillText(word.text, x + 10, y);
      } else {
        ctx.font = `500 ${size}px ${FONT}`;
        ctx.fillStyle = th.ink;
        ctx.fillText(word.text, x, y);
      }
      ctx.font = `500 ${size}px ${FONT}`;
      x += word.w + ctx.measureText(' ').width;
    }
  });
}

const ease = (x: number) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;

/** A year's recap over the finished replay: the frame clears, then the heading and each line rise into place. */
function drawRecap(ctx: Ctx, f: Frame, since: number) {
  const { w, h } = FORMATS[f.format ?? 'square'];
  const th = THEMES[f.theme];
  const recap = f.recap!;
  ctx.globalAlpha = ease(since / 0.5);
  ctx.fillStyle = th.surface;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  const lines = recap.lines.slice(0, 8);
  const size = 40, gap = h > w ? 96 : 74;
  const blockH = 90 + lines.length * gap;
  let y = Math.max(140, (h - blockH) / 2 + 40);
  const show = (k: number) => ease((since - 0.35 - k * 0.35) / 0.45);
  const rise = (a: number) => (1 - a) * 18;

  let a = show(0);
  ctx.globalAlpha = a;
  ctx.font = `700 ${fitFont(ctx, recap.title, 700, 64, w - PAD * 2)}px ${FONT}`;
  ctx.fillStyle = th.ink;
  ctx.fillText(recap.title, PAD, y + rise(a));
  y += 90;
  lines.forEach((line, k) => {
    a = show(k + 1);
    ctx.globalAlpha = a;
    // a short rule in the series colours, in turn, marks each line
    ctx.fillStyle = th.series[k % th.series.length];
    ctx.fillRect(PAD, y - size * 0.72 + rise(a), 6, size * 0.86);
    let x = PAD + 28;
    const parts = line.split('**');
    const total = parts.reduce((sum, text, i) => {
      ctx.font = `${i % 2 ? 700 : 400} ${size}px ${FONT}`;
      return sum + ctx.measureText(text).width;
    }, 0);
    // a line too wide for the frame is set smaller rather than cut
    const scale = Math.min(1, (w - PAD - x) / Math.max(total, 1));
    parts.forEach((text, i) => {
      if (!text) return;
      ctx.font = `${i % 2 ? 700 : 400} ${Math.floor(size * scale)}px ${FONT}`;
      ctx.fillStyle = i % 2 ? th.ink : th.muted;
      ctx.fillText(text, x, y + rise(a));
      x += ctx.measureText(text).width;
    });
    y += gap;
  });
  ctx.globalAlpha = 1;
}
