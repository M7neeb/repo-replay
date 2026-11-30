import { describe, expect, it } from 'vitest';
import { makeReplay } from '../test/replays';
import { race, raceEvents, raceLine, valueAt, valuesAt, workStart } from './race';

// an older repo that grows slowly, and a younger one that grows fast and passes it
const old = makeReplay([
  { at: '2016-01-01', folders: { 'src/': 10 } },
  { at: '2018-01-01', folders: { 'src/': 100 } },
  { at: '2022-01-01', folders: { 'src/': 200 } },
], { owner: 'acme', name: 'tortoise' });
const young = makeReplay([
  { at: '2019-01-01', folders: { 'src/': 20 } },
  { at: '2020-01-01', folders: { 'src/': 150 } },
  { at: '2022-01-01', folders: { 'src/': 400 } },
], { owner: 'bolt', name: 'hare' });
const T = (iso: string) => Date.parse(iso) / 1000;

describe('a race between two repos', () => {
  it('reads each repo as a line from nothing at its first commit', () => {
    const l = raceLine(young, 'files');
    expect(l.pts[0][1]).toBe(20);
    expect(valueAt(l, T('2018-06-01'))).toBe(0);
    expect(valueAt(l, T('2019-07-02'))).toBeCloseTo(20 + (130 * (T('2019-07-02') - T('2019-01-01'))) / (T('2020-01-01') - T('2019-01-01')));
    expect(valueAt(l, T('2030-01-01'))).toBe(400);
    expect(raceLine(young, 'bytes').pts.at(-1)![1]).toBe(40_000);
    // commits run up one by one through the timeline
    expect(raceLine(young, 'commits').pts.at(-1)![1]).toBe(3);
  });

  it('by date: the younger repo starts later, then overtakes', () => {
    const r = race(raceLine(old, 'files'), raceLine(young, 'files'), 'date');
    expect([r.x0, r.x1]).toEqual([T('2016-01-01'), T('2022-01-01')]);
    const events = raceEvents(r);
    expect(events.map((e) => e.kind)).toEqual(['start', 'lead']);
    expect(events[0].caption).toBe('`hare` starts, 3 years after `tortoise`');
    expect(events[1].caption).toBe('`hare` overtakes `tortoise`');
    // both have 150 files at the start of 2020; the hare is ahead from then on
    expect(events[1].x).toBeGreaterThan(T('2019-01-01'));
    expect(events[1].x).toBeLessThan(T('2020-03-01'));
  });

  it('by age: both start together, and the younger runs out of history first', () => {
    const r = race(raceLine(old, 'files'), raceLine(young, 'files'), 'age');
    expect(r.x0).toBe(0);
    expect(valuesAt(r, 0)).toEqual([10, 20]);
    const events = raceEvents(r);
    // ahead from the start, so no change of lead: only where the hare's history ends
    expect(events.map((e) => e.kind)).toEqual(['end']);
    expect(events[0].caption).toBe('`hare` is only 3 years old: this is today');
  });

  it('tells two repos with the same name apart', () => {
    const fork = makeReplay([{ at: '2017-01-01', folders: { 'a/': 5 } }, { at: '2021-01-01', folders: { 'a/': 50 } }], { owner: 'other', name: 'tortoise' });
    const r = race(raceLine(old, 'files'), raceLine(fork, 'files'), 'date');
    expect([r.a.label, r.b.label]).toEqual(['acme/tortoise', 'other/tortoise']);
  });

  it('ignores a lead that changes hands only for a moment', () => {
    const steady = makeReplay([{ at: '2016-01-01', folders: { 'a/': 100 } }, { at: '2022-01-01', folders: { 'a/': 100 } }], { name: 'steady' });
    const blip = makeReplay([
      { at: '2016-01-01', folders: { 'a/': 50 } },
      { at: '2019-01-01', folders: { 'a/': 50 } },
      { at: '2019-01-20', folders: { 'a/': 150 } },
      { at: '2019-02-10', folders: { 'a/': 50 } },
      { at: '2022-01-01', folders: { 'a/': 50 } },
    ], { name: 'blip' });
    expect(raceEvents(race(raceLine(steady, 'files'), raceLine(blip, 'files'), 'date'))).toEqual([]);
  });
});

it('names a repo with a name that says nothing by its owner too', () => {
  const core = makeReplay([{ at: '2018-01-01', folders: { 'a/': 5 } }, { at: '2020-01-01', folders: { 'a/': 9 } }], { owner: 'vuejs', name: 'core' });
  expect(raceLine(core, 'files').label).toBe('vuejs/core');
  expect(raceLine(old, 'files').label).toBe('tortoise');
});

it('starts the race where the real work starts, not at a few stray early commits', () => {
  // four commits dated 1972 to 1988, then the project proper from 2008
  const go = makeReplay([
    { at: '1972-07-18', folders: { 'hello/': 1 } },
    { at: '2008-03-01', folders: { 'hello/': 1, 'src/': 400 } },
    { at: '2020-01-01', folders: { 'hello/': 1, 'src/': 9000 } },
  ], { owner: 'golang', name: 'go' });
  go.timeline = [[T('1972-07-18'), 1, 0, 0, 1, -1], [T('1988-01-01'), 3, 0, 0, 1, -1], ...Array.from({ length: 400 }, (_, i): [number, number, number, number, number, number] => [T('2008-03-01') + i * 86400 * 10, 1, 0, 0, 1, -1])];
  const r = race(raceLine(go, 'files'), raceLine(young, 'files'), 'date');
  expect(r.x0).toBe(T('2008-03-01'));
  expect(raceEvents(r)[0].caption).toBe('`hare` starts, 11 years after `go`');
  // and by age, its first year is 2008's, not 1972's
  expect(valuesAt(race(raceLine(go, 'files'), raceLine(young, 'files'), 'age'), 0)[0]).toBe(401);
});

it('starts a repo with few points read at its first commit, however little the first point holds', () => {
  // a big repo read at few points, steady commits from 2010: its start is 2010
  const big = makeReplay([{ at: '2010-06-01', folders: { 'src/': 30 } }, { at: '2016-01-01', folders: { 'src/': 6000 } }, { at: '2026-01-01', folders: { 'src/': 60000 } }], { name: 'big' });
  big.timeline = Array.from({ length: 500 }, (_, i): [number, number, number, number, number, number] => [T('2010-06-01') + i * 86400 * 7, 1, 0, 0, 1, -1]);
  expect(raceLine(big, 'files').start).toBe(T('2010-06-01'));
});

it('finds the stray start in a history kept as time slices, empty ones and all', () => {
  const slices: [number, number][] = [];
  for (let y = 1972; y < 2026; y++) slices.push([T(`${y}-01-01`), y === 1972 ? 1 : y === 1988 ? 3 : y >= 2008 ? 4000 : 0]);
  expect(workStart(slices, T('1972-01-01'))).toBe(T('2008-01-01'));
});
