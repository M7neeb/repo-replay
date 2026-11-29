import { expect, it } from 'vitest';
import { cardQuery, DEFAULT_CARD, readCardOptions } from './cardOptions';

it('reads a card address back into the options that made it', () => {
  const o = { style: 'graph' as const, dark: true, speed: 'fast' as const, hide: ['count' as const, 'labels' as const], clear: true, border: true };
  expect(readCardOptions(new URLSearchParams(cardQuery(o)))).toEqual(o);
  expect(readCardOptions(new URLSearchParams(''))).toEqual(DEFAULT_CARD);
});

it('ignores what it does not know and keeps one order', () => {
  const o = readCardOptions(new URLSearchParams('speed=warp&hide=Legend,nope,title&bg=red&border=yes&theme=blue'));
  expect(o).toEqual({ ...DEFAULT_CARD, hide: ['title', 'legend'] });
  expect(cardQuery(o)).toBe('?hide=title,legend');
});
