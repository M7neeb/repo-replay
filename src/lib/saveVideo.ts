import type { ChartModel, ThemeName } from '../../shared/chart';
import { Stage, type StageData, type View } from './stage';
import { durationFor } from './playback';
import { drawFrame, FORMATS, RECAP_AFTER, type VideoFormat } from './video';

// Save video: every frame is drawn on a canvas and encoded as H.264 in an MP4 by the browser itself
// (WebCodecs), so nothing is uploaded and it works offline once the replay is open. H.264 in MP4 is what
// the iPhone's Photos app and WhatsApp accept without converting.

export const FPS = 30;
const LEAD = 1; // seconds on the first commit before it starts moving
const HOLD = 3; // seconds on the finished chart
// flat colours compress well; this keeps a minute of video near 11 MB, under chat apps' limits
const BITRATE = 1_500_000;

export class VideoUnsupported extends Error {
  override name = 'VideoUnsupported';
}

/** Seconds a year's recap stays up once it has come in. */
const RECAP_HOLD = 5;

/** Which frame shows which point of the replay: still at the start, moving, then held at the end. */
export function progressAtFrame(frame: number, duration: number): number {
  return Math.min(1, Math.max(0, (frame / FPS - LEAD) / duration));
}

export function frameCount(duration: number, recap = false): number {
  return Math.ceil((LEAD + duration + (recap ? RECAP_AFTER + RECAP_HOLD : HOLD)) * FPS);
}

/** How long a video lasts, for the note under it. */
export const videoSeconds = (duration: number, recap = false) => frameCount(duration, recap) / FPS;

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

export async function makeVideo(
  model: ChartModel,
  commits: number,
  opts: { theme: ThemeName; data: StageData; view: View; format?: VideoFormat; about?: string; caption?: (t: number) => string; recap?: { title: string; lines: string[] }; signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
): Promise<Blob> {
  const format = opts.format ?? 'square';
  const duration = durationFor(model.t1 - model.t0, commits);
  const stage = new Stage(opts.data);
  stage.view = opts.view;
  const frame = { model, stage, commits, theme: opts.theme, duration, about: opts.about, caption: opts.caption, format, recap: opts.recap };
  const total = frameCount(duration, !!opts.recap);
  return encodeVideo(format, total, (ctx, i) => drawFrame(ctx, frame, progressAtFrame(i, duration), (i * 1000) / FPS, Math.max(0, i / FPS - LEAD - duration)), opts);
}
