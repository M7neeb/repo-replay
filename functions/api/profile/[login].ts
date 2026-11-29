import type { Env } from '../../../server/env';
import { bundleResponse, fail, json } from '../../../server/http';
import { errorResponseFields, gitHub, GitHubError } from '../../../server/github';
import { readUser } from '../../../server/profile';
import { sign } from '../../../server/sign';
import { isOwner } from '../../../shared/names';
import { PROFILE_FORMAT, profileKey } from '../../../shared/profile';
import type { BundleMeta } from '../../../shared/bundle';

/** A saved profile younger than this opens as it is; an older one is read again. */
export const FRESH_SECONDS = 20 * 3600;

async function saved(env: Env, login: string): Promise<{ text: string; age: number } | null> {
  if (!env.REPLAYS) return null;
  try {
    const { value, metadata } = await env.REPLAYS.getWithMetadata<BundleMeta>(profileKey(login));
    if (!value || (metadata?.build ?? 0) < PROFILE_FORMAT) return null;
    return { text: value, age: Date.now() / 1000 - Date.parse(metadata!.builtAt) / 1000 };
  } catch {
    return null;
  }
}

// /api/profile/<login>: the saved profile when it's recent, otherwise who the person is and which years to read.
export const onRequestGet: PagesFunction<Env> = async ({ params, env }) => {
  const login = String(params.login);
  if (!isOwner(login)) return fail('bad_request');
  const kept = await saved(env, login);
  if (kept && kept.age < FRESH_SECONDS) return bundleResponse(kept.text, false);
  try {
    const gh = gitHub(env.GITHUB_TOKEN);
    const now = Math.floor(Date.now() / 1000);
    const { user, remaining, resetAt } = await readUser(gh, login, now);
    // every year is a query or a few; don't start what the allowance can't finish
    if (remaining !== null && remaining < user.years.length * 4 + 5) {
      if (kept) return bundleResponse(kept.text, true);
      return fail('busy', { retryAt: Math.max(resetAt ?? 0, now + 60) });
    }
    return json({ status: 'build', user, piece: await sign(env.GITHUB_TOKEN!, user) });
  } catch (err) {
    if (err instanceof GitHubError && err.kind === 'busy' && kept) return bundleResponse(kept.text, true);
    const f = errorResponseFields(err);
    return fail(f.error, f.retryAt ? { retryAt: f.retryAt } : {});
  }
};
