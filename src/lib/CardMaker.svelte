<script lang="ts">
  import { DEFAULT_CARD, type CardOptions, type CardPart, type CardSpeed, type CardStyle } from '../../shared/cardOptions';
  import { snippetFor } from './playback';

  let {
    heading,
    blurb,
    group,
    card,
    href,
    alt,
    hints,
  }: {
    heading: string;
    blurb: string;
    /** name for the style radios, unique on the page */
    group: string;
    card: (o: Partial<CardOptions>) => string;
    href: string;
    alt: string;
    hints: Record<CardStyle, string>;
  } = $props();

  let style = $state<CardStyle>('ticker');
  let speed = $state<CardSpeed>('normal');
  let hide = $state<CardPart[]>([]);
  let clear = $state(false);
  let border = $state(false);
  let width = $state(0);
  let copied = $state(false);

  const options = $derived<Partial<CardOptions>>({ style, speed, hide, clear, border });
  const changed = $derived(speed !== DEFAULT_CARD.speed || hide.length > 0 || clear || border || width > 0);
  const snippet = $derived(snippetFor(card, href, alt, options, width || undefined));
  // the previews show both styles with the same options, so people can compare them as they'd look
  const preview = (s: CardStyle, dark: boolean) => card({ ...options, style: s, dark });

  const SPEEDS: [CardSpeed, string][] = [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast'], ['still', 'Still']];
  const PARTS: [CardPart, string][] = [['title', 'Name'], ['count', 'Count'], ['milestones', 'Milestones'], ['labels', 'Labels'], ['legend', 'Key']];
  const WIDTHS: [number, string][] = [[0, 'Full'], [600, '600 px'], [400, '400 px']];

  function toggle(part: CardPart, on: boolean) {
    hide = on ? hide.filter((p) => p !== part) : [...hide, part];
  }
  function reset() {
    speed = DEFAULT_CARD.speed;
    hide = [];
    clear = false;
    border = false;
    width = 0;
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      copied = false;
    }
  }
</script>

<div class="readme">
  <div class="head">
    <strong>{heading}</strong>
    <button class="btn small" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
  </div>
  <p class="blurb">{blurb}</p>
  <div class="styles" role="radiogroup" aria-label="Card style">
    {#each [['ticker', 'Live ticker'], ['graph', 'Graph']] as [value, label] (value)}
      <label class="style">
        <input type="radio" name={group} {value} bind:group={style} />
        <picture class="frame">
          <source media="(prefers-color-scheme: dark)" srcset={preview(value as CardStyle, true)} />
          <img src={preview(value as CardStyle, false)} alt="" width="800" height="400" loading="lazy" />
        </picture>
        <span class="sname">{label} <span>{hints[value as CardStyle]}</span></span>
      </label>
    {/each}
  </div>

  <details class="tweak">
    <summary>Change how it looks{#if changed}<span class="dot" aria-label="changed"></span>{/if}</summary>
    <fieldset>
      <legend>Speed</legend>
      <div class="seg">
        {#each SPEEDS as [value, label] (value)}
          <label><input type="radio" name="{group}-speed" {value} bind:group={speed} /><span>{label}</span></label>
        {/each}
      </div>
    </fieldset>
    <fieldset>
      <legend>Show</legend>
      <div class="chips">
        {#each PARTS as [part, label] (part)}
          {#if part !== 'milestones' || style === 'ticker'}
            <label><input type="checkbox" checked={!hide.includes(part)} onchange={(e) => toggle(part, e.currentTarget.checked)} /><span>{label}</span></label>
          {/if}
        {/each}
      </div>
    </fieldset>
    <fieldset>
      <legend>Background</legend>
      <div class="chips">
        <label><input type="checkbox" checked={!clear} onchange={(e) => (clear = !e.currentTarget.checked)} /><span>Fill</span></label>
        <label><input type="checkbox" bind:checked={border} /><span>Border</span></label>
      </div>
    </fieldset>
    <fieldset>
      <legend>Width in the README</legend>
      <div class="seg">
        {#each WIDTHS as [value, label] (value)}
          <label><input type="radio" name="{group}-width" {value} bind:group={width} /><span>{label}</span></label>
        {/each}
      </div>
    </fieldset>
    {#if changed}<button class="link" onclick={reset}>Back to the usual look</button>{/if}
  </details>

  <code class="snippet">{snippet}</code>
  <span class="vh" role="status">{copied ? 'README line copied' : ''}</span>
</div>

<style>
  .readme { border: 1px solid var(--line); border-radius: 6px; padding: 14px; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .blurb { color: var(--muted); font-size: 14px; margin: 6px 0 10px; }
  .btn { border-radius: 6px; border: 1px solid var(--line); background: var(--sunk); color: var(--ink); font-weight: 600; display: flex; align-items: center; justify-content: center; cursor: pointer; }
  .btn:hover { border-color: var(--muted); }
  .btn.small { height: 34px; padding: 0 14px; font-size: 14px; }
  .styles { display: grid; gap: 10px; margin-bottom: 10px; }
  .style { display: grid; gap: 6px; cursor: pointer; }
  .style input { position: absolute; opacity: 0; pointer-events: none; }
  .frame { display: block; border-radius: 8px; padding: 2px; border: 2px solid var(--hair); transition: border-color 0.15s; }
  .frame img { display: block; width: 100%; height: auto; border-radius: 5px; }
  .style input:checked + .frame { border-color: var(--ink); }
  .style input:focus-visible + .frame { outline: 2px solid var(--s1); outline-offset: 2px; }
  .sname { font-size: 14px; font-weight: 600; display: flex; gap: 8px; align-items: center; }
  .sname::before { content: ''; width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--line); flex: none; box-sizing: border-box; transition: border-width 0.15s; }
  .style input:checked ~ .sname::before { border: 4.5px solid var(--ink); }
  .sname span { font-weight: 400; color: var(--muted); }

  .tweak { margin: 4px 0 10px; font-size: 14px; }
  .tweak summary { cursor: pointer; color: var(--ink); font-weight: 600; padding: 6px 0; display: flex; align-items: center; gap: 8px; list-style: none; }
  .tweak summary::-webkit-details-marker { display: none; }
  .tweak summary::before { content: ''; width: 6px; height: 6px; border-right: 1.6px solid var(--muted); border-bottom: 1.6px solid var(--muted); transform: rotate(-45deg); transition: transform 0.15s; margin: 0 2px; }
  .tweak[open] summary::before { transform: rotate(45deg); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--s1); }
  fieldset { border: 0; margin: 0; padding: 8px 0 4px; min-width: 0; }
  legend { padding: 0; color: var(--muted); font-size: 13px; margin-bottom: 6px; }
  .seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px; padding: 3px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); }
  .seg label { position: relative; }
  .seg span { display: grid; place-items: center; height: 30px; border-radius: 6px; color: var(--muted); font-weight: 600; font-size: 13px; cursor: pointer; white-space: nowrap; transition: background-color 0.15s, color 0.15s; }
  .seg input:checked + span { background: var(--ink); color: var(--surface); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chips label { position: relative; }
  .chips span { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border-radius: 15px; border: 1px solid var(--line); color: var(--muted); font-weight: 600; font-size: 13px; cursor: pointer; transition: border-color 0.15s, color 0.15s; }
  .chips span::before { content: ''; width: 12px; height: 12px; border-radius: 3px; border: 1.5px solid var(--line); box-sizing: border-box; flex: none; }
  .chips input:checked + span { color: var(--ink); border-color: var(--muted); }
  .chips input:checked + span::before { border-color: var(--ink); background: var(--ink) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3 6.2l2 2 4-4.4' fill='none' stroke='white' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 10px no-repeat; }
  .seg input, .chips input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
  .seg input:focus-visible + span, .chips input:focus-visible + span { outline: 2px solid var(--s1); outline-offset: 2px; }
  .link { border: 0; background: none; padding: 0; margin-top: 8px; color: var(--muted); text-decoration: underline; font: inherit; font-size: 13px; cursor: pointer; }
  .snippet { display: block; font: 12px/1.5 ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; background: var(--sunk); border-radius: 6px; padding: 10px; overflow-wrap: anywhere; color: var(--muted); max-height: 7.5em; overflow: auto; user-select: all; }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (prefers-color-scheme: dark) {
    .chips input:checked + span::before { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3 6.2l2 2 4-4.4' fill='none' stroke='%230d1117' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; }
  }
</style>
