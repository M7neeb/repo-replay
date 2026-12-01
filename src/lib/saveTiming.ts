import type { VideoFormat } from './video';

// How what Save video makes is timed, kept apart from the drawing so the button can say how long the
// file lasts without loading the encoder.

export const FPS = 30;
export const LEAD = 1; // seconds on the first commit before it starts moving
const HOLD = 3; // seconds on the finished chart

/** What Save video makes: an MP4 of either shape, or a short square GIF. */
export type SaveKind = VideoFormat | 'gif';

/**
 * A GIF is for places that show a GIF where they won't play a video (READMEs, Slack, Reddit comments):
 * half the size, fewer frames, and the replay squeezed into a few seconds so the file stays small.
 */
export const GIF = { size: 540, fps: 15, maxSeconds: 12 } as const;

/** Seconds the finished replay holds before a year's recap takes over the frame. */
export const RECAP_AFTER = 1.5;
/** Seconds a year's recap stays up once it has come in. */
const RECAP_HOLD = 5;

/** Which frame shows which point of the replay: still at the start, moving, then held at the end. */
export function progressAtFrame(frame: number, duration: number, fps: number = FPS): number {
  return Math.min(1, Math.max(0, (frame / fps - LEAD) / duration));
}

export function frameCount(duration: number, recap = false, fps: number = FPS): number {
  return Math.ceil((LEAD + duration + (recap ? RECAP_AFTER + RECAP_HOLD : HOLD)) * fps);
}

/** How the replay is timed in what Save video makes: a GIF plays it faster and with fewer frames. */
export function timing(kind: SaveKind, duration: number): { duration: number; fps: number; shape: VideoFormat } {
  return kind === 'gif' ? { duration: Math.min(duration, GIF.maxSeconds), fps: GIF.fps, shape: 'square' } : { duration, fps: FPS, shape: kind };
}

/** How long the file lasts, for the note under it. */
export function savedSeconds(kind: SaveKind, duration: number, recap = false): number {
  const t = timing(kind, duration);
  return frameCount(t.duration, recap, t.fps) / t.fps;
}

