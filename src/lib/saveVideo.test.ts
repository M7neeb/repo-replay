import { expect, it } from 'vitest';
import { durationFor } from './playback';
import { FPS, frameCount, GIF, progressAtFrame, savedSeconds, timing } from './saveTiming';
import { edgeFade } from './stage';
import { captionSize } from './video';

it('holds the first commit, plays at the player’s pace, then holds the finished chart', () => {
  const d = durationFor(10 * 365 * 86400, 11_549);
  expect(progressAtFrame(0, d)).toBe(0);
  expect(progressAtFrame(FPS - 1, d)).toBe(0);
  expect(progressAtFrame(FPS + (d * FPS) / 2, d)).toBeCloseTo(0.5);
  expect(progressAtFrame(FPS * (1 + d), d)).toBe(1);
  expect(frameCount(d)).toBe((1 + d + 3) * FPS);
  expect(progressAtFrame(frameCount(d) - 1, d)).toBe(1);
});

it('squeezes a long replay into a short GIF, and leaves a short one as it is', () => {
  expect(timing('gif', 40)).toEqual({ duration: GIF.maxSeconds, fps: GIF.fps, shape: 'square' });
  expect(timing('gif', 9).duration).toBe(9);
  expect(timing('tall', 40)).toEqual({ duration: 40, fps: FPS, shape: 'tall' });
  expect(savedSeconds('gif', 40)).toBe(1 + 12 + 3);
  expect(savedSeconds('square', 27)).toBe(1 + 27 + 3);
  // a year's recap holds longer
  expect(savedSeconds('tall', 20, true)).toBe(1 + 20 + 1.5 + 5);
  // the GIF's frames are timed at its own rate
  expect(frameCount(12, false, GIF.fps)).toBe(16 * GIF.fps);
  expect(progressAtFrame(GIF.fps * 7, 12, GIF.fps)).toBeCloseTo(0.5);
});

it('fades the ticker’s left edge only while history is scrolled off it', () => {
  // the camera pulled back to the whole history, give or take rounding: no fade over the scale
  expect(edgeFade(1000.4, 1000, 10_000)).toBeLessThan(0.001);
  expect(edgeFade(1000, 1000, 10_000)).toBe(0);
  expect(edgeFade(1250, 1000, 10_000)).toBe(0.5);
  expect(edgeFade(5000, 1000, 10_000)).toBe(1);
});

it('shrinks a long video caption to one line rather than letting it run into the chart', () => {
  // a stand-in canvas: every character is half the font size wide
  const ctx = { font: '', measureText(t: string) { return { width: t.length * 0.5 * Number(/(\d+)px/.exec(ctx.font)![1]) }; } } as unknown as CanvasRenderingContext2D;
  const words = (s: string) => s.split(/(?<= )/).map((text) => ({ text, code: false }));
  expect(captionSize(ctx, words('Passes 1,000 files'), 936)).toBe(40);
  // Linux's: 47 characters, 940 px at 40 px, so a little smaller
  const busy = words('The busiest stretch: 39,045 commits in 4 months');
  const size = captionSize(ctx, busy, 936);
  expect(size).toBeLessThan(40);
  expect(busy.reduce((w, x) => w + x.text.length * 0.5 * size, 0)).toBeLessThanOrEqual(936);
  // never below 28 px
  expect(captionSize(ctx, words('x '.repeat(200)), 936)).toBe(28);
});
