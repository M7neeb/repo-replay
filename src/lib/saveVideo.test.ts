import { expect, it } from 'vitest';
import { durationFor } from './playback';
import { FPS, frameCount, GIF, progressAtFrame, savedSeconds, timing } from './saveTiming';
import { edgeFade } from './stage';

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
