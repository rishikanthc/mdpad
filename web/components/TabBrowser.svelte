<script lang="ts">
  import { onMount, tick } from 'svelte';
  let { ids, active, names, anchor, onpick, onnew, onreorder, onclose, ondismiss }: {
    ids: string[]; active: string; names: Record<string, string>; anchor?: HTMLElement;
    onclose: (id: string) => Promise<void>;
    onreorder: (ids: string[]) => Promise<void>;
    onpick: (id: string) => Promise<void>; onnew: () => Promise<void>; ondismiss: () => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let query = $state('');
  let working = $state(false);
  let picked = false;
  let order = $state<string[]>([]);
  let dragging = $state('');
  let announcement = $state('');
  let notes: HTMLDivElement;
  let pointer = -1, pointerY = 0, startX = 0, startY = 0, frame = 0, hold = 0, suppressUntil = 0;
  let beforeDrag: string[] = [];
  $effect(() => { if (!dragging && !working) order = [...ids]; });
  async function persist(id: string) {
    const focused = document.activeElement as HTMLElement | null;
    working = true;
    try {
      await onreorder([...order]);
      announcement = `${names[id] || 'Untitled'} moved to position ${order.indexOf(id) + 1} of ${order.length}`;
    } finally { working = false; }
    await tick();
    if (focused?.isConnected) focused.focus({preventScroll:true});
  }
  function move(id: string, index: number) {
    const from = order.indexOf(id);
    if (from < 0 || index < 0 || index >= order.length || from === index) return false;
    const next = [...order]; next.splice(from, 1); next.splice(index, 0, id); order = next;
    return true;
  }
  function step(id: string, delta: number) {
    if (!working && !dragging && move(id, order.indexOf(id) + delta)) void persist(id);
  }
  function dragFrame() {
    if (!dragging) return;
    const rect = notes.getBoundingClientRect();
    if (pointerY < rect.top + 36) notes.scrollTop -= Math.min(12, (rect.top + 36 - pointerY) / 3);
    else if (pointerY > rect.bottom - 36) notes.scrollTop += Math.min(12, (pointerY - rect.bottom + 36) / 3);
    const hitY = Math.max(rect.top + 8, Math.min(rect.bottom - 16, pointerY));
    const rows = [...notes.querySelectorAll<HTMLElement>('.note-row')];
    const over = rows.find(row => { const r = row.getBoundingClientRect(); return hitY >= r.top && hitY <= r.bottom; });
    if (over?.dataset.id) move(dragging, order.indexOf(over.dataset.id));
    frame = requestAnimationFrame(dragFrame);
  }
  function startHold(e: PointerEvent, id: string) {
    if (pointer !== -1) { endDrag(true); return; }
    if (working || e.button !== 0 || ids.length < 2) return;
    pointer = e.pointerId; pointerY = startY = e.clientY; startX = e.clientX;
    hold = window.setTimeout(() => {
      beforeDrag = [...order]; dragging = id;
      // Capture on the stable list, not a row that moves in the DOM.
      try { notes.setPointerCapture(pointer); }
      catch { endDrag(true); return; }
      announcement = `Moving ${names[id] || 'Untitled'}`;
      frame = requestAnimationFrame(dragFrame);
    }, 300);
  }
  function pointerMove(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    pointerY = e.clientY;
    if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) > 8) endDrag(true);
  }
  function endDrag(cancelled = false) {
    clearTimeout(hold);
    const captured = pointer; pointer = -1;
    if (notes?.hasPointerCapture(captured)) notes.releasePointerCapture(captured);
    if (!dragging) return;
    const id = dragging; dragging = ''; cancelAnimationFrame(frame);
    suppressUntil = performance.now() + 500;
    if (cancelled) order = beforeDrag;
    else if (order.some((id,i)=>id !== beforeDrag[i])) void persist(id);
  }
  function dragKey(e: KeyboardEvent, id: string) {
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault(); step(id, e.key === 'ArrowUp' ? -1 : 1);
    }
  }
  const positions = $derived(new Map(order.map((id, i) => [id, i + 1])));
  const matches = $derived(order.filter((id, i) => `${names[id] || 'Untitled'} ${i + 1}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  let anchored = $state(false);
  let left = $state(16);
  let top = $state(58);
  onMount(() => {
    const position = () => {
      anchored = matchMedia('(min-width: 64rem)').matches && !!anchor?.isConnected;
      if (!anchored || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      left = Math.max(12, Math.min(rect.left, window.innerWidth - 372));
      top = rect.bottom + 8;
    };
    const up = (e: PointerEvent) => { if (e.pointerId === pointer) endDrag(); };
    const cancel = () => endDrag(true);
    const touchMove = (e: TouchEvent) => { if (dragging && e.cancelable) e.preventDefault(); };
    const multiTouch = (e: TouchEvent) => { if(e.touches.length > 1) endDrag(true); };
    window.addEventListener('pointermove', pointerMove);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    notes.addEventListener('touchmove', touchMove, {passive:false});
    notes.addEventListener('touchstart', multiTouch, {passive:true});
    position();
    dialog.showModal();
    window.addEventListener('resize', position);
    const observer = new ResizeObserver(position);
    if (anchor) observer.observe(anchor);
    return () => {
      clearTimeout(hold); window.removeEventListener('pointermove',pointerMove); window.removeEventListener('pointerup',up);
      window.removeEventListener('pointercancel',cancel); window.removeEventListener('blur',cancel);
      notes.removeEventListener('touchmove',touchMove); notes.removeEventListener('touchstart',multiTouch);
      cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', position); dialog.close(); };
  });
  async function closeNote(id: string) {
    if (working || !!dragging) return;
    const index = matches.indexOf(id);
    working = true;
    try { await onclose(id); }
    finally { working = false; }
    await tick();
    const rows = [...notes.querySelectorAll<HTMLElement>('.note-row')];
    rows[Math.min(index, rows.length - 1)]?.querySelector<HTMLButtonElement>('.close-note:not(:disabled), .note')?.focus();
  }
  async function pick(id?: string) {
    if (working || dragging || performance.now() < suppressUntil) return;
    working = true;
    try { if (id) await onpick(id); else await onnew(); picked = true; dialog.close(); }
    finally { working = false; }
  }
</script>

<dialog bind:this={dialog} class="tab-browser" class:anchored style:--anchor-left={`${left}px`} style:--anchor-top={`${top}px`} aria-labelledby="tabs-title" oncancel={e => { if (dragging) { e.preventDefault(); endDrag(true); } }} onclose={() => { ondismiss(); if (anchored && !picked) requestAnimationFrame(() => anchor?.focus({preventScroll: true})); }} onclick={e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } }}>
  <header>
    <div><p class="eyebrow">YOUR WORKSPACE</p><h2 id="tabs-title">Notes <span>{ids.length}</span></h2></div>
    <button class="close" aria-label="Close tab browser" onclick={() => dialog.close()}><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
  </header>
  <div class="search"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg><input aria-label="Find a tab" placeholder="Find a note…" bind:value={query} disabled={!!dragging} type="search" /></div>
  <span class="sr-only" id="reorder-help">Hold and drag to reorder. Keyboard: Alt and Up or Down.</span>
  <span class="sr-only" role="status">{announcement}</span>
  <div class="notes" bind:this={notes} aria-label="Open notes">
    {#each matches as id (id)}
      <div class="note-row" data-id={id} class:dragging={dragging === id}>
      <button class="note" class:current={id === active} aria-current={id === active ? 'page' : undefined} disabled={working} aria-describedby="reorder-help" onpointerdown={e => startHold(e,id)} onkeydown={e => dragKey(e,id)} oncontextmenu={e => { if(dragging) e.preventDefault(); }} onclick={() => pick(id)}>
        <span class="meta">{String(positions.get(id)).padStart(2, '0')}</span>
        <span class="title">{names[id] || 'Untitled'}</span>
        {#if id === active}<span class="badge">Current</span>{:else}<span class="arrow" aria-hidden="true">↗</span>{/if}
      </button>
      <button class="close-note" aria-label={`Close ${names[id] || 'Untitled'}`} title="Close tab" disabled={working || !!dragging || ids.length === 1} onclick={() => closeNote(id)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
      </div>
    {:else}
      <p class="empty">No notes match “{query}”.</p>
    {/each}
  </div>
  <footer><span>Saved on this device</span><button class="create" disabled={working || !!dragging} onclick={() => pick()}><span aria-hidden="true">+</span> New note</button></footer>
</dialog>

<style>
  .note-row { user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; display: flex; align-items: center; flex: none; border-radius: 8px; }
  .note-row .note { flex: 1; min-width: 0; }
  .note-row.dragging { cursor: grabbing; box-shadow: 0 6px 16px #0002; background: var(--bg-2); outline: 1px solid var(--accent); }
  .note:disabled { opacity: 1; }
  .close-note { flex: none; display: grid; place-items: center; width: 36px; min-height: 44px; border: 0; border-radius: 8px; background: transparent; color: var(--tx-2); }
  .close-note:hover { background: var(--bg-2); color: var(--tx); }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

  .tab-browser { box-sizing: border-box; width: min(620px, calc(100vw - 32px)); max-height: min(780px, calc(var(--viewport-height, 100dvh) - 40px)); padding: 0; border: 1px solid var(--ui-2); border-radius: 24px; background: var(--bg); color: var(--tx); box-shadow: 0 24px 100px #0003; overflow: hidden; font-family: var(--sans); }
  .tab-browser[open] { display: flex; flex-direction: column; animation: arrive .22s cubic-bezier(.2,.8,.2,1); }
  .tab-browser::backdrop { background: #100f0f55; backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
  .tab-browser.anchored { position: fixed; inset: var(--anchor-top) auto auto var(--anchor-left); margin: 0; width: 360px; max-height: min(560px, calc(100dvh - var(--anchor-top) - 16px)); border-radius: 14px; box-shadow: 0 12px 40px #0002; transform-origin: top left; }
  .tab-browser.anchored::backdrop { background: transparent; backdrop-filter: none; -webkit-backdrop-filter: none; }
  .anchored header { padding: 12px 14px 8px; }
  .anchored .eyebrow { display: none; }
  .anchored h2 { font-size: 18px; }
  .anchored .close { width: 30px; height: 30px; }
  .anchored .search { margin: 0 14px 8px; padding: 0 10px; border-radius: 8px; }
  .anchored input { height: 34px; font-size: 13px; }
  .anchored .notes { padding: 2px 8px 8px; }
  .anchored .note { min-height: 38px; gap: 8px; padding: 6px 8px; border-radius: 7px; }
  .anchored .title { font-size: 13px; }
  .anchored footer { padding: 8px 14px; }
  .anchored .create { min-height: 32px; padding: 0 10px; border-radius: 7px; }
  header { display: flex; align-items: center; justify-content: space-between; padding: 20px 24px 14px; }
  .eyebrow { margin: 0 0 5px; font-size: 10px; letter-spacing: .14em; color: var(--tx-2); }
  h2 { margin: 0; font-size: 24px; font-weight: 500; letter-spacing: -.04em; } h2 span { font-size: 14px; color: var(--tx-2); margin-left: 8px; letter-spacing: 0; }
  button { font: inherit; cursor: pointer; color: inherit; } button:disabled { opacity: .5; cursor: default; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
  .close { display: grid; place-items: center; width: 44px; height: 44px; border: 0; border-radius: 50%; background: var(--bg-2); }
  .search { flex: none; display: flex; align-items: center; gap: 10px; margin: 0 24px 12px; padding: 0 14px; border: 1px solid var(--ui); border-radius: 12px; background: var(--bg-2); color: var(--tx-2); }
  input { min-width: 0; width: 100%; height: 42px; border: 0; background: transparent; color: var(--tx); font: 16px var(--sans); }
  .notes { display: flex; flex-direction: column; gap: 2px; padding: 3px 16px 12px; overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
  .note { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; align-items: center; gap: 14px; flex: none; min-height: 48px; padding: 8px 12px; text-align: left; border: 1px solid transparent; border-radius: 10px; background: transparent; transition: border-color .15s, background .15s; }
  .note:hover { background: var(--bg-2); } .note.current { border-color: color-mix(in srgb, var(--accent) 35%, var(--ui)); background: color-mix(in srgb, var(--accent) 5%, var(--bg)); }
  .meta { font: 11px var(--mono); color: var(--tx-2); }
  .badge { color: var(--accent); font: 11px var(--sans); }
  .title { min-width: 0; font-size: 15px; font-weight: 500; line-height: 1.4; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .arrow { color: var(--tx-2); font-size: 15px; }
  footer { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 24px; border-top: 1px solid var(--ui); } footer > span { font-size: 11px; color: var(--tx-2); }
  .create { display: flex; align-items: center; gap: 8px; min-height: 44px; border: 0; padding: 0 16px; border-radius: 10px; background: var(--tx-strong); color: var(--bg); font-size: 13px; } .create > span { font-size: 22px; font-weight: 300; }
  .empty { grid-column: 1 / -1; text-align: center; padding: 30px 0; font-size: 14px; color: var(--tx-2); overflow-wrap: anywhere; }
  @keyframes arrive { from { opacity: 0; transform: translateY(12px) scale(.98); } to { opacity: 1; transform: none; } }
  @media (max-width: 40rem) { .tab-browser { width: calc(100vw - 20px); border-radius: 22px; } header { padding: 18px 20px 12px; } .search { margin: 0 20px 10px; } .notes { padding: 3px 12px 10px; } .note { gap: 10px; padding: 8px 10px; } footer { padding: 10px 20px; } }
  @media (prefers-reduced-motion: reduce) { .tab-browser[open] { animation: none; } .note { transition: none; } }
</style>
