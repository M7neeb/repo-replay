import type { ApiError, StoreResponse } from '../../shared/api';
import { decodeBundle, encodePieces } from '../../shared/bundle';
import { decodePiece, type Signed } from '../../shared/pieces';
import { DETAIL_REPOS, profileFromPieces, type Profile, type ProfilePiece, type UserHeader } from '../../shared/profile';
import { call, LoadError, type Api } from './build';

export type ProfileProgress = { stage: 'start' } | { stage: 'years'; done: number; total: number } | { stage: 'save' };

export interface LoadedProfile {
  profile: Profile;
  /** what it was put together from, so any one year can be cut out of it */
  pieces: ProfilePiece[];
  cached: boolean;
  /** a saved copy shown because GitHub was busy */
  stale: boolean;
  saved: boolean;
}

const PARALLEL = 4;

async function readJson<T>(res: Response): Promise<T> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new LoadError('upstream');
  }
  if (!res.ok) {
    const e = body as Partial<ApiError>;
    throw new LoadError(e.error ?? 'upstream', e.retryAt);
  }
  return body as T;
}

async function send(api: Api, path: string, init?: RequestInit): Promise<Response> {
  try {
    return await api(path, init);
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new LoadError('offline');
  }
}

function fromPieces(signed: Signed[]): { profile: Profile; pieces: ProfilePiece[] } {
  const pieces = signed.map((s) => decodePiece(s.body) as unknown as ProfilePiece);
  if (!pieces.some((p) => p.kind === 'user')) throw new LoadError('upstream');
  return { profile: profileFromPieces(pieces), pieces };
}

/**
 * What their busiest repos are made of, as a signed piece, or null when GitHub can't say right now: the
 * replay works without it, it only adds folders to the graph and the languages.
 */
async function repoDetails(api: Api, login: string, profile: Profile): Promise<Signed | null> {
  const list = profile.committed.slice(0, DETAIL_REPOS).map((r) => r.repo);
  if (!list.length) return null;
  try {
    const res = await api(`/api/profile/${login}/repos?list=${list.map(encodeURIComponent).join(',')}`);
    if (!res.ok) return null;
    return ((await res.json()) as { piece: Signed }).piece;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    return null;
  }
}

/** A person's public history: the saved copy when it's recent, otherwise read year by year and saved. */
export async function loadProfile(
  login: string,
  opts: { api?: Api; onProgress?: (p: ProfileProgress) => void; signal?: AbortSignal; wait?: (ms: number) => Promise<unknown> } = {},
): Promise<LoadedProfile> {
  const api: Api = opts.api ?? ((path, init) => fetch(path, { ...init, signal: opts.signal }));
  const progress = opts.onProgress ?? (() => {});
  progress({ stage: 'start' });
  const first = await send(api, `/api/profile/${login}`);
  if (first.ok && first.headers.get('x-replay-bundle') === '1') {
    const bundle = decodeBundle(await first.text());
    if (!bundle) throw new LoadError('upstream');
    let built = fromPieces(bundle.pieces);
    // copies saved before repo details existed get them now, for this visit
    if (!built.pieces.some((p) => p.kind === 'repos')) {
      const extra = await repoDetails(api, built.profile.login, built.profile);
      if (extra) built = fromPieces([...bundle.pieces, extra]);
    }
    return { ...built, cached: true, stale: first.headers.get('x-replay-stale') === '1', saved: true };
  }
  const start = await readJson<{ user: UserHeader; piece: Signed }>(first);
  const years = start.user.years;
  if (years.length === 0) throw new LoadError('empty');

  const signed: Signed[] = [start.piece];
  let done = 0;
  progress({ stage: 'years', done, total: years.length });
  let next = 0;
  const worker = async () => {
    while (next < years.length) {
      const y = years[next++];
      opts.signal?.throwIfAborted();
      const res = await call<{ piece: Signed }>(api, `/api/profile/${start.user.login}/${y}`, undefined, opts.wait);
      signed.push(res.piece);
      progress({ stage: 'years', done: ++done, total: years.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, years.length) }, worker));

  const details = await repoDetails(api, start.user.login, fromPieces(signed).profile);
  if (details) signed.push(details);
  const built = fromPieces(signed);
  progress({ stage: 'save' });
  let saved = false;
  try {
    const res = await send(api, '/api/profile', { method: 'POST', headers: { 'content-type': 'text/plain; charset=utf-8' }, body: encodePieces(signed) });
    saved = (await readJson<StoreResponse>(res)).saved;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }
  return { ...built, cached: false, stale: false, saved };
}
