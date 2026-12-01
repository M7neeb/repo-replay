import { describe, expect, it } from 'vitest';
import { assemble, median, typical, withoutSideHistories, withoutStrays } from './assemble';
import { bucketEdges, BUCKETS, pieceKey, type Piece } from './pieces';

it('takes the middle value', () => {
  expect(median([])).toBe(0);
  expect(median([5])).toBe(5);
  expect(median([1, 100, 3])).toBe(3);
  expect(median([1, 2, 3, 1000])).toBe(2.5);
});

it('averages a sample without its biggest and smallest tenth', () => {
  const twenty = [...Array.from({ length: 18 }, (_, i) => 10 + i), 5_000_000, 0];
  // drops 0, 10 and 27, 5,000,000; keeps 11..26
  expect(typical(twenty)).toBe(18.5);
  expect(typical([1, 100, 3])).toBe(3);
});

it('estimates a sampled period from its typical commit, so one huge commit cannot blow it up', () => {
  const head = 'a'.repeat(40);
  const key = pieceKey('o', 'r', head);
  const edges = bucketEdges(0, 6000, BUCKETS);
  const pieces: Piece[] = [
    { kind: 'repo', key, repo: { owner: 'o', name: 'r', description: null, stars: 0, branch: 'main', head, headAt: 6000, firstAt: 0, commits: 60_000, sampled: true } },
    {
      kind: 'buckets', key, from: 0,
      buckets: Array.from({ length: BUCKETS }, (_, i) => ({ since: edges[i], until: edges[i + 1] - 1, count: 1000, shas: i === 59 ? [head, 'b'.repeat(40), 'c'.repeat(40)] : [] })),
      authors: [],
      samples: Array.from({ length: BUCKETS }, (_, i) => (i === 59 ? [[6000, 10, 2, 1, -1], [5990, 5_000_000, 0, 900, -1], [5980, 20, 4, 3, -1]] : [])),
    },
    { kind: 'tree', key, sha: head, depth: 0, files: 1, bytes: 1, truncated: false, part: 0, parts: 1, entries: [['a', 1, 1]] },
  ];
  const last = assemble(pieces, 'now').timeline.at(-1)!;
  expect(last.slice(1, 5)).toEqual([1000, 20_000, 2000, 3000]);
});

describe('points from side branches', () => {
  const pts = (files: number[]) => files.map((f) => ({ files: f }));
  it('are left out when both neighbours agree and the point doesn’t', () => {
    // React's real counts around two such points
    expect(withoutStrays(pts([1062, 208, 1579, 1827])).map((p) => p.files)).toEqual([1062, 1579, 1827]);
    expect(withoutStrays(pts([2005, 2083, 451, 1696, 1186])).map((p) => p.files)).toEqual([2005, 2083, 1696, 1186]);
    expect(withoutStrays(pts([500, 4000, 520, 530])).map((p) => p.files)).toEqual([500, 520, 530]);
  });
  it('keep real growth, real cleanups, small projects and both ends', () => {
    expect(withoutStrays(pts([100, 400, 900, 1600])).map((p) => p.files)).toEqual([100, 400, 900, 1600]);
    expect(withoutStrays(pts([1000, 1100, 300, 320, 340])).map((p) => p.files)).toEqual([1000, 1100, 300, 320, 340]);
    expect(withoutStrays(pts([3, 12, 2, 14])).map((p) => p.files)).toEqual([3, 12, 2, 14]);
    expect(withoutStrays(pts([50, 1000, 1100])).map((p) => p.files)).toEqual([50, 1000, 1100]);
    expect(withoutStrays(pts([1000, 1100, 90])).map((p) => p.files)).toEqual([1000, 1100, 90]);
  });
});

describe('points on a history merged in from another project', () => {
  type P = { files: number; top: Map<string, number> };
  const p = (...folders: [string, number][]): P => ({ files: folders.reduce((n, [, f]) => n + f, 0), top: new Map(folders) });
  const files = (list: P[]) => withoutSideHistories(list, (x) => x.top).map((x) => x.files);

  it('are left out: React’s compiler and Rust’s library, as read from GitHub', () => {
    const react = [
      p(['packages/', 1753], ['fixtures/', 431], ['scripts/', 226], ['(files)', 32]),
      p(['compiler/', 459]), p(['compiler/', 642]), p(['compiler/', 1713]), p(['compiler/', 3416]),
      p(['packages/', 1908], ['fixtures/', 432], ['scripts/', 218], ['(files)', 35]),
      p(['compiler/', 4042], ['packages/', 1957], ['fixtures/', 432], ['scripts/', 216], ['(files)', 48]),
    ];
    expect(files(react)).toEqual([2442, 2593, 6695]);
    const rust = [p(['doc/', 1], ['src/', 1], ['(files)', 4]), p(['src/', 6936], ['mk/', 52], ['(files)', 16]), p(['library/', 232]), p(['tests/', 41628], ['src/', 13214], ['compiler/', 2901], ['library/', 2297], ['(files)', 57])];
    expect(files(rust)).toEqual([6, 7004, 60097]);
  });

  it('keep a project that moves everything into one folder, a small project, and both ends', () => {
    // a real move: src/ becomes packages/, but the files at the top stay
    expect(files([p(['src/', 500], ['(files)', 9]), p(['packages/', 520], ['(files)', 9]), p(['packages/', 600], ['(files)', 9])])).toEqual([509, 529, 609]);
    // everything under one folder from the start
    expect(files([p(['src/', 80]), p(['src/', 90]), p(['src/', 120])])).toEqual([80, 90, 120]);
    expect(files([p(['a/', 10], ['(files)', 5]), p(['b/', 12]), p(['a/', 20], ['(files)', 5])])).toEqual([15, 12, 25]);
    expect(files([p(['src/', 900], ['(files)', 9]), p(['lib/', 30])])).toEqual([909, 30]);
  });
});
