// What a README card can be told through its address: ?style=graph&theme=dark&speed=slow&hide=legend,title
// and so on. The page builds these addresses and the card functions read them back, so both go through here.

export type CardStyle = 'ticker' | 'graph';
export type CardSpeed = 'slow' | 'normal' | 'fast' | 'still';
export type CardPart = 'title' | 'count' | 'milestones' | 'labels' | 'legend';

export const CARD_PARTS: CardPart[] = ['title', 'count', 'milestones', 'labels', 'legend'];

export interface CardOptions {
  style: CardStyle;
  dark: boolean;
  speed: CardSpeed;
  hide: CardPart[];
  /** leave the background out, so the card sits on the page's own colour */
  clear: boolean;
  border: boolean;
  /** a person's card for one year rather than all of them */
  year?: number;
}

export const DEFAULT_CARD: CardOptions = { style: 'ticker', dark: false, speed: 'normal', hide: [], clear: false, border: false };

/** Seconds per loop and how much of it the drawing takes; the rest holds the finished card. */
export const LOOPS: Record<Exclude<CardSpeed, 'still'>, { loop: number; draw: number }> = {
  slow: { loop: 18, draw: 13 },
  normal: { loop: 12, draw: 8.5 },
  fast: { loop: 8, draw: 5.5 },
};

function yearOf(v: string | null): { year?: number } {
  const y = Number(v);
  return v && Number.isInteger(y) && y >= 2008 && y <= 2100 ? { year: y } : {};
}

export function readCardOptions(q: URLSearchParams): CardOptions {
  const speed = q.get('speed');
  const hide = new Set((q.get('hide') ?? '').split(',').map((s) => s.trim().toLowerCase()));
  return {
    style: q.get('style') === 'graph' ? 'graph' : 'ticker',
    dark: q.get('theme') === 'dark',
    speed: speed === 'slow' || speed === 'fast' || speed === 'still' ? speed : 'normal',
    // kept in one order, so the same card always has the same address (and the same cached copy)
    hide: CARD_PARTS.filter((p) => hide.has(p)),
    clear: q.get('bg') === 'none',
    border: q.get('border') === '1',
    ...yearOf(q.get('year')),
  };
}

/** The query for these options, leaving out everything that is the default. */
export function cardQuery(o: Partial<CardOptions>): string {
  const q: string[] = [];
  if (o.style === 'graph') q.push('style=graph');
  if (o.dark) q.push('theme=dark');
  if (o.speed && o.speed !== 'normal') q.push(`speed=${o.speed}`);
  const hide = CARD_PARTS.filter((p) => o.hide?.includes(p));
  if (hide.length) q.push(`hide=${hide.join(',')}`);
  if (o.clear) q.push('bg=none');
  if (o.border) q.push('border=1');
  if (o.year) q.push(`year=${o.year}`);
  return q.length ? `?${q.join('&')}` : '';
}

export const loopOf = (speed: CardSpeed | undefined) => LOOPS[speed === 'slow' || speed === 'fast' ? speed : 'normal'];
