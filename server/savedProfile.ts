import { decodeBundle, type BundleMeta } from '../shared/bundle';
import { decodePiece } from '../shared/pieces';
import { PROFILE_FORMAT, profileFromPieces, profileKey, type Profile, type ProfilePiece } from '../shared/profile';
import type { Env } from './env';

/** The saved profile of a person (or one year of it), however old, for the README card. Null when there is none. */
export async function savedProfile(env: Env, login: string, year?: number): Promise<Profile | null> {
  if (!env.REPLAYS) return null;
  const { value, metadata } = await env.REPLAYS.getWithMetadata<BundleMeta>(profileKey(login));
  if (!value || (metadata?.build ?? 0) < PROFILE_FORMAT) return null;
  const bundle = decodeBundle(value);
  if (!bundle) return null;
  const pieces = bundle.pieces.map((s) => decodePiece(s.body) as unknown as ProfilePiece);
  const user = pieces.find((p) => p.kind === 'user');
  if (!user || (year !== undefined && !user.years.includes(year))) return null;
  const profile = profileFromPieces(pieces, year);
  profile.savedAt = Date.parse(bundle.builtAt) / 1000;
  return profile;
}
