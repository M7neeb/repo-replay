// A stand-in for api.github.com that serves made-up repos, so the whole build can be
// tested without a token or a network. It answers the exact queries the server sends.

export interface FakeRepo {
  owner: string;
  name: string;
  /** An old owner/name that still leads here, as GitHub does for moved and renamed repos. */
  formerly?: string;
  commits: number;
  /** Files in the project at the latest commit. */
  files: number;
  firstAt: number;
  headAt: number;
  people?: number;
  /** This many commits (from the second oldest on) carry dates years before the first commit, as some old imported histories do. */
  strayDates?: number;
  /** This many commits just before the head carry dates years in the future. */
  futureDates?: number;
  /** A first release this long after the first commit (seconds), and how many there are. */
  release?: { after: number; tag: string; count: number };
  /** Only tags, no releases. */
  tag?: { after: number; name: string; count: number };
  /** package.json at the root, or at packages/<name>/, and the npm downloads to report for it. */
  pkg?: { at: 'root' | 'nested'; json: Record<string, unknown>; weekly?: number };
}

interface FakeCommit {
  oid: string;
  at: number;
  index: number;
}

function sha(seed: string): string {
  let h1 = 0x811c9dc5;
  let out = '';
  for (let round = 0; round < 5; round++) {
    for (const ch of `${seed}:${round}`) h1 = Math.imul(h1 ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h1.toString(16).padStart(8, '0');
  }
  return out;
}

class Built {
  readonly newestFirst: FakeCommit[];
  readonly byOid = new Map<string, FakeCommit>();
  constructor(readonly spec: FakeRepo) {
    const list: FakeCommit[] = [];
    const span = spec.headAt - spec.firstAt;
    for (let i = 0; i < spec.commits; i++) {
      const at = spec.commits === 1 ? spec.headAt : spec.firstAt + Math.round((span * i) / (spec.commits - 1));
      const stray = i > 0 && i <= (spec.strayDates ?? 0);
      const future = i < spec.commits - 1 && i >= spec.commits - 1 - (spec.futureDates ?? 0);
      const when = stray ? spec.firstAt - 10 * 365 * 86400 : future ? spec.headAt + 5 * 365 * 86400 : at;
      list.push({ oid: sha(`${spec.owner}/${spec.name}#${i}`), at: when, index: i });
    }
    for (const c of list) this.byOid.set(c.oid, c);
    this.newestFirst = list.reverse();
  }
  node(c: FakeCommit) {
    const people = this.spec.people ?? 5;
    const p = c.index % people;
    return {
      oid: c.oid,
      committedDate: new Date(c.at * 1000).toISOString(),
      additions: 10 + (c.index % 7),
      deletions: c.index % 3,
      changedFilesIfAvailable: 1 + (c.index % 4),
      // every tenth commit is a merge, carrying the lines of the branch it brings in
      parents: { totalCount: c.index % 10 === 9 ? 2 : 1 },
      ...(c.index % 10 === 9 ? { additions: 5000, deletions: 3000 } : {}),
      author: { name: `Person ${p}`, user: p === 0 ? null : { login: `person${p}`, avatarUrl: `https://avatars.example/${p}` } },
    };
  }
  tree(c: FakeCommit) {
    const n = Math.max(1, Math.round((this.spec.files * (c.index + 1)) / this.spec.commits));
    const tree = [];
    for (let j = 0; j < n; j++) {
      const path = j < 3 ? `file${j}.md` : `src/part${j % 12}/deep${j % 5}/f${j}.ts`;
      const blobSha = sha(`blob${j}`);
      tree.push({ path, mode: '100644', type: 'blob', sha: blobSha, size: 100 + j, url: `https://api.github.com/repos/${this.spec.owner}/${this.spec.name}/git/blobs/${blobSha}` });
    }
    const folders = new Set(tree.map((t) => t.path.split('/').slice(0, -1)).flatMap((parts) => parts.map((_, i) => parts.slice(0, i + 1).join('/'))));
    for (const path of folders) tree.push({ path, mode: '040000', type: 'tree', sha: sha(path), size: undefined as unknown as number, url: 'https://api.github.com/x' });
    return { sha: c.oid, url: `https://api.github.com/repos/${this.spec.owner}/${this.spec.name}/git/trees/${c.oid}`, tree, truncated: false };
  }
}

/** A person for profile replays: their repos and their commits, one entry per repo per day. */
export interface FakeUser {
  login: string;
  name?: string;
  createdAt: number;
  followers?: number;
  repos?: { name: string; createdAt: number; stars: number }[];
  /** [repo nameWithOwner, unix seconds, commits, private?] */
  days: [string, number, number, boolean?][];
  pullRequests?: number;
}

export interface FakeOptions {
  users?: FakeUser[];
  graphqlLeft?: number;
  coreLeft?: number;
  resetAt?: number;
  /** Queries asking for more time buckets than this time out, the way GitHub does on very long histories. */
  maxBucketsPerQuery?: number;
  /** Bucket queries that time out once before they work, by first bucket index. */
  flakyBuckets?: number[];
  /** How many file-list requests fail before they work again, as GitHub's do now and then on huge trees. */
  failingTrees?: number;
  /** History cursors GitHub hands out in another shape than "<head> <index>", which nothing can work out ahead. */
  opaqueCursors?: boolean;
}

export function fakeGitHub(repos: FakeRepo[], options: FakeOptions = {}) {
  const built = new Map(repos.map((r) => [`${r.owner}/${r.name}`.toLowerCase(), new Built(r)]));
  for (const r of repos) if (r.formerly) built.set(r.formerly.toLowerCase(), built.get(`${r.owner}/${r.name}`.toLowerCase())!);
  const calls: string[] = [];
  const state = { graphqlLeft: options.graphqlLeft ?? 5000, coreLeft: options.coreLeft ?? 5000, failingTrees: options.failingTrees ?? 0 };
  const resetAt = options.resetAt ?? Math.floor(Date.now() / 1000) + 1800;
  const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

  const users = new Map((options.users ?? []).map((u) => [u.login.toLowerCase(), u]));
  const year = (t: number) => new Date(t * 1000).getUTCFullYear();
  function answerUser(op: string, v: Record<string, string | null>) {
    const u = users.get(String(v.login).toLowerCase());
    if (!u) return { data: { user: null }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a User' }] };
    if (op === 'User') {
      return {
        data: {
          rateLimit: { remaining: state.graphqlLeft, resetAt: new Date(resetAt * 1000).toISOString() },
          user: {
            login: u.login,
            name: u.name ?? null,
            createdAt: new Date(u.createdAt * 1000).toISOString(),
            followers: { totalCount: u.followers ?? 0 },
            repositories: { totalCount: u.repos?.length ?? 0, nodes: (u.repos ?? []).map((r) => ({ name: r.name, createdAt: new Date(r.createdAt * 1000).toISOString(), stargazerCount: r.stars, forkCount: 0, isFork: false, primaryLanguage: null })) },
            contributionsCollection: { contributionYears: [...new Set(u.days.map((d) => year(d[1])))].sort((a, b) => b - a) },
          },
        },
      };
    }
    const from = Date.parse(String(v.from)) / 1000, to = Date.parse(String(v.to)) / 1000;
    const inYear = u.days.filter((d) => d[1] >= from && d[1] <= to);
    const start = v.after ? Number(atob(v.after).split(':')[1]) : 0;
    const repos = [...new Set(inYear.map((d) => d[0]))];
    return {
      data: {
        user: {
          contributionsCollection: {
            totalCommitContributions: inYear.reduce((s, d) => s + d[2], 0),
            totalPullRequestContributions: u.pullRequests ?? 0,
            totalIssueContributions: 0,
            totalPullRequestReviewContributions: 0,
            restrictedContributionsCount: 0,
            commitContributionsByRepository: repos.map((repo) => {
              const all = inYear.filter((d) => d[0] === repo);
              const page = all.slice(start, start + 100);
              return {
                repository: { nameWithOwner: repo, isPrivate: !!all[0][3] },
                contributions: {
                  pageInfo: { hasNextPage: start + 100 < all.length, endCursor: page.length ? btoa(`cursor:${start + page.length}`) : null },
                  nodes: page.map((d) => ({ occurredAt: new Date(d[1] * 1000).toISOString(), commitCount: d[2] })),
                },
              };
            }),
          },
        },
      },
    };
  }

  async function handle(url: string, init?: RequestInit): Promise<Response> {
    const u = new URL(url);
    if (u.pathname === '/graphql') {
      const { query, variables } = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> };
      const op = /query (\w+)/.exec(query)![1];
      calls.push(`graphql:${op}`);
      if (state.graphqlLeft <= 0) {
        return json({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }, 200, { 'x-ratelimit-reset': String(resetAt) });
      }
      state.graphqlLeft--;
      if (op === 'User' || op === 'Year') return json(answerUser(op, variables as unknown as Record<string, string | null>));
      if (op === 'Repos') {
        // every repo has a src and a docs folder and is written in TypeScript and CSS; private ones say so
        const secret = new Set([...users.values()].flatMap((u) => u.days.filter((d) => d[3]).map((d) => d[0].toLowerCase())));
        const data: Record<string, unknown> = {};
        for (let i = 0; `o${i}` in variables; i++) {
          const repo = `${variables[`o${i}`]}/${variables[`n${i}`]}`;
          data[`r${i}`] = {
            nameWithOwner: repo,
            isPrivate: secret.has(repo.toLowerCase()),
            languages: { edges: [{ size: 9000, node: { name: 'TypeScript', color: '#3178c6' } }, { size: 1000, node: { name: 'CSS', color: '#663399' } }] },
            object: { entries: [
              { name: 'src', type: 'tree', object: { entries: [{ type: 'blob' }, { type: 'blob' }, { type: 'tree' }] } },
              { name: 'docs', type: 'tree', object: { entries: [{ type: 'blob' }] } },
              { name: '.github', type: 'tree', object: { entries: [{ type: 'blob' }] } },
              { name: 'README.md', type: 'blob', object: null },
            ] },
          };
        }
        return json({ data });
      }
      const repo = built.get(`${variables.owner}/${variables.name}`.toLowerCase());
      if (!repo) {
        return json({ data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository' }] });
      }
      const head = repo.newestFirst[0];
      if (op === 'Meta') {
        return json({
          data: {
            rateLimit: { remaining: state.graphqlLeft, resetAt: new Date(resetAt * 1000).toISOString() },
            repository: {
              name: repo.spec.name,
              owner: { login: repo.spec.owner },
              description: `The ${repo.spec.name} project`,
              stargazerCount: 42,
              forkCount: 7,
              watchers: { totalCount: 5 },
              issues: { totalCount: 3 },
              rootPackage: repo.spec.pkg?.at === 'root' ? { text: JSON.stringify(repo.spec.pkg.json) } : null,
              nestedPackage: repo.spec.pkg?.at === 'nested' && variables.nested === `HEAD:packages/${repo.spec.name}/package.json` ? { text: JSON.stringify(repo.spec.pkg.json) } : null,
              defaultBranchRef: head
                ? { name: 'main', target: { oid: head.oid, committedDate: new Date(head.at * 1000).toISOString(), history: { totalCount: repo.spec.commits } } }
                : null,
              releases: repo.spec.release
                ? { totalCount: repo.spec.release.count, nodes: [{ tagName: repo.spec.release.tag, createdAt: new Date((repo.spec.firstAt + repo.spec.release.after) * 1000).toISOString() }] }
                : { totalCount: 0, nodes: [] },
              refs: repo.spec.tag
                ? { totalCount: repo.spec.tag.count, nodes: [{ name: repo.spec.tag.name, target: { target: { committedDate: new Date((repo.spec.firstAt + repo.spec.tag.after) * 1000).toISOString() } } }] }
                : { totalCount: 0, nodes: [] },
            },
          },
        });
      }
      const from = repo.byOid.get(variables.oid);
      if (!from) return json({ data: { repository: { object: null } } });
      const reachable = repo.newestFirst.slice(repo.newestFirst.indexOf(from));
      const offset = (cursor: string | null) => {
        if (!cursor) return 0;
        // like GitHub, a cursor it didn't hand out is an error
        if (options.opaqueCursors && op === 'History' && cursor.includes(' ')) throw new Error('bad cursor');
        const plain = options.opaqueCursors && !cursor.includes(' ') ? atob(cursor) : cursor;
        return Number(plain.split(' ')[1]) + 1;
      };
      const shape = (cursor: string) => (options.opaqueCursors ? btoa(cursor) : cursor);
      if (op === 'First' || op === 'History') {
        const start = offset(variables.after);
        const size = op === 'First' ? 1 : 100;
        const page = reachable.slice(start, start + size);
        const end = start + page.length - 1;
        return json({
          data: {
            repository: {
              object: {
                history: {
                  pageInfo: { hasNextPage: end < reachable.length - 1, endCursor: page.length ? shape(`${from.oid} ${end}`) : null },
                  nodes: page.map((c) => (op === 'First' ? { oid: c.oid, committedDate: repo.node(c).committedDate } : repo.node(c))),
                },
              },
            },
          },
        });
      }
      if (op === 'Buckets') {
        const asked = [...query.matchAll(/b(\d+): history\(([^)]*)\)/g)];
        const first = Number(asked[0][1]);
        const flaky = options.flakyBuckets?.indexOf(first) ?? -1;
        if (asked.length > (options.maxBucketsPerQuery ?? Infinity) || flaky !== -1) {
          if (flaky !== -1) options.flakyBuckets!.splice(flaky, 1);
          return json({ data: null, errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout.' }] });
        }
        const object: Record<string, unknown> = {};
        // Like GitHub: no date at all means no limit, and a date past what it handles finds nothing.
        const date = (name: string, missing: number) => {
          const v = variables[name];
          if (v === undefined) return missing;
          const t = Date.parse(v) / 1000;
          return new Date(t * 1000).getUTCFullYear() > 2100 ? NaN : t;
        };
        for (const [, i, args] of asked) {
          const since = args.includes('since:') ? date(`s${i}`, NaN) : -Infinity;
          const until = args.includes('until:') ? date(`u${i}`, NaN) : Infinity;
          const inside = reachable.filter((c) => c.at >= since && c.at <= until);
          object[`b${i}`] = { totalCount: inside.length, nodes: inside.slice(0, 20).map((c) => repo.node(c)) };
        }
        return json({ data: { repository: { object } } });
      }
      throw new Error(`fake GitHub does not know query ${op}`);
    }

    if (u.hostname === 'api.npmjs.org') {
      calls.push('npm');
      const name = decodeURIComponent(u.pathname.replace('/downloads/point/last-week/', ''));
      const r = [...built.values()].find((b) => b.spec.pkg?.json.name === name && b.spec.pkg.weekly != null);
      return r ? json({ downloads: r.spec.pkg!.weekly, package: name }) : json({ error: 'package not found' }, 404);
    }
    if (u.pathname === '/rate_limit') {
      calls.push('rest:rate_limit');
      return json({ resources: { core: { remaining: state.coreLeft, reset: resetAt } } });
    }
    const tree = /^\/repos\/([^/]+)\/([^/]+)\/git\/trees\/([0-9a-f]{40})$/.exec(u.pathname);
    if (tree) {
      calls.push('rest:tree');
      if (state.failingTrees > 0) {
        state.failingTrees--;
        return new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
      }
      if (state.coreLeft <= 0) return json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(resetAt) });
      state.coreLeft--;
      const repo = built.get(`${tree[1]}/${tree[2]}`.toLowerCase());
      const c = repo?.byOid.get(tree[3]);
      if (!repo || !c) return json({ message: 'Not Found' }, 404);
      return json(repo.tree(c));
    }
    return json({ message: 'Not Found' }, 404);
  }

  return { fetch: handle, calls, state, built };
}

export function memoryKV() {
  const store = new Map<string, { value: string; metadata: unknown }>();
  let writes = 0;
  const kv = {
    async get(key: string) {
      return store.get(key)?.value ?? null;
    },
    async getWithMetadata(key: string) {
      const hit = store.get(key);
      return { value: hit?.value ?? null, metadata: hit?.metadata ?? null, cacheStatus: null };
    },
    async put(key: string, value: string, opts?: { metadata?: unknown }) {
      writes++;
      store.set(key, { value, metadata: opts?.metadata });
    },
    async list(opts: { prefix?: string }) {
      const keys = [...store].filter(([k]) => k.startsWith(opts.prefix ?? '')).map(([name, v]) => ({ name, metadata: v.metadata }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  };
  return { kv: kv as unknown as KVNamespace, store, writes: () => writes };
}
