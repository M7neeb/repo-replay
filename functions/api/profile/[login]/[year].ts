import type { Env } from '../../../../server/env';
import { fail, json } from '../../../../server/http';
import { errorResponseFields, gitHub } from '../../../../server/github';
import { readYear } from '../../../../server/profile';
import { sign } from '../../../../server/sign';
import { isOwner } from '../../../../shared/names';

// /api/profile/<login>/<year>: one year of a person's public work, signed. A finished year can't change,
// so it is kept in Cloudflare's cache for a month and rebuilding a profile only reads this year again.
export const onRequestGet: PagesFunction<Env> = async ({ params, env, request, waitUntil }) => {
  const login = String(params.login);
  const year = Number(params.year);
  const now = Math.floor(Date.now() / 1000);
  const thisYear = new Date(now * 1000).getUTCFullYear();
  if (!isOwner(login) || !Number.isInteger(year) || year < 2008 || year > thisYear) return fail('bad_request');

  const cache = typeof caches === 'undefined' ? null : caches.default;
  const key = new Request(new URL(`/api/profile/${login.toLowerCase()}/${year}`, request.url).toString());
  const hit = year < thisYear ? await cache?.match(key) : undefined;
  if (hit) return hit;
  try {
    const { header, repos } = await readYear(gitHub(env.GITHUB_TOKEN), login, year, now);
    const res = json({ piece: await sign(env.GITHUB_TOKEN!, header, { repos }) });
    if (cache && year < thisYear) {
      const keep = new Response(res.clone().body, res);
      keep.headers.set('cache-control', 'public, max-age=2592000');
      waitUntil(cache.put(key, keep));
    }
    return res;
  } catch (err) {
    const f = errorResponseFields(err);
    return fail(f.error, f.retryAt ? { retryAt: f.retryAt } : {});
  }
};
