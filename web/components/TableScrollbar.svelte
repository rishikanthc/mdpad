<script lang="ts">
  import { onMount } from 'svelte';
  let { root, scroller }: { root: HTMLElement; scroller: HTMLElement } = $props();
  let bar: HTMLDivElement;
  let target: HTMLElement | undefined;
  let shown = $state(false), left = $state(0), top = $state(0), width = $state(0);
  let max = $state(0), value = $state(0), thumb = $state(24);
  let dragging = false, grab = 0, timer = 0, frame = 0;
  const offset = $derived(max ? value / max * (width - thumb) : 0);
  function fade() { clearTimeout(timer); timer = window.setTimeout(() => { if (!dragging && document.activeElement !== bar) shown = false; }, 1200); }
  function measure() {
    if (!target?.isConnected) { shown = false; return false; }
    const rect = target.getBoundingClientRect(), clip = scroller.getBoundingClientRect();
    max = Math.max(0, target.scrollWidth - target.clientWidth);
    if (!max || !rect.height || rect.bottom < clip.top || rect.top > clip.bottom) { shown = false; return false; }
    left = Math.max(rect.left, clip.left); width = Math.min(rect.right, clip.right) - left;
    top = Math.min(rect.bottom, clip.bottom) - 10;
    value = target.scrollLeft;
    thumb = Math.min(width, Math.max(28, width * target.clientWidth / target.scrollWidth));
    return width > 0;
  }
  function reveal(el?: HTMLElement) {
    if (dragging) return;
    if (el) target = el;
    if (measure()) { shown = true; fade(); }
  }
  function tableFor(el: Element | null) {
    const group = el?.closest<HTMLElement>('.sw:has(> .tb)');
    if (!group) return;
    return group.classList.contains('on') || root.classList.contains('raw') ? group : group.querySelector<HTMLElement>('.bw.t') ?? undefined;
  }
  function set(next: number) { if (target) { target.scrollLeft = Math.max(0, Math.min(max, next)); value = target.scrollLeft; } }
  function down(e: PointerEvent) {
    if (!target || e.button !== 0 || width <= thumb) return;
    e.preventDefault(); e.stopPropagation();
    dragging = true; clearTimeout(timer);
    const x = e.clientX - left;
    grab = x >= offset && x <= offset + thumb ? x - offset : thumb / 2;
    bar.setPointerCapture(e.pointerId);
    set((x - grab) / (width - thumb) * max);
  }
  function move(e: PointerEvent) { if (dragging) { e.preventDefault(); set((e.clientX - left - grab) / (width - thumb) * max); } }
  function up() { dragging = false; fade(); }
  function key(e: KeyboardEvent) {
    const steps: Record<string, number> = { ArrowLeft: -40, ArrowRight: 40, PageUp: -width, PageDown: width, Home: -max, End: max };
    if (e.key in steps) { e.preventDefault(); e.stopPropagation(); set(value + steps[e.key]); reveal(); }
  }
  onMount(() => {
    const hover = (e: PointerEvent) => { const el = tableFor(e.target as Element); if (el) reveal(el); };
    const selection = () => { if (root.contains(document.activeElement)) { const el = root.querySelector<HTMLElement>('.sw.on:has(> .tb)'); if (el) reveal(el); } };
    const scroll = (e: Event) => { if (e.target === target) { shown = measure(); fade(); } else measure(); };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    root.addEventListener('pointermove', hover);
    root.addEventListener('pointerdown', hover);
    root.addEventListener('scroll', scroll, true);
    scroller.addEventListener('scroll', scroll);
    document.addEventListener('selectionchange', selection);
    window.addEventListener('resize', schedule);
    const resize = new ResizeObserver(schedule); resize.observe(root); resize.observe(scroller);
    const mutation = new MutationObserver(schedule); mutation.observe(root, {subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    return () => {
      clearTimeout(timer); cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect();
      root.removeEventListener('pointermove', hover); root.removeEventListener('pointerdown', hover); root.removeEventListener('scroll', scroll, true);
      scroller.removeEventListener('scroll', scroll); document.removeEventListener('selectionchange', selection); window.removeEventListener('resize', schedule);
    };
  });
</script>

<div bind:this={bar} class="table-scrollbar" class:shown style:left={`${left}px`} style:top={`${top}px`} style:width={`${width}px`}
  role="scrollbar" data-editor-scrollbar aria-controls="note-editor" aria-label="Scroll table horizontally" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax={max} aria-valuenow={Math.round(value)} tabindex={shown ? 0 : -1}
  onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onlostpointercapture={up}
  onpointerenter={() => { shown = max > 0; clearTimeout(timer); }} onpointerleave={fade} onkeydown={key} onfocus={() => reveal()} onblur={fade}>
  <span style:width={`${thumb}px`} style:transform={`translateX(${offset}px)`}></span>
</div>

<style>
  .table-scrollbar { position: fixed; z-index: 41; height: 10px; opacity: 0; pointer-events: none; touch-action: none; transition: opacity .18s; border-radius: 6px; background: color-mix(in srgb, var(--tx) 5%, transparent); }
  .table-scrollbar.shown { opacity: 1; pointer-events: auto; }
  span { display: block; height: 5px; margin-top: 2px; border-radius: 5px; background: var(--tx-3); }
  .table-scrollbar:hover span, .table-scrollbar:focus-visible span { background: var(--tx-2); }
  .table-scrollbar:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
  @media (prefers-reduced-motion: reduce) { .table-scrollbar { transition: none; } }
</style>
