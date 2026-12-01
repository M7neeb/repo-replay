<script lang="ts">
  import { onMount } from 'svelte';
  import { parseProfileUrl, parseRepoUrl, SITE_PATHS, type RepoRef } from './lib/repoUrl';
  import { loadProfile, type LoadedProfile, type ProfileProgress } from './lib/profileBuild';
  import { isOwner } from '../shared/names';
  import ProfilePlayer from './lib/ProfilePlayer.svelte';
  import { loadReplay, loadSaved, LoadError, type Loaded, type Progress } from './lib/build';
  import type { Replay } from '../shared/replay';
  import { monthYear } from '../shared/chart';
  import { plural } from './lib/summary';
  import Player from './lib/Player.svelte';
  import Gallery from './lib/Gallery.svelte';
  import Race from './lib/Race.svelte';
  import { errorText, progressShare, progressText } from './lib/messages';

  // A saved replay opens at once while the page checks GitHub for newer commits; a newer replay waits
  // for a tap rather than restarting the one being watched.
  type Update = { kind: 'checking' } | { kind: 'reading'; progress: Progress } | { kind: 'ready'; loaded: Loaded; seconds: number };
  type View =
    | { kind: 'home' }
    | { kind: 'gallery' }
    | { kind: 'race'; a: RepoRef | null; b: RepoRef | null; key: string }
    | { kind: 'loading'; ref: RepoRef; progress: Progress }
    | { kind: 'done'; ref: RepoRef; loaded: Loaded; seconds: number; update?: Update }
    | { kind: 'failed'; ref: RepoRef; error: LoadError }
    | { kind: 'person-loading'; login: string; progress: ProfileProgress }
    | { kind: 'person'; login: string; loaded: LoadedProfile; seconds: number }
    | { kind: 'person-failed'; login: string; error: LoadError };

  const EXAMPLES = ['sveltejs/svelte', 'torvalds/linux', 'M7neeb/repo-replay'];
  const PERSON = 'M7neeb';
  // the year a recap is about: this one, except in January, when last year has only just ended
  const RECAP_YEAR = new Date().getUTCMonth() === 0 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear();
  let me = $state('');
  let meError = $state('');
  function seeYear(e: SubmitEvent) {
    e.preventDefault();
    const login = parseProfileUrl(me.trim().startsWith('@') || me.includes('github.com') ? me : `@${me.trim()}`);
    if (!login) {
      meError = 'That isn’t a GitHub name. It’s the part after github.com/ on your profile.';
      return;
    }
    meError = '';
    go(`/${login}?year=${RECAP_YEAR}`);
  }
  // the replay already playing on the home page; only a saved copy is used, so it costs no GitHub calls
  const SHOWCASE = { owner: 'sveltejs', name: 'svelte' };

  let link = $state('');
  let linkError = $state('');
  let view = $state<View>({ kind: 'home' });
  let controller: AbortController | null = null;
  let input: HTMLInputElement | undefined = $state();
  let showcase = $state<Replay | null>(null);
  let showcaseAsked = false;

  $effect(() => {
    if (view.kind !== 'home' || showcaseAsked) return;
    showcaseAsked = true;
    loadSaved(SHOWCASE).then((r) => (showcase = r)).catch(() => {});
  });

  function refFromPath(path: string): RepoRef | null {
    const parts = path.split('/').filter(Boolean);
    return parts.length === 2 ? parseRepoUrl(`${parts[0]}/${parts[1]}`) : null;
  }

  function personFromPath(path: string): string | null {
    const parts = path.split('/').filter(Boolean);
    return parts.length === 1 && isOwner(parts[0]) && !SITE_PATHS.has(parts[0].toLowerCase()) ? parts[0] : null;
  }

  /** ?year=2026 on a person's link opens that year */
  function yearFromUrl(): number | null {
    const y = Number(new URLSearchParams(location.search).get('year'));
    return Number.isInteger(y) && y >= 2008 && y <= 2100 ? y : null;
  }

  async function openPerson(login: string) {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const started = performance.now();
    view = { kind: 'person-loading', login, progress: { stage: 'start' } };
    document.title = `${login} · repo-replay`;
    try {
      const loaded = await loadProfile(login, {
        signal: mine.signal,
        onProgress: (progress) => {
          if (controller === mine) view = { kind: 'person-loading', login, progress };
        },
      });
      if (controller !== mine) return;
      const actual = loaded.profile.login;
      view = { kind: 'person', login: actual, loaded, seconds: (performance.now() - started) / 1000 };
      document.title = `${actual} · repo-replay`;
      if (location.pathname !== `/${actual}`) history.replaceState(null, '', `/${actual}${location.search}`);
    } catch (err) {
      if (controller !== mine || (err as Error).name === 'AbortError') return;
      view = { kind: 'person-failed', login, error: err instanceof LoadError ? err : new LoadError('upstream') };
    }
  }

  async function open(ref: RepoRef) {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const started = performance.now();
    view = { kind: 'loading', ref, progress: { stage: 'start' } };
    document.title = `${ref.owner}/${ref.name} · repo-replay`;
    const show = (loaded: Loaded, update?: Update) => {
      const actual = { owner: loaded.replay.repo.owner, name: loaded.replay.repo.name };
      view = { kind: 'done', ref: actual, loaded, seconds: (performance.now() - started) / 1000, update };
      document.title = `${actual.owner}/${actual.name} · repo-replay`;
      if (location.pathname !== `/${actual.owner}/${actual.name}`) {
        history.replaceState(null, '', `/${actual.owner}/${actual.name}`);
      }
    };
    // the saved copy usually comes back before GitHub has been asked whether there is anything newer
    let early: Loaded | null = null;
    loadSaved(ref, { signal: mine.signal })
      .then((replay) => {
        if (!replay || controller !== mine || view.kind !== 'loading') return;
        early = { replay, cached: true, stale: false, saved: true };
        show(early, { kind: 'checking' });
      })
      .catch(() => {});
    try {
      const loaded = await loadReplay(ref, {
        signal: mine.signal,
        onProgress: (progress) => {
          if (controller !== mine) return;
          if (early && view.kind === 'done') view = { ...view, update: progress.stage === 'start' ? { kind: 'checking' } : { kind: 'reading', progress } };
          else view = { kind: 'loading', ref, progress };
        },
      });
      if (controller !== mine) return;
      // read through a function: TypeScript can't see the callbacks above change `view`
      const open = current();
      const first = early as Loaded | null;
      if (!first || open.kind !== 'done') return show(loaded);
      // the same commit (or GitHub busy): keep watching what's open; a newer one waits for a tap
      if (loaded.replay.repo.head === first.replay.repo.head || loaded.stale) view = { ...open, loaded: { ...open.loaded, stale: loaded.stale }, update: undefined };
      else view = { ...open, update: { kind: 'ready', loaded, seconds: (performance.now() - started) / 1000 } };
    } catch (err) {
      if (controller !== mine || (err as Error).name === 'AbortError') return;
      const open = current();
      if (early && open.kind === 'done') {
        view = { ...open, loaded: { ...open.loaded, stale: true }, update: undefined };
        return;
      }
      view = { kind: 'failed', ref, error: err instanceof LoadError ? err : new LoadError('upstream') };
    }
  }

  const current = (): View => view;

  function showNewest() {
    if (view.kind !== 'done' || view.update?.kind !== 'ready') return;
    const { loaded, seconds } = view.update;
    view = { kind: 'done', ref: { owner: loaded.replay.repo.owner, name: loaded.replay.repo.name }, loaded, seconds };
  }

  function route() {
    const ref = refFromPath(location.pathname);
    const person = personFromPath(location.pathname);
    if (location.pathname === '/compare') {
      controller?.abort();
      controller = null;
      const q = new URLSearchParams(location.search);
      const side = (v: string | null) => (v ? parseRepoUrl(`github.com/${v}`) : null);
      const a = side(q.get('a')), b = side(q.get('b'));
      view = { kind: 'race', a, b, key: location.search };
      document.title = a && b ? `${a.name} vs ${b.name} · repo-replay` : 'Race two repos · repo-replay';
      window.scrollTo(0, 0);
    } else if (location.pathname === '/explore') {
      controller?.abort();
      controller = null;
      view = { kind: 'gallery' };
      document.title = 'Famous projects · repo-replay';
      window.scrollTo(0, 0);
    } else if (ref) {
      link = `github.com/${ref.owner}/${ref.name}`;
      linkError = '';
      open(ref);
    } else if (person) {
      link = `github.com/${person}`;
      linkError = '';
      openPerson(person);
    } else {
      controller?.abort();
      controller = null;
      view = { kind: 'home' };
      document.title = 'repo-replay';
    }
  }

  function go(path: string) {
    if (location.pathname + location.search !== path) history.pushState(null, '', path);
    route();
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const ref = parseRepoUrl(link);
    const person = ref ? null : parseProfileUrl(link);
    if (!ref && !person) {
      linkError = 'That doesn’t look like a GitHub repo or profile. Try github.com/sveltejs/svelte or github.com/your-name';
      return;
    }
    linkError = '';
    go(ref ? `/${ref.owner}/${ref.name}` : `/${person}`);
  }

  function goHome(event: MouseEvent) {
    event.preventDefault();
    go('/');
    queueMicrotask(() => input?.focus());
  }

  onMount(() => {
    route();
    window.addEventListener('popstate', route);
    return () => window.removeEventListener('popstate', route);
  });

  function personProgressText(p: ProfileProgress, login: string): string {
    if (p.stage === 'start') return `Looking up ${login}`;
    if (p.stage === 'years') return `Reading their work: ${p.done} of ${plural(p.total, 'year', 'years')}`;
    return 'Saving the replay';
  }

  function personShare(p: ProfileProgress): number {
    return p.stage === 'start' ? 0.05 : p.stage === 'years' ? 0.08 + 0.85 * (p.total ? p.done / p.total : 0) : 0.97;
  }

  function savedNote(v: Extract<View, { kind: 'done' }>): string {
    if (v.loaded.stale) return 'GitHub couldn’t send the newest commits just now, so this is the last saved copy.';
    if (v.loaded.cached) return '';
    return `Built in ${v.seconds.toFixed(1)} s${v.loaded.saved ? ' and saved, so it opens straight away next time' : ''}.`;
  }
</script>

<header class="top">
  <a class="mark" href="/" onclick={goHome}>
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><path d="M2 19h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 16l4-5 4 2 4-6 4-4" fill="none" stroke="var(--s1)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    repo-replay
  </a>
  <nav class="nav">
    <a class="explore" href="/explore" aria-current={view.kind === 'gallery' ? 'page' : undefined} onclick={(e) => { e.preventDefault(); go('/explore'); }}><span class="long">Famous projects</span><span class="brief">Explore</span></a>
  {#if view.kind !== 'home'}
    <a class="another" href="/" onclick={goHome}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5" stroke-linecap="round"/></svg>
      Another repo
    </a>
  {/if}
  </nav>
</header>

<main>
  {#if view.kind === 'home' || view.kind === 'failed' || view.kind === 'person-failed'}
    <div class="landing">
      <section class="home">
        {#if view.kind === 'home'}
          <h1>See how any GitHub project grew.</h1>
          <p class="lede">Paste a public repo or someone’s GitHub profile and watch it grow, from the first commit to today, with the big moments marked.</p>
        {/if}

        <form onsubmit={submit} novalidate>
          <label for="link">GitHub link</label>
          <div class="row">
            <input
              id="link"
              name="link"
              type="text"
              inputmode="url"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              placeholder="github.com/owner/repo or github.com/name"
              bind:value={link}
              bind:this={input}
              aria-invalid={linkError ? 'true' : undefined}
              aria-describedby={linkError ? 'link-error' : undefined}
            />
            <button type="submit">Replay</button>
          </div>
          {#if linkError}
            <p id="link-error" class="error" role="alert">{linkError}</p>
          {/if}
        </form>

        {#if view.kind === 'failed'}
          <div class="problem" role="alert">
            <strong>{view.ref.owner}/{view.ref.name}</strong>
            <p>{errorText(view.error)}</p>
          </div>
        {:else if view.kind === 'person-failed'}
          <div class="problem" role="alert">
            <strong>{view.login}</strong>
            <p>{errorText(view.error, true)}</p>
          </div>
        {:else}
          <p class="try">
            Try
            {#each EXAMPLES as ex, i (ex)}
              <a href="/{ex}" onclick={(e) => { e.preventDefault(); link = `github.com/${ex}`; go(`/${ex}`); }}>{ex}</a>{i < EXAMPLES.length - 2 ? ', ' : i === EXAMPLES.length - 2 ? ' or ' : '.'}
            {/each}
            Or a person: <a href="/{PERSON}" onclick={(e) => { e.preventDefault(); link = `github.com/${PERSON}`; go(`/${PERSON}`); }}>{PERSON}</a>.
            Or <a href="/explore" onclick={(e) => { e.preventDefault(); go('/explore'); }}>browse famous projects</a>,
            or <a href="/compare" onclick={(e) => { e.preventDefault(); go('/compare'); }}>race two repos</a>.
          </p>
        {/if}
      </section>
      {#if view.kind === 'home' && showcase}
        <section class="showcase" aria-label="An example replay">
          <Player replay={showcase} example />
          <p class="full">
            An example, playing from its saved replay.
            <a href="/{SHOWCASE.owner}/{SHOWCASE.name}" onclick={(e) => { e.preventDefault(); link = `github.com/${SHOWCASE.owner}/${SHOWCASE.name}`; go(`/${SHOWCASE.owner}/${SHOWCASE.name}`); }}>Open the full replay</a>
          </p>
        </section>
      {/if}
      {#if view.kind === 'home'}
        <form class="year" onsubmit={seeYear} novalidate>
          <label for="me">Your {RECAP_YEAR} on GitHub</label>
          <p class="sub">Your commits, top repos, busiest month and longest run, played back as a replay you can share or save as a video for Reels and TikTok.</p>
          <div class="row">
            <input
              id="me"
              name="me"
              type="text"
              autocomplete="username"
              autocapitalize="off"
              spellcheck="false"
              placeholder="your GitHub name"
              bind:value={me}
              aria-invalid={meError ? 'true' : undefined}
              aria-describedby={meError ? 'me-error' : undefined}
            />
            <button type="submit">See my {RECAP_YEAR}</button>
          </div>
          {#if meError}<p id="me-error" class="error" role="alert">{meError}</p>{/if}
        </form>
      {/if}
    </div>
    {#if view.kind === 'home' && showcase}
      <section class="takeaway" aria-labelledby="takeaway-title">
        <h2 id="takeaway-title">Then put it on GitHub</h2>
        <p class="lede small">Every replay comes with a card for your README. It plays on GitHub, follows its light and dark mode and catches up by itself.</p>
        <div class="cards">
          <figure>
            <picture>
              <source media="(prefers-color-scheme: dark)" srcset="/api/card/{SHOWCASE.owner}/{SHOWCASE.name}.svg?theme=dark" />
              <img src="/api/card/{SHOWCASE.owner}/{SHOWCASE.name}.svg" alt="The README card for {SHOWCASE.owner}/{SHOWCASE.name}: files over time, drawing itself in" width="800" height="400" loading="lazy" />
            </picture>
            <figcaption>In a project’s README</figcaption>
          </figure>
          <figure>
            <picture>
              <source media="(prefers-color-scheme: dark)" srcset="/api/card/{PERSON}.svg?style=graph&theme=dark" />
              <img src="/api/card/{PERSON}.svg?style=graph" alt="The profile card for {PERSON}: their repos as a graph, growing" width="800" height="400" loading="lazy" />
            </picture>
            <figcaption>On a profile, in the graph style</figcaption>
          </figure>
        </div>
      </section>
    {/if}
  {:else if view.kind === 'race'}
    {#key view.key}<Race a={view.a} b={view.b} go={go} />{/key}
  {:else if view.kind === 'gallery'}
    <Gallery open={go} />
  {:else if view.kind === 'loading'}
    <section class="loading" aria-busy="true">
      <h1 class="repo">{view.ref.owner}/<b>{view.ref.name}</b></h1>
      <div class="meter" aria-hidden="true"><i style="width: {progressShare(view.progress) * 100}%"></i></div>
      <p class="status" role="status" aria-live="polite">{progressText(view.progress, view.ref)}</p>
      <p class="hint">The first replay of a big project takes up to a minute. After that it opens straight away.</p>
    </section>
  {:else if view.kind === 'person-loading'}
    <section class="loading" aria-busy="true">
      <h1 class="repo"><b>{view.login}</b></h1>
      <div class="meter" aria-hidden="true"><i style="width: {personShare(view.progress) * 100}%"></i></div>
      <p class="status" role="status" aria-live="polite">{personProgressText(view.progress, view.login)}</p>
      <p class="hint">Each year of their public work is read once. After that it opens straight away for the rest of the day.</p>
    </section>
  {:else if view.kind === 'person'}
    {#key `${view.login}@${view.loaded.profile.years.at(-1)?.readAt}`}
      <ProfilePlayer full={view.loaded.profile} pieces={view.loaded.pieces} year={yearFromUrl()} note={view.loaded.stale ? 'GitHub couldn’t send the newest commits just now, so this is the last saved copy.' : view.loaded.cached ? '' : `Built in ${view.seconds.toFixed(1)} s${view.loaded.saved ? ' and saved' : ''}.`} />
    {/key}
  {:else if view.kind === 'done'}
    {#key `${view.ref.owner}/${view.ref.name}@${view.loaded.replay.repo.head}`}
      <Player replay={view.loaded.replay} note={savedNote(view)}>
        {#snippet banner()}
          {#if view.kind === 'done' && view.update}
            <p class="update" role="status" aria-live="polite">
              {#if view.update.kind === 'ready'}
                <span>Newer commits are in, up to {monthYear(view.update.loaded.replay.repo.headAt)}.</span>
                <button class="link" onclick={showNewest}>Show them</button>
              {:else}
                <span class="pulse" aria-hidden="true"></span>
                <span>{view.update.kind === 'checking' ? 'Checking GitHub for newer commits' : `Catching up with the newest commits: ${Math.round(progressShare(view.update.progress) * 100)}%`}</span>
              {/if}
            </p>
          {/if}
        {/snippet}
      </Player>
    {/key}
  {/if}
</main>

<style>
  /* the catching-up line; it fades in late so a quick check never flashes */
  .update { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: 10px 0 0; font-size: 14px; color: var(--muted); animation: arrive 0.3s ease-out 0.8s both; }
  .update:has(button) { color: var(--ink); animation-delay: 0s; }
  .update .link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: var(--ink); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
  .pulse { width: 7px; height: 7px; border-radius: 50%; background: var(--s1); animation: pulse 1.2s ease-in-out infinite; }
  @keyframes arrive { from { opacity: 0; } to { opacity: 1; } }
  @keyframes pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .update, .pulse { animation: none; } }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 60px; padding: 10px max(16px, env(safe-area-inset-right)) 10px max(16px, env(safe-area-inset-left)); border-bottom: 1px solid var(--line); }
  .mark { display: flex; align-items: center; gap: 8px; font-weight: 700; letter-spacing: -0.01em; color: var(--ink); text-decoration: none; }
  .another { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--sunk); color: var(--muted); font-size: 14px; text-decoration: none; }
  .nav { display: flex; align-items: center; gap: 14px; }
  .explore { color: var(--muted); font-size: 14px; font-weight: 600; text-decoration: none; }
  .explore:hover, .explore[aria-current='page'] { color: var(--ink); }
  .explore .long { display: none; }
  @media (min-width: 520px) { .explore .long { display: inline; } .explore .brief { display: none; } }
  .another:hover { color: var(--ink); border-color: var(--muted); }
  main { max-width: 1240px; margin: 0 auto; padding: 22px max(16px, env(safe-area-inset-right)) 48px max(16px, env(safe-area-inset-left)); }

  .home { max-width: 40rem; padding-top: 6vh; }
  .landing { display: grid; }
  h1 { font-size: 36px; line-height: 1.1; letter-spacing: -0.025em; margin: 0 0 12px; font-weight: 700; text-wrap: balance; }
  .lede { color: var(--muted); font-size: 18px; margin: 0 0 28px; max-width: 34em; }
  label { display: block; font-weight: 600; font-size: 14px; margin-bottom: 6px; }
  .row { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; font-size: 16px; height: 46px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--sunk); }
  input:focus { border-color: var(--s1); background: var(--surface); }
  input[aria-invalid='true'] { border-color: var(--error); }
  button[type='submit'] { height: 46px; padding: 0 18px; border: 0; border-radius: 6px; background: var(--ink); color: var(--surface); font-weight: 600; cursor: pointer; }
  .error { color: var(--error); margin: 8px 0 0; font-size: 14px; }
  .try { color: var(--muted); margin: 18px 0 0; font-size: 15px; }
  .try a { color: var(--ink); }
  .problem { margin-top: 20px; padding: 14px 16px; border: 1px solid var(--error); border-radius: 6px; }
  .problem strong { display: block; margin-bottom: 2px; overflow-wrap: anywhere; }
  .problem p { margin: 0; }

  .year { margin-top: 40px; padding-top: 24px; border-top: 1px solid var(--line); max-width: 40rem; }
  .year label { font-size: 20px; font-weight: 700; letter-spacing: -0.01em; margin-bottom: 4px; }
  .sub { color: var(--muted); font-size: 15px; margin: 0 0 14px; max-width: 34em; }
  .takeaway { margin-top: 56px; padding-top: 20px; border-top: 1px solid var(--line); max-width: 960px; }
  .takeaway h2 { font-size: 24px; letter-spacing: -0.015em; margin: 0 0 6px; }
  .lede.small { font-size: 16px; margin-bottom: 18px; }
  .cards { display: grid; gap: 20px; }
  .cards figure { margin: 0; }
  .cards img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; }
  .cards figcaption { color: var(--muted); font-size: 14px; margin-top: 8px; }
  .showcase { margin-top: 40px; padding-top: 24px; border-top: 1px solid var(--line); min-width: 0; }
  .full { margin: 14px 0 0; color: var(--muted); font-size: 14px; }
  .full a { color: var(--ink); font-weight: 600; margin-left: 4px; }

  .loading { max-width: 40rem; padding-top: 4vh; }
  .repo { font-size: 24px; font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere; }
  .repo b { font-weight: 700; }
  .meter { height: 6px; border-radius: 3px; background: var(--hair); overflow: hidden; margin-top: 22px; }
  .meter i { display: block; height: 100%; background: var(--s1); border-radius: 3px; transition: width 0.3s ease-out; }
  .status { margin: 12px 0 0; font-variant-numeric: tabular-nums; }
  .hint { color: var(--muted); font-size: 14px; margin: 6px 0 0; }

  @media (min-width: 960px) {
    .top { padding: 10px 32px; }
    main { padding: 32px 40px 56px; }
    h1 { font-size: 48px; }
    .cards { grid-template-columns: 1fr 1fr; }
  }
  /* wide screens: the pitch and the link box on the left, the example playing beside them */
  @media (min-width: 1180px) {
    .landing { grid-template-columns: minmax(0, 29rem) minmax(0, 1fr); grid-template-rows: auto 1fr; grid-template-areas: 'home show' 'year show'; column-gap: 72px; align-items: start; }
    .home { grid-area: home; }
    .year { grid-area: year; }
    .showcase { grid-area: show; margin-top: 0; padding: 6vh 0 0; border-top: 0; }
    h1 { font-size: 50px; }
  }
</style>
