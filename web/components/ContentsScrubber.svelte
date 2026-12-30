<script lang="ts">
  import { onMount } from 'svelte';
  import type { Heading } from '../lib/zmd';
  let { headings, locate, onjump, onbrowse, connectEdge }: {
    headings: Heading[]; locate: () => number;
    onjump: (h: Heading) => void; onbrowse: () => void;
    connectEdge: (node: HTMLElement) => (() => void) | undefined;
  } = $props();
  let active = $state(false), armed = $state(false), selected = $state(0);
  let pointer = -1, originX = 0, originY = 0, lastY = 0, position = 0, lastTime = 0;
  let moved = false, frame = 0, previous = 0, edgeSince = 0;
  let handle: HTMLButtonElement;
  let panel = $state<HTMLElement>();
  function insidePanel(x: number, y: number) {
    const box = panel?.getBoundingClientRect();
    return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  }
  const tree = $derived.by(() => {
    const ancestors: Heading[] = [];
    return headings.map(h => {
      while (ancestors.length && ancestors[ancestors.length - 1].level >= h.level) ancestors.pop();
      const entry = { heading: h, depth: ancestors.length, parents: ancestors.map(parent => parent.text).join(' › ') };
      ancestors.push(h);
      return entry;
    });
  });
  const visible = $derived(tree.slice(Math.max(0, selected - 3), selected + 4));
  function stop() {
    active = false; armed = false; pointer = -1;
    cancelAnimationFrame(frame);
  }
  function choose(value: number) {
    position = Math.max(0, Math.min(headings.length - 1, value));
    selected = Math.round(position);
  }
  function tick(now: number) {
    if (!active) return;
    const direction = lastY < 100 ? -1 : lastY > innerHeight - 140 ? 1 : 0;
    if (!direction) edgeSince = 0;
    else {
      edgeSince ||= now;
      if (now - edgeSince > 400) choose(position + direction * Math.min(12, 3 + (now - edgeSince - 400) / 500) * Math.min(32, now - previous) / 1000);
    }
    previous = now; frame = requestAnimationFrame(tick);
  }
  function down(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    pointer = e.pointerId; originX = e.clientX; originY = lastY = e.clientY; lastTime = e.timeStamp;
    moved = false; armed = false;
    const offset = locate();
    let index = 0;
    headings.forEach((h, k) => { if (h.off <= offset) index = k; });
    choose(index);
    handle.setPointerCapture(pointer);
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    e.preventDefault(); e.stopPropagation();
    if (!active && Math.abs(e.clientX - originX) > Math.max(8, Math.abs(e.clientY - originY) * 1.35)) {
      moved = true; stop(); return;
    }
    if (!active && Math.abs(e.clientY - originY) < 8) return;
    if (!active) { active = true; moved = true; previous = performance.now(); frame = requestAnimationFrame(tick); }
    armed = insidePanel(e.clientX, e.clientY);
    // Horizontal position controls commitment; vertical movement always scrubs.
    const dy = e.clientY - lastY;
    const velocity = Math.abs(dy) / Math.max(16, e.timeStamp - lastTime);
    choose(position + dy / 36 * Math.min(3, 1 + velocity * .6));
    lastY = e.clientY; lastTime = e.timeStamp;
  }
  function up(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    e.preventDefault(); e.stopPropagation();
    // Use the release location itself, including the entire visible panel.
    // A final pointerup need not have a preceding pointermove at that position.
    const target = active && insidePanel(e.clientX, e.clientY) ? headings[selected] : null;
    stop(); if (target) onjump(target);
  }
  onMount(() => {
    const disconnectEdge = connectEdge(handle);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') stop(); };
    window.addEventListener('blur', stop); window.addEventListener('resize', stop);
    window.addEventListener('keydown', key);
    return () => { stop(); disconnectEdge?.(); window.removeEventListener('blur', stop); window.removeEventListener('resize', stop); window.removeEventListener('keydown', key); };
  });
</script>

<button bind:this={handle} class="toc-edge" class:engaged={active} aria-label="Scrub contents" title="Slide vertically to browse sections; slide inward and release to jump" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={stop} onlostpointercapture={stop} oncontextmenu={e => e.preventDefault()} onclick={e => { if (e.detail === 0 || !moved) onbrowse(); }}><span></span></button>
{#if active}
  <div class="toc-shade" aria-hidden="true"></div>
  <section bind:this={panel} class="toc-scrubber" class:armed aria-label="Section preview">
    <header>Contents <span>{selected + 1} / {headings.length}</span></header>
    <div class="parent-path" title={tree[selected]?.parents}>{tree[selected]?.parents || 'Top-level sections'}</div>
    <ol>
      {#each visible as entry}
        <li class:chosen={entry.heading === headings[selected]} class:section={entry.depth === 0} class:subsection={entry.depth > 0} class:deep={entry.depth > 1}>
          <span class="hierarchy" aria-hidden="true">
            {#each Array(entry.depth) as _, depth}<i class="guide" class:branch={depth === entry.depth - 1}></i>{/each}
            <i class="marker"></i>
          </span>
          <span class="heading-text">{entry.heading.text || 'Untitled section'}</span>
        </li>
      {/each}
    </ol>
    <p>{armed ? 'Slide to browse · Release to jump · Edge to cancel' : 'Slide to browse · Pull left to jump'} </p>
  </section>
{/if}

<style>
  .toc-edge { position: fixed; right: 2px; top: 25%; height: 50%; width: 24px; border: 0; background: transparent; padding: 0; z-index: 74; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; cursor: ns-resize; }
  .toc-edge span { display: block; width: 3px; height: 44px; border-radius: 4px; margin: auto; background: var(--tx-2); opacity: .35; }
  .toc-edge.engaged span, .toc-edge:hover span { background: var(--accent); opacity: 1; }
  .toc-shade { position: fixed; inset: 0; z-index: 72; background: color-mix(in srgb, var(--bg) 65%, transparent); pointer-events: none; }
  .toc-scrubber { position: fixed; z-index: 73; right: 34px; top: 50%; transform: translateY(-50%); width: min(340px, calc(100vw - 60px)); background: var(--bg); border: 1px solid var(--ui); border-radius: 18px; box-shadow: var(--shadow); padding: 18px 12px 12px; pointer-events: none; user-select: none; -webkit-user-select: none; }
  header { display: flex; justify-content: space-between; padding: 0 10px 12px; font: 500 12px var(--head); color: var(--tx-2); }
  ol { list-style: none; padding: 0; margin: 0; }
  .parent-path { padding: 0 10px 12px; color: var(--tx-2); font: 11px/1.4 var(--head); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  li { display: flex; align-items: center; min-height: 44px; padding: 0 12px; font: 15px/1.3 var(--head); color: var(--tx-2); border-radius: 8px; }
  .heading-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 12px 0; }
  li.section { font-weight: 650; color: var(--tx); }
  li.deep { font-size: 13px; }
  .hierarchy { display: flex; align-items: center; align-self: stretch; flex-shrink: 0; margin-right: 10px; }
  .marker { width: 6px; height: 6px; background: currentColor; border-radius: 2px; flex-shrink: 0; }
  .subsection .marker { width: 5px; height: 5px; border: 1px solid currentColor; border-radius: 50%; background: transparent; }
  .deep .marker { width: 3px; height: 3px; background: currentColor; border: 0; }
  .guide { position: relative; align-self: stretch; width: 12px; border-left: 1px solid var(--ui-2); }
  .guide.branch { align-self: flex-start; height: 22px; border-bottom: 1px solid var(--ui-2); border-bottom-left-radius: 4px; }
  li.chosen .marker { color: var(--accent); }
  li.chosen .guide { border-color: var(--tx-2); }
  li.chosen { color: var(--tx); background: var(--ui); }
  .armed li.chosen { color: var(--accent); outline: 1px solid var(--accent); }
  p { font: 11px/1.5 var(--head); color: var(--tx-2); text-align: center; margin: 12px 0 0; }
</style>
