import type { Env } from '../../../../server/env';
import { fail } from '../../../../server/http';
import { errorResponseFields, gitHub } from '../../../../server/github';
import { yearPiece } from '../../../../server/profileRefresh';
import { isOwner } from '../../../../shared/names';

// /api/profile/<login>/<year>: one year of a person's public work, signed. A finished year can't change,
// so it is kept in Cloudflare's cache for a month and rebuilding a profile only reads this year again.
export const onRequestGet: PagesFunction<Env> = async ({ params, env, request, waitUntil }) => {
  const login = String(params.login);
  const year = Number(params.year);
  const now = Math.floor(Date.now() / 1000);
  const thisYear = new Date(now * 1000).getUTCFullYear();
  if (!isOwner(login) || !Number.isInteger(year) || year < 2008 || year > thisYear) return fail('bad_request');
  try {
    const { res } = await yearPiece(env, gitHub(env.GITHUB_TOKEN), new URL(request.url).origin, login, year, now, waitUntil);
    return res;
  } catch (err) {
    const f = errorResponseFields(err);
    return fail(f.error, f.retryAt ? { retryAt: f.retryAt } : {});
  }
};
