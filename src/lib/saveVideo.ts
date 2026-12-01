import type { ChartModel, ThemeName } from '../../shared/chart';
import { Stage, type StageData, type View } from './stage';
import { durationFor } from './playback';
import { drawFrame, FORMATS, type VideoFormat } from './video';
import { FPS, frameCount, GIF, LEAD, progressAtFrame, timing, type SaveKind } from './saveTiming';

export { FPS, frameCount, GIF, progressAtFrame, savedSeconds, timing, type SaveKind } from './saveTiming';

// Save video: every frame is drawn on a canvas and encoded as H.264 in an MP4 by the browser itself
// (WebCodecs), so nothing is uploaded and it works offline once the replay is open. H.264 in MP4 is what
// the iPhone's Photos app and WhatsApp accept without converting.

// flat colours compress well; this keeps a minute of video near 11 MB, under chat apps' limits
const BITRATE = 1_500_000;

export class VideoUnsupported extends Error {
  override name = 'VideoUnsupported';
}

export async function canSave(kind: SaveKind): Promise<boolean> {
  return kind === 'gif' ? true : canSaveVideo(kind);
}

export async function canSaveVideo(format: VideoFormat = 'square'): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  const { canEncodeVideo } = await import('mediabunny');
  return canEncodeVideo('avc', { width: FORMATS[format].w, height: FORMATS[format].h, bitrate: BITRATE });
}

/**
 * Encodes `total` frames, each drawn by `draw(ctx, i)`, into an MP4 of the given shape. The replay and the
 * race share it.
 */
export async function encodeVideo(
  format: VideoFormat,
  total: number,
  draw: (ctx: CanvasRenderingContext2D, i: number) => void,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Blob> {
  if (!(await canSaveVideo(format))) throw new VideoUnsupported();
  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output } = await import('mediabunny');
  const canvas = document.createElement('canvas');
  canvas.width = FORMATS[format].w;
  canvas.height = FORMATS[format].h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new VideoUnsupported();

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: BITRATE, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  try {
    for (let i = 0; i < total; i++) {
      opts.signal?.throwIfAborted();
      draw(ctx, i);
      await source.add(i / FPS, 1 / FPS);
      if (i % 10 === 0) opts.onProgress?.(i, total);
    }
    source.close();
    await output.finalize();
  } catch (err) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw err;
  }
  opts.onProgress?.(total, total);
  return new Blob([output.target.buffer!], { type: 'video/mp4' });
}

/**
 * Encodes `total` frames, drawn full size as for a square video, into a looping GIF of GIF.size pixels
 * played at `fps`. Each frame gets its own palette: the charts use few colours, so it stays exact and
 * nothing has to be drawn twice.
 */
export async function encodeGif(
  total: number,
  fps: number,
  draw: (ctx: CanvasRenderingContext2D, i: number) => void,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Blob> {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const full = document.createElement('canvas');
  full.width = full.height = FORMATS.square.w;
  const small = document.createElement('canvas');
  small.width = small.height = GIF.size;
  const ctx = full.getContext('2d', { alpha: false });
  const out = small.getContext('2d', { alpha: false, willReadFrequently: true });
  if (!ctx || !out) throw new VideoUnsupported();
  out.imageSmoothingQuality = 'high';
  const gif = GIFEncoder();
  // GIF delays are in hundredths of a second, so 15 fps is 7, 6 and 7 hundredths in turn
  let shown = 0;
  for (let i = 0; i < total; i++) {
    opts.signal?.throwIfAborted();
    draw(ctx, i);
    out.drawImage(full, 0, 0, GIF.size, GIF.size);
    const { data } = out.getImageData(0, 0, GIF.size, GIF.size);
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    const until = Math.round(((i + 1) * 100) / fps);
    gif.writeFrame(index, GIF.size, GIF.size, { palette, delay: (until - shown) * 10, repeat: 0 });
    shown = until;
    if (i % 5 === 0) {
      opts.onProgress?.(i, total);
      // let the page update the progress and notice Cancel
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gif.finish();
  opts.onProgress?.(total, total);
  return new Blob([gif.bytes()], { type: 'image/gif' });
}

/** Makes an MP4 of the given shape, or a GIF, from frames drawn by `draw(ctx, i, fps)`. */
export function encodeSaved(
  kind: SaveKind,
  total: number,
  fps: number,
  draw: (ctx: CanvasRenderingContext2D, i: number) => void,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<Blob> {
  return kind === 'gif' ? encodeGif(total, fps, draw, opts) : encodeVideo(kind, total, draw, opts);
}

export async function makeVideo(
  model: ChartModel,
  commits: number,
  opts: { theme: ThemeName; data: StageData; view: View; format?: SaveKind; about?: string; caption?: (t: number) => string; recap?: { title: string; lines: string[] }; signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
): Promise<Blob> {
  const kind = opts.format ?? 'square';
  const { duration, fps, shape } = timing(kind, durationFor(model.t1 - model.t0, commits));
  const stage = new Stage(opts.data);
  stage.view = opts.view;
  const frame = { model, stage, commits, theme: opts.theme, duration, about: opts.about, caption: opts.caption, format: shape, recap: opts.recap };
  const total = frameCount(duration, !!opts.recap, fps);
  return encodeSaved(kind, total, fps, (ctx, i) => drawFrame(ctx, frame, progressAtFrame(i, duration, fps), (i * 1000) / fps, Math.max(0, i / fps - LEAD - duration)), opts);
}
