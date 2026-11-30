import { encodeBundle, encodePieces, type BundleMeta } from '../shared/bundle';
import { decodePiece, type Signed } from '../shared/pieces';
import { DETAIL_REPOS, PROFILE_FORMAT, profileFromPieces, profileKey, type ProfilePiece, type ReposHeader } from '../shared/profile';
import type { Env } from './env';
import { gitHub, type GitHub } from './github';
import { json } from './http';
import { readRepos, readUser, readYear } from './profile';
import { sign } from './sign';

// A person's profile read again on the server, the way the page reads it, so a README card catches up by
// itself instead of waiting for someone to open the replay. Finished years come from the same cache the
// page's year reads fill, so a refresh is usually three or four GitHub queries.

/** 2: up to 100 repos a year instead of 25. Bumped when what a year piece holds changes. */
export const YEAR_READ = 2;
const LOCK_SECONDS = 15 * 60;
const KEEP_SECONDS = 60 * 24 * 3600;

const yearCacheKey = (origin: string, login: string, year: number) =>
  new Request(`${origin}/api/profile/${login.toLowerCase()}/${year}?read=${YEAR_READ}`);

/**
 * One year as a signed piece: from the cache when the year is over and was read before, otherwise from
 * GitHub (and kept, for a finished year). `keep` is how the caller waits for the cache write.
 */
export async function yearPiece(env: Env, gh: GitHub, origin: string, login: string, year: number, now: number, keep: (p: Promise<unknown>) => void): Promise<{ res: Response; piece: Signed }> {
  const thisYear = new Date(now * 1000).getUTCFullYear();
  const cache = typeof caches === 'undefined' ? null : caches.default;
  const key = yearCacheKey(origin, login, year);
  if (year < thisYear) {
    const hit = await cache?.match(key);
    if (hit) return { res: hit, piece: ((await hit.clone().json()) as { piece: Signed }).piece };
  }
  const { header, repos } = await readYear(gh, login, year, now);
  const piece = await sign(env.GITHUB_TOKEN!, header, { repos });
  const res = json({ piece });
  if (cache && year < thisYear) {
    const kept = new Response(JSON.stringify({ piece }), res);
    kept.headers.set('cache-control', 'public, max-age=2592000');
    keep(cache.put(key, kept));
  }
  return { res, piece };
}

/**
 * Reads the person again and saves it, unless another refresh started in the last quarter of an hour.
 * Returns whether a new copy was saved. Any failure leaves the old copy as it was.
 */
export async function refreshProfile(env: Env, origin: string, login: string, keep: (p: Promise<unknown>) => void): Promise<boolean> {
  if (!env.REPLAYS || !env.GITHUB_TOKEN) return false;
  const ready = env as Env & { REPLAYS: KVNamespace; GITHUB_TOKEN: string };
  const lock = `refreshing:v1:${login.toLowerCase()}`;
  // cards asked for together usually land in the same worker, which the set catches at once; the stored
  // lock covers the others (it can't be taken atomically, so two workers may still both read, rarely)
  // taken before anything is awaited, so cards that arrive together can't all get past it
  if (running.has(lock)) return false;
  running.add(lock);
  try {
    if (await env.REPLAYS.get(lock)) return false;
    await env.REPLAYS.put(lock, '1', { expirationTtl: LOCK_SECONDS });
    return await refresh(ready, origin, login, keep);
  } finally {
    running.delete(lock);
  }
}

const running = new Set<string>();

async function refresh(env: Env & { REPLAYS: KVNamespace; GITHUB_TOKEN: string }, origin: string, login: string, keep: (p: Promise<unknown>) => void): Promise<boolean> {
  try {
    const gh = gitHub(env.GITHUB_TOKEN);
    const now = Math.floor(Date.now() / 1000);
    const { user, remaining } = await readUser(gh, login, now);
    // leave the allowance to people building replays on the page
    if (!user.years.length || (remaining !== null && remaining < 500)) return false;
    const signed: Signed[] = [await sign(env.GITHUB_TOKEN, user)];
    for (const year of user.years) signed.push((await yearPiece(env, gh, origin, user.login, year, now, keep)).piece);
    const pieces = signed.map((s) => decodePiece(s.body) as unknown as ProfilePiece);
    const profile = profileFromPieces(pieces);
    const list = profile.committed.slice(0, DETAIL_REPOS).map((r) => r.repo);
    if (list.length) {
      try {
        const header: ReposHeader = { kind: 'repos', login: user.login, readAt: now };
        signed.push(await sign(env.GITHUB_TOKEN, header, { repos: await readRepos(gh, list) }));
      } catch {
        // the profile is still worth saving without what its repos are made of
      }
    }
    const builtAt = new Date(now * 1000).toISOString();
    await env.REPLAYS.put(profileKey(user.login), encodeBundle(builtAt, encodePieces(signed)), { expirationTtl: KEEP_SECONDS, metadata: { builtAt, build: PROFILE_FORMAT } satisfies BundleMeta });
    return true;
  } catch {
    return false;
  }
}
