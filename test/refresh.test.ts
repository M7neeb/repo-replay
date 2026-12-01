import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeGitHub, memoryKV, type FakeRepo } from './fakeGitHub';
import { apiFor } from './app';
import { loadReplay } from '../src/lib/build';
import { refreshCards } from '../src/lib/refresh';
import { noteCardShown } from '../server/cards';
import { latestKey, replayKey } from '../shared/replay';
import type { Env } from '../server/env';

const DAY = 86400;
const NOW = Math.floor(Date.parse('2026-11-20T12:00:00Z') / 1000);
const repos: FakeRepo[] = [
  { owner: 'ana', name: 'notes', commits: 3, files: 2, firstAt: NOW - 20 * DAY, headAt: NOW - DAY },
  { owner: 'Acme', name: 'Widget', commits: 300, files: 180, firstAt: NOW - 500 * DAY, headAt: NOW },
];
let env: Env;
let kv: ReturnType<typeof memoryKV>;
let gh: ReturnType<typeof fakeGitHub>;

beforeEach(() => {
  gh = fakeGitHub(repos);
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => gh.fetch(String(input), init));
  kv = memoryKV();
  env = { GITHUB_TOKEN: 'test-token', REPLAYS: kv.kv };
});
afterEach(() => vi.unstubAllGlobals());

const listed = async () => ((await (await apiFor(env)('/api/cards')).json()) as { repos: string[] }).repos.sort();

it('notes the repos whose cards are shown, only once a week, and only ones with a saved replay', async () => {
  const api = apiFor(env);
  await api('/api/card/acme/widget.svg');
  expect(await listed()).toEqual([]);
  await loadReplay({ owner: 'acme', name: 'widget' }, { api });
  await loadReplay({ owner: 'ana', name: 'notes' }, { api });
  await api('/api/card/acme/widget.svg');
  await api('/api/card/ana/notes.svg?theme=dark&style=graph');
  // as GitHub spells them, whatever the README asked for
  expect(await listed()).toEqual(['Acme/Widget', 'ana/notes']);
  const writes = kv.writes();
  await api('/api/card/acme/widget.svg?theme=dark');
  expect(kv.writes()).toBe(writes);
  // a week later it is noted again, so it stays on the list while the card is still shown
  await noteCardShown(env, 'Acme', 'Widget', Date.now() / 1000 + 8 * DAY);
  expect(kv.writes()).toBe(writes + 1);
});

it('rebuilds the repos with newer commits each night and leaves the rest', async () => {
  const api = apiFor(env);
  for (const [owner, name] of [['ana', 'notes'], ['acme', 'widget']]) {
    await loadReplay({ owner, name }, { api });
    await api(`/api/card/${owner}/${name}.svg`);
  }
  // the widget's copy was saved at an older commit
  const [key, entry] = [...kv.store].find(([k]) => k.startsWith('replay:v1:acme/widget@'))!;
  const older = 'e'.repeat(40);
  kv.store.delete(key);
  kv.store.set(replayKey({ owner: 'Acme', name: 'Widget', head: older }), entry);
  kv.store.set(latestKey('Acme', 'Widget'), { value: older, metadata: null });

  const report = await refreshCards(api);
  expect(report).toEqual({ current: ['ana/notes'], rebuilt: ['Acme/Widget'], failed: [] });
  // the card now draws from the new copy
  expect(kv.store.get(latestKey('Acme', 'Widget'))!.value).not.toBe(older);
});

it('stops for the night when GitHub’s allowance runs low', async () => {
  const api = apiFor(env);
  for (const [owner, name] of [['ana', 'notes'], ['acme', 'widget']]) {
    await loadReplay({ owner, name }, { api });
    await api(`/api/card/${owner}/${name}.svg`);
  }
  gh.state.graphqlLeft = 0;
  const report = await refreshCards(api);
  expect(report.stopped).toBe('GitHub is busy');
  expect(report.rebuilt).toEqual([]);
});
