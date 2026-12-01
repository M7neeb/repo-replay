<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { bytesText, fmt, monthYear } from '../../shared/chart';
  import { race, raceCaption, raceEvents, raceLabel, raceLine, valuesAt, type RaceAlign, type RaceMeasure } from '../../shared/race';
  import type { Replay } from '../../shared/replay';
  import { loadReplay, LoadError, type Progress } from './build';
  import { errorText, progressShare, progressText } from './messages';
  import { captionParts, clock, compact, durationFor } from './playback';
  import { RaceStage } from './raceStage';
  import { parseRepoUrl, type RepoRef } from './repoUrl';
  import { summarize } from './summary';
  import SaveVideo from './SaveVideo.svelte';
  import type { SaveKind } from './saveTiming';

  // Two repos on one chart. Both are read (or opened from their saved copies) side by side, then raced by
  // date or from their first commits, in commits, files or size.

  let { a, b, go }: { a: RepoRef | null; b: RepoRef | null; go: (path: string) => void } = $props();

  type Side = { kind: 'idle' } | { kind: 'loading'; progress: Progress } | { kind: 'done'; replay: Replay } | { kind: 'failed'; error: LoadError };
  let sides = $state<[Side, Side]>([{ kind: 'idle' }, { kind: 'idle' }]);
  let linkA = $state(untrack(() => (a ? `${a.owner}/${a.name}` : '')));
  let linkB = $state(untrack(() => (b ? `${b.owner}/${b.name}` : '')));
  let formError = $state('');
  const stop = new AbortController();
  onDestroy(() => stop.abort());

  $effect(() => {
    const refs = [a, b];
    untrack(() => {
      refs.forEach((ref, i) => {
        if (!ref) return;
        sides[i] = { kind: 'loading', progress: { stage: 'start' } };
        loadReplay(ref, { signal: stop.signal, onProgress: (progress) => (sides[i] = { kind: 'loading', progress }) })
          .then((loaded) => (sides[i] = { kind: 'done', replay: loaded.replay }))
          .catch((err) => {
            if ((err as Error).name !== 'AbortError') sides[i] = { kind: 'failed', error: err instanceof LoadError ? err : new LoadError('upstream') };
          });
      });
    });
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    const ra = parseRepoUrl(linkA.includes('/') && !linkA.includes('github.com') ? `github.com/${linkA.trim()}` : linkA);
    const rb = parseRepoUrl(linkB.includes('/') && !linkB.includes('github.com') ? `github.com/${linkB.trim()}` : linkB);
    if (!ra || !rb) {
      formError = 'Give two GitHub repos, like react/react and vuejs/core, or their links.';
      return;
    }
    formError = '';
    go(`/compare?a=${ra.owner}/${ra.name}&b=${rb.owner}/${rb.name}`);
  }

  const replays = $derived(sides[0].kind === 'done' && sides[1].kind === 'done' ? [sides[0].replay, sides[1].replay] as const : null);
  let measure = $state<RaceMeasure>('files');
  let align = $state<RaceAlign>('date');
  const r = $derived(replays ? race(raceLine(replays[0], measure), raceLine(replays[1], measure), align) : null);
  const events = $derived(r ? raceEvents(r) : []);
  const value = $derived(measure === 'bytes' ? bytesText : (n: number) => `${fmt(n)} ${measure === 'commits' ? (Math.round(n) === 1 ? 'commit' : 'commits') : Math.round(n) === 1 ? 'file' : 'files'}`);
  // "1,038 files" as the number and its unit, so the unit can be smaller and the pair fits a phone
  const unitOf = (v: string): [string, string] => {
    const m = /^(\S+)(\s.+)$/.exec(v);
    return m ? [m[1], m[2]] : [v, ''];
  };
  const short = $derived(measure === 'bytes' ? bytesText : (n: number) => compact(Math.round(n)));
  const stage = $derived(r ? new RaceStage(r, events, value, short) : null);
  const duration = $derived(replays && r ? durationFor(r.x1 - r.x0, Math.max(replays[0].repo.commits, replays[1].repo.commits)) : 20);

  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let progress = $state(reduceMotion ? 1 : 0);
  let playing = $state(false);
  // a new pair starts from the beginning and plays; changing what is measured keeps the place
  $effect(() => {
    if (!replays) return;
    untrack(() => {
      progress = reduceMotion ? 1 : 0;
      playing = !reduceMotion;
    });
  });
  const x = $derived(r ? r.x0 + progress * (r.x1 - r.x0) : 0);
  const now = $derived(r ? valuesAt(r, x) : [0, 0]);
  const caption = $derived(r ? raceCaption(r, events, x) : '');
  const enter = { y: reduceMotion ? 0 : 10, duration: reduceMotion ? 0 : 280, easing: cubicOut };

  let frame = 0, last = 0;
  function tick(t: number) {
    const dt = last ? (t - last) / 1000 : 0;
    last = t;
    progress = Math.min(1, progress + dt / duration);
    if (progress >= 1) { playing = false; return; }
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

  let canvas: HTMLCanvasElement | undefined = $state();
  let width = $state(0);
  const height = $derived(Math.round(Math.min(460, Math.max(300, width * 0.6))));
  let dark = $state(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  $effect(() => {
    if (typeof matchMedia !== 'function') return;
    const q = matchMedia('(prefers-color-scheme: dark)');
    const change = () => (dark = q.matches);
    q.addEventListener('change', change);
    return () => q.removeEventListener('change', change);
  });
  $effect(() => {
    const c = canvas, w = width, h = height, s = stage;
    if (!c || !w || !s) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    c.width = Math.round(w * ratio);
    c.height = Math.round(h * ratio);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      untrack(() => s.draw(ctx, { x: 0, y: 0, w, h }, x, { theme: dark ? 'dark' : 'light', ending: progress >= 1 }));
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  });
  function point(e: PointerEvent) {
    if (!stage) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    stage.pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
  }

  // side by side at the end: what each built up to
  const facts = $derived.by(() => {
    if (!replays) return [];
    const [ra, rb] = replays.map((rp) => ({ rp, s: summarize(rp), last: rp.snapshots.at(-1) }));
    const row = (label: string, va: number | null, vb: number | null, show: (n: number) => string, older = false) => {
      const win = va === null || vb === null || va === vb ? -1 : (older ? va < vb : va > vb) ? 0 : 1;
      return { label, a: va === null ? '' : show(va), b: vb === null ? '' : show(vb), win };
    };
    return [
      row('First commit', ra.rp.repo.firstAt, rb.rp.repo.firstAt, monthYear, true),
      row('Commits', ra.rp.repo.commits, rb.rp.repo.commits, fmt),
      row('Files', ra.last?.files ?? null, rb.last?.files ?? null, fmt),
      row('Size', ra.last?.bytes ?? null, rb.last?.bytes ?? null, bytesText),
      row('Stars', ra.rp.repo.stars, rb.rp.repo.stars, compact),
      row('People', ra.rp.repo.sampled ? null : ra.s.people, rb.rp.repo.sampled ? null : rb.s.people, fmt),
    ];
  });

  async function makeTheVideo(kind: SaveKind, signal: AbortSignal, onProgress: (done: number, total: number) => void) {
    if (!r || !replays) throw new Error('nothing to race');
    const { makeRaceVideo } = await import('./raceVideo');
    // its own stage, so the video's scale starts fresh whatever the page is showing
    const own = new RaceStage(r, events, value, short);
    const about = `${measure === 'bytes' ? 'Size' : measure === 'commits' ? 'Commits' : 'Files'}, ${align === 'date' ? 'by date' : 'from each one’s first commit'}`;
    return makeRaceVideo({ race: r, events, stage: own, about, value, theme: dark ? 'dark' : 'light' }, kind, Math.max(replays[0].repo.commits, replays[1].repo.commits), { signal, onProgress });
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

  const PAIRS = [['react/react', 'vuejs/core'], ['golang/go', 'rust-lang/rust'], ['denoland/deno', 'oven-sh/bun'], ['microsoft/vscode', 'neovim/neovim'], ['postgres/postgres', 'redis/redis'], ['sveltejs/svelte', 'angular/angular']];
</script>

<section class="race" aria-labelledby="race-title">
  <h1 id="race-title">
    {#if a && b}<span class="ca">{r ? r.a.label : raceLabel(a.owner, a.name)}</span> <span class="vs">vs</span> <span class="cb">{r ? r.b.label : raceLabel(b.owner, b.name)}</span>{:else}Race two repos{/if}
  </h1>

  <form class="pick" onsubmit={submit} novalidate>
    <label class="field"><span>First repo</span><input bind:value={linkA} placeholder="owner/repo" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
    <span class="and" aria-hidden="true">vs</span>
    <label class="field"><span>Second repo</span><input bind:value={linkB} placeholder="owner/repo" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
    <button type="submit">Race</button>
    {#if formError}<p class="error" role="alert">{formError}</p>{/if}
  </form>

  {#if !a || !b}
    <p class="try">
      Or try
      {#each PAIRS as [p, q], i (p + q)}
        <a href="/compare?a={p}&b={q}" onclick={(e) => { e.preventDefault(); go(`/compare?a=${p}&b=${q}`); }}>{p.split('/')[1]} vs {q.split('/')[1]}</a>{i < PAIRS.length - 1 ? ', ' : '.'}
      {/each}
    </p>
  {:else if !replays}
    <div class="loading">
      {#each [a, b] as ref, i (i)}
        {@const side = sides[i]}
        <div class="side {i ? 'cb' : 'ca'}">
          <strong>{ref.owner}/{ref.name}</strong>
          {#if side.kind === 'loading'}
            <div class="meter" aria-hidden="true"><i style="width: {progressShare(side.progress) * 100}%"></i></div>
            <p class="status" role="status">{progressText(side.progress, ref)}</p>
          {:else if side.kind === 'failed'}
            <p class="error" role="alert">{errorText(side.error)}</p>
          {:else if side.kind === 'done'}
            <p class="status">Ready</p>
          {/if}
        </div>
      {/each}
    </div>
  {:else if r && stage}
    <div class="board">
      <div class="score ca"><span class="n" data-testid="count-a">{#each [unitOf(value(now[0]))] as [num, unit]}{num}<small>{unit}</small>{/each}</span><span class="who">{r.a.label}</span></div>
      <div class="score cb"><span class="n" data-testid="count-b">{#each [unitOf(value(now[1]))] as [num, unit]}{num}<small>{unit}</small>{/each}</span><span class="who">{r.b.label}</span></div>
    </div>
    <p class="caption" data-testid="race-caption">
      {#if caption}{#key caption}<span class="said" in:fly={enter}>{#each captionParts(caption) as part, i (i)}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</span>{/key}{:else}&nbsp;{/if}
    </p>

    <div class="tools">
      <div class="seg" role="group" aria-label="Measure">
        <button aria-pressed={measure === 'commits'} onclick={() => (measure = 'commits')}>Commits</button>
        <button aria-pressed={measure === 'files'} onclick={() => (measure = 'files')}>Files</button>
        <button aria-pressed={measure === 'bytes'} onclick={() => (measure = 'bytes')}>Size</button>
      </div>
      <div class="seg" role="group" aria-label="Line up">
        <button aria-pressed={align === 'date'} onclick={() => (align = 'date')}>Same dates</button>
        <button aria-pressed={align === 'age'} onclick={() => (align = 'age')}>Same start</button>
      </div>
    </div>

    <div class="chart" bind:clientWidth={width} onpointermove={point} onpointerdown={point} onpointerleave={() => stage && (stage.pointer = null)} role="presentation">
      <canvas bind:this={canvas} style="height: {height}px" aria-hidden="true"></canvas>
      <p class="vh">{r.a.label} and {r.b.label}, {measure === 'bytes' ? 'size' : measure} over time{align === 'age' ? ', from each one’s first commit' : ''}. The same numbers are in the table below.</p>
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
        aria-label="Position in the race" aria-valuetext={stage.when(x)} style="--p: {progress * 100}%" />
      <span class="time">{clock(progress * duration)} / {clock(duration)}</span>
    </div>

    <table class="facts">
      <caption class="vh">The two repos today</caption>
      <thead><tr><th scope="col"></th><th scope="col" class="ca">{r.a.label}</th><th scope="col" class="cb">{r.b.label}</th></tr></thead>
      <tbody>
        {#each facts as f (f.label)}
          {#if f.a || f.b}<tr><th scope="row">{f.label}</th><td class:win={f.win === 0}>{f.a}</td><td class:win={f.win === 1}>{f.b}</td></tr>{/if}
        {/each}
      </tbody>
    </table>

    <div class="video">
      {#key `${measure}-${align}`}<SaveVideo make={makeTheVideo} fileName="{r.a.name}-vs-{r.b.name}.mp4" shareTitle="{r.a.label} vs {r.b.label}" {duration} />{/key}
    </div>
    <div class="actions">
      <button class="btn" onclick={copyLink}>{copied ? 'Link copied' : 'Copy link to this race'}</button>
      <a class="btn" href="/{r.a.owner}/{r.a.name}" onclick={(e) => { e.preventDefault(); go(`/${r!.a.owner}/${r!.a.name}`); }}>Replay {r.a.label}</a>
      <a class="btn" href="/{r.b.owner}/{r.b.name}" onclick={(e) => { e.preventDefault(); go(`/${r!.b.owner}/${r!.b.name}`); }}>Replay {r.b.label}</a>
    </div>
    <span class="vh" role="status">{copied ? 'Link copied' : ''}</span>
  {/if}
</section>

<style>
  .race { max-width: 960px; padding-top: 3vh; }
  h1 { font-size: 34px; line-height: 1.1; letter-spacing: -0.025em; margin: 0 0 16px; font-weight: 700; overflow-wrap: anywhere; }
  .vs { color: var(--muted); font-weight: 500; font-size: 0.7em; }
  h1 .ca { color: var(--s1); } h1 .cb { color: var(--s2); }
  .pick { display: grid; grid-template-columns: 1fr; gap: 8px; align-items: end; max-width: 760px; }
  .field { display: grid; gap: 4px; font-size: 13px; font-weight: 600; color: var(--muted); }
  .field input { font: inherit; font-size: 16px; color: var(--ink); height: 44px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--sunk); min-width: 0; }
  .field input:focus { border-color: var(--s1); background: var(--surface); }
  .and { display: none; color: var(--muted); font-weight: 600; padding-bottom: 12px; }
  .pick button { height: 44px; padding: 0 20px; border: 0; border-radius: 6px; background: var(--ink); color: var(--surface); font-weight: 600; cursor: pointer; }
  .error { color: var(--error); margin: 4px 0 0; font-size: 14px; grid-column: 1 / -1; }
  .try { color: var(--muted); margin: 20px 0 0; line-height: 1.7; }
  .try a { color: var(--ink); }
  .loading { display: grid; gap: 16px; margin-top: 28px; max-width: 760px; }
  .side { border-left: 3px solid var(--s1); padding-left: 12px; }
  .side.cb { border-color: var(--s2); }
  .meter { height: 6px; border-radius: 3px; background: var(--hair); overflow: hidden; margin-top: 10px; }
  .meter i { display: block; height: 100%; background: var(--ink); border-radius: 3px; transition: width 0.3s ease-out; }
  .status { margin: 8px 0 0; color: var(--muted); font-size: 14px; font-variant-numeric: tabular-nums; }
  .board { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 28px; }
  .score { display: grid; gap: 2px; border-left: 3px solid var(--s1); padding-left: 12px; min-width: 0; container-type: inline-size; }
  .score.cb { border-color: var(--s2); }
  .score .n { font-size: min(32px, 19cqi); font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.1; white-space: nowrap; }
  .score .n small { font-size: 0.55em; font-weight: 600; letter-spacing: 0; color: var(--muted); }
  .score .who { color: var(--muted); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .caption { font-size: 20px; font-weight: 500; margin: 14px 0 6px; min-height: 1.4em; }
  .said { display: inline-block; }
  .caption code { font: 600 0.9em ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; background: var(--sunk); border: 1px solid var(--line); border-radius: 6px; padding: 0 5px; }
  .tools { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 6px; }
  .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); }
  .seg button { height: 30px; padding: 0 11px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: background-color 0.15s, color 0.15s; }
  .seg button[aria-pressed='true'] { background: var(--ink); color: var(--surface); }
  .chart canvas { display: block; width: 100%; }
  .controls { display: grid; grid-template-columns: 44px 1fr auto; align-items: center; gap: 12px; margin-top: 8px; }
  .play { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--ink); color: var(--surface); display: grid; place-items: center; cursor: pointer; }
  .time { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .scrub { -webkit-appearance: none; appearance: none; width: 100%; height: 28px; background: transparent; margin: 0; cursor: pointer; }
  .scrub::-webkit-slider-runnable-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-moz-range-track { height: 6px; border-radius: 3px; background: linear-gradient(to right, var(--ink) var(--p), var(--hair) var(--p)); }
  .scrub::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -6px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }
  .scrub::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: var(--ink); border: 3px solid var(--surface); }
  .facts { width: 100%; max-width: 560px; border-collapse: collapse; margin-top: 28px; font-size: 15px; font-variant-numeric: tabular-nums; }
  .facts th, .facts td { padding: 8px 0 8px 12px; border-bottom: 1px solid var(--hair); text-align: right; }
  .facts th:first-child { text-align: left; padding-left: 0; color: var(--muted); font-weight: 500; }
  .facts thead th { font-weight: 700; border-bottom: 2px solid var(--line); overflow-wrap: anywhere; }
  .facts thead .ca { box-shadow: inset 0 -3px 0 var(--s1); } .facts thead .cb { box-shadow: inset 0 -3px 0 var(--s2); }
  .facts td.win { font-weight: 700; }
  .video { max-width: 360px; margin-top: 24px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 22px; }
  .btn { height: 40px; padding: 0 14px; border-radius: 6px; border: 1px solid var(--line); background: var(--sunk); color: var(--ink); font: inherit; font-size: 14px; font-weight: 600; display: inline-flex; align-items: center; cursor: pointer; text-decoration: none; }
  .btn:hover { border-color: var(--muted); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (min-width: 720px) {
    .pick { grid-template-columns: 1fr auto 1fr auto; }
    .and { display: block; }
    h1 { font-size: 44px; }
    .score .n { font-size: min(40px, 19cqi); }
  }
</style>
