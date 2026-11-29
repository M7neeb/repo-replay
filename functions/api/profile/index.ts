import type { Env } from '../../../server/env';
import { fail, json } from '../../../server/http';
import { verify } from '../../../server/sign';
import { decodePieces, encodeBundle, type BundleMeta } from '../../../shared/bundle';
import { decodePiece } from '../../../shared/pieces';
import { assembleProfile, MAX_YEARS, PROFILE_FORMAT, ProfileError, profileKey, type UserHeader, type YearData, type YearHeader } from '../../../shared/profile';

const MAX_BODY = 2 * 1024 * 1024;
const KEEP_SECONDS = 60 * 24 * 3600;

// The page sends back the signed user and year pieces (and what their repos are made of); only what this
// server read is kept.
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.GITHUB_TOKEN) return fail('not_configured');
  const text = await request.text();
  if (text.length > MAX_BODY) return fail('rejected', { message: 'too large' });
  const signed = decodePieces(text);
  if (!signed || signed.length < 1 || signed.length > MAX_YEARS + 2) return fail('bad_request');
  if ((await Promise.all(signed.map((s) => verify(env.GITHUB_TOKEN!, s)))).includes(false)) return fail('rejected', { message: 'bad signature' });

  let login: string;
  try {
    const pieces = signed.map((s) => decodePiece(s.body) as unknown as (UserHeader | (YearHeader & YearData)));
    const users = pieces.filter((p): p is UserHeader => p.kind === 'user');
    if (users.length !== 1) return fail('rejected', { message: 'one person per profile' });
    // what their repos are made of is optional, but only one of it, and only theirs
    const details = pieces.filter((p) => (p as { kind: string }).kind === 'repos') as unknown as { login: string }[];
    if (details.length > 1 || details.some((d) => d.login.toLowerCase() !== users[0].login.toLowerCase())) return fail('rejected', { message: 'repo details out of place' });
    assembleProfile(users[0], pieces.filter((p): p is YearHeader & YearData => p.kind === 'year'));
    login = users[0].login;
  } catch (err) {
    if (err instanceof ProfileError) return fail('rejected', { message: err.message });
    return fail('bad_request');
  }
  if (!env.REPLAYS) return json({ saved: false });
  const builtAt = new Date().toISOString();
  try {
    await env.REPLAYS.put(profileKey(login), encodeBundle(builtAt, text), { expirationTtl: KEEP_SECONDS, metadata: { builtAt, build: PROFILE_FORMAT } satisfies BundleMeta });
    return json({ saved: true });
  } catch {
    return json({ saved: false });
  }
};
