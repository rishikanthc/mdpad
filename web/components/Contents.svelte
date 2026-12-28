<script lang="ts">
  // The contents, after papra's HTML pages (papra/src/html.zig, rc.css).
  //
  // Wide window: a rail of marks fixed to the window's left edge, a tick per
  // section (shorter for a subsection): read ones in ink, the current one long
  // and in the accent, the rest faint. Hover or focus opens the full list
  // beside it, the section being read marked on its rule.
  // Narrow window: the list, as a drawer from the left.
  //
  // The note's single top heading, if it opens the note, is its title and is
  // left out; the next level down are the sections, then subsections, and
  // anything deeper shows only in the list. Fewer than three entries: no
  // desktop rail. An explicitly opened mobile drawer always stays visible.
  import { onMount } from 'svelte';
  import type { Heading } from '../lib/zmd';

  type Kind = 'section' | 'sub' | 'sub2';
  interface Entry extends Heading {
    kind: Kind;
    /** Index of the rail tick that stands for it (its own, or its section's). */
    tick: number;
  }

  let {
    headings,
    scroller,
    locate,
    narrow,
    hush = false,
    onjump,
  }: {
    headings: Heading[];
    scroller: HTMLElement;
    /** The text offset at the given window height, or -1. */
    locate: (y: number) => number;
    narrow: boolean;
    hush?: boolean;
    onjump: (h: Heading) => void;
  } = $props();

  const MIN = 3;

  const entries = $derived.by((): Entry[] => {
    let hs = headings;
    if (!hs.length) return [];
    const min = Math.min(...hs.map((h) => h.level));
    if ((!narrow || hs.length > 1) && hs[0].level === min && hs.filter((h) => h.level === min).length === 1) hs = hs.slice(1);
    if (!hs.length) return [];
    const top = Math.min(...hs.map((h) => h.level));
    let tick = -1;
    return hs.map((h) => {
      const kind: Kind = h.level === top ? 'section' : h.level === top + 1 ? 'sub' : 'sub2';
      if (kind !== 'sub2') tick++;
      return { ...h, kind, tick: Math.max(tick, 0) };
    });
  });
  const ticks = $derived(entries.filter((e) => e.kind !== 'sub2'));

  /** The entry being read: the last whose heading has passed the top third of the window. */
  let cur = $state(-1);
  const curTick = $derived(entries[cur]?.tick ?? -1);

  let queued = false;
  function mark() {
    queued = false;
    const list = entries;
    if (!list.length) return void (cur = -1);
    let at = locate(window.innerHeight * 0.33);
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) at = Infinity;
    let next = -1;
    for (let k = 0; k < list.length && list[k].off <= at; k++) next = k;
    cur = next;
  }
  function queue() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(mark);
  }

  $effect(() => {
    void entries;
    queue();
  });

  onMount(() => {
    scroller.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => {
      scroller.removeEventListener('scroll', queue);
      window.removeEventListener('resize', queue);
    };
  });
</script>

{#if narrow || entries.length >= MIN}
  <nav class="contents" class:narrow class:hush aria-label="Contents">
    {#if !narrow}
      <div class="rail" aria-hidden="true">
        {#each ticks as t, k (k)}
          <button
            class="tick"
            class:minor={t.kind === 'sub'}
            class:now={k === curTick}
            class:read={curTick >= 0 && k < curTick}
            tabindex="-1"
            aria-label={t.text}
            onclick={() => onjump(t)}
          ></button>
        {/each}
      </div>
    {/if}
    <div class="panel">
      <p class="label">Contents</p>
      {#if !entries.length}<p class="empty">Add headings to see them here.</p>{/if}
      <ol>
        {#each entries as e, k (k)}
          <li class={e.kind}>
            <button aria-current={k === cur ? 'location' : undefined} onclick={() => onjump(e)}>{e.text || '…'}</button>
          </li>
        {/each}
      </ol>
    </div>
  </nav>
{/if}

<style>
  .contents {
    position: absolute;
    z-index: 30;
    font-family: var(--head);
    transition: opacity 0.4s ease;
  }
  .contents.hush { opacity: 0; transition: opacity 0.6s ease; }
  .contents:hover, .contents:focus-within { opacity: 1; }

  .label {
    margin: 0 0 0.9rem;
    font: 500 0.7rem/1.3 var(--head);
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--tx-2);
  }
  .empty { color: var(--tx-2); font-size: 0.9rem; line-height: 1.5; }
  ol { margin: 0; padding: 0; list-style: none; border-left: 1px solid var(--ui-2); }
  li button {
    display: block;
    width: 100%;
    margin-left: -1px;
    padding: 0.3rem 0 0.3rem 0.85rem;
    border: 0;
    border-left: 2px solid transparent;
    background: none;
    text-align: left;
    font-family: inherit;
    font-size: 0.84rem;
    line-height: 1.35;
    color: var(--tx-2);
    cursor: pointer;
    text-wrap: pretty;
    transition: color 0.2s, border-color 0.2s;
  }
  li button:hover { color: var(--tx-strong); }
  li button[aria-current] { border-left-color: var(--accent); color: var(--tx-strong); }
  li button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 2px; }
  li.sub button, li.sub2 button { font-size: 0.79rem; }
  li.sub button { padding-left: 1.6rem; }
  li.sub2 button { padding-left: 2.35rem; }

  /* ---- wide: the rail, the list opening beside it */
  .contents:not(.narrow) {
    left: clamp(0.6rem, 1.4vw, 1.5rem);
    top: 50%;
    translate: 0 -50%;
  }
  .rail {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem 0.6rem;
    max-height: calc(var(--viewport-height, 100dvh) - var(--chrome-height) - 2rem);
    overflow: hidden;
    cursor: pointer;
  }
  .tick {
    display: block;
    flex: none;
    width: 0.85rem;
    height: 2px;
    padding: 0;
    border: 0;
    border-radius: 1px;
    background: color-mix(in oklab, var(--tx-2) 40%, var(--bg));
    cursor: pointer;
    transition: width 0.3s cubic-bezier(0.2, 0.7, 0.2, 1), background-color 0.3s;
  }
  .tick.minor { width: 0.45rem; }
  .tick.read { background: var(--tx); }
  .tick.now { width: 1.6rem; background: var(--accent); }
  .contents:not(.narrow) .panel {
    position: absolute;
    left: 100%;
    top: 50%;
    translate: -0.5rem -50%;
    width: 19rem;
    max-height: calc(var(--viewport-height, 100dvh) - var(--chrome-height) - 2rem);
    overflow-y: auto;
    padding: 1.1rem 1.2rem 1rem;
    background: var(--bg);
    border: 1px solid var(--ui);
    border-radius: 8px;
    box-shadow: var(--shadow);
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.2s, translate 0.2s, visibility 0s 0.2s;
  }
  .contents:not(.narrow):hover .panel,
  .contents:not(.narrow):focus-within .panel {
    opacity: 1;
    visibility: visible;
    translate: 0 -50%;
    transition-delay: 0s;
  }

  /* ---- narrow: a drawer */
  .contents.narrow {
    left: 0;
    top: var(--chrome-height);
    bottom: var(--bottom-chrome, 0px);
    width: min(300px, 85vw);
    overflow-y: auto;
    padding: 20px max(1.2rem, env(safe-area-inset-left)) max(24px, env(safe-area-inset-bottom));
    background: var(--bg);
    box-shadow: var(--shadow);
  }

  .contents.narrow.hush { opacity: 1; }
  .contents.narrow li button { min-height: 44px; overflow-wrap: anywhere; }
  @media (pointer: coarse) {
    li button { min-height: 44px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .contents :global(*) { transition: none !important; }
  }
</style>
