import { describe, expect, it } from 'vitest';
import { cardSvg, chartModel, chartModelFrom, layout, lightSnapshots, rowAt, topFolder } from './chart';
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

describe('card options', () => {
  const r = svelteLike();
  const model = chartModel(r, findMoments(r));
  const draw = (style: 'ticker' | 'graph', look: Parameters<typeof cardSvg>[1]) =>
    style === 'graph' ? graphCardSvg(model, lightSnapshots(r), [['packages/svelte', 900]], look) : cardSvg(model, look);
  const height = (svg: string) => Number(/height="(\d+)"/.exec(svg)![1]);
  const css = (svg: string) => /<style>(.*?)<\/style>/s.exec(svg)![1];

  it('are valid SVG in every mix', () => {
    const parts = ['title', 'count', 'milestones', 'labels', 'legend'] as const;
    for (const style of ['ticker', 'graph'] as const) {
      for (const speed of ['slow', 'normal', 'fast', 'still'] as const) {
        for (let mask = 0; mask < 32; mask += 3) {
          const hide = parts.filter((_, i) => mask & (1 << i));
          const svg = draw(style, { theme: mask & 1 ? 'dark' : 'light', speed, hide, clear: mask % 2 === 0, border: mask % 3 === 0 });
          expect(xmlProblems(svg), `${style} ${speed} ${hide}`).toEqual([]);
        }
      }
    }
  });

  it('change how long the loop takes, or stop it', () => {
    for (const style of ['ticker', 'graph'] as const) {
      expect(css(draw(style, { theme: 'light', speed: 'slow' }))).toContain(' 18s ');
      expect(css(draw(style, { theme: 'light', speed: 'fast' }))).toContain(' 8s ');
      expect(css(draw(style, { theme: 'light' }))).toContain(' 12s ');
      const still = css(draw(style, { theme: 'light', speed: 'still' }));
      expect(still, style).not.toContain('@keyframes');
      expect(still, style).not.toContain('animation');
    }
  });

  it('shows the latest count on a still card, and only that one', () => {
    const last = model.rows.at(-1)!.files.toLocaleString('en-US');
    for (const style of ['ticker', 'graph'] as const) {
      const svg = draw(style, { theme: 'light', speed: 'still' });
      const counts = [...svg.matchAll(/font-size="28" font-weight="600" class="i" text-anchor="end">([\d,]+)</g)].map((m) => m[1]);
      expect(counts, style).toContain(last);
      // every other count is hidden, by an attribute on the ticker and by a class rule on the graph
      if (style === 'ticker') expect(svg.match(/<g>(<text[^>]*text-anchor="end">[\d,]+<)/g), style).toHaveLength(1);
    }
  });

  it('get shorter when the header or the key is hidden', () => {
    for (const style of ['ticker', 'graph'] as const) {
      expect(height(draw(style, { theme: 'light' }))).toBe(400);
      expect(height(draw(style, { theme: 'light', hide: ['legend'] }))).toBe(364);
      expect(height(draw(style, { theme: 'light', hide: ['title'] }))).toBe(400);
      expect(height(draw(style, { theme: 'light', hide: ['title', 'count'] }))).toBe(336);
    }
    expect(height(cardSvg(model, { theme: 'light', hide: ['title', 'count', 'milestones', 'legend'] }))).toBe(250);
  });

  it('leave out what is hidden', () => {
    for (const style of ['ticker', 'graph'] as const) {
      const svg = draw(style, { theme: 'light', hide: ['title', 'count', 'legend', 'labels'] });
      expect(svg, style).not.toContain('font-weight="700">svelte');
      expect(svg, style).not.toMatch(/files in [A-Z][a-z]{2} \d{4}/);
      expect(svg, style).not.toContain('>repo-replay<');
    }
    expect(cardSvg(model, { theme: 'light', hide: ['labels'] })).not.toContain('dy="18"');
    expect(cardSvg(model, { theme: 'light', hide: ['milestones'] })).not.toContain('class="lead');
    expect(cardSvg(model, { theme: 'light' })).toContain('class="lead');
  });

  it('can leave the background out or draw a border', () => {
    for (const style of ['ticker', 'graph'] as const) {
      expect(draw(style, { theme: 'light' })).toContain('<rect width="800" height="400" fill="#ffffff"/>');
      expect(draw(style, { theme: 'light', clear: true })).not.toMatch(/<rect width="800"/);
      expect(draw(style, { theme: 'dark', border: true })).toContain('rx="6" fill="#0d1117" stroke="#3d444d"');
      expect(draw(style, { theme: 'dark', border: true, clear: true })).toContain('rx="6" fill="none" stroke="#3d444d"');
    }
  });

  it('keep every mark inside the card', () => {
    const ys = (svg: string) => [...svg.matchAll(/ (?:y|cy|y1|y2)="(-?[\d.]+)"/g)].map((m) => Number(m[1]));
    for (const hide of [[], ['legend'], ['title', 'count'], ['title', 'count', 'milestones', 'legend']] as const) {
      const svg = cardSvg(model, { theme: 'light', hide: [...hide] });
      const h = height(svg);
      for (const y of ys(svg)) expect(y, `${hide}`).toBeLessThanOrEqual(h);
      for (const y of ys(svg)) expect(y, `${hide}`).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('the card animation', () => {
  const r = svelteLike();
  const model = chartModel(r, findMoments(r));
  const cards = [cardSvg(model, { theme: 'light' }), graphCardSvg(model, lightSnapshots(r), [['packages/svelte', 900]], { theme: 'dark' })];

  it('never gives one step of a keyframe list twice, which browsers resolve differently', () => {
    for (const svg of cards) {
      for (const [, name, body] of svg.matchAll(/@keyframes (\w+)\{(.*?\})\}/g)) {
        const offsets = [...body.matchAll(/(?:^|\})([\d.%,]+)\{/g)].flatMap((m) => m[1].split(',')).map((o) => (o === '0%' ? '0.00%' : o));
        expect(new Set(offsets).size, name).toBe(offsets.length);
      }
    }
  });

  it('keeps the ripples and the playhead out of the still picture', () => {
    const graph = graphCardSvg(model, lightSnapshots(r), [], { theme: 'light' });
    for (const ring of graph.matchAll(/<circle[^>]*fill="none"[^>]*>/g)) expect(ring[0]).toContain('opacity="0"');
    const still = cardSvg(model, { theme: 'light', speed: 'still' });
    expect(still).not.toContain('class="cv"');
    expect(still).not.toContain('class="pu"');
  });
});

describe('long names on the cards', () => {
  const t0 = Date.UTC(2020, 0, 1) / 1000;
  const names = ['Claude-model-router', 'download-organizer', 'a-really-quite-long-repository-name-that-goes-on', 'site'];
  const snaps = [1, 2, 3].map((i) => {
    const counts = new Map(names.map((n, k) => [n, (k + 1) * 10 * i] as [string, number]));
    return { at: t0 + i * 90 * 86400, files: [...counts.values()].reduce((a, b) => a + b, 0), truncated: false, counts };
  });
  const repo = { owner: 'ana', name: 'ana', description: null, stars: 0, branch: 'main', head: 'a'.repeat(40), headAt: t0 + 270 * 86400, firstAt: t0, commits: 9, sampled: false };
  const model = { ...chartModelFrom(repo, snaps, []), person: true };

  it('make room for them at the right end, and cut the longest short', () => {
    const svg = cardSvg(model, { theme: 'light' });
    const ends = [...svg.matchAll(/<text x="([\d.]+)" y="[\d.]+" font-size="16" class="i[^"]*">([^<]*)<title>/g)];
    expect(ends.map((m) => m[2])).toContain('Claude-model-router');
    for (const [, x, name] of ends) expect(Number(x) + name.length * 8.8, name).toBeLessThanOrEqual(800);
    expect(ends.some((m) => m[2].endsWith('…'))).toBe(true);
  });

  it('keep the graph’s names on the card', () => {
    const svg = graphCardSvg(model, snaps, [], { theme: 'light' });
    for (const [, x, name] of svg.matchAll(/<text x="([\d.]+)" y="[\d.]+" font-size="14" font-weight="600" text-anchor="middle"[^>]*>([^<]*)</g)) {
      expect(Number(x) - (name.length * 8.2) / 2, name).toBeGreaterThanOrEqual(28);
      expect(Number(x) + (name.length * 8.2) / 2, name).toBeLessThanOrEqual(772);
    }
  });
});

it('shortens long names in the key so every repo still gets its colour there', () => {
  const t0 = Date.UTC(2020, 0, 1) / 1000;
  const names = ['Claude-model-router', 'download-organizer', 'a-really-quite-long-repository-name-that-goes-on', 'site'];
  const snaps = [1, 2].map((i) => {
    const counts = new Map(names.map((n, k) => [n, (k + 1) * 10 * i] as [string, number]));
    return { at: t0 + i * 90 * 86400, files: [...counts.values()].reduce((a, b) => a + b, 0), truncated: false, counts };
  });
  const repo = { owner: 'ana', name: 'ana', description: null, stars: 0, branch: 'main', head: 'a'.repeat(40), headAt: t0 + 180 * 86400, firstAt: t0, commits: 9, sampled: false };
  const model = { ...chartModelFrom(repo, snaps, []), person: true };
  for (const svg of [cardSvg(model, { theme: 'light' }), graphCardSvg(model, snaps, [], { theme: 'light' })]) {
    const key = [...svg.matchAll(/<(?:rect|circle) [^>]*(?:width="12"|r="6")[^>]*\/><text x="[\d.]+" y="[\d.]+" font-size="15" class="m">([^<]*)</g)].map((m) => m[1]);
    expect(key).toHaveLength(4);
  }
});

describe('sizes', () => {
  it('reads bytes the way people say them', async () => {
    const { bytesText } = await import('./chart');
    expect([0, 999, 1000, 15_300, 999_000, 1_250_000, 48_000_000, 2_400_000_000].map(bytesText)).toEqual(['0 B', '999 B', '1 KB', '15 KB', '999 KB', '1.3 MB', '48 MB', '2.4 GB']);
  });

  it('stacks bytes by folder and keeps the colours files gave the folders', () => {
    const r = svelteLike();
    const files = chartModel(r);
    const bytes = chartModel(r, r.moments, 'bytes', files.series);
    expect(bytes.series).toEqual(files.series);
    const last = r.snapshots.at(-1)!;
    expect(bytes.rows.at(-1)!.files).toBe(last.bytes);
    for (const row of bytes.rows.slice(1)) expect(row.v.reduce((a, b) => a + b, 0)).toBe(row.files);
  });
});
