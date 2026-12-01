import { THEMES, type ThemeName } from '../../shared/chart';
import { raceCaption, valuesAt, type Race, type RaceEvent } from '../../shared/race';
import { durationFor } from './playback';
import type { RaceStage } from './raceStage';
import { encodeSaved, frameCount, progressAtFrame, timing, type SaveKind } from './saveVideo';
import { captionSize, FORMATS, type VideoFormat } from './video';

// A race as a video: the pair's names, both scores, the caption and the chart, square or tall, held on
// the finish for a few seconds. Drawn with the same stage as the page.

const PAD = 72;
const S = 2;
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace`;
type Ctx = CanvasRenderingContext2D;

export interface RaceFrame {
  race: Race;
  events: RaceEvent[];
  stage: RaceStage;
  /** what is measured, for the line under the names */
  about: string;
  value: (n: number) => string;
  theme: ThemeName;
  format: VideoFormat;
}

function fit(ctx: Ctx, text: string, weight: number, size: number, width: number, font = FONT): number {
  ctx.font = `${weight} ${size}px ${font}`;
  const w = ctx.measureText(text).width;
  return w > width ? Math.floor((size * width) / w) : size;
}

export function drawRaceFrame(ctx: Ctx, f: RaceFrame, progress: number) {
  const { w: W, h: Hall, top, bottom } = FORMATS[f.format];
  const th = THEMES[f.theme];
  const r = f.race;
  const x = r.x0 + Math.min(1, Math.max(0, progress)) * (r.x1 - r.x0);
  const colours = [th.series[0], th.series[1]];
  ctx.fillStyle = th.surface;
  ctx.fillRect(0, 0, W, Hall);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.save();
  ctx.translate(0, top);

  // the site's name, then the pair
  ctx.font = `600 28px ${FONT}`;
  ctx.fillStyle = th.muted;
  ctx.fillText('repo-replay', PAD, 72);
  const vs = '  vs  ';
  const title = `${r.a.label}${vs}${r.b.label}`;
  const size = fit(ctx, title, 700, 64, W - PAD * 2);
  let tx = PAD;
  for (const [text, colour, weight] of [[r.a.label, colours[0], 700], [vs, th.muted, 500], [r.b.label, colours[1], 700]] as const) {
    ctx.font = `${weight} ${weight === 500 ? Math.round(size * 0.7) : size}px ${FONT}`;
    ctx.fillStyle = colour;
    ctx.fillText(text, tx, 152);
    tx += ctx.measureText(text).width;
  }
  ctx.font = `400 30px ${FONT}`;
  ctx.fillStyle = th.muted;
  ctx.fillText(`${f.about} · ${f.stage.when(x)}`, PAD, 198);

  // both scores side by side, each under a bar of its colour
  const vals = valuesAt(r, x);
  const colW = (W - PAD * 2 - 32) / 2;
  [0, 1].forEach((k) => {
    const cx = PAD + k * (colW + 32);
    ctx.fillStyle = colours[k];
    ctx.fillRect(cx, 236, 8, 92);
    const v = f.value(vals[k]);
    ctx.font = `700 ${fit(ctx, v, 700, 64, colW - 28)}px ${FONT}`;
    ctx.fillStyle = th.ink;
    ctx.fillText(v, cx + 28, 294);
    ctx.font = `600 30px ${FONT}`;
    ctx.fillStyle = th.muted;
    ctx.fillText(k ? r.b.label : r.a.label, cx + 28, 328);
  });

  // the caption, names in code type
  const caption = raceCaption(r, f.events, x);
  const parts = caption.split('`').map((text, i) => ({ text, code: i % 2 === 1 })).filter((p) => p.text);
  // shrunk to fit one line, as on the replay's video
  const cs = captionSize(ctx, parts, W - PAD * 2);
  let cx = PAD;
  parts.forEach(({ text: part, code }) => {
    ctx.font = code ? `600 ${Math.round(cs * 0.9)}px ${MONO}` : `500 ${cs}px ${FONT}`;
    const w = ctx.measureText(part).width;
    if (code) {
      ctx.fillStyle = th.grid;
      ctx.beginPath(); ctx.roundRect(cx, 392 - Math.round(cs * 0.85), w + 16, Math.round(cs * 1.15), 8); ctx.fill();
      ctx.fillStyle = th.ink; ctx.fillText(part, cx + 8, 392);
      cx += w + 16;
    } else {
      ctx.fillStyle = th.ink; ctx.fillText(part, cx, 392);
      cx += w;
    }
  });

  // the chart, at twice the scale so its labels read in a chat
  const chartY = 430, height = Hall - top - bottom - chartY;
  ctx.save();
  ctx.translate(PAD - 8, chartY);
  ctx.scale(S, S);
  f.stage.draw(ctx, { x: 0, y: 0, w: (W - PAD * 2 + 16) / S, h: height / S }, x, { theme: f.theme, ending: progress >= 1 });
  ctx.restore();
  ctx.restore();
  if (top) {
    ctx.font = `600 34px ${FONT}`;
    ctx.fillStyle = th.muted;
    ctx.textAlign = 'center';
    ctx.fillText('repo-replay.pages.dev', W / 2, Hall - bottom + 120);
    ctx.textAlign = 'left';
  }
}

/** How long a race plays, in seconds, the same as on the page. */
export function raceDuration(r: Race, commits: number): number {
  return durationFor(r.x1 - r.x0, commits);
}

export async function makeRaceVideo(f: Omit<RaceFrame, 'format'>, kind: SaveKind, commits: number, opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<Blob> {
  const { duration, fps, shape } = timing(kind, raceDuration(f.race, commits));
  const frame = { ...f, format: shape };
  return encodeSaved(kind, frameCount(duration, false, fps), fps, (ctx, i) => drawRaceFrame(ctx, frame, progressAtFrame(i, duration, fps)), opts);
}

