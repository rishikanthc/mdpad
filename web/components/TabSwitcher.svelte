<script lang="ts">
  // The hold-to-switch carousel: shown while the middle button (the scroll
  // wheel) is held. A drum of the tabs under a fixed lens at the pointer,
  // like a picker wheel: the rows glide through the lens as the pointer
  // moves, with a detent at each tab (they follow the pointer a little, then
  // click into place), carried by a spring, so nothing jumps. Past either
  // end the drum gives a little and comes back. App.svelte moves `pos` (in
  // tabs, fractional, from the pointer) and `index` (the tab selected) and
  // renders that tab in the editor underneath.
  import { onDestroy, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';

  let {
    ids,
    names,
    index,
    pos,
    x,
    y,
  }: {
    ids: string[];
    names: Record<string, string>;
    index: number;
    /** The pointer's position along the drum, in tabs (may run past the ends). */
    pos: number;
    x: number;
    y: number;
  } = $props();

  /** Row height; keep in step with --h below. */
  const H = 40;
  const key = (k: number) => (k === 9 ? 0 : k + 1);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** Where the drum should rest: the detent, plus a little of the pointer's
   *  travel toward the next (4f³ meets the next detent at the halfway point,
   *  so the hand-over is continuous); past the ends, a stiffening give. */
  const target = $derived.by(() => {
    const last = ids.length - 1;
    const give = (e: number) => 0.32 * (1 - Math.exp(-3.2 * e));
    if (pos < 0) return -give(-pos);
    if (pos > last) return last + give(pos - last);
    const f = Math.max(-0.5, Math.min(0.5, pos - index));
    return index + 4 * f * f * f;
  });

  // The spring that carries the drum to `target` (slightly under-damped:
  // it settles with life, not a bounce).
  let shown = $state(untrack(() => index));
  let vel = 0;
  let raf = 0;
  let then = 0;
  const K = 420;
  const C = 2 * Math.sqrt(K) * 0.86;

  function tick(t: number) {
    const dt = Math.min(0.032, (t - then) / 1000 || 0.016);
    then = t;
    const a = K * (target - shown) - C * vel;
    vel += a * dt;
    shown += vel * dt;
    if (Math.abs(target - shown) < 0.0005 && Math.abs(vel) < 0.002) {
      shown = target;
      vel = 0;
      raf = 0;
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  $effect(() => {
    const t = target;
    if (reduced) {
      shown = t;
      return;
    }
    if (!raf && Math.abs(t - shown) > 0.0005) {
      then = performance.now();
      raf = requestAnimationFrame(tick);
    }
  });
  onDestroy(() => cancelAnimationFrame(raf));

  /** A row's look at signed distance d from the lens (in rows). */
  function look(d: number) {
    const a = Math.abs(d);
    const near = Math.max(0, 1 - a); // 1 in the lens, 0 a row away
    return {
      opacity: Math.max(0, 1 - a * 0.27).toFixed(3),
      transform: `translateY(${(-shown * H).toFixed(2)}px) rotateX(${(-d * 11).toFixed(2)}deg) scale(${(1 - Math.min(a, 4) * 0.045).toFixed(4)})`,
      near: near.toFixed(3),
    };
  }
</script>

<!-- The veil: a progressive blur, three layers each blurring the one
     under it more, over a smaller area, so the note diffuses gradually
     toward the drum and melts back at the edge (one masked layer leaves a
     sharp ghost of the text where its mask thins). Each is its own layer,
     outside the switcher: inside something that fades or scales, a blur
     sees nothing behind it. -->
{#each [1, 2, 3] as n (n)}
  <div
    class="veil v{n}"
    style:--x="{x}px"
    style:--y="{y}px"
    aria-hidden="true"
    in:fade|global={{ duration: reduced ? 0 : 220, easing: cubicOut }}
    out:fade|global={{ duration: reduced ? 0 : 200, easing: cubicOut }}
  ></div>
{/each}
<div
  class="switcher"
  style:--x="{x}px"
  style:--y="{y}px"
  role="listbox"
  aria-label="Switch tab"
  in:fade|global={{ duration: reduced ? 0 : 140 }}
  out:fade|global={{ duration: reduced ? 0 : 160, easing: cubicOut }}
>
  <div class="lens" aria-hidden="true"></div>
  <ol>
    {#each ids as id, k (id)}
      {@const s = look(k - shown)}
      <li id="sw-{k}" role="option" aria-selected={k === index} style:top="{k * H}px" style:opacity={s.opacity} style:transform={s.transform} style:--near={s.near}>
        <i></i>
        <span class="name">{names[id] || 'Untitled'}</span>
        {#if k < 10}<kbd>Alt {key(k)}</kbd>{/if}
      </li>
    {/each}
  </ol>
  <span class="count" aria-hidden="true">{index + 1} / {ids.length}</span>
</div>

<style>
  .switcher {
    --h: 40px;
    position: fixed;
    z-index: 60;
    /* The lens's dot sits under the pointer; kept inside the window. */
    left: clamp(8px, calc(var(--x) - 22px), calc(100vw - 350px));
    top: clamp(calc(var(--h) / 2 + 8px), var(--y), calc(100vh - var(--h) / 2 - 8px));
    width: 300px;
    pointer-events: none;
    user-select: none;
    perspective: 900px;
    animation: rise 0.38s cubic-bezier(0.16, 1, 0.3, 1);
  }
  @keyframes rise {
    from { scale: 0.94; filter: blur(3px); }
  }
  /* Behind the drum: the note diffused — the three layers above, centred
     on where the switcher opened (clamped like it). The outermost lifts
     the note toward the page colour; the innermost is the deepest blur. */
  .veil {
    --cx: clamp(158px, calc(var(--x) + 128px), calc(100vw - 192px));
    --cy: clamp(28px, var(--y), calc(100vh - 28px));
    position: fixed;
    z-index: 59;
    left: calc(var(--cx) - var(--w) / 2);
    top: calc(var(--cy) - var(--h2) / 2);
    width: var(--w);
    height: var(--h2);
    pointer-events: none;
    mask-image: var(--fade);
    -webkit-mask-image: var(--fade);
  }
  .v1 {
    --w: 1180px;
    --h2: 980px;
    --fade: radial-gradient(closest-side, #000 30%, rgb(0 0 0 / 0.8) 50%, rgb(0 0 0 / 0.45) 68%, rgb(0 0 0 / 0.15) 84%, transparent);
    background: radial-gradient(closest-side, color-mix(in srgb, var(--bg) 72%, transparent) 30%, color-mix(in srgb, var(--bg) 35%, transparent));
    backdrop-filter: blur(6px) saturate(0.8);
  }
  .v2 {
    --w: 900px;
    --h2: 760px;
    --fade: radial-gradient(closest-side, #000 38%, rgb(0 0 0 / 0.75) 58%, rgb(0 0 0 / 0.35) 78%, transparent);
    backdrop-filter: blur(16px);
  }
  .v3 {
    --w: 640px;
    --h2: 540px;
    --fade: radial-gradient(closest-side, #000 45%, rgb(0 0 0 / 0.7) 65%, rgb(0 0 0 / 0.3) 83%, transparent);
    background: color-mix(in srgb, var(--bg) 30%, transparent);
    backdrop-filter: blur(32px) brightness(1.02);
  }
  :global(:root[data-theme='dark']) .v3 { backdrop-filter: blur(32px) brightness(0.94); }

  /* The lens: still, the rows pass through it. */
  .lens {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(var(--h) / -2);
    height: var(--h);
    border-radius: 12px;
    background: var(--bg);
    box-shadow: 0 0 0 1px var(--ui), var(--shadow);
  }
  ol {
    position: absolute;
    left: 0;
    right: 0;
    top: calc(var(--h) / -2);
    margin: 0;
    padding: 0;
    list-style: none;
    transform-style: preserve-3d;
  }
  li {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    gap: 11px;
    height: var(--h);
    padding: 0 10px 0 16px;
    font: 500 13.5px/1.2 var(--sans);
    /* Ink deepens as a row nears the lens. */
    color: color-mix(in oklab, var(--tx-strong) calc(var(--near) * 100%), var(--tx-2));
    transform-origin: 16px 50%;
    backface-visibility: hidden;
    will-change: transform, opacity;
  }
  i {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(in oklab, var(--accent) calc(var(--near) * 100%), var(--tx-3));
    scale: calc(1 + var(--near) * 0.25);
  }
  .name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  kbd {
    flex: none;
    margin-left: auto;
    opacity: calc(var(--near) * var(--near));
  }
  .count {
    position: absolute;
    left: calc(100% + 8px);
    top: 0;
    translate: 0 -50%;
    white-space: nowrap;
    font: 500 10.5px/1 var(--mono);
    color: var(--tx-3);
    font-variant-numeric: tabular-nums;
  }

  @media (prefers-reduced-motion: reduce) {
    .switcher { animation: none; }
  }
</style>
