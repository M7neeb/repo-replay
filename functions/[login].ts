import type { Env } from '../server/env';
import { savedProfile } from '../server/savedProfile';
import { profileMeta, unbuiltProfileMeta, withMeta, type ShareMeta } from '../server/share';
import { isOwner, SITE_PATHS } from '../shared/names';
import { WEEK } from '../shared/profile';

// A person's link (/<login>) is the app's page with their name and preview picture filled in, like a
// repo's. Anything that isn't a GitHub name (preview.png, robots.txt, ...) goes on to the static files.

export const onRequestGet: PagesFunction<Env> = async ({ params, request, env, next }) => {
  const login = String(params.login);
  if (!isOwner(login) || SITE_PATHS.has(login.toLowerCase()) || !env.ASSETS) return next();

  const page = await env.ASSETS.fetch(new URL('/', request.url));
  if (!page.ok) return page;
  const origin = new URL(request.url).origin;
  let meta: ShareMeta = unbuiltProfileMeta(login, origin);
  try {
    const y = Number(new URL(request.url).searchParams.get('year'));
    const year = Number.isInteger(y) && y >= 2008 && y <= 2100 ? y : undefined;
    // a year the person has no work in falls back to the whole history, as the page does
    const p = (year !== undefined && (await savedProfile(env, login, year))) || (await savedProfile(env, login));
    if (p && p.committed.length) {
      const first = Math.max(0, p.weeks.findIndex((n) => n > 0));
      meta = profileMeta(p, p.week0 + first * WEEK, origin);
    }
  } catch {
    // the page still works without its preview
  }
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  headers.set('cache-control', 'no-cache');
  return new Response(withMeta(await page.text(), meta), { status: 200, headers });
};
