import type { Env } from '../../server/env';
import { cardsShown } from '../../server/cards';

// GET /api/cards: the repos whose README card was shown in the last month, for the nightly refresh.
// They are all public repos; the answer is kept for an hour so the list is read from KV rarely.

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const hit = await cache?.match(request);
  if (hit) return hit;
  const res = new Response(JSON.stringify({ repos: await cardsShown(env) }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
  if (cache) waitUntil(cache.put(request, res.clone()));
  return res;
};
