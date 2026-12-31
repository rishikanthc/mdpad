<script lang="ts">
  // The tabs: a row of dots in the window's top-left corner, one per note.
  // The active tab's dot is in the accent, the others faint. Click one to
  // switch, middle-click to close; the pinned + opens a new tab.
  // Alt 1…9, 0 or a two-finger horizontal swipe switch too (App.svelte).
  import { onMount, tick } from 'svelte';
  import { holdTabs, type HoldTabs } from '../lib/navigation/hold-tabs';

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
    toolbarWidth,
    hush = false,
    onpick,
    onnew,
    onclose,
    onbrowse,
    onhold,
  }: {
    ids: string[];
    active: string;
    names: Record<string, string>;
    toolbarWidth: number;
    hush?: boolean;
    onpick: (id: string) => void;
    onnew: () => void;
    onclose: (id: string) => void;
    onbrowse: () => void;
    onhold: HoldTabs;
  } = $props();

  /** The shortcut for tab k: Alt 1 … Alt 9, then Alt 0. */
  const key = (k: number) => (k === 9 ? 0 : k + 1);
</script>

<nav style:--tools-width={`${toolbarWidth}px`} class="tabs" class:hush class:single={ids.length === 1} aria-label="Tabs">
  <button use:holdTabs={onhold} class="browse" aria-label="Browse tabs" title="Tap to browse tabs · Hold to preview" aria-haspopup="dialog" onclick={onbrowse}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg></button>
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
    ><i></i></button>
  {/each}
  </div>
    <button class="new" title="New tab (Alt N)" aria-label="New tab" onclick={onnew}>
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 2v6M2 5h6" /></svg>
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
    box-sizing: border-box;
    max-width: calc(100% - max(16px, env(safe-area-inset-left)) - max(16px, env(safe-area-inset-right)) - var(--tools-width) - 12px);
    padding: 0 5px;
    transition: opacity 0.3s ease;
  }
  .browse { touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; color: var(--tx-2); }
  .browse svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.4; }
  .tab-strip { display: flex; align-items: center; min-width: 0; overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: none; position: relative; }
  .tab-strip::-webkit-scrollbar { display: none; }
  .dot { flex: 0 0 18px; }
  /* WebKit uses width when sizing the shrink-to-fit nav, even when
     flex-basis reserves more room for these two buttons. */
  .browse, .new { width: 30px; flex: none; }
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

  @media (max-width: 63.99rem), (pointer: coarse) {
    .tabs { height: 44px; padding: 0; }

    .tabs.hush { opacity: 1; }
    button, .browse, .dot, .new { flex: 0 0 44px; width: 44px; height: 44px; }
    .new svg { width: 16px; height: 16px; }
  }
  @media (max-width: 63.99rem) {
    .tabs { top: auto; bottom: calc(8px + env(safe-area-inset-bottom)); left: max(8px, env(safe-area-inset-left)); right: calc(338px + env(safe-area-inset-right)); max-width: none; }
  }
  @media (max-width: 40rem) {
    .tabs { right: calc(156px + env(safe-area-inset-right)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot i, .new { transition: none; }
  }
</style>
