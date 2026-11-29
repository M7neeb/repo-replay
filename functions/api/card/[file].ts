import type { Env } from '../../../server/env';
import { savedProfile } from '../../../server/savedProfile';
import { cardSvg, lookOf, placeholderSvg } from '../../../shared/chart';
import { readCardOptions } from '../../../shared/cardOptions';
import { graphCardSvg } from '../../../shared/graphCard';
import { isOwner } from '../../../shared/names';
import { profileChart, profileSnapshots } from '../../../shared/profileModel';

// A person's README card: /api/card/<name>.svg, with the same options as a repo's.
// It draws their saved profile; opening their replay page is what brings it up to date.

// a card animates through at most this many points in time, so years of weekly rows stay small
const CARD_ROWS = 60;

function svg(body: string, maxAge: number): Response {
  return new Response(body, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': `public, max-age=${maxAge}`,
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    },
  });
}

export const onRequestGet: PagesFunction<Env> = async ({ params, request, env }) => {
  const file = String(params.file);
  const login = file.replace(/\.svg$/i, '');
  if (!file.toLowerCase().endsWith('.svg') || !isOwner(login)) return new Response('Not found', { status: 404 });
  const url = new URL(request.url);
  const o = readCardOptions(url.searchParams);
  const look = lookOf(o);
  const placeholder = () => svg(placeholderSvg(login, login, look, url.host, true), 600);
  try {
    const profile = await savedProfile(env, login);
    if (!profile || !profile.committed.length) return placeholder();
    const weeks = profile.weeks.length;
    const chart = profileChart(profile, Math.max(1, Math.ceil(weeks / CARD_ROWS)));
    const graph = o.style === 'graph';
    return svg(graph ? graphCardSvg(chart.model, profileSnapshots(chart), [], look) : cardSvg(chart.model, look), 3600);
  } catch {
    return placeholder();
  }
};
