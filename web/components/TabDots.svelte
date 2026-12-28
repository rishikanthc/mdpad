<script lang="ts">
  // The tabs: a row of dots in the window's top-left corner, one per note.
  // The active tab's dot is in the accent, the others faint. Click one to
  // switch, middle-click to close; the pinned + opens a new tab.
  // Alt 1…9, 0 or a two-finger horizontal swipe switch too (App.svelte).
  import { onMount, tick } from 'svelte';

  let nav: HTMLElement;
  function revealActive() {
    const button = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!button) return;
    // Scroll only the tab strip, never the editor or the page.
    if (button.offsetLeft < nav.scrollLeft) nav.scrollLeft = button.offsetLeft;
    else if (button.offsetLeft + button.offsetWidth > nav.scrollLeft + nav.clientWidth)
      nav.scrollLeft = button.offsetLeft + button.offsetWidth - nav.clientWidth;
  }
  $effect(() => {
    void active;
    void tick().then(revealActive);
  });
  onMount(() => {
    let frame = 0;
    const resized = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(revealActive);
    };
    const observer = new ResizeObserver(resized);
    observer.observe(nav);
    window.addEventListener('resize', resized);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resized);
      cancelAnimationFrame(frame);
    };
  });

  let {
    ids,
    active,
    names,
    hush = false,
    onpick,
    onnew,
    onclose,
    onbrowse,
  }: {
    ids: string[];
    active: string;
    names: Record<string, string>;
    hush?: boolean;
    onpick: (id: string) => void;
    onnew: () => void;
    onclose: (id: string) => void;
    onbrowse: () => void;
  } = $props();

  /** The shortcut for tab k: Alt 1 … Alt 9, then Alt 0. */
  const key = (k: number) => (k === 9 ? 0 : k + 1);
</script>

<nav class="tabs" class:hush class:single={ids.length === 1} aria-label="Tabs">
  <button class="browse" aria-label="Browse tabs" title="Browse tabs" aria-haspopup="dialog" onclick={onbrowse}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg></button>
  <div class="tab-strip" bind:this={nav}>
  {#each ids as id, k (id)}
    <button
      class="dot"
      title={`${names[id] || 'Untitled'}${k < 10 ? ` (Alt ${key(k)})` : ''}`}
      class:on={id === active}
      aria-label="Tab {k + 1}: {names[id] || 'Untitled'}"
      aria-current={id === active ? 'page' : undefined}
      onclick={() => onpick(id)}
      onauxclick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onclose(id);
        }
      }}
    ><i></i><span class="tip" aria-hidden="true"><span class="name">{names[id] || 'Untitled'}</span>{#if k < 10}<kbd>Alt {key(k)}</kbd>{/if}</span></button>
  {/each}
  </div>
    <button class="new" aria-label="New tab" onclick={onnew}>
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 2v6M2 5h6" /></svg>
      <span class="tip" aria-hidden="true"><span class="name">New tab</span><kbd>Alt N</kbd></span>
    </button>
</nav>

<style>
  .tabs {
    position: absolute;
    top: calc(14px + env(safe-area-inset-top));
    left: max(16px, env(safe-area-inset-left));
    z-index: 40;
    display: flex;
    align-items: center;
    height: 36px;
    max-width: calc(100% - 350px);
    padding: 0 5px;
    transition: opacity 0.3s ease;
  }
  .browse { flex: 0 0 30px; color: var(--tx-2); }
  .browse svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; }
  .tab-strip { display: flex; align-items: center; min-width: 0; overflow-x: auto; scrollbar-width: none; position: relative; }
  .tab-strip::-webkit-scrollbar { display: none; }
  .dot { flex: 0 0 18px; }
  .new { flex: 0 0 30px; }
  .tabs.hush { opacity: 0; transition: opacity 0.6s ease; }
  .tabs.hush:hover, .tabs.hush:focus-within { opacity: 1; }

  button {
    position: relative;
    display: grid;
    place-items: center;
    width: 18px;
    height: 30px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: none;
    cursor: pointer;
  }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .dot i {
    display: block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--tx-3);
    transition: background-color 0.2s ease, transform 0.2s ease;
  }
  .dot:hover i { background: var(--tx-2); }
  .dot.on i { background: var(--accent); transform: scale(1.15); }

  .new { color: var(--tx-3); transition: color 0.15s ease; }
  .new:hover { color: var(--tx); }
  .new svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; }

  /* The tooltip: the tab's title and its shortcut, a moment after hovering
     (or at once on keyboard focus), under the dot. */
  .tip {
    position: absolute;
    top: calc(100% + 4px);
    left: -4px;
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 260px;
    padding: 5px 6px 5px 10px;
    border-radius: 7px;
    background: var(--tx-strong);
    color: var(--bg);
    box-shadow: var(--shadow);
    font: 500 12px/1.3 var(--sans);
    white-space: nowrap;
    pointer-events: none;
    opacity: 0;
    translate: 0 -3px;
    transition: opacity 0.12s ease, translate 0.12s ease;
  }
  .tip::before {
    content: '';
    position: absolute;
    top: -4px;
    left: 9px;
    width: 8px;
    height: 8px;
    background: inherit;
    border-radius: 1.5px;
    rotate: 45deg;
  }
  .tip .name { overflow: hidden; text-overflow: ellipsis; }
  .tip kbd {
    flex: none;
    padding: 2px 5px;
    border: 0;
    border-radius: 4px;
    background: color-mix(in srgb, var(--bg) 18%, transparent);
    color: color-mix(in srgb, var(--bg) 80%, transparent);
    font: 500 10.5px/1 var(--mono);
  }
  button:hover .tip { opacity: 1; translate: 0 0; transition-delay: 0.08s; }
  button:focus-visible .tip { opacity: 1; translate: 0 0; }

  @media (max-width: 63.99rem), (pointer: coarse) {
    .tabs { height: 44px; max-width: calc(100% - 330px); padding: 0; }

    .tabs.hush { opacity: 1; }
    button, .dot, .new { flex: 0 0 44px; width: 44px; height: 44px; }
    .tip { display: none; }
    .new svg { width: 16px; height: 16px; }
  }
  @media (max-width: 63.99rem) {
    .tabs { top: auto; bottom: calc(8px + env(safe-area-inset-bottom)); left: max(8px, env(safe-area-inset-left)); right: calc(338px + env(safe-area-inset-right)); max-width: none; }
  }
  @media (max-width: 40rem) {
    .tabs { right: calc(156px + env(safe-area-inset-right)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot i, .new, .tip { transition: none; }
  }
</style>
