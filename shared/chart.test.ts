import { describe, expect, it } from 'vitest';
import { cardSvg, chartModel, layout, lightSnapshots, rowAt, topFolder } from './chart';
import { graphCardSvg } from './graphCard';
import { findMoments } from './moments';
import { makeReplay, svelteLike } from '../test/replays';
import { xmlProblems } from '../test/xml';

describe('the chart model', () => {
  it('stacks files by top folder and keeps every file counted', () => {
    const r = svelteLike();
    const m = chartModel(r);
    expect(m.series[0]).toBe('packages');
    expect(m.series).toContain('test');
    expect(m.series).not.toContain('(files)');
    // tooling folders (.github, .changeset) never take a colour from the project's own folders
    expect(m.series.some((s) => s.startsWith('.'))).toBe(false);
    expect(m.series).toContain('sites');
    for (const row of m.rows.slice(1)) expect(row.v.reduce((a, b) => a + b, 0)).toBe(row.files);
    expect(m.rows[0]).toMatchObject({ at: r.repo.firstAt, files: 0 });
  });

  it('starts at the files of the first commit when that snapshot exists', () => {
    const r = makeReplay([{ at: '2020-01-01', folders: { 'src/': 12 } }, { at: '2021-01-01', folders: { 'src/': 40 } }]);
    const m = chartModel(r);
    expect(m.rows).toHaveLength(2);
    expect(rowAt(m, m.t0).files).toBe(12);
  });

  it('gives colours to project folders before tooling folders, however big', () => {
    const r = makeReplay([
      { at: '2020-01-01', folders: { 'a/': 10, 'b/': 10, 'c/': 10, 'd/': 10, 'e/': 10, 'f/': 10, 'g/': 10, '.github/': 900 } },
      { at: '2022-01-01', folders: { 'a/': 20, 'b/': 20, 'c/': 20, 'd/': 20, 'e/': 20, 'f/': 20, 'g/': 20, '.github/': 900 } },
    ]);
    expect(chartModel(r).series).not.toContain('.github');
  });

  it('names top folders the way the chart uses them', () => {
    expect(topFolder('packages/svelte/src/')).toBe('packages');
    expect(topFolder('README.md')).toBe('(files)');
    expect(topFolder('/')).toBe('(files)');
  });

  it('finds the snapshot in force at any moment', () => {
    const m = chartModel(svelteLike());
    expect(rowAt(m, Date.parse('2023-12-01') / 1000).files).toBe(5943);
    expect(rowAt(m, m.t0).files).toBe(0);
  });
});

describe('milestones', () => {
  it('finds the real turning points and states only what the data shows', () => {
    const moments = findMoments(svelteLike());
    const captions = moments.map((m) => m.caption);
    expect(captions[0]).toBe('First commit');
    expect(captions).toContain('`site/` arrives');
    expect(captions).toContain('`packages/` arrives and `test/` is gone');
    expect(captions).toContain('`sites/` is removed');
    expect(moments.length).toBeLessThanOrEqual(5);
    expect(moments.map((m) => m.at)).toEqual([...moments.map((m) => m.at)].sort((a, b) => a - b));
  });

  it('ignores tooling folders and tiny folders', () => {
    const r = makeReplay([
      { at: '2020-01-01', folders: { 'src/': 500 } },
      { at: '2021-01-01', folders: { 'src/': 520, '.github/': 40, 'docs/': 3 } },
    ]);
    expect(findMoments(r).map((m) => m.caption)).toEqual(['First commit']);
  });

  it('claims nothing from a file list GitHub cut short', () => {
    const r = makeReplay([
      { at: '2020-01-01', folders: { 'include/': 900, 'drivers/': 900 } },
      { at: '2021-01-01', folders: { 'drivers/': 1500, 'arch/': 400 } },
    ]);
    r.snapshots[1].truncated = true;
    expect(findMoments(r).map((m) => m.caption)).toEqual(['First commit']);
  });

  it('marks passing 1,000 files', () => {
    const r = makeReplay([
      { at: '2020-01-01', folders: { 'src/': 900 } },
      { at: '2022-01-01', folders: { 'src/': 1050 } },
    ]);
    expect(findMoments(r).map((m) => m.caption)).toContain('Passes 1,000 files');
  });
});

describe('the README card', () => {
  const model = chartModel(svelteLike(), findMoments(svelteLike()));

  it('is valid SVG in every form GitHub might be sent', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const at of [undefined, 0, 0.4, 1]) expect(xmlProblems(cardSvg(model, { theme, at })), `${theme} ${at}`).toEqual([]);
    }
  });

  it('carries no scripts or outside files, so the image proxy can serve it', () => {
    const svg = cardSvg(model, { theme: 'dark' });
    expect(svg).not.toMatch(/<script|href=|url\(http|@import|<foreignObject/i);
    expect(svg).toContain('#0d1117');
    expect(svg).toContain('sveltejs/');
  });

  it('stops moving for people who ask for less motion', () => {
    expect(cardSvg(model, { theme: 'light' })).toContain('prefers-reduced-motion');
  });

  it('shows only the finished chart to people who ask for less motion', () => {
    const svg = cardSvg(model, { theme: 'light' });
    const css = /<style>(.*?)<\/style>/s.exec(svg)![1];
    const cut = css.indexOf('@media (prefers-reduced-motion:reduce){');
    const still = css.slice(cut + '@media (prefers-reduced-motion:reduce){'.length, -1);
    const hidden = new Set(
      [...still.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter((m) => m[2].includes('opacity:0'))
        .flatMap((m) => m[1].split(',').map((s) => s.trim().replace(/^\./, ''))),
    );
    // with the animation off, anything that is only on screen for part of the loop (earlier file counts,
    // the playhead) would sit on top of the final state
    const passing = css
      .slice(0, cut)
      .split('@keyframes ')
      .slice(1)
      .filter((k) => k.slice(0, k.indexOf('}}') + 1).includes(',100%{opacity:0}'))
      .map((k) => k.slice(0, k.indexOf('{')));
    expect(passing.length).toBeGreaterThan(3);
    for (const name of passing) expect(hidden, name).toContain(name);
    const counts = [...svg.matchAll(/<g class="([^"]+)"><text[^>]*>[\d,]+<\/text><text[^>]*>files in /g)].filter((m) => !m[1].split(' ').some((c) => hidden.has(c)));
    expect(counts).toHaveLength(1);
  });

  it('never places two milestone labels on top of each other', () => {
    for (const width of [360, 440, 800, 1000]) {
      const L = layout(model, { width, top: 0, height: 200, gutter: 16 });
      const boxes = L.flags.map((f) => {
        const w = (f.when.length + f.text.length + 1) * 8.4;
        return { ly: f.ly, l: f.anchor === 'end' ? f.x - w : f.x, r: f.anchor === 'end' ? f.x : f.x + w };
      });
      for (const a of boxes) for (const b of boxes) if (a !== b && a.ly === b.ly) expect(a.r < b.l || b.r < a.l, `width ${width}`).toBe(true);
    }
  });

  it('fits the svelte milestones on the card, and no guide line crosses a label', () => {
    const L = layout(model, { width: 800, top: 102, height: 196, gutter: 188 });
    expect(L.flags.length).toBeGreaterThanOrEqual(Math.min(4, model.moments.length));
    const span = (f: (typeof L.flags)[number]) => {
      const w = (f.when.length + f.text.length + 1) * 8.4;
      return f.anchor === 'end' ? [f.x - w, f.x] : [f.x, f.x + w];
    };
    for (const hi of L.flags) for (const lo of L.flags) {
      if (hi.ly < lo.ly) {
        const [l, r] = span(lo);
        expect(hi.x < l - 4 || hi.x > r + 4, `${hi.when} line through ${lo.when}`).toBe(true);
      }
    }
  });

  it('labels milestones with only the year on narrow charts', () => {
    const L = layout(model, { width: 360, top: 0, height: 170, gutter: 16 });
    expect(L.flags.every((f) => f.text === '')).toBe(true);
  });
});

describe('a very short history', () => {
  it('copes with a history of one day', () => {
    const r = makeReplay([{ at: '2026-11-01T10:00:00Z', folders: { 'src/': 3 } }, { at: '2026-11-01T12:00:00Z', folders: { 'src/': 4 } }]);
    expect(xmlProblems(cardSvg(chartModel(r, findMoments(r)), { theme: 'light' }))).toEqual([]);
  });
});

describe('folder names from a repo are untrusted', () => {
  it('cannot inject markup into either card', () => {
    const evil = '<img src=x onerror=alert(1)>"&';
    const r = makeReplay([
      { at: '2020-01-01', folders: { 'src/': 100 } },
      { at: '2021-01-01', folders: { 'src/': 100, [`${evil}/`]: 400 } },
    ], { owner: 'a', name: 'b' });
    const model = chartModel(r, findMoments(r));
    expect(model.moments.some((m) => m.caption.includes(evil))).toBe(true);
    for (const svg of [cardSvg(model, { theme: 'light' }), cardSvg(model, { theme: 'dark', at: 1 }), graphCardSvg(model, lightSnapshots(r), [[`${evil}/inner`, 50]], { theme: 'dark' })]) {
      expect(svg).not.toContain('<img');
      expect(xmlProblems(svg)).toEqual([]);
    }
  });
});

describe('the folder names at the right end', () => {
  it('stay inside the chart when many folders end up the same size', () => {
    const folders = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k, i) => [`${k}/`, 10 + i]));
    const r = makeReplay([{ at: '2026-11-25T10:00:00Z', folders: { 'a/': 5 } }, { at: '2026-11-28T10:00:00Z', folders }]);
    const model = chartModel(r, findMoments(r));
    for (const opts of [{ width: 800, top: 102, height: 196, gutter: 188 }, { width: 800, top: 90, height: 174, gutter: 150 }]) {
      const L = layout(model, opts);
      expect(L.ends.length).toBeGreaterThan(2);
      for (const e of L.ends) {
        expect(e.y, e.label).toBeGreaterThanOrEqual(L.plot.y);
        expect(e.y + 18, e.label).toBeLessThanOrEqual(L.plot.y + L.plot.h);
      }
      for (let i = 1; i < L.ends.length; i++) expect(L.ends[i - 1].y - L.ends[i].y).toBeGreaterThanOrEqual(34);
      // the biggest folders are the ones that keep their names
      const named = L.ends.map((e) => e.value);
      expect(Math.min(...named)).toBeGreaterThanOrEqual(Math.max(...model.rows.at(-1)!.v.filter((v) => !named.includes(v))));
    }
  });
});
