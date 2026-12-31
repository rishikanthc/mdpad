<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { INNER_RADIUS, OUTER_RADIUS, DEAD_RADIUS, radialLayout, radialAngle, childAngle, radialHit, emptyHit, radialDisabled, type RadialAction } from '../lib/navigation/radial';

  let { groups, enabled, onopen }: { groups: RadialAction[]; enabled: boolean; onopen: () => void } = $props();
  let opened = $state(false), held = $state(false);
  let x = $state(0), y = $state(0), hit = $state(emptyHit());
  let pointerMode = false;
  let pressX = 0, pressY = 0;
  let previousFocus: HTMLElement | null = null;
  let root = $state<HTMLDivElement>();
  const parent = $derived(hit.parent < 0 ? undefined : groups[hit.parent]);
  const kids = $derived(parent?.actions ?? []);
  const active = $derived(hit.child >= 0 ? kids[hit.child] : groups[hit.root]);
  const radians = (a: number) => a * Math.PI / 180;
  const px = (r: number, a: number) => r * Math.cos(radians(a));
  const py = (r: number, a: number) => r * Math.sin(radians(a));
  const icons: Record<string, string> = {
    tabs: 'M4 3h16M4 21h16M2 8h20v8H2z',
    lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 15v2',
    unlock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0 M12 15v2',
    export: 'M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5',
    file: 'M5 2h9l5 5v15H5z M14 2v6h5 M9 13h6m-6 4h4',
    type: 'M2 19 8 5l6 14 M4 15h8 M21 11v8m0-4a3.5 4 0 1 1-7 0 3.5 4 0 1 1 7 0',
    sans: 'M5 20 12 4l7 16 M8 14h8',
    serif: 'M5 20 12 4l7 16 M8 14h8 M3 20h5m8 0h5',
    compact: 'M3 9h18M3 12h13M3 15h16',
    balanced: 'M3 6h18M3 12h13M3 18h16',
    loose: 'M3 3h18M3 12h13M3 21h16',
    writing: 'M4 15 16 3q1-1 2 0l3 3q1 1 0 2L9 20l-6 1z M14 5l5 5',
    focus: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    typewriter: 'M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4M3 12h4m10 0h4',
    markup: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
    spellcheck: 'M3 15 8 4l5 11M5 12h6m0 6 3 3 8-9',
    theme: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  };
  const arc = $derived.by(() => {
    if (!kids.length) return '';
    const base = radialAngle(hit.parent, groups.length);
    const from = childAngle(base, 0, kids.length), to = childAngle(base, kids.length - 1, kids.length);
    // Trace both edges so the glass rim continues around the rounded ends.
    const cap = 32, inner = OUTER_RADIUS - cap, outer = OUTER_RADIUS + cap;
    const point = (r: number, angle: number) => `${px(r, angle)} ${py(r, angle)}`;
    return `M ${point(outer, from)} A ${outer} ${outer} 0 0 1 ${point(outer, to)}
      a ${cap} ${cap} 0 0 1 ${point(-2 * cap, to)}
      A ${inner} ${inner} 0 0 0 ${point(inner, from)}
      a ${cap} ${cap} 0 0 1 ${point(2 * cap, from)} Z`;
  });
  function close(restore = false) {
    opened = false; held = false;
    if (restore) previousFocus?.focus({ preventScroll: true });
  }
  function begin(cx: number, cy: number, holding: boolean) {
    if (!enabled || document.querySelector('dialog[open]') || innerWidth < 480 || innerHeight < 400) return;
    previousFocus = document.activeElement as HTMLElement;
    onopen();
    const center = radialLayout(cx, cy, innerWidth, innerHeight);
    x = center.x; y = center.y; pressX = cx; pressY = cy;
    pointerMode = holding;
    hit = emptyHit(); opened = true; held = holding;
    if (!holding) { selectRoot(0); focusItem(); }
  }
  export function open() { begin(innerWidth / 2, innerHeight / 2, false); }
  async function focusItem() {
    await tick();
    const selector = hit.child >= 0 ? `[data-ring="outer"][data-slot="${hit.child}"]` : `[data-ring="inner"][data-slot="${hit.root}"]`;
    root?.querySelector<HTMLButtonElement>(selector)?.focus({ preventScroll: true });
  }
  function selectRoot(i: number) {
    hit = { root: i, parent: groups[i].actions && !radialDisabled(groups[i]) ? i : -1, child: -1 };
  }
  function back() {
    hit = { root: hit.parent, parent: -1, child: -1 };
    if (!held) focusItem();
  }
  function commit(cx = x, cy = y) {
    if (!active || radialDisabled(active)) { if (held) close(true); return; }
    if (active.actions) {
      if (held) close(true);
      else { hit = { root: hit.root, parent: hit.root, child: 0 }; focusItem(); }
      return;
    }
    const run = active.run;
    close(true); run?.(cx, cy);
  }
  function track(cx: number, cy: number) {
    // A shifted edge menu must never turn a tiny initial movement into a choice.
    if (Math.hypot(cx - pressX, cy - pressY) < DEAD_RADIUS) { hit = emptyHit(); return; }
    hit = radialHit(cx - x, cy - y, groups, hit);
  }
  function move(e: MouseEvent) {
    if (!opened) return;
    if (!held) { pointerMode = true; return; }
    if (!(e.buttons & 4)) { close(true); return; }
    track(e.clientX, e.clientY);
  }
  function down(e: MouseEvent) {
    if (opened) {
      if (!held && root?.contains(e.target as Node)) return;
      e.preventDefault(); e.stopImmediatePropagation(); close(true); return;
    }
    const target = e.target as Element;
    if (e.button !== 1 || e.altKey || e.ctrlKey || e.metaKey || !enabled || !target.closest('.scroll') || target.closest('a, input, textarea, select, button, dialog')) return;
    if (innerWidth < 480 || innerHeight < 400) return;
    e.preventDefault(); e.stopImmediatePropagation(); begin(e.clientX, e.clientY, true);
  }
  function up(e: MouseEvent) {
    if (!opened || !held || e.button !== 1) return;
    e.preventDefault(); e.stopImmediatePropagation();
    track(e.clientX, e.clientY); commit(e.clientX, e.clientY);
    if (opened) close(true);
  }
  function key(e: KeyboardEvent) {
    if (!opened) {
      if (enabled && e.altKey && e.code === 'Slash') { e.preventDefault(); e.stopImmediatePropagation(); open(); }
      return;
    }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape' || e.key === 'Tab') { close(true); return; }
    if (held) return;
    pointerMode = false;
    if (e.key === 'Backspace') { if (hit.parent >= 0) back(); return; }
    if (e.key.startsWith('Arrow')) {
      const direction = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      if (hit.child >= 0) hit.child = (hit.child + direction + kids.length) % kids.length;
      else selectRoot((hit.root + direction + groups.length) % groups.length);
      focusItem();
    } else if (e.key === 'Enter' || e.key === ' ') commit();
  }
  onMount(() => {
    const cancel = () => close();
    const visibility = () => { if (document.hidden) cancel(); };
    const wheel = (e: WheelEvent) => { if (opened) { e.preventDefault(); e.stopImmediatePropagation(); } };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('wheel', wheel, { capture: true, passive: false });
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      close();
      window.removeEventListener('mousedown', down, true); window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true); window.removeEventListener('keydown', key, true);
      window.removeEventListener('wheel', wheel, true); window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel); document.removeEventListener('visibilitychange', visibility);
    };
  });
</script>

{#snippet option(item: RadialAction, i: number, outer: boolean)}
  {@const angle = outer ? childAngle(radialAngle(hit.parent, groups.length), i, kids.length) : radialAngle(i, groups.length)}
  {@const radius = outer ? OUTER_RADIUS : INNER_RADIUS}
  {@const selected = outer ? hit.child === i : hit.root === i}
  <button class="radial-item" class:outer class:active={selected} class:unavailable={radialDisabled(item)} class:checked={item.checked}
    data-ring={outer ? 'outer' : 'inner'} data-slot={i} data-action={item.id}
    role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked}
    aria-disabled={radialDisabled(item)} aria-haspopup={item.actions ? 'menu' : undefined} aria-expanded={item.actions ? hit.parent === i : undefined}
    tabindex={!held && selected && (outer || hit.child < 0) ? 0 : -1}
    style:--dx="{px(radius, angle)}px" style:--dy="{py(radius, angle)}px"
    onmouseenter={() => { if (!held && pointerMode) { if (outer) hit.child = i; else selectRoot(i); } }}
    onclick={() => { if (!held) { if (outer) hit.child = i; else selectRoot(i); commit(); } }}>
    <svg class="symbol" viewBox="0 0 24 24" aria-hidden="true">
      <path d={icons[item.icon]} />
      {#if item.icon === 'theme'}<path fill="currentColor" d="M12 3a9 9 0 0 1 0 18Z" />{/if}
    </svg>
    <span>{item.label}</span>
    {#if item.actions}
      <svg class="pip" viewBox="0 0 12 6" style:transform="translate({px(30,angle)}px,{py(30,angle)}px) rotate({angle+90}deg)" aria-hidden="true"><path d="M2 5 6 2l4 3"/></svg>
    {/if}
  </button>
{/snippet}
{#if opened}
  <div class="radial-layer" class:held>
    <div class="radial-menu" bind:this={root} style:left="{x}px" style:top="{y}px" role="menu" aria-label="Quick actions">
      <div class="glass"></div>
      <svg class="guides" viewBox="-200 -200 400 400" aria-hidden="true">
        <clipPath id="radial-shape">
          <circle cx="200" cy="200" r="118"/>
          {#if kids.length}<path transform="translate(200 200)" d={arc}/>{/if}
        </clipPath>
        {#if hit.root >= 0}
          {@const angle = radialAngle(hit.root, groups.length)}
          <path class="mark" d="M-16 -112 A113 113 0 0 1 16 -112" transform="rotate({angle+90})"/>
          {#if hit.child >= 0}
            {@const child = childAngle(angle, hit.child, kids.length)}
            <path class="mark" d="M-14 -187 A188 188 0 0 1 14 -187" transform="rotate({child+90})"/>
          {/if}
        {/if}
        <circle r={DEAD_RADIUS} fill="none" stroke="#ffffff29"/>
      </svg>
      <button class="hub" tabindex="-1" aria-label={hit.parent < 0 ? 'Cancel quick actions' : 'Back to main ring'} onclick={() => hit.parent < 0 ? close(true) : back()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={hit.parent < 0 ? 'M7 7l10 10M17 7 7 17' : 'M14 6l-6 6 6 6'}/></svg>
      </button>
      {#each groups as item, i}{@render option(item, i, false)}{/each}
      {#if parent}
        <div class="child-menu" role="menu" aria-label={parent.label}>
          {#each kids as item, i}{@render option(item, i, true)}{/each}
        </div>
      {/if}
    </div>
    <div class="radial-caption" class:above={y > innerHeight - 255} role="status" aria-live="polite">
      {active && radialDisabled(active) ? 'Currently unavailable' : held ? active?.actions ? 'Slide out to choose · Pull in to go back' : 'Release to choose · Center to cancel' : 'Arrows to explore · Enter to choose · Backspace to return · Esc to close'}
    </div>
  </div>
{/if}
<style>
  .radial-layer { --highlight: #ffc393; position: fixed; inset: 0; z-index: 90; pointer-events: none; font-family: var(--sans); color: white; }
  .radial-menu, .child-menu { position: absolute; width: 1px; height: 1px; }
  .guides, .glass { position: absolute; width: 400px; height: 400px; left: -200px; top: -200px; }
  .glass {
    clip-path: url(#radial-shape);
    background: rgb(12 12 14 / 61%);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
  }
  .mark { fill: none; stroke: var(--highlight); stroke-width: 2; stroke-linecap: round; }
  button { position: absolute; padding: 0; border: none; background: transparent; color: #ffffffed; pointer-events: auto; cursor: pointer; }
  button svg { width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; stroke-linecap: round; }
  .hub { left: -24px; top: -24px; width: 48px; height: 48px; display: grid; place-items: center; color: #ffffffa8; border-radius: 50%; }
  .radial-item {
    left: -30px; top: -24px; width: 60px; height: 48px;
    display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 4px;
    font: 500 11px/13px var(--sans); white-space: nowrap;
    translate: var(--dx) var(--dy);
  }
  .outer { font-size: 10px; }
  .outer .symbol { width: 18px; height: 18px; }
  .pip { position: absolute; width: 11px; height: 6px; color: #ffffff80; }
  .active .symbol, .active .pip { color: var(--highlight); }
  .active { font-weight: 650; }
  .checked::after { content: '✓'; position: absolute; right: 2px; top: 0; color: var(--highlight); font-size: 11px; }
  .unavailable { opacity: .45; }
  .held button { pointer-events: none; }
  .radial-caption {
    position: absolute; bottom: 20px; left: 50%; translate: -50% 0; padding: 8px 15px; border-radius: 24px;
    background: rgb(12 12 14 / 61%); backdrop-filter: blur(12px); text-align: center; font-size: 12px; white-space: nowrap;
  }
  .above { top: 20px; bottom: auto; }
  @media (max-height: 510px) { .radial-caption { display: none; } }
  @media (prefers-reduced-motion: no-preference) {
    .symbol, .pip { transition: color 85ms ease-out, scale 110ms ease-out; }
    .active .symbol { scale: 1.08; }
    .outer .symbol, .outer span { animation: settle 105ms ease-out; }
  }
  @keyframes settle { from { opacity: .65; transform: translate(calc(var(--dx) * -.025), calc(var(--dy) * -.025)); } }
</style>
