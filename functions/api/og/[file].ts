import type { Env } from '../../../server/env';
import { ogPng } from '../../../server/og';
import { savedProfile } from '../../../server/savedProfile';
import { isOwner } from '../../../shared/names';
import { cardChart } from '../../../shared/profileModel';

// The picture for a shared person link: /api/og/<login>.png. Links carry ?v=<when it was read>, so a
// newer profile gets a new address and the picture can be kept for a week. ?year=2026 draws that year.

export const onRequestGet: PagesFunction<Env> = async ({ params, request, env, waitUntil }) => {
  const file = String(params.file);
  const login = file.replace(/\.png$/i, '');
  if (!file.toLowerCase().endsWith('.png') || !isOwner(login)) return new Response('Not found', { status: 404 });
  const site = () => Response.redirect(new URL('/preview.png', request.url).toString(), 302);

  const cache = typeof caches === 'undefined' ? null : caches.default;
  const hit = await cache?.match(request);
  if (hit) return hit;

  try {
    const y = Number(new URL(request.url).searchParams.get('year'));
    const year = Number.isInteger(y) && y >= 2008 && y <= 2100 ? y : undefined;
    const p = await savedProfile(env, login, year);
    if (!p || !p.committed.length) return site();
    const { model } = cardChart(p);
    const png = await ogPng(model, { stars: p.stars }, year ? ` in ${year}` : '');
    const versioned = new URL(request.url).searchParams.get('v') === String(p.years.at(-1)?.readAt ?? '');
    const res = new Response(png, {
      headers: {
        'content-type': 'image/png',
        'cache-control': `public, max-age=${versioned ? 604800 : 3600}`,
        'x-content-type-options': 'nosniff',
      },
    });
    if (cache) waitUntil(cache.put(request, res.clone()));
    return res;
  } catch {
    return site();
  }
};
