import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeGitHub, memoryKV, type FakeRepo } from './fakeGitHub';
import { apiFor } from './app';
import { loadReplay, loadSaved } from '../src/lib/build';
import { readPng } from './png';
import { withMeta } from '../server/share';
import type { Env } from '../server/env';

const DAY = 86400;
const NOW = Math.floor(Date.parse('2026-11-20T12:00:00Z') / 1000);
const repos: FakeRepo[] = [
  { owner: 'Acme', name: 'Widget', commits: 3000, files: 1800, firstAt: NOW - 1500 * DAY, headAt: NOW, people: 40 },
  { owner: 'big', name: 'kernel', commits: 250_000, files: 900, firstAt: NOW - 7000 * DAY, headAt: NOW, people: 300 },
];
const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
let env: Env;

beforeEach(() => {
  const gh = fakeGitHub(repos);
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => gh.fetch(String(input), init));
  env = {
    GITHUB_TOKEN: 'test-token',
    REPLAYS: memoryKV().kv,
    ASSETS: { fetch: async () => new Response(indexHtml, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } as unknown as Fetcher,
  };
});
afterEach(() => vi.unstubAllGlobals());

const meta = (html: string, key: string) => new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`).exec(html)?.[1];

it('gives a replay link the repo’s own title, description and picture', async () => {
  const { replay } = await loadReplay({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env) });
  const res = await apiFor(env)('/Acme/Widget');
  const html = await res.text();
  expect(res.status).toBe(200);
  // always checked again, but not "no-store", so Back can bring the page back instantly
  expect(res.headers.get('cache-control')).toBe('no-cache');
  expect(html).toContain('<title>Acme/Widget · repo-replay</title>');
  expect(meta(html, 'og:title')).toBe('How Acme/Widget grew');
  const files = replay.snapshots.at(-1)!.files.toLocaleString('en-US');
  expect(meta(html, 'og:description')).toBe(`${files} files and 3,000 commits since ${new Date(replay.repo.firstAt * 1000).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}. A short replay of how it grew, with the big moments marked.`);
  expect(meta(html, 'description')).toBe(meta(html, 'og:description'));
  expect(meta(html, 'og:image')).toBe(`https://repo-replay.test/api/og/Acme/Widget.png?v=${replay.repo.head.slice(0, 12)}`);
  expect(meta(html, 'twitter:card')).toBe('summary_large_image');
  // every tag replaced in place, none added twice
  expect(html.match(/<meta /g)?.length).toBe(indexHtml.match(/<meta /g)?.length);
  expect(html).toContain('<script type="module"');
}, 30_000);

it('shows the site’s picture for a repo nobody has replayed yet', async () => {
  const html = await (await apiFor(env)('/someone/unknown')).text();
  expect(meta(html, 'og:title')).toBe('How someone/unknown grew');
  expect(meta(html, 'og:image')).toBe('https://repo-replay.test/preview.png');
  expect(html).toContain('<title>someone/unknown · repo-replay</title>');
});

it('leaves other two-part paths to the static files', async () => {
  expect(await (await apiFor(env)('/api/replay')).text()).toBe('static');
  expect(await (await apiFor(env)('/bad..owner/x')).text()).toBe('static');
});

it('escapes whatever goes into the page head', () => {
  const html = withMeta(indexHtml, { title: 'a</title><script>', ogTitle: '"><script>', description: 'x" onload="y', image: 'https://e/?a=1&b=2', imageAlt: '<b>' });
  expect(html).not.toContain('<script>');
  expect(html).toContain('content="x&quot; onload=&quot;y"');
  expect(html).toContain('content="https://e/?a=1&amp;b=2"');
});

it('draws the share picture for a saved replay, and keeps it for a week when the link names the build', async () => {
  for (const r of repos) {
    const { replay } = await loadReplay({ owner: r.owner, name: r.name }, { api: apiFor(env) });
    const v = replay.repo.head.slice(0, 12);
    const res = await apiFor(env)(`/api/og/${r.owner}/${r.name}.png?v=${v}`);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=604800');
    const img = readPng(new Uint8Array(await res.arrayBuffer()));
    expect([img.w, img.h], r.name).toEqual([1200, 630]);
    expect(img.rows.length).toBe((1200 * 3 + 1) * 630);
    const old = await apiFor(env)(`/api/og/${r.owner}/${r.name}.png?v=000000000000`);
    expect(old.headers.get('cache-control')).toBe('public, max-age=3600');
  }
}, 60_000);

it('sends the site picture for repos without a replay, and refuses odd names', async () => {
  const res = await apiFor(env)('/api/og/someone/unknown.png');
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe('https://repo-replay.test/preview.png');
  expect((await apiFor(env)('/api/og/someone/unknown.svg')).status).toBe(404);
  expect((await apiFor(env)('/api/og/-bad/x.png')).status).toBe(404);
});

it('hands out saved replays without asking GitHub, as text the network can compress', async () => {
  const { replay } = await loadReplay({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env) });
  const log: string[] = [];
  const calls = vi.fn();
  vi.stubGlobal('fetch', calls);
  const again = await loadSaved({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env, log) });
  expect(calls).not.toHaveBeenCalled();
  expect(again?.repo).toEqual(replay.repo);
  expect(again?.snapshots).toEqual(replay.snapshots);
  const res = await apiFor(env)('/api/saved/Acme/Widget');
  expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  expect(await loadSaved({ owner: 'someone', name: 'unknown' }, { api: apiFor(env) })).toBeNull();
}, 30_000);

it('sends a saved copy from the start endpoint as compressible text too', async () => {
  await loadReplay({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env) });
  const res = await apiFor(env)('/api/replay/Acme/Widget');
  expect(res.headers.get('x-replay-bundle')).toBe('1');
  expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  const loaded = await loadReplay({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env) });
  expect(loaded.cached).toBe(true);
}, 30_000);

it('puts the repo’s numbers under its name on the share picture, as many as fit', async () => {
  const { subtitle } = await import('../server/og');
  const model = { t0: Date.UTC(2016, 10, 1) / 1000, t1: Date.UTC(2026, 10, 1) / 1000 } as Parameters<typeof subtitle>[0];
  const all = () => true;
  expect(subtitle(model, { stars: 89_854, forks: 6012, npm: { name: 'svelte', weekly: 9_755_025 } }, all)).toEqual(['Nov 2016 to Nov 2026', '89.9k stars', '9.8M npm downloads a week']);
  // no package: forks instead; no stars at all: just the span
  expect(subtitle(model, { stars: 1, forks: 1 }, all)).toEqual(['Nov 2016 to Nov 2026', '1 star', '1 fork']);
  expect(subtitle(model, { stars: 0 }, all)).toEqual(['Nov 2016 to Nov 2026']);
  // too wide: the numbers go from the end, the span always stays
  expect(subtitle(model, { stars: 5, npm: { name: 'x', weekly: 10 } }, (p) => p.length < 3)).toEqual(['Nov 2016 to Nov 2026', '5 stars']);
  expect(subtitle(model, { stars: 5 }, () => false)).toEqual(['Nov 2016 to Nov 2026']);
});

it('keeps long names inside the share picture', async () => {
  const { ogPng } = await import('../server/og');
  const { chartModelFrom } = await import('../shared/chart');
  const t0 = Date.UTC(2020, 0, 1) / 1000;
  const names = ['Claude-model-router', 'download-organizer', 'a-really-quite-long-repository-name', 'site'];
  const snaps = [1, 2, 3].map((i) => ({ at: t0 + i * 90 * DAY, files: 0, truncated: false, counts: new Map(names.map((n, k) => [n, (k + 1) * 10 * i] as [string, number])) }));
  snaps.forEach((s) => (s.files = [...s.counts.values()].reduce((a, b) => a + b, 0)));
  const repo = { owner: 'ana', name: 'ana', description: null, stars: 0, branch: 'main', head: 'a'.repeat(40), headAt: t0 + 270 * DAY, firstAt: t0, commits: 9, sampled: false };
  const img = readPng(await ogPng({ ...chartModelFrom(repo, snaps, []), person: true }));
  const stride = img.w * 3 + 1;
  // the last 24 px of every row are the background: nothing runs off the edge
  for (let y = 0; y < img.h; y++) {
    expect(img.rows[y * stride], `filter on row ${y}`).toBe(0);
    for (let x = img.w - 24; x < img.w; x++) {
      const i = y * stride + 1 + x * 3;
      expect([img.rows[i], img.rows[i + 1], img.rows[i + 2]], `at ${x},${y}`).toEqual([255, 255, 255]);
    }
  }
});

it('gives a race link both names, and their numbers once both are replayed', async () => {
  const before = await (await apiFor(env)('/compare?a=Acme/Widget&b=big/kernel')).text();
  expect(before).toContain('<title>Widget vs kernel · repo-replay</title>');
  expect(meta(before, 'og:description')).toContain('two GitHub projects raced');
  await loadReplay({ owner: 'Acme', name: 'Widget' }, { api: apiFor(env) });
  await loadReplay({ owner: 'big', name: 'kernel' }, { api: apiFor(env) });
  const after = await (await apiFor(env)('/compare?a=Acme/Widget&b=big/kernel')).text();
  expect(meta(after, 'og:title')).toBe('Widget vs kernel, raced');
  const image = meta(after, 'og:image')!.replace(/&amp;/g, '&');
  expect(image).toMatch(/\/api\/og-race\?a=Acme\/Widget&b=big\/kernel&v=[0-9a-f]{16}$/);
  const png = await apiFor(env)(new URL(image).pathname + new URL(image).search);
  expect(png.headers.get('content-type')).toBe('image/png');
  expect(png.headers.get('cache-control')).toBe('public, max-age=604800');
  const img = readPng(new Uint8Array(await png.arrayBuffer()));
  expect([img.w, img.h]).toEqual([1200, 630]);
  expect((await apiFor(env)('/api/og-race?a=Acme/Widget&b=nobody/here')).status).toBe(302);
  expect((await apiFor(env)('/api/og-race?a=bad')).status).toBe(404);
  expect(meta(after, 'og:description')).toMatch(/^Widget: 3,000 commits and [\d,]+ files\. kernel: 250,000 commits and [\d,]+ files\./);
  // a name that says nothing alone gets its owner, as on the page
  expect(await (await apiFor(env)('/compare?a=react/react&b=vuejs/core')).text()).toContain('<title>react vs vuejs/core · repo-replay</title>');
  // a page with no pair is the plain page
  expect(await (await apiFor(env)('/compare')).text()).toContain('<title>repo-replay</title>');
}, 60_000);
