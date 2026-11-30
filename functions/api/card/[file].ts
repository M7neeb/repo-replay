import type { Env } from '../../../server/env';
import { savedProfile } from '../../../server/savedProfile';
import { cardSvg, lookOf, placeholderSvg } from '../../../shared/chart';
import { readCardOptions } from '../../../shared/cardOptions';
import { graphCardSvg } from '../../../shared/graphCard';
import { isOwner } from '../../../shared/names';
import { cardChart, profileInner, profileSnapshots } from '../../../shared/profileModel';
import { PROFILE_FRESH_SECONDS } from '../../../shared/profile';
import { refreshProfile } from '../../../server/profileRefresh';

// A person's README card: /api/card/<name>.svg, with the same options as a repo's.
// It draws their saved profile. When that is more than about a day old, the card reads the person again
// in the background, so the next time GitHub fetches the card it has caught up.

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

export const onRequestGet: PagesFunction<Env> = async ({ params, request, env, waitUntil }) => {
  const file = String(params.file);
  const login = file.replace(/\.svg$/i, '');
  if (!file.toLowerCase().endsWith('.svg') || !isOwner(login)) return new Response('Not found', { status: 404 });
  const url = new URL(request.url);
  const o = readCardOptions(url.searchParams);
  const look = lookOf(o);
  const placeholder = () => svg(placeholderSvg(login, login, look, url.host, true), 600);
  try {
    const profile = await savedProfile(env, login, o.year);
    if (!profile || !profile.committed.length) return placeholder();
    if (profile.savedAt && Date.now() / 1000 - profile.savedAt > PROFILE_FRESH_SECONDS) waitUntil(refreshProfile(env, url.origin, login, waitUntil));
    const chart = cardChart(profile);
    const graph = o.style === 'graph';
    return svg(graph ? graphCardSvg(chart.model, profileSnapshots(chart), profileInner(profile, chart), look) : cardSvg(chart.model, look), 1800);
  } catch {
    return placeholder();
  }
};
