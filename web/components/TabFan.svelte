<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Editor } from '../lib/editor/editor';
  import * as store from '../lib/store';
  let { ids, names, active, anchor, pointerId, currentText, createPreview, readOnly, onclose, onpick, ondismiss }: {
    ids: string[]; names: Record<string, string>; active: string; anchor: HTMLElement; pointerId: number;
    readOnly: boolean; onclose: (id: string) => void;
    currentText: () => string; createPreview: (root: HTMLDivElement) => Promise<Editor>; onpick: (id: string) => void; ondismiss: () => void;
  } = $props();
  const width = Math.min(innerWidth, 520);
  // Geometry is fixed for this hold; resizing cancels rather than moving the targets.
  const origin = untrack(() => anchor.getBoundingClientRect());
  const left = Math.max(0, Math.min(innerWidth - width, origin.left - 24));
  const ox = origin.left + origin.width / 2, oy = origin.top + origin.height / 2;
  const bottom = Math.min(innerHeight - 28, oy < innerHeight / 2 ? oy + 480 : oy);
  const count = untrack(() => Math.min(5, ids.length));
  let start = $state(untrack(() => Math.max(0, Math.min(ids.length - count, ids.indexOf(active) - 2))));
  let selected = $state(untrack(() => ids.indexOf(active)));
  let cancelled = $state(true);
  let excerpt = $state('');
  let documentRoot: HTMLDivElement;
  let renderer = $state.raw<Editor>();
  let loading = $state(false);
  let edge = $state(0);
  let flick = $state<{ id: string; lift: number; armed: boolean } | null>(null);
  let strokeAt = 0;
  let hover: { id: string; x: number; y: number; at: number } | null = null;
  let edgeFrame = 0;
  let edgeSince = 0, lastFrame = 0, distance = 0;
  let cruising = $state(false);
  const previewCache = new Map<string, string>();
  const chosen = $derived(ids[selected]);
  const slots = $derived(ids.slice(start, start + count));
  // Small sets stay within a short thumb reach instead of filling the screen.
  const span = Math.min(width - 84, Math.max(0, count - 1) * 72);
  const trackLeft = Math.max(left + 42, Math.min(left + width - 42 - span, ox + 20));
  const px = (k: number) => trackLeft + k * span / Math.max(1, count - 1);
  const py = (k: number) => bottom - 88 - Math.sin(count === 1 ? Math.PI / 2 : k / (count - 1) * Math.PI) * 42;
  $effect(() => {
    const id = chosen;
    let stale = false;
    loading = true;
    const show = (value: string) => {
      if (stale) return;
      excerpt = value.slice(0, 12000);
      loading = false;
    };
    // Read only settled selections: fast scrubbing must not queue a database
    // read for every passing note. The per-gesture cache has a fixed ceiling.
    if (id === active) show(currentText());
    else if (previewCache.has(id)) show(previewCache.get(id)!);
    const timer = id !== active && !previewCache.has(id) ? window.setTimeout(() => {
      void store.load(id).then(note => {
        const text = (note?.text || '').slice(0, 12000);
        if (stale) return;
        if (previewCache.size >= 32) previewCache.delete(previewCache.keys().next().value!);
        previewCache.set(id, text); show(text);
      }).catch(() => show('Preview unavailable. Your note is unchanged.'));
    }, 180) : 0;
    return () => { stale = true; clearTimeout(timer); };
  });
  $effect(() => {
    if (renderer && !loading) {
      renderer.load(excerpt, 0);
      renderer.scrollTop = 0;
    }
  });
  function stopEdge() {
    cancelAnimationFrame(edgeFrame); edgeFrame = 0; edge = 0;
    cruising = false; distance = 0; lastFrame = 0;
  }
  function advance(now: number) {
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    const elapsed = now - edgeSince;
    if (elapsed >= 500) {
      // Ease from deliberate steps to 10 notes/sec. Never skip a note or
      // carry momentum after moving inward, reversing, cancelling or releasing.
      const ramp = Math.min(1, (elapsed - 500) / 2400);
      const rate = 2.5 + 7.5 * ramp * ramp * (3 - 2 * ramp);
      cruising = rate >= 7;
      distance += dt * rate;
      if (distance >= 1) {
        distance -= 1;
        const next = Math.max(0, Math.min(ids.length - count, start + edge));
        if (next === start) return stopEdge();
        start = next; selected = edge > 0 ? start + count - 1 : start;
        if (hover) hover = { ...hover, id: chosen, at: now };
        if ((edge > 0 && start + count === ids.length) || (edge < 0 && start === 0)) return stopEdge();
      }
    }
    edgeFrame = requestAnimationFrame(advance);
  }
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    e.preventDefault();
    if (hover && hover.id === chosen && !readOnly && ids.length > 1) {
      const up = hover.y - e.clientY, across = Math.abs(e.clientX - hover.x);
      if (up > 12 && up > across * 1.8) {
        stopEdge();
        if (!flick) strokeAt = e.timeStamp - Math.min(32, e.timeStamp - hover.at);
        const elapsed = e.timeStamp - strokeAt;
        flick = { id: hover.id, lift: Math.min(110, up), armed: up >= 55 && elapsed > 0 && elapsed <= 240 && up / elapsed >= .45 };
        cancelled = true;
        return;
      }
    }
    flick = null;
    cancelled = Math.hypot(e.clientX - ox, e.clientY - oy) < 34;
    let nearest = 0;
    for (let k = 1; k < count; k++) if (Math.abs(e.clientX - px(k)) < Math.abs(e.clientX - px(nearest))) nearest = k;
    // A forgiving track, but releasing in the preview or outside the window cancels.
    cancelled ||= e.clientX < left || e.clientX > left + width || Math.abs(e.clientY - py(nearest)) > 88;
    if (cancelled) { hover = null; stopEdge(); return; }
    // Six pixels of hysteresis prevent tremor near a card boundary from
    // switching back and forth. Deliberate sweeps still select immediately.
    const previous = selected - start;
    if (previous >= 0 && previous < count && nearest !== previous &&
        Math.abs(e.clientX - px(nearest)) + 6 > Math.abs(e.clientX - px(previous))) nearest = previous;
    selected = start + nearest;
    if (Math.abs(e.clientY - py(nearest)) <= 48) hover = { id: chosen, x: e.clientX, y: e.clientY, at: e.timeStamp };
    else hover = null;
    const direction = nearest === count - 1 && start + count < ids.length ? 1 : nearest === 0 && start > 0 ? -1 : 0;
    if (direction !== edge) {
      stopEdge(); edge = direction;
      if (edge) { edgeSince = lastFrame = performance.now(); edgeFrame = requestAnimationFrame(advance); }
    }
  }
  function finish(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    const close = flick?.armed && !readOnly && ids.length > 1 ? flick.id : null;
    const id = cancelled ? null : chosen;
    ondismiss();
    if (close) { onclose(close); return; }
    if (id && id !== active) onpick(id);
  }
  onMount(() => {
    let disposed = false;
    let instance: Editor | undefined;
    void createPreview(documentRoot).then(editor => {
      if (disposed) editor.destroy();
      else { instance = editor; renderer = editor; }
    }).catch(() => { if (!disposed) { excerpt = 'Preview unavailable. Your note is unchanged.'; loading = false; } });
    const cancel = () => ondismiss();
    const otherPointer = (e: PointerEvent) => { if (e.pointerId !== pointerId) cancel(); };
    const key = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.key === 'Escape' || e.key === 'Tab') cancel(); };
    const wheel = (e: WheelEvent) => e.preventDefault();
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('pointerdown', otherPointer);
    anchor.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', wheel, { passive: false });
    return () => {
      disposed = true; instance?.destroy();
      stopEdge(); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel); window.removeEventListener('pointerdown', otherPointer); anchor.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
      window.removeEventListener('keydown', key, true); window.removeEventListener('wheel', wheel);
    };
  });
</script>

<div class="fan-veil"></div>
<div class="fan-page" class:loading aria-hidden="true" inert>
  <div class="fan-document preview-ed" bind:this={documentRoot}></div>
</div>
{#if loading}<div class="fan-loading">{cruising ? 'Scanning notes… Move inward to read.' : 'Loading preview…'}</div>{/if}
<section class="tab-fan" aria-label="Experimental tab preview" class:cruising style:left={`${left}px`} style:width={`${width}px`}>
  <header class="fan-status">
    <div><small>QUICK BROWSE · EXPERIMENTAL</small><h2>{names[chosen] || 'Untitled'}</h2></div>
    <span>{selected + 1} / {ids.length}</span>
  </header>
  {#if ids.length > count}
    <div class="position" style:top={`${bottom - 60}px`} aria-hidden="true"><span style:left={`${selected / (ids.length - 1) * 100}%`}></span></div>
  {/if}
  <div class="track" aria-hidden="true">
    <!-- Keep physical slots stationary while the note window advances. -->
    {#each slots as id, k (k)}
      <div class="card" class:flicking={flick?.id === id} class:close-ready={flick?.id === id && flick.armed} style:translate={flick?.id === id ? `0 -${flick.lift}px` : undefined} class:chosen={!cancelled && id === chosen} style:left={`${px(k) - left}px`} style:top={`${py(k)}px`} style:--angle={`${(k - (count - 1) / 2) * 5}deg`}>
        <span class="number">{flick?.id === id && flick.armed ? '×' : start + k + 1}</span><span class="lines">{names[id] || 'Untitled'}</span>
        {#if id === active}<i></i>{/if}
      </div>
    {/each}
  </div>
  <p class="hint" role="status" style:top={`${bottom - 46}px`}>{flick ? (flick.armed ? 'Release to close · Pull back to cancel' : 'Release to cancel') : cancelled ? 'Slide onto a note · Return here to cancel' : edge ? (cruising ? 'Browsing faster · Move inward to slow down' : edge > 0 ? 'Hold to browse faster →' : '← Hold to browse faster') : (!readOnly && ids.length > 1 ? 'Release to open · Flick ↑ to close' : 'Release to open · Return to the dot to cancel')}</p>
</section>
<div class="cancel-orb" class:cancelled style:left={`${ox}px`} style:top={`${oy}px`} aria-hidden="true">{cancelled ? '×' : '•'}</div>

<style>
  .fan-veil { position: fixed; inset: 0; z-index: 80; background: var(--bg); touch-action: none; }
  .tab-fan { position: fixed; inset-block: 0; z-index: 81; pointer-events: none; color: var(--tx); font-family: var(--sans); -webkit-user-select: none; user-select: none; }
  .fan-page { position: fixed; z-index: 81; top: max(80px, calc(56px + env(safe-area-inset-top))); bottom: 170px; left: 0; right: 0; overflow: hidden; pointer-events: none; transition: opacity 160ms ease; mask-image: linear-gradient(#000 85%, transparent); -webkit-user-select: none; user-select: none; }
  .fan-page.loading { opacity: .45; }
  .fan-document { padding-top: 16px; padding-bottom: 0; min-height: 0; }
  .fan-status { position: fixed; left: max(24px, env(safe-area-inset-left)); right: max(24px, env(safe-area-inset-right)); top: max(16px, env(safe-area-inset-top)); display: flex; align-items: center; justify-content: space-between; gap: 16px; color: var(--tx-2); font: 11px var(--sans); }
  small { font-size: 9px; letter-spacing: .06em; color: var(--tx-3); }
  h2 { font: 500 14px/1.4 var(--sans); margin: 6px 0 0; color: var(--tx); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fan-status > div { min-width: 0; } .fan-status > span { flex-shrink: 0; }
  .fan-loading { position: fixed; z-index: 81; top: 130px; inset-inline: 24px; color: var(--tx-2); text-align: center; font: 13px var(--sans); }
  .card { position: absolute; width: 56px; height: 78px; box-sizing: border-box; transform: translate(-50%, -50%) rotate(var(--angle)); background: var(--bg); border: 1px solid var(--ui-2); border-radius: 10px; padding: 8px; box-shadow: 0 5px 15px #0000000a; transition: left 120ms ease-out, top 120ms ease-out, transform 120ms ease-out, border-color 120ms; animation: card-appear 100ms ease-out; }
  .cruising .card { transition-duration: 70ms; }
  .card.flicking { transition: none; }
  .card.close-ready { border: 2px solid var(--accent); box-shadow: 0 8px 24px #0002; }
  .card.chosen { border: 2px solid var(--accent); transform: translate(-50%, -60%) rotate(0deg); background: var(--bg-2); }
  .number { font: 12px var(--mono); color: var(--accent); }
  .lines { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; font-size: 8px; line-height: 1.3; margin-top: 6px; }
  i { position: absolute; right: 7px; top: 10px; width: 4px; height: 4px; background: var(--accent); border-radius: 50%; }
  .hint { position: absolute; inset-inline: 20px; margin: 0; text-align: center; font-size: 11px; color: var(--tx-2); }
  .cancel-orb { position: fixed; z-index: 82; width: 44px; height: 44px; display: grid; place-items: center; transform: translate(-50%, -50%); background: var(--bg); border: 1px solid var(--ui-2); border-radius: 50%; color: var(--tx-2); pointer-events: none; font: 22px var(--sans); }
  .cancel-orb.cancelled { border-color: var(--accent); color: var(--accent); }
  .position { position: absolute; left: 42px; right: 42px; height: 2px; background: var(--ui); border-radius: 2px; }
  .position span { position: absolute; top: -2px; width: 6px; height: 6px; transform: translateX(-50%); border-radius: 50%; background: var(--accent); transition: left 80ms linear; }
  @keyframes card-appear { from { opacity: 0; } }
  @media (min-width: 64rem) { .fan-page { left: 540px; bottom: 24px; } }
  @media (prefers-reduced-motion: reduce) { .card, .position span, .fan-page { transition: none; animation: none; } }

</style>
