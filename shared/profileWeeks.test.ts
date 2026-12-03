import { expect, it } from 'vitest';
import { assembleProfile, WEEK, yearStart, type UserHeader, type YearData, type YearHeader } from './profile';

const at = (iso: string) => Date.parse(iso) / 1000;
const user = (readAt: number, years: number[]): UserHeader => ({ kind: 'user', login: 'ana', name: null, createdAt: at('2020-01-01T00:00:00Z'), followers: 0, publicRepos: 1, repos: [], years, readAt });
const yearOf = (year: number, readAt: number, commits: [string, number][]): YearHeader & YearData => {
  const weeks = new Array<number>(Math.ceil((yearStart(year + 1) - yearStart(year)) / WEEK)).fill(0);
  for (const [iso, n] of commits) weeks[Math.floor((at(iso) - yearStart(year)) / WEEK)] += n;
  const total = commits.reduce((s, [, n]) => s + n, 0);
  return { kind: 'year', login: 'ana', year, readAt, commits: total, pullRequests: 0, issues: 0, reviews: 0, private: 0, unplaced: 0, repos: [['ana/notes', weeks]] };
};

it('keeps commits made in the last days before the profile was read, years after its first year', () => {
  // 2022 starts on a Saturday and 2026 on a Thursday: their weeks don't line up
  const readAt = at('2026-12-03T15:00:00Z');
  const p = assembleProfile(user(readAt, [2022, 2026]), [
    yearOf(2022, readAt, [['2022-03-02T10:00:00Z', 3]]),
    yearOf(2026, readAt, [['2026-06-10T10:00:00Z', 5], ['2026-12-03T09:00:00Z', 40]]),
  ]);
  expect(p.weeks.reduce((a, b) => a + b, 0)).toBe(48);
  // and no week is placed after the moment it was read
  const lastWithCommits = p.weeks.reduce((last, n, w) => (n > 0 ? w : last), -1);
  expect(p.week0 + lastWithCommits * WEEK).toBeLessThanOrEqual(readAt);
});

it('keeps every commit for any day it is read on, over a whole year', () => {
  for (let day = 0; day < 365; day++) {
    const readAt = at('2026-01-01T12:00:00Z') + day * 86400;
    const today = new Date(readAt * 1000 - 3600 * 1000).toISOString();
    const p = assembleProfile(user(readAt, [2023, 2026]), [yearOf(2023, readAt, [['2023-05-05T10:00:00Z', 1]]), yearOf(2026, readAt, [[today, 7]])]);
    expect(p.weeks.reduce((a, b) => a + b, 0), `read on day ${day}`).toBe(8);
  }
});
