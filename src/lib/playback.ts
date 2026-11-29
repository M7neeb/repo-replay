import { rowAt, type ChartModel, type ChartRow } from '../../shared/chart';
import type { Moment } from '../../shared/replay';
import { cardQuery, type CardOptions } from '../../shared/cardOptions';

/**
 * How long a replay plays, in seconds: about 10 for a few days of history, 19 for a year, 27 for ten
 * years, a little more for a very busy project, and never over 40, so people watch to the end.
 */
export function durationFor(span: number, commits: number): number {
  const months = Math.max(0, span) / (30.44 * 86400);
  const busy = 3 * Math.log10(1 + Math.max(0, commits) / 1000);
  return Math.round(Math.min(40, Math.max(10, 10 + 8 * Math.log10(1 + months) + busy)));
}

/** Playback runs at an even pace through calendar time. */
export function timeAt(model: ChartModel, progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return model.t0 + p * (model.t1 - model.t0);
}

/** The latest milestone already reached at time t, while it is still recent (a tenth of the history). */
export function momentAt(moments: Moment[], t: number, span = Infinity): Moment | null {
  let found: Moment | null = null;
  for (const m of moments) if (m.at <= t) found = m;
  return found && t - found.at <= span / 10 ? found : null;
}

/**
 * What to say when no milestone is recent: the biggest folder at that point, straight from the counts.
 * When the last milestone already named it, say it is still the biggest rather than repeat the news.
 */
export function standingCaption(model: ChartModel, row: ChartRow, last: Moment | null = null): string {
  let best = -1;
  model.series.forEach((_, k) => {
    if (row.v[k] > 0 && (best === -1 || row.v[k] > row.v[best])) best = k;
  });
  if (best === -1) return '';
  const name = model.series[best];
  if (last?.kind === 'top-folder' && last.data.folder === name) return `\`${name}/\` is still the biggest folder`;
  return `The biggest folder is \`${name}/\``;
}

/** 89863 -> 89.9k, so a line of stats fits a phone. */
export function compact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${+(n / 1000).toFixed(n < 10_000 ? 1 : n < 100_000 ? 1 : 0)}k`;
  return `${+(n / 1_000_000).toFixed(1)}M`;
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Splits a caption into plain text and `folder/` names so the page can set names in code type. */
export function captionParts(caption: string): { code: boolean; text: string }[] {
  return caption.split('`').map((text, i) => ({ code: i % 2 === 1, text })).filter((p) => p.text);
}

/** Where a README card lives, with its options (style, theme, speed and the rest). */
export function cardUrl(origin: string, owner: string, name: string, o: Partial<CardOptions> = {}): string {
  return `${origin}/api/card/${owner}/${name}.svg${cardQuery(o)}`;
}

/** A person's card. */
export function personCardUrl(origin: string, login: string, o: Partial<CardOptions> = {}): string {
  return `${origin}/api/card/${login}.svg${cardQuery(o)}`;
}

/**
 * The README snippet: the card in GitHub's light and dark themes, linking back to the replay. `width` sets
 * how wide it shows; GitHub keeps the height in proportion.
 */
export function snippetFor(card: (o: Partial<CardOptions>) => string, href: string, alt: string, o: Partial<CardOptions> = {}, width?: number): string {
  // & is written as &amp; so the line is valid HTML wherever it's pasted
  const url = (dark: boolean) => card({ ...o, dark }).replace(/&/g, '&amp;');
  return `<a href="${href}"><picture><source media="(prefers-color-scheme: dark)" srcset="${url(true)}"><img alt="${alt}" src="${url(false)}"${width ? ` width="${width}"` : ''}></picture></a>`;
}

export function readmeSnippet(origin: string, owner: string, name: string, o: Partial<CardOptions> = {}, width?: number): string {
  return snippetFor((q) => cardUrl(origin, owner, name, q), `${origin}/${owner}/${name}`, `How ${owner}/${name} grew`, o, width);
}

/** The line for a profile README (the repo named after the person), linking back to their replay. */
export function personSnippet(origin: string, login: string, o: Partial<CardOptions> = {}, width?: number): string {
  return snippetFor((q) => personCardUrl(origin, login, q), `${origin}/${login}`, `${login} on GitHub, year by year`, o, width);
}

/** The caption at time t: a recent milestone, else what stands out in the counts. The player and the video share it. */
export function captionAt(model: ChartModel, t: number): string {
  const recent = momentAt(model.moments, t, model.t1 - model.t0);
  return recent?.caption ?? standingCaption(model, rowAt(model, t), momentAt(model.moments, t));
}

/** A person's caption at time t: a recent milestone, else the repo with the most commits so far. */
export function personCaptionAt(model: ChartModel, t: number): string {
  const recent = momentAt(model.moments, t, model.t1 - model.t0);
  if (recent) return recent.caption;
  const row = rowAt(model, t);
  let best = -1;
  row.v.forEach((v, k) => { if (k < model.series.length && v > 0 && (best < 0 || v > row.v[best])) best = k; });
  return best < 0 ? '' : `Most commits so far: \`${model.series[best]}\``;
}
