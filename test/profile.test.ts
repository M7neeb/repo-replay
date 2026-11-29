import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeGitHub, memoryKV, type FakeUser } from './fakeGitHub';
import { apiFor } from './app';
import { loadProfile } from '../src/lib/profileBuild';
import { LoadError } from '../src/lib/build';
import { decodePieces, encodePieces } from '../shared/bundle';
import type { Env } from '../server/env';

const DAY = 86400;
const at = (iso: string) => Date.parse(iso) / 1000;
// a busy repo: a commit on 250 days of 2024, so GitHub lists that year in three pages
const busy: [string, number, number][] = Array.from({ length: 250 }, (_, i) => ['ana/big', at('2024-01-01T12:00:00Z') + i * DAY, 2]);
const ana: FakeUser = {
  login: 'ana',
  name: 'Ana',
  createdAt: at('2019-05-01T00:00:00Z'),
  followers: 12,
  repos: [{ name: 'notes', createdAt: at('2022-03-01T00:00:00Z'), stars: 30 }, { name: 'big', createdAt: at('2023-06-01T00:00:00Z'), stars: 5 }],
  pullRequests: 4,
  days: [
    ['ana/notes', at('2022-03-02T10:00:00Z'), 3],
    ['ana/notes', at('2022-03-09T10:00:00Z'), 1],
    ['acme/widget', at('2023-07-04T10:00:00Z'), 5],
    ['ana/secret-plans', at('2023-07-05T10:00:00Z'), 7, true],
    ...busy,
  ],
};

let gh: ReturnType<typeof fakeGitHub>;
let env: Env;
let kv: ReturnType<typeof memoryKV>;
beforeEach(() => {
  gh = fakeGitHub([], { users: [ana] });
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => gh.fetch(String(input), init));
  kv = memoryKV();
  env = { GITHUB_TOKEN: 'test-token', REPLAYS: kv.kv };
});
afterEach(() => vi.unstubAllGlobals());

it('reads a person year by year, keeps every public commit and saves it', async () => {
  const log: string[] = [];
  const out = await loadProfile('ana', { api: apiFor(env, log) });
  const p = out.profile;
  expect(out.saved).toBe(true);
  expect(p.years.map((y) => y.year)).toEqual([2022, 2023, 2024]);
  expect(p.committed.map((r) => [r.repo, r.commits])).toEqual([['ana/big', 500], ['acme/widget', 5], ['ana/notes', 4]]);
  // every commit lands in a week, and the weeks add up to the totals
  expect(p.weeks.reduce((a, b) => a + b, 0)).toBe(509);
  expect(p.totals).toMatchObject({ commits: 516, pullRequests: 12, unplaced: 0 });
  expect(p.stars).toBe(35);
  expect(p.followers).toBe(12);
  expect(log.filter((l) => /^\/api\/profile\/ana\/\d{4}$/.test(l))).toHaveLength(3);
  // the second time it comes straight from the saved copy
  const calls = gh.calls.length;
  const again = await loadProfile('ana', { api: apiFor(env) });
  expect(again.cached).toBe(true);
  expect(again.profile.committed).toEqual(p.committed);
  expect(gh.calls.length).toBe(calls);
});

it('never names a private repo, but counts its commits as placed', async () => {
  await loadProfile('ana', { api: apiFor(env) });
  const stored = [...kv.store].find(([k]) => k.startsWith('profile:'))![1].value;
  expect(stored).not.toContain('secret-plans');
  const year = await (await apiFor(env)('/api/profile/ana/2023')).text();
  expect(year).not.toContain('secret-plans');
  const header = JSON.parse(JSON.parse(year).piece.body.split('\n')[0]);
  expect(header).toMatchObject({ commits: 12, unplaced: 0 });
});

it('refuses a saved profile someone changed on the way', async () => {
  await loadProfile('ana', { api: apiFor(env) });
  const stored = [...kv.store].find(([k]) => k.startsWith('profile:'))![1].value;
  const pieces = decodePieces(stored.slice(stored.indexOf('\n') + 1))!;
  const forged = pieces.map((s) => ({ ...s, body: s.body.replace('"commits":500', '"commits":50000') }));
  const res = await apiFor(env)('/api/profile', { method: 'POST', body: encodePieces(forged) });
  expect(res.status).toBe(422);
  // and one with a year left out
  const short = await apiFor(env)('/api/profile', { method: 'POST', body: encodePieces(pieces.slice(0, -1)) });
  expect(short.status).toBe(422);
});

it('says when there is no such person', async () => {
  await expect(loadProfile('nobody-here', { api: apiFor(env) })).rejects.toMatchObject({ kind: 'not_found' });
  expect(LoadError).toBeDefined();
});

it('shows a repo that copies another’s commits week for week only once', async () => {
  const days = (repo: string, every: number) => Array.from({ length: 30 }, (_, i) => [repo, at('2021-02-01T12:00:00Z') + i * every * DAY, 2] as [string, number, number]);
  const bob: FakeUser = {
    login: 'bob',
    createdAt: at('2020-01-01T00:00:00Z'),
    days: [...days('rollup/rollup', 3), ...days('rollup/rollup-docs-az', 3), ...days('bob/own', 5), ['bob/tiny', at('2021-02-01T12:00:00Z'), 2], ['bob/tiny-copy', at('2021-02-01T12:00:00Z'), 2]],
  };
  gh = fakeGitHub([], { users: [bob] });
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => gh.fetch(String(input), init));
  const { profile } = await loadProfile('bob', { api: apiFor(env) });
  expect(profile.copies).toEqual([{ repo: 'rollup/rollup-docs-az', of: 'rollup/rollup', commits: 60 }]);
  // two commits in the same week can match by chance, so small repos are never called copies
  expect(profile.committed.map((r) => r.repo)).toEqual(['bob/own', 'rollup/rollup', 'bob/tiny', 'bob/tiny-copy']);
  // the weeks count each history once; GitHub's own total still has every copy
  expect(profile.weeks.reduce((a, b) => a + b, 0)).toBe(124);
  expect(profile.totals.commits).toBe(184);
});

it('draws a person’s README card in both styles from their saved profile', async () => {
  const { xmlProblems } = await import('./xml');
  await loadProfile('ana', { api: apiFor(env) });
  for (const q of ['', '?theme=dark', '?style=graph', '?style=graph&theme=dark']) {
    const res = await apiFor(env)(`/api/card/ana.svg${q}`);
    const text = await res.text();
    expect(res.headers.get('content-type'), q).toContain('image/svg+xml');
    expect(xmlProblems(text), q).toEqual([]);
    expect(text, q).toContain('<tspan font-weight="700">ana</tspan>');
    expect(text, q).toContain('commits by');
    expect(text, q).not.toContain('files in');
    expect(text, q).not.toContain('secret-plans');
    // repos are named as repos, not as folders
    expect(text, q).not.toContain('big/');
    expect(text, q).toContain('>big<');
    // a few years of weekly rows are thinned out for the card
    expect((text.match(/commits by /g) ?? []).length, q).toBeLessThanOrEqual(62);
  }
});

it('shows how to make the card for a person nobody has replayed yet', async () => {
  const text = await (await apiFor(env)('/api/card/nobody-yet.svg')).text();
  expect(text).toContain('No replay of this profile yet');
  expect(text).toContain('/nobody-yet once to make it');
  expect((await apiFor(env)('/api/card/-bad.svg')).status).toBe(404);
});
