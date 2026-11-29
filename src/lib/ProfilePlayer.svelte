<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { Tween } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { fly } from 'svelte/transition';
  import { profileFromPieces, type Profile, type ProfilePiece } from '../../shared/profile';
  import { languageShares, recap, recapLines } from '../../shared/recap';
  import { fmt, monthYear, rowAt } from '../../shared/chart';
  import { captionParts, clock, compact, durationFor, personCaptionAt, personCardUrl, timeAt } from './playback';
  import CardMaker from './CardMaker.svelte';
  import SaveVideo from './SaveVideo.svelte';
  import type { VideoFormat } from './video';
  import { profileView } from './profileStage';
  import { Stage, type View } from './stage';

  let { full, pieces, year: startYear = null, note = '' }: { full: Profile; pieces: ProfilePiece[]; year?: number | null; note?: string } = $props();

  // the whole history, or one year of it (the year in review)
  const allYears = $derived(full.years.map((y) => y.year).sort((a, b) => b - a));
  let year = $state<number | null>(untrack(() => (startYear !== null && full.years.some((y) => y.year === startYear) ? startYear : null)));
  const profile = $derived(year === null ? full : profileFromPieces(pieces, year));
  const summary = $derived(recap(profile));
  const languages = $derived(languageShares(profile));
  function pickYear(y: number | null) {
    if (y === year) return;
    year = y;
    progress = reduceMotion ? 1 : 0;
    playing = !reduceMotion;
    const url = y === null ? location.pathname : `${location.pathname}?year=${y}`;
    history.replaceState(null, '', url);
  }
  // their own repos (not forks), for the cards each repo can have: the most starred, then the busiest
  const ownRepos = $derived.by(() => {
    const busy = new Map(full.committed.map((r) => [r.repo.toLowerCase(), r.commits]));
    return full.repos
      .filter((r) => !r.fork && (r.stars > 0 || busy.has(`${full.login}/${r.name}`.toLowerCase())))
      .sort((a, b) => b.stars - a.stars || (busy.get(`${full.login}/${b.name}`.toLowerCase()) ?? 0) - (busy.get(`${full.login}/${a.name}`.toLowerCase()) ?? 0))
      .slice(0, 6);
  });
  /** "**12 commits** to x" as plain and bold parts */
  const strong = (line: string) => line.split('**').map((text, i) => ({ text, bold: i % 2 === 1 })).filter((p) => p.text);

  const pv = $derived(profileView(profile));
  const model = $derived(pv.model);
  const duration = $derived(durationFor(pv.model.t1 - pv.model.t0, profile.totals.commits));
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let progress = $state(reduceMotion ? 1 : 0);
  let playing = $state(!reduceMotion);
  let section: HTMLElement | undefined = $state();
  let width = $state(0);
  let canvas: HTMLCanvasElement | undefined = $state();
  let view = $state<View>('ticker');
  const stage = $derived(new Stage(pv.data));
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
  const caption = $derived(personCaptionAt(model, t));
  // the repos with the most commits up to now, for the list beside the replay: whole weeks only, the
  // same ones the count above has reached
  const leaders = $derived.by(() => {
    const done = Math.floor((row.at - profile.week0) / (7 * 86400) + 1e-6);
    return profile.committed
      .map((r, k) => ({ repo: r.repo, name: pv.names[k], commits: profile.byRepo[k].slice(0, done).reduce((a, b) => a + b, 0) }))
      .filter((r) => r.commits > 0)
      .sort((a, b) => b.commits - a.commits)
      .slice(0, 8);
  });
  const years = $derived(Math.max(1, new Date(model.t1 * 1000).getUTCFullYear() - new Date(model.t0 * 1000).getUTCFullYear() + 1));
  const busiestYear = $derived(full.years.reduce((a, b) => (b.commits > a.commits ? b : a), full.years[0]));

  let frame = 0;
  let last = 0;
  function tick(now: number) {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    progress = Math.min(1, progress + dt / duration);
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

  function toggle() {
    if (!playing && progress >= 1) progress = 0;
    playing = !playing;
  }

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

  const origin = typeof location === 'undefined' ? '' : location.origin;
  async function makeTheVideo(format: VideoFormat, signal: AbortSignal, onProgress: (done: number, total: number) => void) {
    const { makeVideo } = await import('./saveVideo');
    const repos = `${fmt(profile.committed.length)} ${profile.committed.length === 1 ? 'repo' : 'repos'}`;
    return makeVideo(model, profile.totals.commits, {
      theme: dark ? 'dark' : 'light',
      data: pv.data,
      view,
      about: repos,
      caption: (at) => personCaptionAt(model, at),
      format,
      recap: summary ? { title: `${profile.login}’s ${summary.year} on GitHub`, lines: recapLines(summary) } : undefined,
      signal,
      onProgress,
    });
  }

  let copied = $state(false);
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

<section class="player" bind:this={section} aria-label="Replay of {profile.login} on GitHub">
  <div class="intro">
    <h1 class="who">{profile.login}{#if profile.name && profile.name !== profile.login}{' '}<span>{profile.name}</span>{/if}</h1>
    <p class="meta">
      On GitHub since {monthYear(profile.createdAt)} · {fmt(profile.publicRepos)} public {profile.publicRepos === 1 ? 'repo' : 'repos'}
      · {compact(profile.stars)} {profile.stars === 1 ? 'star' : 'stars'} on them · {compact(profile.followers)} {profile.followers === 1 ? 'follower' : 'followers'}
    </p>
    <div class="years" role="group" aria-label="Which years">
      <button aria-pressed={year === null} onclick={() => pickYear(null)}>All years</button>
      {#each allYears as y (y)}<button aria-pressed={year === y} onclick={() => pickYear(y)}>{y}</button>{/each}
    </div>
    <div class="now">
      <span class="count" data-testid="count" data-value={row.files}>{fmt(counted.current)} {row.files === 1 ? 'commit' : 'commits'}</span>
      <span class="when" data-testid="when">by {monthYear(row.at)}</span>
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
    <div class="chart" class:graph={view === 'graph'} bind:clientWidth={width} onpointerdown={chartDown} onpointermove={chartMove} onpointerleave={chartLeave} role="presentation">
      <canvas bind:this={canvas} style="height: {height}px" aria-hidden="true"></canvas>
      <p class="vh">{view === 'ticker' ? 'Commits over time, stacked by repo.' : 'The repos as a graph around the person, grouped by organisation.'} The repo list beside it has the same numbers.</p>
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
      <input class="scrub" type="range" min="0" max="1000" step="1" value={Math.round(progress * 1000)}
        oninput={(e) => { playing = false; progress = Number(e.currentTarget.value) / 1000; }}
        aria-label="Position in the replay" aria-valuetext={monthYear(t)} style="--p: {progress * 100}%" />
      <span class="time">{clock(progress * duration)} / {clock(duration)}</span>
    </div>
  </div>

  <aside class="side">
    <h2>Most commits by {monthYear(row.at)}</h2>
    <ol class="rows">
      {#each leaders as r (r.repo)}
        <li><span class="name" title={r.repo}>{r.name}</span><span class="n">{fmt(r.commits)}</span></li>
      {/each}
    </ol>

    {#if languages.length}
      <h2>Written in</h2>
      <div class="langbar" aria-hidden="true">
        {#each languages as l (l.name)}<span style="flex: {l.share}; background: {l.color ?? 'var(--other)'}"></span>{/each}
      </div>
      <ul class="langs">
        {#each languages as l (l.name)}
          <li><i style="background: {l.color ?? 'var(--other)'}"></i>{l.name}<span>{Math.round(l.share * 100)}%</span></li>
        {/each}
      </ul>
      <p class="fine">From the repos with the most of {year ? 'this year’s' : 'their'} commits, each counted by its share of them.</p>
    {/if}

    {#if summary}
      <h2>{summary.year} in short</h2>
      <ul class="recap" data-testid="recap">
        {#each recapLines(summary) as line (line)}<li>{#each strong(line) as part, i (i)}{#if part.bold}<b>{part.text}</b>{:else}{part.text}{/if}{/each}</li>{/each}
      </ul>
    {:else}
      <h2>In {years} {years === 1 ? 'year' : 'years'}</h2>
      <dl class="totals">
        <div><dt>commits</dt><dd>{fmt(profile.totals.commits)}</dd></div>
        <div><dt>pull requests</dt><dd>{fmt(profile.totals.pullRequests)}</dd></div>
        <div><dt>issues</dt><dd>{fmt(profile.totals.issues)}</dd></div>
        <div><dt>reviews</dt><dd>{fmt(profile.totals.reviews)}</dd></div>
        <div><dt>repos committed to</dt><dd>{fmt(profile.committed.length)}</dd></div>
        {#if busiestYear}<div><dt>busiest year</dt><dd>{busiestYear.year}</dd></div>{/if}
      </dl>
    {/if}

    <div class="actions">
      {#key year}<SaveVideo make={makeTheVideo} fileName="{profile.login}-{year ?? 'replay'}.mp4" shareTitle={year ? `${profile.login}’s ${year} on GitHub` : `${profile.login} on GitHub, year by year`} seconds={Math.ceil(duration + (summary ? 7.5 : 4))} />{/key}
      <button class="btn" onclick={copyLink}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6.5 9.5l3-3M5.5 7.5L4 9a2.4 2.4 0 003.4 3.4L9 11M10.5 8.5L12 7a2.4 2.4 0 00-3.4-3.4L7 5"/></svg>
        {copied ? 'Link copied' : 'Copy link'}
      </button>
      <CardMaker
        heading="Put it on your profile"
        blurb="Paste this into the README of the repo named after you ({profile.login}/{profile.login}), and it shows on your GitHub profile. Pick a style; both follow GitHub’s light and dark mode."
        group="person-card-style"
        card={(o) => personCardUrl(origin, profile.login, { ...o, year: year ?? undefined })}
        href="{origin}/{profile.login}{year ? `?year=${year}` : ''}"
        alt={year ? `${profile.login}’s ${year} on GitHub` : `${profile.login} on GitHub, year by year`}
        hints={{ ticker: 'commits over time', graph: 'your repos' }}
      />
      {#if ownRepos.length}
        <div class="each">
          <strong>And one for each repo</strong>
          <p>Every repo gets its own card too, showing how it grew, for its README or yours. Open one to get it:</p>
          <ul>
            {#each ownRepos as r (r.name)}
              <li><a href="/{profile.login}/{r.name}">{r.name}</a>{#if r.stars}<span>{compact(r.stars)} {r.stars === 1 ? 'star' : 'stars'}</span>{/if}</li>
            {/each}
          </ul>
        </div>
      {/if}
      <span class="vh" role="status">{copied ? 'Link copied' : ''}</span>
    </div>

    <p class="foot">
      The same numbers as the green squares on GitHub: public work only.
      {#if profile.totals.private}{fmt(profile.totals.private)} private contributions are counted in GitHub's totals but have no names.{/if}
      {#if profile.copies.length}{profile.copies.length === 1 ? '1 repo has' : `${profile.copies.length} repos have`} exactly the same commits as another (copies such as translations), so {profile.copies.length === 1 ? 'it is' : 'they are'} shown once.{/if}
      {#if profile.totals.unplaced}{fmt(profile.totals.unplaced)} commits went to repos GitHub doesn’t list by name for their year (it lists 100 a year), so they’re in the totals but not in the replay.{/if}
      {note}
    </p>
  </aside>
</section>

<style>
  .player { display: grid; gap: 0; }
  .who { font-size: 24px; font-weight: 700; margin: 0; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .who span { font-weight: 400; color: var(--muted); }
  .meta { color: var(--muted); font-size: 14px; margin: 6px 0 0; font-variant-numeric: tabular-nums; }
  .now { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; margin-top: 22px; }
  .count { font-size: 40px; font-weight: 600; letter-spacing: -0.02em; line-height: 1; font-variant-numeric: tabular-nums; }
  .when { color: var(--muted); font-variant-numeric: tabular-nums; }
  .caption { font-size: 22px; line-height: 1.3; font-weight: 500; margin: 10px 0 8px; max-width: 32ch; min-height: 2.6em; text-wrap: balance; }
  .said { display: inline-block; }
  .caption code { font: 600 0.9em ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; background: var(--sunk); border: 1px solid var(--line); border-radius: 6px; padding: 0 5px; }
  .years { display: flex; gap: 6px; overflow-x: auto; margin: 14px -16px 0; padding: 2px 16px 4px; scrollbar-width: none; }
  .years::-webkit-scrollbar { display: none; }
  .years button { flex: none; height: 32px; padding: 0 12px; border-radius: 16px; border: 1px solid var(--line); background: transparent; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer; transition: background-color 0.15s, color 0.15s, border-color 0.15s; }
  .years button:hover { border-color: var(--muted); }
  .years button[aria-pressed='true'] { background: var(--ink); border-color: var(--ink); color: var(--surface); }
  .langbar { display: flex; gap: 2px; height: 8px; border-radius: 4px; overflow: hidden; margin-bottom: 10px; }
  .langbar span { min-width: 2px; }
  .langs { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 14px; }
  .langs li { display: flex; align-items: center; gap: 6px; }
  .langs i { width: 10px; height: 10px; border-radius: 50%; }
  .langs span { color: var(--muted); font-variant-numeric: tabular-nums; }
  .fine { color: var(--muted); font-size: 12px; margin: 8px 0 0; }
  .each { border: 1px solid var(--line); border-radius: 6px; padding: 14px; }
  .each p { color: var(--muted); font-size: 14px; margin: 6px 0 8px; }
  .each ul { list-style: none; margin: 0; padding: 0; font-size: 14px; }
  .each li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-top: 1px solid var(--hair); }
  .each a { color: var(--ink); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .each li span { color: var(--muted); font-variant-numeric: tabular-nums; flex: none; }
  .recap { list-style: none; margin: 0; padding: 0; display: grid; gap: 0; font-size: 15px; }
  .recap li { padding: 8px 0; border-bottom: 1px solid var(--hair); text-wrap: pretty; }
  .recap li:first-child { font-size: 17px; padding-top: 0; }
  .recap b { font-weight: 650; font-variant-numeric: tabular-nums; }
  .views { display: inline-grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); margin: 4px 0 10px; }
  .views button { height: 34px; padding: 0 16px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .views button[aria-pressed='true'] { background: var(--ink); color: var(--surface); }
  .chart { margin: 4px 0 0; touch-action: pan-y; cursor: ew-resize; user-select: none; }
  .chart.graph { cursor: default; }
  .chart canvas { display: block; width: 100%; }
  .controls { display: grid; grid-template-columns: 44px 1fr auto; align-items: center; gap: 12px; margin-top: 8px; }
  .play { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--ink); color: var(--surface); display: grid; place-items: center; cursor: pointer; }
  .time { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .scrub { -webkit-appearance: none; appearance: none; width: 100%; height: 28px; background: transparent; margin: 0; cursor: pointer; }
  .scrub::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-moz-range-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -6px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }
  .scrub::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }
  h2 { font-size: 15px; font-weight: 600; margin: 28px 0 10px; }
  .rows { list-style: none; margin: 0; padding: 0; font-size: 14px; }
  .rows li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--hair); font-variant-numeric: tabular-nums; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .totals { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 16px; margin: 0; }
  .totals div { display: grid; gap: 2px; }
  .totals dt { color: var(--muted); font-size: 13px; order: 2; }
  .totals dd { margin: 0; font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; order: 1; }
  .actions { display: grid; gap: 10px; margin-top: 24px; }
  .btn { height: 44px; border-radius: 6px; border: 1px solid var(--line); background: var(--sunk); color: var(--ink); font-weight: 600; font-size: 15px; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; }
  .btn:hover { border-color: var(--muted); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .foot { color: var(--muted); font-size: 13px; margin: 18px 0 0; }
  @media (min-width: 960px) {
    .player { grid-template-columns: minmax(0, 1fr) 320px; grid-template-rows: auto 1fr; column-gap: 56px; }
    .intro, .story { grid-column: 1; }
    .story { align-self: start; }
    .side { grid-column: 2; grid-row: 1 / 3; padding-top: 4px; }
    .side h2:first-child { margin-top: 0; }
    .count { font-size: 48px; }
    .caption { font-size: 26px; }
  }
</style>
