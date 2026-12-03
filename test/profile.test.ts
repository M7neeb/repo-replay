import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGitHub, memoryKV, type FakeUser } from './fakeGitHub';
import { apiFor } from './app';
import { readPng } from './png';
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
  const lastYear = pieces.findLastIndex((p) => p.body.includes('"kind":"year"'));
  const short = await apiFor(env)('/api/profile', { method: 'POST', body: encodePieces(pieces.filter((_, i) => i !== lastYear)) });
  expect(short.status).toBe(422);
  // what the repos are made of can't be changed either
  const details = pieces.map((s) => (s.body.includes('"kind":"repos"') ? { ...s, body: s.body.replace('TypeScript', 'COBOL') } : s));
  expect(details.some((s) => s.body.includes('COBOL'))).toBe(true);
  expect((await apiFor(env)('/api/profile', { method: 'POST', body: encodePieces(details) })).status).toBe(422);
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
    expect(text, q).not.toContain('>big/<');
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

describe('a shared person link', () => {
  const html = '<title>repo-replay</title><meta name="description" content=""><meta property="og:title" content=""><meta property="og:description" content=""><meta property="og:image" content=""><meta property="og:image:alt" content="">';
  const withPage = (e: Env): Env => ({ ...e, ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }) } as unknown as Fetcher });
  const meta = (doc: string, key: string) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(doc)?.[1];

  it('shows their name, numbers and own picture once they have a replay', async () => {
    await loadProfile('ana', { api: apiFor(env) });
    const doc = await (await apiFor(withPage(env))('/ana')).text();
    expect(doc).toContain('<title>ana · repo-replay</title>');
    expect(meta(doc, 'og:title')).toBe('Ana (ana) on GitHub, year by year');
    expect(meta(doc, 'og:description')).toMatch(/^[\d,]+ commits to 3 repos since Feb 2022\. /);
    // private repos are counted by GitHub but never named
    expect(doc).not.toContain('secret-plans');
    const image = meta(doc, 'og:image')!;
    expect(image).toMatch(/^https:\/\/repo-replay\.test\/api\/og\/ana\.png\?v=\d+$/);

    const res = await apiFor(env)(new URL(image).pathname + new URL(image).search);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=604800');
    const img = readPng(new Uint8Array(await res.arrayBuffer()));
    expect([img.w, img.h]).toEqual([1200, 630]);
    expect((await apiFor(env)('/api/og/ana.png?v=1')).headers.get('cache-control')).toBe('public, max-age=3600');
  });

  it('falls back to the site picture before their first replay, and leaves files alone', async () => {
    const doc = await (await apiFor(withPage(env))('/nobody-yet')).text();
    expect(meta(doc, 'og:title')).toBe('nobody-yet on GitHub, year by year');
    expect(meta(doc, 'og:image')).toBe('https://repo-replay.test/preview.png');
    const og = await apiFor(env)('/api/og/nobody-yet.png');
    expect(og.status).toBe(302);
    expect((await apiFor(env)('/api/og/-bad.png')).status).toBe(404);
    for (const path of ['/preview.png', '/robots.txt', '/api', '/assets', '/explore']) expect(await (await apiFor(withPage(env))(path)).text(), path).toBe('static');
  });
});

describe('a year in review', () => {
  const html = '<title>repo-replay</title><meta name="description" content=""><meta property="og:title" content=""><meta property="og:description" content=""><meta property="og:image" content=""><meta property="og:image:alt" content="">';
  const withPage = (e: Env): Env => ({ ...e, ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }) } as unknown as Fetcher });
  const meta = (doc: string, key: string) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(doc)?.[1];

  it('gives a year’s link its recap and picture', async () => {
    await loadProfile('ana', { api: apiFor(env) });
    const doc = await (await apiFor(withPage(env))('/ana?year=2024')).text();
    expect(doc).toContain('<title>ana in 2024 · repo-replay</title>');
    expect(meta(doc, 'og:title')).toBe('Ana (ana): 2024 on GitHub');
    expect(meta(doc, 'og:description')).toMatch(/^In 2024: 500 commits to 1 repo\. That's \d+ times as many as 2023\. Top repo: big, 500 commits\.$/);
    const image = meta(doc, 'og:image')!.replace(/&amp;/g, '&');
    expect(image).toMatch(/\/api\/og\/ana\.png\?year=2024&v=\d+$/);
    const png = await apiFor(env)(new URL(image).pathname + new URL(image).search);
    expect(png.headers.get('content-type')).toBe('image/png');
    expect(png.headers.get('cache-control')).toBe('public, max-age=604800');
  });

  it('falls back to the whole history for a year with nothing in it', async () => {
    await loadProfile('ana', { api: apiFor(env) });
    const doc = await (await apiFor(withPage(env))('/ana?year=2011')).text();
    expect(meta(doc, 'og:title')).toBe('Ana (ana) on GitHub, year by year');
  });

  it('draws a README card for one year, and says so when the year has nothing', async () => {
    await loadProfile('ana', { api: apiFor(env) });
    const year = await (await apiFor(env)('/api/card/ana.svg?year=2022')).text();
    expect(year).toContain('commits by');
    expect(year).not.toContain('>big<');
    const all = await (await apiFor(env)('/api/card/ana.svg')).text();
    expect(all).toContain('>big<');
    expect(await (await apiFor(env)('/api/card/ana.svg?year=2011')).text()).toContain('No replay of this profile yet');
  });
});

it('learns what the busiest repos are made of, never naming private ones, and keeps it with the profile', async () => {
  const { profile, pieces } = await loadProfile('ana', { api: apiFor(env) });
  expect(pieces.some((p) => p.kind === 'repos')).toBe(true);
  expect(Object.keys(profile.details ?? {}).sort()).toEqual(['acme/widget', 'ana/big', 'ana/notes']);
  expect(profile.details!['ana/big']).toEqual({ repo: 'ana/big', folders: [['src', 3], ['docs', 1]], languages: [['TypeScript', 9000, '#3178c6'], ['CSS', 1000, '#663399']] });
  // the saved copy has it too, so the next visit doesn't ask again
  const again = await loadProfile('ana', { api: apiFor(env) });
  expect(again.cached).toBe(true);
  expect(again.profile.details?.['ana/big']).toBeDefined();
  expect(gh.calls.filter((c) => c === 'graphql:Repos')).toHaveLength(1);
});

it('catches a profile card up by itself once its saved copy is a day old', async () => {
  await loadProfile('ana', { api: apiFor(env) });
  const count = async (q = '') => /([\d,]+)<\/text><text[^>]*>commits by [A-Za-z]+ \d+<\/text><\/g>(?!.*commits by)/s.exec(await (await apiFor(env)(`/api/card/ana.svg${q}`)).text())?.[1];
  const before = await count();
  // a fresh copy is left alone
  expect(gh.calls.filter((c) => c === 'graphql:User')).toHaveLength(1);
  await count();
  expect(gh.calls.filter((c) => c === 'graphql:User')).toHaveLength(1);

  // a day later, Ana has committed more, and nobody has opened her replay
  const key = [...kv.store.keys()].find((k) => k.startsWith('profile:'))!;
  const old = kv.store.get(key)!;
  const dayAgo = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  kv.store.set(key, { value: old.value.replace(/^(repo-replay \d+ )\S+/, `$1${dayAgo}`), metadata: { ...(old.metadata as object), builtAt: dayAgo } });
  ana.days.push(['ana/notes', Date.now() / 1000 - 3600, 40]);
  try {
    // this view still shows what was saved, and reads her again in the background
    expect(await count()).toBe(before);
    expect(gh.calls.filter((c) => c === 'graphql:User')).toHaveLength(2);
    const after = await count();
    expect(Number(after!.replace(/,/g, ''))).toBe(Number(before!.replace(/,/g, '')) + 40);
    // the refreshed copy still has what her repos are made of
    expect(await (await apiFor(env)('/api/card/ana.svg?style=graph')).text()).toContain('big/src');
  } finally {
    ana.days.pop();
  }
});

it('shows a person’s new work on their card the same day: a copy over six hours old is read again', async () => {
  await loadProfile('ana', { api: apiFor(env) });
  const key = [...kv.store.keys()].find((k) => k.startsWith('profile:'))!;
  const old = kv.store.get(key)!;
  const savedHoursAgo = (hours: number) => {
    const at = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    kv.store.set(key, { value: old.value.replace(/^(repo-replay \d+ )\S+/, `$1${at}`), metadata: { ...(old.metadata as object), builtAt: at } });
  };
  const reads = () => gh.calls.filter((c) => c === 'graphql:User').length;
  const before = reads();
  savedHoursAgo(5);
  await apiFor(env)('/api/card/ana.svg');
  expect(reads()).toBe(before);
  savedHoursAgo(7);
  await apiFor(env)('/api/card/ana.svg');
  expect(reads()).toBe(before + 1);
});

it('reads a stale profile again only once, however many cards ask at the same time', async () => {
  await loadProfile('ana', { api: apiFor(env) });
  const key = [...kv.store.keys()].find((k) => k.startsWith('profile:'))!;
  const old = kv.store.get(key)!;
  const dayAgo = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  kv.store.set(key, { value: old.value.replace(/^(repo-replay \d+ )\S+/, `$1${dayAgo}`), metadata: { ...(old.metadata as object), builtAt: dayAgo } });
  // GitHub fetches a README's cards at the same moment: light, dark, each style
  await Promise.all([apiFor(env)('/api/card/ana.svg'), apiFor(env)('/api/card/ana.svg?style=graph'), apiFor(env)('/api/card/ana.svg?theme=dark')]);
  await apiFor(env)('/api/card/ana.svg');
  expect(gh.calls.filter((c) => c === 'graphql:User').length).toBeLessThanOrEqual(2);
});
