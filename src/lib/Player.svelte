<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onDestroy, untrack } from 'svelte';
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { fade, fly } from 'svelte/transition';
  import type { Replay } from '../../shared/replay';
  import { bytesText, chartModel, fmt, monthYear, rowAt, slot, type Measure } from '../../shared/chart';
  import { Stage, stageData, type View } from './stage';
  import { findMoments } from '../../shared/moments';
  import { captionAt, captionParts, cardUrl, clock, compact, durationFor, timeAt } from './playback';
  import CardMaker from './CardMaker.svelte';
  import SaveVideo from './SaveVideo.svelte';
  import type { SaveKind } from './saveTiming';
  import { summarize } from './summary';

  // `example` is the copy on the home page: no side panel, and it starts when it scrolls into view
  // `banner` sits under the repo's details: the page uses it to say it is catching up with newer commits
  let { replay, note = '', example = false, banner }: { replay: Replay; note?: string; example?: boolean; banner?: Snippet } = $props();

  const moments = $derived(replay.moments.length ? replay.moments : findMoments(replay));
  // files, or the bytes they hold; sizes keep the folders and colours files picked
  let measure = $state<Measure>('files');
  const fileModel = $derived(chartModel(replay, moments));
  const model = $derived(measure === 'files' ? fileModel : chartModel(replay, moments, 'bytes', fileModel.series));
  // how fast it plays, and whether the milestones are marked on the picture
  let rate = $state(1);
  let marks = $state(true);
  const duration = $derived(durationFor(replay.repo.headAt - replay.repo.firstAt, replay.repo.commits));
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // people who ask for less motion get the finished chart and can press play themselves; so does the
  // home page example until it is on screen
  let progress = $state(reduceMotion || untrack(() => example) ? 1 : 0);
  let playing = $state(!reduceMotion && !untrack(() => example));
  let section: HTMLElement | undefined = $state();

  $effect(() => {
    if (!example || reduceMotion || !section || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        seen.disconnect();
        // it waits on the finished chart, then plays from the start once someone scrolls to it
        if (!playing && progress >= 1) {
          progress = 0;
          playing = true;
        }
      }
    }, { threshold: 0.5 });
    seen.observe(section);
    return () => seen.disconnect();
  });
  let width = $state(0);
  let canvas: HTMLCanvasElement | undefined = $state();
  let view = $state<View>('ticker');
  const stage = $derived(new Stage(stageData(replay, marks ? model : { ...model, moments: [] }, measure)));
  const height = $derived(Math.round(Math.min(480, Math.max(300, width * 0.68))));
  let dark = $state(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  $effect(() => {
    if (typeof matchMedia !== 'function') return;
    const q = matchMedia('(prefers-color-scheme: dark)');
    const change = () => (dark = q.matches);
    q.addEventListener('change', change);
    return () => q.removeEventListener('change', change);
  });

  const t = $derived(timeAt(model, progress));
  const row = $derived(rowAt(model, t));
  // the count runs up (or down) to each new snapshot instead of jumping; the caption eases in under it
  const counted = new Tween(0, { duration: reduceMotion ? 0 : 320, easing: cubicOut });
  $effect(() => {
    counted.target = row.files;
  });
  const enter = { y: reduceMotion ? 0 : 10, duration: reduceMotion ? 0 : 280, easing: cubicOut };
  const caption = $derived(captionAt(model, t));
  const table = $derived(summarize(replay));
  // the numbers the replay ends on: what it built up to, and what people think of it today
  const ending = $derived.by(() => {
    const r = replay.repo;
    const days = Math.max(1, Math.round((r.headAt - r.firstAt) / 86400));
    const years = Math.round(days / 365.25);
    const age = days >= 400 ? `${years} years` : days >= 60 ? `${Math.round(days / 30.44)} months` : `${days} ${days === 1 ? 'day' : 'days'}`;
    const cells: [string, string][] = [[fmt(r.commits), r.commits === 1 ? 'commit' : 'commits']];
    // a sampled history only met some of the people who worked on it, so it doesn't count them
    if (!r.sampled) cells.push([fmt(table.people), table.people === 1 ? 'person' : 'people']);
    cells.push(
      [fmt(table.files), table.files === 1 ? 'file' : 'files'],
      [compact(r.stars), r.stars === 1 ? 'star' : 'stars'],
    );
    if (r.npm) cells.push([compact(r.npm.weekly), 'npm downloads a week']);
    else if (r.forks) cells.push([compact(r.forks), r.forks === 1 ? 'fork' : 'forks']);
    return { age, cells };
  });
  const parts = $derived.by(() => {
    const list = model.series.map((name, k) => ({ name: `${name}/`, files: row.v[k], cls: slot(model, k) }));
    const other = row.v[model.series.length];
    if (other > 0) list.push({ name: 'other', files: other, cls: 'o' });
    return list.filter((p) => p.files > 0).sort((a, b) => b.files - a.files);
  });

  let frame = 0;
  let last = 0;
  function tick(now: number) {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    progress = Math.min(1, progress + (dt * rate) / duration);
    if (progress >= 1) {
      playing = false;
      return;
    }
    frame = requestAnimationFrame(tick);
  }

  $effect(() => {
    if (!playing) return;
    last = 0;
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  });
  onDestroy(() => cancelAnimationFrame(frame));

  // keys work while nothing else has the focus: space plays and pauses, the arrows step a twentieth
  function onKey(e: KeyboardEvent) {
    if (example || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el && el !== document.body && el.closest('input, textarea, select, button, a, [contenteditable]')) return;
    if (e.key === ' ') toggle();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      playing = false;
      progress = Math.min(1, Math.max(0, progress + (e.key === 'ArrowLeft' ? -0.05 : 0.05)));
    } else return;
    e.preventDefault();
  }

  function toggle() {
    if (!playing && progress >= 1) progress = 0;
    playing = !playing;
  }

  // the picture keeps drawing while it's on screen, so the camera and the graph can settle after a jump
  let onScreen = $state(true);
  $effect(() => {
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((entries) => (onScreen = entries.some((e) => e.isIntersecting)));
    seen.observe(section);
    return () => seen.disconnect();
  });
  $effect(() => {
    void view;
    stage.view = view;
    stage.reset();
  });
  $effect(() => {
    const c = canvas, w = width, h = height, s = stage;
    if (!c || !w || !onScreen) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    c.width = Math.round(w * ratio);
    c.height = Math.round(h * ratio);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = (now: number) => {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      untrack(() => s.draw(ctx, { x: 0, y: 0, w, h }, t, now, { theme: dark ? 'dark' : 'light', ending: progress >= 1, duration }));
      // what the pointer is on, so a test can find it
      if ((c.dataset.picked ?? '') !== (s.picked ?? '')) c.dataset.picked = s.picked ?? '';
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  });

  function scrubFromPointer(e: PointerEvent) {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    progress = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  }

  // the picture reads out what is under the pointer; on the ticker a press or drag also moves the
  // playhead, on the graph a tap picks a dot instead
  function point(e: PointerEvent) {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    stage.pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
  }
  function chartDown(e: PointerEvent) {
    point(e);
    if (view === 'graph') return;
    playing = false;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubFromPointer(e);
  }
  function chartMove(e: PointerEvent) {
    if (e.pointerType === 'mouse' || (e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) point(e);
    if ((e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) scrubFromPointer(e);
  }
  function chartLeave(e: PointerEvent) {
    if (e.pointerType === 'mouse') stage.pointer = null;
  }

  async function makeTheVideo(format: SaveKind, signal: AbortSignal, onProgress: (done: number, total: number) => void) {
    const { makeVideo } = await import('./saveVideo');
    const dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
    return makeVideo(fileModel, replay.repo.commits, { theme: dark ? 'dark' : 'light', data: stageData(replay, fileModel), view, format, signal, onProgress });
  }

  let copied = $state(false);
  const origin = typeof location === 'undefined' ? '' : location.origin;
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(location.href);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      copied = false;
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<section class="player" class:example bind:this={section} aria-label="Replay of {replay.repo.owner}/{replay.repo.name}">
  <div class="intro">
    <svelte:element this={example ? 'h2' : 'h1'} class="repo">{replay.repo.owner}/<b>{replay.repo.name}</b></svelte:element>
    {#if replay.repo.description}<p class="desc">{replay.repo.description}</p>{/if}
    <p class="meta">
      {monthYear(replay.repo.firstAt)} to {monthYear(replay.repo.headAt)} · {fmt(replay.repo.commits)}
      {replay.repo.commits === 1 ? 'commit' : 'commits'}{#if replay.snapshots.at(-1)?.bytes} · {bytesText(replay.snapshots.at(-1)!.bytes)}{/if} · {compact(replay.repo.stars)} {replay.repo.stars === 1 ? 'star' : 'stars'}
      {#if replay.repo.forks}· {compact(replay.repo.forks)} {replay.repo.forks === 1 ? 'fork' : 'forks'}{/if}
      {#if replay.repo.npm}· <span title="{replay.repo.npm.name} on npm, the week before this replay was built">{compact(replay.repo.npm.weekly)} npm downloads a week</span>{/if}
    </p>
    {@render banner?.()}
    <div class="now" aria-live="off">
      <span class="count" data-testid="count" data-value={row.files}>{#if measure === 'bytes'}{bytesText(counted.current)} <small>of files</small>{:else}{fmt(counted.current)} {row.files === 1 ? 'file' : 'files'}{/if}</span>
      <span class="when" data-testid="when">in {monthYear(row.at)}</span>
    </div>
    <p class="caption" data-testid="caption">
      {#if caption}
        {#key caption}<span class="said" in:fly={enter}>{#each captionParts(caption) as part, i (i)}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</span>{/key}
      {:else}&nbsp;{/if}
    </p>
  </div>

  <div class="story">
    <div class="views" role="group" aria-label="View">
      <button aria-pressed={view === 'ticker'} onclick={() => (view = 'ticker')}>Live ticker</button>
      <button aria-pressed={view === 'graph'} onclick={() => (view = 'graph')}>Graph</button>
    </div>
    <div
      class="chart" class:graph={view === 'graph'}
      bind:clientWidth={width}
      onpointerdown={chartDown}
      onpointermove={chartMove}
      onpointerleave={chartLeave}
      role="presentation"
    >
      <canvas bind:this={canvas} style="height: {height}px" aria-hidden="true"></canvas>
      <p class="vh">{view === 'ticker' ? 'Files over time, stacked by folder.' : 'The folders as a graph, each joined to the folder it sits in.'} The same numbers are in the table below.</p>
    </div>
    <div class="controls">
      <button class="play" onclick={toggle} aria-label={playing ? 'Pause' : progress >= 1 ? 'Play again' : 'Play'}>
        {#if playing}
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="2" y="1" width="3.5" height="12" rx="1" fill="currentColor"/><rect x="8.5" y="1" width="3.5" height="12" rx="1" fill="currentColor"/></svg>
        {:else if progress >= 1}
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9"/><path d="M2.5 2.5v3h3"/></svg>
        {:else}
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 1.5v11l9-5.5z" fill="currentColor"/></svg>
        {/if}
      </button>
      <input
        class="scrub"
        type="range"
        min="0"
        max="1000"
        step="1"
        value={Math.round(progress * 1000)}
        oninput={(e) => { playing = false; progress = Number(e.currentTarget.value) / 1000; }}
        aria-label="Position in the replay"
        aria-valuetext={monthYear(t)}
        style="--p: {progress * 100}%"
      />
      <span class="time">{clock(progress * duration)} / {clock(duration)}</span>
    </div>
    {#if !example}
      <div class="tools">
        <div class="seg2" role="group" aria-label="Measure">
          <button aria-pressed={measure === 'files'} onclick={() => (measure = 'files')}>Files</button>
          <button aria-pressed={measure === 'bytes'} onclick={() => (measure = 'bytes')}>Size</button>
        </div>
        <div class="seg2" role="group" aria-label="Speed">
          {#each [[0.5, '½×'], [1, '1×'], [2, '2×']] as [r, label] (r)}
            <button aria-pressed={rate === r} aria-label="{label} speed" onclick={() => (rate = r as number)}>{label}</button>
          {/each}
        </div>
        <button class="chip" aria-pressed={marks} onclick={() => (marks = !marks)}>Milestones</button>
        <span class="keys">Space plays, arrows step</span>
      </div>
    {/if}
    {#if progress >= 1 && !example}
      <div class="ending" in:fade={{ duration: reduceMotion ? 0 : 400 }}>
        <p>{replay.repo.name} in {ending.age}</p>
        <dl>
          {#each ending.cells as [value, label] (label)}<div><dt>{label}</dt><dd>{value}</dd></div>{/each}
        </dl>
      </div>
    {/if}
  </div>

  {#if !example}
  <aside class="side">
    <h2>What it’s made of in {monthYear(row.at)}</h2>
    <div class="bar" aria-hidden="true">
      {#each parts as p (p.name)}<span class="seg {p.cls}" style="flex: {p.files}"></span>{/each}
    </div>
    <ul class="rows">
      {#each parts as p (p.name)}
        <li>
          <i class="sw {p.cls}" aria-hidden="true"></i>
          <span class="name">{p.name}</span>
          <span class="n">{measure === 'bytes' ? bytesText(p.files) : fmt(p.files)}</span>
          <span class="pc">{Math.round((p.files / Math.max(row.files, 1)) * 100)}%</span>
        </li>
      {/each}
    </ul>

    <div class="actions">
      <SaveVideo make={makeTheVideo} fileName="{replay.repo.owner}-{replay.repo.name}-replay.mp4" shareTitle="How {replay.repo.owner}/{replay.repo.name} grew" {duration} />
      <button class="btn" onclick={copyLink}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6.5 9.5l3-3M5.5 7.5L4 9a2.4 2.4 0 003.4 3.4L9 11M10.5 8.5L12 7a2.4 2.4 0 00-3.4-3.4L7 5"/></svg>
        {copied ? 'Link copied' : 'Copy link'}
      </button>
      <a class="btn" href="/compare?a={replay.repo.owner}/{replay.repo.name}">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M2 12.5l4-4 2.5 2L14 4.5"/><path d="M2 9.5l3-1.5 3 1 6-5" opacity="0.45"/></svg>
        Race it against another repo
      </a>
      <CardMaker
        heading="Put it in a README"
        blurb="Paste the line into this repo’s README, or into your profile README to show the project there. Pick a style: both play on GitHub, follow its light and dark mode, and catch up whenever someone opens this page."
        group="card-style"
        card={(o) => cardUrl(origin, replay.repo.owner, replay.repo.name, o)}
        href="{origin}/{replay.repo.owner}/{replay.repo.name}"
        alt="How {replay.repo.owner}/{replay.repo.name} grew"
        hints={{ ticker: 'numbers over time', graph: 'the shape of it' }}
      />
      <span class="vh" role="status">{copied ? 'Link copied' : ''}</span>
    </div>

    <details class="tablewrap">
      <summary>Show as a table</summary>
      <table>
        <caption class="vh">{table.byMonth ? 'Month by month' : 'Year by year'}</caption>
        <thead>
          <tr><th scope="col">{table.byMonth ? 'Month' : 'Year'}</th><th scope="col">Commits</th><th scope="col">Files</th>{#if !replay.repo.sampled}<th scope="col">New people</th>{/if}</tr>
        </thead>
        <tbody>
          {#each table.periods as p (p.label)}
            <tr><th scope="row">{p.label}</th><td>{fmt(p.commits)}</td><td>{p.files === null ? '' : fmt(p.files)}</td>{#if !replay.repo.sampled}<td>{fmt(p.newPeople)}</td>{/if}</tr>
          {/each}
        </tbody>
      </table>
    </details>

    <p class="foot">
      {#if replay.repo.sampled}This history has {fmt(replay.repo.commits)} commits, so it was read in 60 time slices.{/if}
      {#if replay.snapshots.at(-1)?.truncated} GitHub listed only part of the files, so file counts are lower than the real ones.{/if}
      {note}
    </p>
  </aside>
  {/if}
</section>

<style>
  .player { display: grid; gap: 0; }
  .repo { font-size: 24px; font-weight: 600; margin: 0; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .repo b { font-weight: 700; }
  .desc { color: var(--muted); margin: 2px 0 0; }
  .meta { color: var(--muted); font-size: 14px; margin: 6px 0 0; font-variant-numeric: tabular-nums; }
  .now { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; margin-top: 22px; }
  .count { font-size: 40px; font-weight: 600; letter-spacing: -0.02em; line-height: 1; font-variant-numeric: tabular-nums; }
  .when { color: var(--muted); font-variant-numeric: tabular-nums; }
  .caption { font-size: 22px; line-height: 1.3; font-weight: 500; margin: 10px 0 8px; max-width: 32ch; min-height: 2.6em; text-wrap: balance; }
  .said { display: inline-block; }
  .caption code { font: 600 0.9em ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; background: var(--sunk); border: 1px solid var(--line); border-radius: 6px; padding: 0 5px; }
  .chart { margin: 4px 0 0; touch-action: pan-y; cursor: ew-resize; user-select: none; }
  .chart.graph { cursor: default; }
  .chart canvas { display: block; width: 100%; }
  .views { display: inline-grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); margin: 4px 0 10px; }
  .views button { height: 34px; padding: 0 16px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .views button[aria-pressed='true'] { background: var(--ink); color: var(--surface); }

  .ending { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--line); }
  .ending p { margin: 0 0 10px; font-weight: 600; }
  .ending dl { display: flex; flex-wrap: wrap; gap: 12px 28px; margin: 0; }
  .ending div { display: flex; flex-direction: column; }
  .ending dd { order: -1; }
  .ending dd { margin: 0; font-size: 24px; font-weight: 600; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
  .ending dt { color: var(--muted); font-size: 13px; }
  .controls { display: grid; grid-template-columns: 44px 1fr auto; align-items: center; gap: 12px; margin-top: 8px; }
  .play { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--ink); color: var(--surface); display: grid; place-items: center; cursor: pointer; }
  .time { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .scrub { -webkit-appearance: none; appearance: none; width: 100%; height: 28px; background: transparent; margin: 0; cursor: pointer; }
  .scrub::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-moz-range-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -6px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }
  .scrub::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }

  h2 { font-size: 15px; font-weight: 600; margin: 28px 0 10px; }
  .bar { display: flex; height: 14px; gap: 2px; border-radius: 4px; overflow: hidden; background: var(--hair); }
  .seg { display: block; min-width: 2px; transition: flex-grow 0.25s ease-out; }
  .rows { list-style: none; margin: 10px 0 0; padding: 0; font-size: 14px; }
  .rows li { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto 40px; gap: 10px; align-items: center; padding: 7px 0; border-bottom: 1px solid var(--hair); font-variant-numeric: tabular-nums; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sw { width: 12px; height: 12px; border-radius: 3px; }
  .n { text-align: right; }
  .pc { text-align: right; color: var(--muted); }
  .seg.s1, .sw.s1 { background: var(--s1); } .seg.s2, .sw.s2 { background: var(--s2); }
  .seg.s3, .sw.s3 { background: var(--s3); } .seg.s4, .sw.s4 { background: var(--s4); }
  .seg.s5, .sw.s5 { background: var(--s5); } .seg.s6, .sw.s6 { background: var(--s6); }
  .seg.o, .sw.o { background: var(--other); }

  .actions { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 24px; }
  .btn { height: 44px; border-radius: 6px; border: 1px solid var(--line); background: var(--sunk); color: var(--ink); font-weight: 600; font-size: 15px; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; }
  .btn:hover { border-color: var(--muted); }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
  .seg2 { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); }
  .seg2 button, .chip { height: 30px; padding: 0 11px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; font-variant-numeric: tabular-nums; transition: background-color 0.15s, color 0.15s; }
  .seg2 button[aria-pressed='true'] { background: var(--ink); color: var(--surface); }
  .chip { height: 34px; border: 1px solid var(--line); border-radius: 17px; padding: 0 13px; }
  .chip[aria-pressed='true'] { color: var(--ink); border-color: var(--muted); }
  .chip[aria-pressed='false'] { text-decoration: line-through; }
  .keys { color: var(--muted); font-size: 12px; margin-left: auto; }
  .count small { font-size: 0.45em; font-weight: 500; color: var(--muted); letter-spacing: 0; }
  @media (hover: none) { .keys { display: none; } }
  a.btn { text-decoration: none; }
  .btn.small { height: 34px; padding: 0 14px; font-size: 14px; }

  .tablewrap { margin-top: 20px; font-size: 14px; }
  .tablewrap summary { cursor: pointer; color: var(--muted); }
  .tablewrap table { width: 100%; border-collapse: collapse; margin-top: 8px; font-variant-numeric: tabular-nums; }
  .tablewrap th, .tablewrap td { text-align: right; padding: 5px 0 5px 10px; border-bottom: 1px solid var(--hair); }
  .tablewrap th:first-child { text-align: left; padding-left: 0; }
  .tablewrap thead th { color: var(--muted); font-weight: 500; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .foot { color: var(--muted); font-size: 13px; margin: 18px 0 0; }

  @media (min-width: 960px) {
    .player:not(.example) { grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: auto 1fr; column-gap: 56px; }
    .story { align-self: start; }
    .intro, .story { grid-column: 1; }
    .side { grid-column: 2; grid-row: 1 / 3; padding-top: 4px; }
    .side h2 { margin-top: 0; }
    .count { font-size: 48px; }
    .caption { font-size: 26px; }
  }
</style>
