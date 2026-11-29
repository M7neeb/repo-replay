import { describe, expect, it } from 'vitest';
import { profileFromPieces, WEEK, yearStart, type ProfilePiece, type UserHeader, type YearData, type YearHeader } from './profile';
import { profileChart } from './profileModel';
import { changeWords, recap, recapLines } from './recap';

const user = (years: number[], readAt: number): UserHeader => ({
  kind: 'user', login: 'ana', name: 'Ana', createdAt: yearStart(2020), followers: 1, publicRepos: 2,
  repos: [{ name: 'notes', createdAt: yearStart(2025) + 10 * WEEK, stars: 3, forks: 0, fork: false, language: null }],
  years, readAt,
});
const year = (y: number, commits: number, repos: [string, number[]][], readAt: number): YearHeader & YearData => ({
  kind: 'year', login: 'ana', year: y, readAt, commits, pullRequests: 2, issues: 0, reviews: 1, private: 0, unplaced: 0, repos,
});
const weeks = (pattern: Record<number, number>) => Array.from({ length: 53 }, (_, w) => pattern[w] ?? 0);

describe('one year of a person', () => {
  const readAt = yearStart(2026) + 46 * WEEK;
  const pieces: ProfilePiece[] = [
    user([2024, 2025, 2026], readAt),
    year(2024, 20, [['ana/old', weeks({ 3: 20 })]], readAt),
    year(2025, 60, [['ana/old', weeks({ 1: 10 })], ['ana/notes', weeks({ 10: 30, 11: 20 })]], readAt),
    year(2026, 93, [['ana/notes', weeks({ 2: 5, 3: 5, 4: 5, 30: 10 })], ['acme/new', weeks({ 12: 3, 20: 40, 22: 25 })]], readAt),
  ];

  it('holds only that year, and ends on 31 December once the year is over', () => {
    const p = profileFromPieces(pieces, 2025);
    expect(p.year).toBe(2025);
    expect(p.week0).toBe(yearStart(2025));
    expect(p.committed.map((r) => r.repo)).toEqual(['ana/notes', 'ana/old']);
    expect(p.weeks.reduce((a, b) => a + b, 0)).toBe(60);
    // read in November 2026, but 2025 stops at its end rather than running on to the day it was read
    expect(p.weeks.length).toBe(Math.ceil((yearStart(2026) - yearStart(2025)) / WEEK));
    const { model } = profileChart(p);
    expect(model.t1).toBe(yearStart(2026));
    expect(p.previousCommits).toBe(20);
  });

  it('tells this year’s new repos from old ones, in its milestones and its recap', () => {
    const p = profileFromPieces(pieces, 2026);
    const { model } = profileChart(p);
    expect(model.moments[0].caption).toBe('First commit of 2026, to `notes`');
    // notes had commits in 2025, so 2026 doesn't call it new; acme/new is
    expect(model.moments.some((m) => m.caption.includes('`new`'))).toBe(true);
    expect(model.moments.some((m) => m.kind === 'repo' && m.caption.includes('`notes`'))).toBe(false);
    const r = recap(p)!;
    expect(r.newRepos).toEqual(['new']);
  });

  it('sums the year up', () => {
    const r = recap(profileFromPieces(pieces, 2026))!;
    expect(r).toMatchObject({ year: 2026, ongoing: true, commits: 93, repos: 2, pullRequests: 2, reviews: 1, issues: 0, activeWeeks: 7, weeks: 46, longestRun: 3 });
    expect(r.top.map((t) => [t.name, t.commits])).toEqual([['new', 68], ['notes', 25]]);
    // week 20 is late May, week 22 early June
    expect(r.busiestMonth).toEqual({ name: 'May', commits: 40 });
    expect(r.busiestWeek).toEqual({ at: yearStart(2026) + 20 * WEEK, commits: 40 });
    expect(r.change).toBeCloseTo(0.55);
    expect(recapLines(r)).toEqual([
      '2026 so far: **93 commits** to **2 repos**',
      'That\'s **55% more than** 2025',
      'Top repo: **new**, 68 commits',
      'New this year: **new**',
      'Busiest month: **May**, 40 commits',
      'Longest run: **3 weeks in a row** with commits',
      'Active in **7 of 46 weeks** so far',
      'Also **2 pull requests, 1 review**',
    ]);
  });

  it('reads a finished year in the past tense and leaves out what it can’t compare', () => {
    const r = recap(profileFromPieces(pieces, 2024))!;
    expect(r.ongoing).toBe(false);
    expect(r.change).toBeNull();
    expect(recapLines(r)[0]).toBe('In 2024: **20 commits** to **1 repo**');
    expect(recapLines(r).at(-2)).toBe('Active in **1 of 53 weeks** in 2024');
  });

  it('gives nothing for a whole history', () => {
    expect(recap(profileFromPieces(pieces))).toBeNull();
  });
});

it('says how much busier a year was in words', () => {
  expect(changeWords(1)).toBe('twice as many as');
  expect(changeWords(2.2)).toBe('3 times as many as');
  expect(changeWords(0.02)).toBe('about as many as');
  expect(changeWords(-0.4)).toBe('40% fewer than');
  expect(changeWords(0.25)).toBe('25% more than');
});

it('weighs a person’s languages by where their commits went', async () => {
  const { languageShares } = await import('./recap');
  const p = {
    committed: [{ repo: 'a/web', commits: 30, first: 0 }, { repo: 'b/kernel', commits: 10, first: 0 }, { repo: 'a/none', commits: 5, first: 0 }],
    details: {
      'a/web': { repo: 'a/web', folders: [], languages: [['TypeScript', 750, '#3178c6'], ['CSS', 250, '#663399']] },
      'b/kernel': { repo: 'b/kernel', folders: [], languages: [['C', 1_000_000, '#555555']] },
    },
  } as unknown as Parameters<typeof languageShares>[0];
  // 30 of 40 commits to a web app three quarters TypeScript; the huge kernel counts for its 10 commits only
  expect(languageShares(p).map((l) => [l.name, +l.share.toFixed(4)])).toEqual([['TypeScript', 0.5625], ['C', 0.25], ['CSS', 0.1875]]);
  expect(languageShares(p, 1).map((l) => l.name)).toEqual(['TypeScript', 'Other']);
  expect(languageShares({ ...p, details: undefined })).toEqual([]);
});
