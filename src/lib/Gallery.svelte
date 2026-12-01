<script lang="ts">
  import { GALLERY } from '../../shared/gallery';

  // Famous projects, each as its README card. The cards wait as still pictures and play when pointed at
  // (or tapped and held), so a page of them stays light on a phone.

  let { open }: { open: (path: string) => void } = $props();

  let group = $state<string | null>(null);
  let style = $state<'ticker' | 'graph'>('ticker');
  let moving = $state<string | null>(null);
  const shown = $derived(group === null ? GALLERY : GALLERY.filter((g) => g.name === group));
  const count = GALLERY.reduce((n, g) => n + g.repos.length, 0);
  // pairs people argue about, each one two projects from the list
  const RACES = [['react/react', 'vuejs/core'], ['golang/go', 'rust-lang/rust'], ['denoland/deno', 'oven-sh/bun'], ['microsoft/vscode', 'neovim/neovim'], ['python/cpython', 'nodejs/node'], ['postgres/postgres', 'redis/redis']];

  const card = (owner: string, name: string, dark: boolean, play: boolean) => {
    const q = [style === 'graph' && 'style=graph', dark && 'theme=dark', !play && 'speed=still', 'hide=legend'].filter(Boolean).join('&');
    return `/api/card/${owner}/${name}.svg?${q}`;
  };
</script>

<section class="gallery" aria-labelledby="gallery-title">
  <h1 id="gallery-title">Famous projects, replayed</h1>
  <p class="lede">{count} projects people know, from their first commit to today. Point at one to watch it grow, or open it for the full replay with its milestones.</p>

  <div class="bar">
    <div class="groups" role="group" aria-label="Which projects">
      <button aria-pressed={group === null} onclick={() => (group = null)}>All</button>
      {#each GALLERY as g (g.name)}<button aria-pressed={group === g.name} onclick={() => (group = g.name)}>{g.name}</button>{/each}
    </div>
    <div class="styles" role="group" aria-label="Card style">
      <button aria-pressed={style === 'ticker'} onclick={() => (style = 'ticker')}>Live ticker</button>
      <button aria-pressed={style === 'graph'} onclick={() => (style = 'graph')}>Graph</button>
    </div>
  </div>

  <h2>Races</h2>
  <ul class="races">
    {#each RACES as [x, y] (x + y)}
      <li><a href="/compare?a={x}&b={y}" onclick={(e) => { e.preventDefault(); open(`/compare?a=${x}&b=${y}`); }}><b class="ra">{x.split('/')[1]}</b> <span>vs</span> <b class="rb">{y.split('/')[1]}</b></a></li>
    {/each}
  </ul>

  {#each shown as g (g.name)}
    <h2>{g.name}</h2>
    <ul class="grid">
      {#each g.repos as r (`${r.owner}/${r.name}`)}
        {@const key = `${r.owner}/${r.name}`}
        <li>
          <a
            href="/{r.owner}/{r.name}"
            onclick={(e) => { e.preventDefault(); open(`/${r.owner}/${r.name}`); }}
            onpointerenter={() => (moving = key)}
            onpointerleave={() => (moving = moving === key ? null : moving)}
            onfocus={() => (moving = key)}
            onblur={() => (moving = moving === key ? null : moving)}
          >
            <picture>
              <source media="(prefers-color-scheme: dark)" srcset={card(r.owner, r.name, true, moving === key)} />
              <img src={card(r.owner, r.name, false, moving === key)} alt="How {key} grew" width="800" height="364" loading="lazy" />
            </picture>
            <span class="name"><span class="owner">{r.owner}/</span>{r.name}</span>
            <span class="what">{r.what}</span>
          </a>
        </li>
      {/each}
    </ul>
  {/each}
</section>

<style>
  .gallery { max-width: 1160px; padding-top: 4vh; }
  h1 { font-size: 36px; line-height: 1.1; letter-spacing: -0.025em; margin: 0 0 12px; font-weight: 700; text-wrap: balance; }
  .lede { color: var(--muted); font-size: 18px; margin: 0 0 24px; max-width: 36em; }
  .bar { display: flex; flex-wrap: wrap; gap: 10px; justify-content: space-between; align-items: center; position: sticky; top: 0; z-index: 2; background: var(--surface); padding: 8px 0; margin: 0 -2px; }
  /* wraps rather than scrolls: on a phone a half-hidden chip is easy to miss */
  .groups { display: flex; flex-wrap: wrap; gap: 6px; max-width: 100%; }
  .groups button { flex: none; height: 32px; padding: 0 12px; border-radius: 16px; border: 1px solid var(--line); background: transparent; color: var(--muted); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; transition: background-color 0.15s, color 0.15s, border-color 0.15s; }
  .groups button:hover { border-color: var(--muted); }
  .groups button[aria-pressed='true'] { background: var(--ink); border-color: var(--ink); color: var(--surface); }
  .styles { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); }
  .styles button { height: 30px; padding: 0 12px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
  .styles button[aria-pressed='true'] { background: var(--ink); color: var(--surface); }
  .races { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
  .races a { display: inline-flex; align-items: baseline; gap: 6px; height: 38px; align-items: center; padding: 0 14px; border: 1px solid var(--line); border-radius: 19px; color: var(--ink); text-decoration: none; font-size: 14px; transition: border-color 0.15s; }
  .races a:hover { border-color: var(--muted); }
  .races span { color: var(--muted); font-size: 12px; }
  .ra { color: var(--s1); } .rb { color: var(--s2); }
  h2 { font-size: 15px; font-weight: 600; margin: 28px 0 12px; color: var(--muted); }
  .grid { list-style: none; margin: 0; padding: 0; display: grid; gap: 22px 20px; grid-template-columns: 1fr; }
  .grid a { display: grid; gap: 2px; color: var(--ink); text-decoration: none; }
  .grid img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; margin-bottom: 8px; transition: border-color 0.15s, transform 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
  .grid a:hover img, .grid a:focus-visible img { border-color: var(--muted); transform: translateY(-2px); }
  .grid a:focus-visible { outline: none; }
  .grid a:focus-visible .name { text-decoration: underline; }
  .name { font-weight: 700; font-size: 16px; overflow-wrap: anywhere; }
  .owner { font-weight: 500; color: var(--muted); }
  .what { color: var(--muted); font-size: 14px; }
  @media (min-width: 640px) { .grid { grid-template-columns: 1fr 1fr; } }
  @media (min-width: 1000px) { .grid { grid-template-columns: 1fr 1fr 1fr; } h1 { font-size: 48px; } }
  @media (prefers-reduced-motion: reduce) { .grid img { transition: none; } .grid a:hover img { transform: none; } }
</style>
