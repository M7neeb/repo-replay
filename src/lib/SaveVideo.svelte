<script lang="ts">
  import { onDestroy } from 'svelte';
  import { clock } from './playback';
  import { savedSeconds, type SaveKind } from './saveTiming';

  // The "Save video" button and what follows it: progress with a cancel, then save or share, or why it failed.

  let {
    make,
    fileName,
    shareTitle,
    duration,
    recap = false,
  }: {
    /** makes the MP4 or GIF, reporting progress, until the signal stops it */
    make: (kind: SaveKind, signal: AbortSignal, onProgress: (done: number, total: number) => void) => Promise<Blob>;
    /** the MP4's name; a tall video and a GIF are named after it */
    fileName: string;
    shareTitle: string;
    /** seconds the replay plays for on the page */
    duration: number;
    /** whether it ends on a year's recap */
    recap?: boolean;
  } = $props();

  type VideoState =
    | { kind: 'idle' }
    | { kind: 'making'; share: number }
    | { kind: 'ready'; file: File; url: string }
    | { kind: 'failed'; message: string };
  let video = $state<VideoState>({ kind: 'idle' });
  let stopper: AbortController | null = null;
  let format = $state<SaveKind>('square');
  const name = $derived(format === 'tall' ? fileName.replace(/\.mp4$/, '-tall.mp4') : format === 'gif' ? fileName.replace(/\.mp4$/, '.gif') : fileName);
  const HINT: Record<SaveKind, string> = {
    square: 'For Photos, WhatsApp and X.',
    tall: 'For Reels, TikTok and Shorts.',
    gif: 'A short loop that plays anywhere a picture does: READMEs, Slack, Reddit.',
  };

  async function start() {
    stopper?.abort();
    const stop = new AbortController();
    stopper = stop;
    video = { kind: 'making', share: 0 };
    try {
      const blob = await make(format, stop.signal, (done, total) => {
        if (stopper === stop) video = { kind: 'making', share: done / total };
      });
      if (stopper !== stop) return;
      const file = new File([blob], name, { type: blob.type });
      video = { kind: 'ready', file, url: URL.createObjectURL(file) };
    } catch (err) {
      if (stopper !== stop || (err as Error).name === 'AbortError') return;
      const unsupported = (err as Error).name === 'VideoUnsupported';
      video = {
        kind: 'failed',
        message: unsupported
          ? 'This browser can’t make videos. Safari on an iPhone, or Chrome or Edge on a computer, can.'
          : `The ${format === 'gif' ? 'GIF' : 'video'} couldn’t be made. Try again.`,
      };
    }
  }

  function reset() {
    stopper?.abort();
    stopper = null;
    if (video.kind === 'ready') URL.revokeObjectURL(video.url);
    video = { kind: 'idle' };
  }

  const canShareFile = (file: File) => typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });

  async function share(file: File) {
    try {
      await navigator.share({ files: [file], title: shareTitle });
    } catch {
      // closing the share sheet is not a problem
    }
  }

  const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

  onDestroy(() => {
    stopper?.abort();
    if (video.kind === 'ready') URL.revokeObjectURL(video.url);
  });
</script>

<div class="video" aria-live="polite">
  {#if video.kind === 'idle'}
    <div class="shape" role="radiogroup" aria-label="What to make">
      <label><input type="radio" name="video-shape" value="square" bind:group={format} /><span><i class="sq" aria-hidden="true"></i>Square</span></label>
      <label><input type="radio" name="video-shape" value="tall" bind:group={format} /><span><i class="tl" aria-hidden="true"></i>Tall</span></label>
      <label><input type="radio" name="video-shape" value="gif" bind:group={format} /><span><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.6h-2.6"/></svg>GIF</span></label>
    </div>
    <p class="hint">{HINT[format]}</p>
    <button class="btn primary" onclick={start}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8 2v8m0 0L4.5 6.5M8 10l3.5-3.5M2.5 13.5h11"/></svg>
      {format === 'gif' ? 'Save GIF' : 'Save video'}
    </button>
  {:else if video.kind === 'making'}
    <div class="making">
      <span>Making the {format === 'gif' ? 'GIF' : 'video'}… {Math.round(video.share * 100)}%</span>
      <button class="btn small" onclick={reset}>Cancel</button>
    </div>
    <div class="meter" aria-hidden="true"><i style="width: {video.share * 100}%"></i></div>
  {:else if video.kind === 'ready'}
    {#if canShareFile(video.file)}
      <button class="btn primary" onclick={() => video.kind === 'ready' && share(video.file)}>Save or share the {format === 'gif' ? 'GIF' : 'video'}</button>
    {:else}
      <a class="btn primary" href={video.url} download={name}>Download the {format === 'gif' ? 'GIF' : 'video'}</a>
    {/if}
    <p class="vnote">{format === 'gif' ? 'GIF' : 'MP4'}, {megabytes(video.file.size)}, {clock(Math.ceil(savedSeconds(format, duration, recap)))} long. <button class="link" onclick={reset}>Start over</button></p>
  {:else}
    <p class="vfail">{video.message}</p>
    <button class="btn" onclick={start}>Try again</button>
  {/if}
</div>

<style>
  .video { display: grid; gap: 8px; }
  .shape { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding: 3px; border-radius: 8px; background: var(--sunk); border: 1px solid var(--line); }
  .shape label { position: relative; }
  .shape input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
  .shape span { display: flex; align-items: center; justify-content: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 6px; color: var(--muted); font-size: 13px; font-weight: 600; white-space: nowrap; transition: background-color 0.15s, color 0.15s; }
  .shape input:checked + span { background: var(--ink); color: var(--surface); }
  .shape input:focus-visible + span { outline: 2px solid var(--s1); outline-offset: 2px; }
  .shape i { display: block; border: 1.6px solid currentColor; border-radius: 2px; }
  .sq { width: 12px; height: 12px; }
  .tl { width: 9px; height: 15px; }
  .hint { margin: 0; font-size: 13px; color: var(--muted); }
  .btn { height: 44px; border-radius: 6px; border: 1px solid var(--line); background: var(--sunk); color: var(--ink); font-weight: 600; font-size: 15px; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; }
  .btn:hover { border-color: var(--muted); }
  .btn.small { height: 34px; padding: 0 14px; font-size: 14px; }
  .btn.primary { background: var(--ink); color: var(--surface); border-color: var(--ink); text-decoration: none; }
  .making { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; font-variant-numeric: tabular-nums; }
  .meter { height: 6px; border-radius: 3px; background: var(--hair); overflow: hidden; }
  .meter i { display: block; height: 100%; background: var(--ink); border-radius: 3px; }
  .vnote, .vfail { margin: 0; font-size: 14px; color: var(--muted); }
  .vfail { color: var(--error); }
  .link { border: 0; background: none; padding: 0; color: var(--ink); text-decoration: underline; font: inherit; cursor: pointer; }
</style>
