import type { Env } from '../../server/env';
import { ogRacePng } from '../../server/ogRace';
import { savedReplay } from '../../server/saved';
import { cardInput } from '../../shared/cardInput';
import { isOwner, isRepoName } from '../../shared/names';
import { lineFrom, race, workStart } from '../../shared/race';

// The picture for a shared race link: /api/og-race?a=owner/name&b=owner/name. Links carry both repos'
// newest commits as ?v=, so a new build gets a new address and the picture can be kept for a week.

const side = (v: string | null) => {
  const [owner, name, more] = (v ?? '').split('/');
  return more === undefined && owner && name && isOwner(owner) && isRepoName(name) ? { owner, name } : null;
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  const a = side(url.searchParams.get('a')), b = side(url.searchParams.get('b'));
  if (!a || !b) return new Response('Not found', { status: 404 });
  const site = () => Response.redirect(new URL('/preview.png', request.url).toString(), 302);
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const hit = await cache?.match(request);
  if (hit) return hit;
  try {
    const [sa, sb] = await Promise.all([savedReplay(env, a.owner, a.name), savedReplay(env, b.owner, b.name)]);
    const ia = sa && cardInput(sa.pieces), ib = sb && cardInput(sb.pieces);
    if (!sa || !sb || !ia || !ib) return site();
    const line = (i: NonNullable<typeof ia>) => lineFrom(i.repo, i.snapshots.map((s): [number, number] => [s.at, s.files]), workStart(i.timeline, i.repo.firstAt));
    const png = await ogRacePng(race(line(ia), line(ib), 'date'));
    const versioned = url.searchParams.get('v') === `${sa.head.slice(0, 8)}${sb.head.slice(0, 8)}`;
    const res = new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': `public, max-age=${versioned ? 604800 : 3600}`, 'x-content-type-options': 'nosniff' } });
    if (cache) waitUntil(cache.put(request, res.clone()));
    return res;
  } catch {
    return site();
  }
};
