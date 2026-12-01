import type { Page, Route } from '@playwright/test';
import { bucketEdges, BUCKETS, encodePiece, pieceKey, type Header } from '../shared/pieces';
import { encodeBundle, encodePieces } from '../shared/bundle';
import type { RepoInfo } from '../shared/replay';

// Fake server answers for the page. Signatures are dummies: only the server checks them.
const DAY = 24 * 3600;
const headAt = Date.parse('2026-11-20T12:00:00Z') / 1000;
const firstAt = Date.parse('2016-11-26T09:00:00Z') / 1000;
const sha = (n: number) => n.toString(16).padStart(40, '0');

export function fakeRepo(owner = 'sveltejs', name = 'svelte'): { repo: RepoInfo; pieces: { header: Header; data: object }[] } {
  const head = sha(1);
  const repo: RepoInfo = { owner, name, description: 'Cybernetically enhanced web apps', stars: 81234, branch: 'main', head, headAt, firstAt, commits: 4, sampled: false };
  const key = pieceKey(owner, name, head);
  const authors = [{ name: 'Rich', login: 'rich', avatar: null }, { name: 'Simon', login: 'simon', avatar: null }];
  const commits = [
    [sha(1), headAt, 50, 10, 3, 1],
    [sha(2), headAt - 400 * DAY, 400, 20, 9, 0],
    [sha(3), firstAt + 30 * DAY, 120, 5, 4, 1],
    [sha(4), firstAt, 900, 0, 12, 0],
  ] as const;
  const tree = (s: string, files: number) => ({
    header: { kind: 'tree', key, sha: s, depth: 1, files, bytes: files * 100, truncated: false, part: 0, parts: 1 } as Header,
    data: { entries: [['README.md', 100, 1], ['src/', (files - 1) * 100, files - 1]] },
  });
  return {
    repo,
    pieces: [
      { header: { kind: 'repo', key, repo }, data: {} },
      {
        header: { kind: 'commits', key, after: null, next: null, shas: commits.map((c) => c[0]) },
        data: { authors, rows: commits.map(([, at, add, del, files, a]) => [at, add, del, files, a]) },
      },
      tree(sha(4), 12),
      tree(sha(2), 140),
      tree(sha(1), 212),
    ],
  };
}

const signed = (p: { header: Header; data: object }) => ({ body: encodePiece(p.header, p.data), sig: '0'.repeat(64) });

// A long history as the server samples it: 60 time slices with 100 commits each, and the latest files.
function sampledRepo(owner: string, name: string) {
  const { repo: base, pieces } = fakeRepo(owner, name);
  const repo: RepoInfo = { ...base, commits: BUCKETS * 100, sampled: true };
  const key = pieceKey(owner, name, repo.head);
  const edges = bucketEdges(repo.firstAt, repo.headAt, BUCKETS);
  const buckets = edges.slice(0, -1).map((since, i) => ({ since, until: edges[i + 1] - 1, count: 100, shas: i === BUCKETS - 1 ? [repo.head] : [] }));
  const samples = buckets.map((_, i) => (i === BUCKETS - 1 ? [[repo.headAt, 50, 10, 3, 0]] : []));
  return {
    pieces: [
      { header: { kind: 'repo', key, repo } as Header, data: {} },
      { header: { kind: 'buckets', key, from: 0, buckets } as Header, data: { authors: [{ name: 'Rich', login: 'rich', avatar: null }], samples } },
      pieces.at(-1)!,
    ],
  };
}

export async function serveSaved(page: Page, owner = 'sveltejs', name = 'svelte', opts: { sampled?: boolean } = {}) {
  const { pieces } = opts.sampled ? sampledRepo(owner, name) : fakeRepo(owner, name);
  await page.route(`**/api/replay/${owner}/${name}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'x-replay-bundle': '1' }, body: encodeBundle('2026-11-25T10:00:00.000Z', encodePieces(pieces.map(signed))) }),
  );
}

/** A copy saved a year before the newest commit, as /api/saved hands it out while a new build runs. */
export async function serveOlderSaved(page: Page, owner = 'sveltejs', name = 'svelte') {
  const { repo: now, pieces } = fakeRepo(owner, name);
  const repo: RepoInfo = { ...now, head: sha(2), headAt: headAt - 400 * DAY, commits: 3 };
  const key = pieceKey(owner, name, repo.head);
  const [, commits, first, middle] = pieces;
  const c = commits.header as Extract<Header, { kind: 'commits' }>;
  const data = commits.data as { authors: object[]; rows: unknown[] };
  const older = [
    { header: { kind: 'repo', key, repo } as Header, data: {} },
    { header: { ...c, key, shas: c.shas.slice(1) } as Header, data: { ...data, rows: data.rows.slice(1) } },
    { header: { ...first.header, key } as Header, data: first.data },
    { header: { ...middle.header, key } as Header, data: middle.data },
  ];
  await page.route(`**/api/saved/${owner}/${name}`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'x-replay-bundle': '1' }, body: encodeBundle('2025-10-20T10:00:00.000Z', encodePieces(older.map(signed))) }),
  );
}

/** The saved replay the home page shows as its example. */
export async function serveShowcase(page: Page) {
  const { pieces } = fakeRepo();
  await page.route('**/api/saved/sveltejs/svelte', (route) =>
    route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'x-replay-bundle': '1' }, body: encodeBundle('2026-11-25T10:00:00.000Z', encodePieces(pieces.map(signed))) }),
  );
}

export async function serveBuild(page: Page, opts: { slow?: boolean } = {}) {
  const { repo, pieces } = fakeRepo();
  const [repoPiece, commits, ...trees] = pieces.map(signed);
  const wait = () => (opts.slow ? new Promise((r) => setTimeout(r, 400)) : Promise.resolve());
  await page.route('**/api/replay/sveltejs/svelte', async (route) => {
    await wait();
    await route.fulfill({ json: { status: 'build', repo, piece: repoPiece } });
  });
  await page.route('**/api/history?*', async (route) => {
    await wait();
    await route.fulfill({ json: { piece: commits } });
  });
  await page.route('**/api/trees?*', async (route: Route) => {
    await wait();
    const shas = new URL(route.request().url()).searchParams.get('shas')!.split(',');
    const out = trees.filter((t) => shas.some((s) => t.body.includes(`"sha":"${s}"`)));
    await route.fulfill({ json: { pieces: out, depth: 1, split: [] } });
  });
  await page.route('**/api/replay', (route) => route.fulfill({ json: { saved: true } }));
}

export async function serveError(page: Page, status: number, body: object) {
  await page.route('**/api/replay/*/*', (route) => route.fulfill({ status, json: body }));
}

/** Records anything the page's security rules block, as the browser reports it. */
export async function watchBlocked(page: Page) {
  await page.addInitScript(() => {
    const list: string[] = [];
    (window as unknown as { blocked: string[] }).blocked = list;
    document.addEventListener('securitypolicyviolation', (e) => list.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
}

export const blocked = (page: Page) => page.evaluate(() => (window as unknown as { blocked: string[] }).blocked);

export interface FakeYear {
  year: number;
  repos: [string, number[]][];
  pullRequests?: number;
}

/** A person's pieces as the server would hand them out: who they are, then a piece per year. */
export function fakeProfile(login: string, years: FakeYear[], readAt = headAt) {
  const user = {
    kind: 'user', login, name: null, createdAt: Date.UTC(years[0].year, 0, 1) / 1000, followers: 3, publicRepos: 2,
    repos: [{ name: 'notes', createdAt: Date.UTC(years[0].year, 0, 1) / 1000, stars: 7, forks: 0, fork: false, language: null }],
    years: years.map((y) => y.year), readAt,
  };
  const yearPieces = years.map((y) => ({
    header: { kind: 'year', login, year: y.year, readAt, commits: y.repos.reduce((s, [, w]) => s + w.reduce((a, b) => a + b, 0), 0), pullRequests: y.pullRequests ?? 0, issues: 0, reviews: 0, private: 0, unplaced: 0 },
    data: { repos: y.repos },
  }));
  return { user, pieces: [{ header: user, data: {} }, ...yearPieces].map((p) => ({ body: encodePiece(p.header as Header, p.data), sig: '0'.repeat(64) })) };
}

/** Serves a profile build: the start, each year, and the save. */
export async function serveProfile(page: Page, login: string, years: FakeYear[]) {
  const { user, pieces } = fakeProfile(login, years);
  await page.route(`**/api/profile/${login}`, (route) => route.fulfill({ json: { status: 'build', user, piece: pieces[0] } }));
  await page.route(`**/api/profile/${login}/*`, (route) => {
    const last = new URL(route.request().url()).pathname.split('/').pop();
    if (last === 'repos') {
      // every repo asked about is TypeScript with some CSS, in src/ and docs/
      const list = (new URL(route.request().url()).searchParams.get('list') ?? '').split(',').filter(Boolean);
      const repos = list.map((repo) => ({ repo, folders: [['src', 6], ['docs', 2]], languages: [['TypeScript', 9000, '#3178c6'], ['CSS', 1000, '#663399']] }));
      return route.fulfill({ json: { piece: { body: encodePiece({ kind: 'repos', login, readAt: headAt } as unknown as Header, { repos }), sig: '0'.repeat(64) } } });
    }
    const y = Number(last);
    route.fulfill({ json: { piece: pieces[1 + years.findIndex((x) => x.year === y)] } });
  });
  await page.route('**/api/profile', (route) => route.fulfill({ json: { saved: true } }));
}
