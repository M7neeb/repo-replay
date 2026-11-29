import { decodeBundle, type BundleMeta } from '../shared/bundle';
import { decodePiece } from '../shared/pieces';
import { assembleProfile, PROFILE_FORMAT, profileKey, type Profile, type UserHeader, type YearData, type YearHeader } from '../shared/profile';
import type { Env } from './env';

/** The saved profile of a person, however old, for the README card. Null when there is none. */
export async function savedProfile(env: Env, login: string): Promise<Profile | null> {
  if (!env.REPLAYS) return null;
  const { value, metadata } = await env.REPLAYS.getWithMetadata<BundleMeta>(profileKey(login));
  if (!value || (metadata?.build ?? 0) < PROFILE_FORMAT) return null;
  const bundle = decodeBundle(value);
  if (!bundle) return null;
  const pieces = bundle.pieces.map((s) => decodePiece(s.body) as unknown as UserHeader | (YearHeader & YearData));
  const user = pieces.find((p): p is UserHeader => p.kind === 'user');
  return user ? assembleProfile(user, pieces.filter((p): p is YearHeader & YearData => p.kind === 'year')) : null;
}
