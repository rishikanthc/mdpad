<script lang="ts">
  import { version } from '../package.json';
  const buildVersion = document.querySelector<HTMLMetaElement>('meta[name="mdpad-version"]')?.content;
  import { onMount, untrack } from 'svelte';
  import { loadZmd, OPT_ALL, type Heading, type Zmd } from './lib/zmd';
  import { Editor } from './lib/editor/editor';
  import { History } from './lib/editor/history';
  import { loadAssets, loadFace, type Mode } from './lib/assets';
  import * as store from './lib/store';
  import { canShareFile, downloadFile } from './lib/file-delivery';
  import Contents from './components/Contents.svelte';
  import ContentsScrubber from './components/ContentsScrubber.svelte';
  import { TouchTabs } from './lib/navigation/touch-tabs';
  import { LiveInsertion } from './lib/dictation/live';
  import Dictation from './components/Dictation.svelte';
  import PwaStatus from './components/PwaStatus.svelte';
  import TabBrowser from './components/TabBrowser.svelte';
  import TabFan from './components/TabFan.svelte';
  import { holdTabs } from './lib/navigation/hold-tabs';
  import TableScrollbar from './components/TableScrollbar.svelte';
  import TabDots from './components/TabDots.svelte';
  import TabSwitcher from './components/TabSwitcher.svelte';
  import RadialMenu from './components/RadialMenu.svelte';
  import type { RadialAction } from './lib/navigation/radial';
  import welcome from './welcome.md?raw';
  import { ReadingZoom } from './lib/reading-zoom';

  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const M = isMac ? '⌘' : 'Ctrl';
  const MODES: [Mode, string, string][] = [
    ['serif', 'Serif', "'Andada Pro', Georgia, serif"],
    ['sans', 'Sans', "'Inclusive Sans', sans-serif"],
  ];
  /** Spacing levels, drawn as three bars at their line spacing. */
  const DENSITIES: [store.Density, string, number][] = [
    ['compact', 'Compact', 3],
    ['balanced', 'Balanced', 4],
    ['loose', 'Loose', 5.5],
  ];

  let settings = $state(store.loadSettings());
  let outline = $state<Heading[]>([]);
  let browsingTabs = $state(false);
  let fanWasm: ArrayBuffer;
  async function createFanPreview(root: HTMLDivElement) {
    const parser = await loadZmd(fanWasm);
    parser.init(OPT_ALL);
    const preview = new Editor(root, parser, { scroller: root.parentElement!, image: imageSource });
    preview.readOnly = true;
    root.classList.replace('ed', 'preview-ed');
    return preview;
  }
  let fan = $state<{ anchor: HTMLElement; pointerId: number } | null>(null);
  function holdBrowse(anchor: HTMLElement, pointerId: number) {
    if (!ready || closingFlick || switching || previewing || dictating || browsingTabs) return;
    pop = ''; drawer = false; typing = false;
    fan = { anchor, pointerId };
  }
  let tabsAnchor = $state<HTMLElement>();
  function browseTabs() {
    tabsAnchor = document.querySelector<HTMLElement>('.tabs .browse') ?? undefined;
    pop = ''; drawer = false; browsingTabs = true;
  }
  async function reorderTabs(ids: string[]) {
    if (ids.length !== tabs.ids.length || new Set(ids).size !== ids.length || ids.some(id => !tabs.ids.includes(id))) return;
    tabs.ids = [...ids];
    await saveTabs();
  }
  let pop = $state<'' | 'copy' | 'more' | 'image'>('');
  let toolbarWidth = $state(0);
  let toastMsg = $state('');
  let closedNote = $state<{ id: string; index: number; title: string; note: store.Saved } | null>(null);
  let closeUndoTimer = 0;
  let closingFlick = false;
  let exportStatus = $state('');
  let exportError = $state('');
  let exportFile = $state<File>();
  let sharing = $state(false);
  let exportController: AbortController | undefined;
  let error = $state('');
  let progress = $state(0);
  let ready = $state(false);
  let updateState = $state({ message: '', ready: false });
  let applyUpdate = $state<() => void>(() => {});
  async function prepareReload() {
    if (!ready || busy || switching || touchTabs?.busy || previewing || fan || dictating || !dictation?.canReload() || exportStatus || sharing || exportFile || pop === 'image' || keepingImages) return false;
    const id = tabs.active;
    const text = ed.value;
    // Flush actual edits, including an autosave already in flight. Do not write
    // an unchanged snapshot over newer data from another open window.
    await save();
    await store.flushWrites();
    if (tabsSaveFailed) await saveTabs();
    if (dirty || tabsSaveFailed) throw new Error('Notes have not been saved');
    return id === tabs.active && text === ed.value && !switching && !dictating && !exportStatus && !sharing;
  }
  /** Downloading something: the progress bar shows. */
  let busy = $state(true);
  /** Focus mode: the chrome fades while typing, until the mouse moves. */
  let typing = $state(false);
  let touchEditing = $state(false);
  let stats = $state({ words: 0, chars: 0 });
  /** Too narrow for the contents rail beside the column (papra's 64rem). */
  const NARROW = '(max-width: 63.99rem)';
  let narrow = $state(window.matchMedia(NARROW).matches);

  let surface = $state() as HTMLDivElement;
  let scroller = $state() as HTMLElement;
  let help: HTMLDialogElement;
  let z: Zmd;
  let ed: Editor;
  let readingZoom: ReadingZoom | undefined;
  let readingPercent = $state(100);
  function toggleReadOnly() {
    if (!ready) return;
    dictation?.endSession();
    settings.readOnly = !settings.readOnly;
    ed.readOnly = settings.readOnly;
    surface.classList.toggle('raw', settings.raw && !settings.readOnly);
    readingZoom?.enable(settings.readOnly);
    if (settings.readOnly) scroller.focus({preventScroll:true});
    typing = false; pop = '';
  }
  let touchTabs: TouchTabs | undefined;
  $effect(() => {
    void ready; void narrow; void tabs.active; void tabs.ids.join(','); void settings.raw;
    untrack(() => { void touchTabs?.refresh(); });
  });
  let dictation = $state<Dictation>();
  let dictating = $state(false);
  let liveDictation: { id: string; insertion: LiveInsertion } | undefined;
  function captureDictation() {
    if (!ready || settings.readOnly || switching || previewing) return false;
    liveDictation = { id: tabs.active, insertion: new LiveInsertion(ed) };
    if (matchMedia('(pointer: coarse)').matches) {
      surface.blur();
      const selection = document.getSelection();
      if (selection && surface.contains(selection.anchorNode)) selection.removeAllRanges();
    }
    return true;
  }
  function insertDictation(text: string) {
    if (!ready || switching || previewing || !ed.acceptingDictation) return false;
    if (!liveDictation || liveDictation.id !== tabs.active) return false;
    liveDictation.insertion.update(text);
    return true;
  }
  function openDictation() {
    if (settings.readOnly) return;
    if (!ready || switching || previewing) return;
    pop = ''; typing = false;
    void dictation?.toggle();
  }
  let dirty = false;
  let name = '';
  let tabs = $state<store.Tabs>(store.firstTab());
  /** Each inactive tab's undo history, kept while the page is open. */
  const histories = new Map<string, History>();

  $effect(() => {
    store.saveSettings(settings);
  });
  $effect(() => {
    document.documentElement.style.setProperty('--text-scale', String(settings.textScale / 100));
  });
  $effect(() => {
    const t = settings.theme;
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach(meta => {
      const dark = t ? t === 'dark' : meta.media.includes('dark');
      meta.content = dark ? '#100f0f' : '#fffcf0';
    });
    const icon = document.getElementById('app-icon') as HTMLLinkElement | null;
    if (icon) icon.href = t === 'dark' ? './icon-dark.svg' : t === 'light' ? './icon-light.svg' : './icon.svg';
  });

  // ------------------------------------------------------------ the note

  let saveTimer = 0;
  let infoTimer = 0;
  // Off the typing path: after a pause, then when the browser is idle.
  const idle = (f: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(() => f(), { timeout: 1000 }) : setTimeout(f, 0));

  function onChange() {
    dirty = true;
    if (settings.focus && !typing) typing = true;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => idle(save), 500);
    clearTimeout(infoTimer);
    infoTimer = window.setTimeout(() => idle(refreshInfo), 200);
  }

  function refreshInfo() {
    const s = z.stats();
    stats = { words: s.words, chars: s.chars };
    outline = z.outline();
  }

  async function save() {
    clearTimeout(saveTimer);
    if (!dirty || previewing) return;
    dirty = false;
    const id = tabs.active;
    const text = ed.value;
    try {
      await store.save(id, { text, sel: ed.selection[1], updated: Date.now(), scroll: ed.scrollTop });
      const n = store.title(text);
      if ((tabs.names[id] ?? '') !== n) {
        tabs.names[id] = n;
        saveTabs();
      }
    } catch (e) {
      dirty = true;
      toast('Could not save: ' + (e as Error).message);
    }
  }

  // ------------------------------------------------------------ tabs

  let tabsSaveFailed = false;
  function saveTabs() {
    return store.saveTabs(tabs).then(() => { tabsSaveFailed = false; }).catch((e) => {
      tabsSaveFailed = true;
      toast('Could not save tabs: ' + (e as Error).message);
    });
  }

  let switching = $state(false);
  /** A switch asked for while another was under way: done right after it. */
  let queued: string | null = null;
  let queueDone: Promise<void> | null = null;
  let queueResolve: (() => void) | null = null;
  async function switchTo(id: string): Promise<void> {
    if (switching && !sw) {
      // Fast swipes or keys: the last one asked for wins, none is lost.
      queued = id;
      queueDone ??= new Promise((r) => (queueResolve = r));
      return queueDone;
    }
    if (switching || id === tabs.active || !tabs.ids.includes(id)) return;
    dictation?.endSession();
    liveDictation = undefined;
    const hadFocus = document.activeElement === surface;
    switching = true;
    try {
      dirty = true; // keep the caret and scroll position of the tab being left
      await save();
      if (dirty) return; // A failed save must never discard the open note.
      let saved: store.Saved | null;
      try { saved = await store.load(id); }
      catch { toast('Could not open this note. Please try again.'); return; }
      histories.set(tabs.active, ed.swapHistory(new History()));
      tabs.active = id;
      saveTabs();
      ed.load(saved?.text ?? '', saved?.sel ?? 0);
      ed.swapHistory(histories.get(id) ?? new History());
      histories.delete(id);
      refreshInfo();
      if (hadFocus || !matchMedia('(pointer: coarse)').matches) ed.focus(false);
      const top = saved?.scroll ?? 0;
      ed.scrollTop = top;
      requestAnimationFrame(() => (ed.scrollTop = top));
    } finally {
      switching = false;
      const next = queued;
      if (next) {
        const done = queueResolve;
        queued = null;
        queueDone = queueResolve = null;
        try { await switchTo(next); } finally { done?.(); }
      }
    }
  }

  // ------------------------------------------------------------ hold to switch

  // Hold Alt + the middle button (the scroll wheel): the carousel opens at the
  // pointer. Moving the pointer up or down (or turning the wheel) steps
  // through the tabs, and the editor shows each one as it's reached, live.
  // Releasing makes the selected tab the active one; Escape, or the window
  // losing focus, goes back to where it started. While a preview shows,
  // nothing saves (save() returns early): the editor holds another tab's text.

  /** Pointer travel per tab, px. */
  const STEP = 32;
  /** `pos`: the pointer along the drum, in tabs (fractional, a little past
   *  the ends for the give there); `index`: the tab nearest it. */
  let sw = $state<{ x: number; y: number; index: number; pos: number; pinned: boolean } | null>(null);
  let previewing = false;
  let swOpening: Promise<void> | null = null;
  let swFrom = '';
  let swShown = '';
  let swHist: History | null = null;
  let swY = 0;
  let swRaf = 0;
  const swNotes = new Map<string, store.Saved | null>();

  function swStart(e: MouseEvent) {
    if (e.button !== 1 || !e.altKey || !ready || switching || sw || fan || tabs.ids.length < 2) return;
    if ((e.target as Element).closest?.('.tabs, .tools, .pop, dialog, .contents')) return;
    e.preventDefault(); // no autoscroll
    openSwitcher(e.clientX, e.clientY, false);
  }

  function openSwitcher(x: number, y: number, pinned = true) {
    const i = tabs.ids.indexOf(tabs.active);
    sw = { x, y, index: i, pos: i, pinned };
    swY = y;
    dictation?.endSession();
    liveDictation = undefined;
    switching = true;
    document.documentElement.classList.add('switching');
    swOpening = (async () => {
      dirty = true; // keep this tab's caret and scroll
      await save();
      swFrom = swShown = tabs.active;
      swNotes.clear();
      swNotes.set(swFrom, { text: ed.value, sel: ed.selection[1], updated: 0, scroll: ed.scrollTop });
      await Promise.all(tabs.ids.filter((id) => id !== swFrom).map(async (id) => swNotes.set(id, await store.load(id).catch(() => null))));
      previewing = true;
      swHist = ed.swapHistory(new History());
      swPreview();
    })();
  }

  /** Show the selected tab in the editor (once a frame at most). */
  function swPreview() {
    if (swRaf) return;
    swRaf = requestAnimationFrame(() => {
      swRaf = 0;
      if (!sw || !previewing) return;
      const id = tabs.ids[sw.index];
      if (id !== swShown) show(id);
    });
  }

  let fadeAnim: Animation | null = null;
  function show(id: string) {
    const n = swNotes.get(id);
    // While previewing, the next note comes in with a short crossfade and
    // slide in the direction of travel, rather than a cut.
    if (previewing && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const d = Math.sign(tabs.ids.indexOf(id) - tabs.ids.indexOf(swShown)) || 1;
      fadeAnim?.cancel();
      fadeAnim = scroller.animate([{ opacity: 0.35, translate: `0 ${d * 14}px` }, { opacity: 1, translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    }
    ed.load(n?.text ?? '', n?.sel ?? 0);
    const top = n?.scroll ?? 0;
    ed.scrollTop = top;
    requestAnimationFrame(() => (ed.scrollTop = top)); // after a long note's first slice
    swShown = id;
    refreshInfo();
  }

  function swMove(dy: number) {
    if (!sw) return;
    const last = tabs.ids.length - 1;
    // Past either end, only a little travel banks (the drum gives, then
    // turning back responds at once).
    sw.pos = Math.max(-0.6, Math.min(last + 0.6, sw.pos + dy / STEP));
    const i = Math.max(0, Math.min(last, Math.round(sw.pos)));
    if (i !== sw.index) {
      sw.index = i;
      swPreview();
    }
  }

  async function swEnd(cancel = false) {
    if (!sw) return;
    const pick = sw.index;
    sw = null;
    document.documentElement.classList.remove('switching');
    await swOpening;
    cancelAnimationFrame(swRaf);
    swRaf = 0;
    const id = cancel ? swFrom : tabs.ids[pick];
    if (id !== swShown) show(id);
    if (id !== swFrom) {
      histories.set(swFrom, swHist!);
      ed.swapHistory(histories.get(id) ?? new History());
      histories.delete(id);
      tabs.active = id;
      saveTabs();
    } else ed.swapHistory(swHist!);
    swHist = null;
    previewing = false;
    switching = false;
    swNotes.clear();
    const top = ed.scrollTop;
    ed.focus(false);
    ed.scrollTop = top;
  }

  function onMouseDown(e: MouseEvent) {
    const t = e.target as Element;
    // The middle button belongs to quick actions (Alt: tab switcher), never the
    // browser's autoscroll or paste, which take the caret away.
    if (e.button === 1 && !t.closest?.('a[href], input, textarea')) e.preventDefault();
    // Clicking the chrome (buttons, menus, dots, the rail, the count) leaves
    // the caret in the note; inputs still take focus.
    if (e.button === 0 && ready && t.closest?.('.tools, .pop, .tabs, .contents:not(.narrow), .count, .scrim, .export-notice, .dictation') && !t.closest('input, textarea, select')) e.preventDefault();
    swStart(e);
  }

  /** Focus fell to the page (a menu closed under it, a button went away):
   *  give it back to the note, where it was, without scrolling. */
  function onFocusOut(e: FocusEvent) {
    // Not when the note itself lets go (a deliberate blur, the window).
    if (e.relatedTarget || !ready || e.target === surface || window.matchMedia('(pointer: coarse)').matches) return;
    requestAnimationFrame(() => {
      if (!document.hasFocus() || help?.open || sw) return;
      const a = document.activeElement;
      if (!a || a === document.body || a === document.documentElement) ed.focus(false);
    });
  }
  function onMouseUp(e: MouseEvent) {
    if (e.button === 1 && sw && !sw.pinned) {
      e.preventDefault(); // no middle-click paste
      swEnd();
    }
  }
  function onSwitcherKey(e: KeyboardEvent) {
    if (!sw) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') swEnd(true);
    else if (e.key === 'Enter') swEnd();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') swMove(e.key === 'ArrowUp' ? -STEP : STEP);
  }
  function onSwitcherWheel(e: WheelEvent) {
    if (!sw) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.deltaY) return;
    // A notch: exactly one detent along.
    const last = tabs.ids.length - 1;
    const i = Math.max(0, Math.min(last, sw.index + (e.deltaY > 0 ? 1 : -1)));
    sw.pos = i;
    if (i !== sw.index) {
      sw.index = i;
      swPreview();
    }
  }

  /** The tab being switched to (one queued behind a switch under way), else the active one. */
  const targetIndex = () => tabs.ids.indexOf(queued && tabs.ids.includes(queued) ? queued : tabs.active);

  /** Move `d` tabs along from where switching is headed (no wrapping); resolves once there. */
  function seek(d: number): Promise<void> | false {
    const i = targetIndex() + d;
    if (!ready || i < 0 || i >= tabs.ids.length) return false;
    return switchTo(tabs.ids[i]);
  }

  // Two-finger horizontal swipes. A trackpad sends them as wheel events
  // (deltaX). Each gesture locks to an axis over its first few pixels:
  // a sideways one moves the note with the fingers (a short rubber band) and
  // past SWIPE switches tab once, sliding the next note in; a vertical one is
  // a scroll and never switches, however much it drifts. A gesture ends at a
  // pause in the events, or when, during the momentum after a switch, the
  // motion picks up again (a new swipe). Over anything that scrolls
  // sideways itself (a wide table) the swipe scrolls it instead. Fingers
  // moving left (deltaX > 0) go to the next tab, as pages turn.
  const SWIPE = 64;
  const GAP = 80;
  interface Gesture { x: number; y: number; axis: '' | 'x' | 'y'; done: boolean; last: number; mag: number }
  let g: Gesture | null = null;
  let swipeTimer = 0;
  let slideAnim: Animation | null = null;

  function scrollsSideways(t: EventTarget | null, dx: number): boolean {
    for (let el = t instanceof Element ? t : null; el && el !== document.body; el = el.parentElement) {
      if (el === scroller) break;
      if (el.scrollWidth <= el.clientWidth + 1) continue;
      const ox = getComputedStyle(el).overflowX;
      if (ox !== 'auto' && ox !== 'scroll') continue;
      const room = dx > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft;
      if (room > 1) return true;
    }
    return false;
  }

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** The rubber band: follows the fingers, ever more stiffly, up to 56px. */
  const band = (x: number) => -Math.sign(x) * 56 * (1 - Math.exp(-Math.abs(x) / 150));

  function follow(x: number) {
    if (reduced() || slideAnim) return;
    scroller.style.translate = `${band(x).toFixed(2)}px 0`;
  }

  function settle() {
    const from = scroller.style.translate;
    if (!from || from === '0px 0px' || slideAnim) return;
    scroller.style.translate = '';
    scroller.animate([{ translate: from }, { translate: '0 0' }], { duration: 420, easing: 'cubic-bezier(0.22, 1.2, 0.36, 1)' });
  }

  /** Switch d tabs along with the note sliding out and the next sliding in. */
  async function slideTo(d: number) {
    const target = targetIndex() + d;
    if (target < 0 || target >= tabs.ids.length) return settle();
    if (reduced()) return void seek(d);
    const from = scroller.style.translate || '0 0';
    scroller.style.translate = '';
    slideAnim?.cancel();
    const out = scroller.animate([{ translate: from, opacity: 1 }, { translate: `${-d * 90}px 0`, opacity: 0 }], { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });
    slideAnim = out;
    const moved = seek(d);
    await Promise.all([out.finished.catch(() => {}), moved]);
    if (slideAnim !== out) return;
    const back = scroller.animate([{ translate: `${d * 90}px 0`, opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    out.cancel();
    slideAnim = back;
    await back.finished.catch(() => {});
    if (slideAnim === back) slideAnim = null;
  }

  function onWheel(e: WheelEvent) {
    if (settings.readOnly || fan) return;
    if (sw || touchTabs?.busy || e.ctrlKey || !ready) return;
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
    const dx = e.deltaX * k;
    const dy = e.deltaY * k;
    const mag = Math.hypot(dx, dy);
    const now = e.timeStamp;
    const fresh =
      !g ||
      now - g.last > GAP ||
      // Momentum dying down, then motion again: a new gesture.
      ((g.done || g.axis === 'y') && g.mag < 6 && mag > Math.max(8, g.mag * 2.5)) ||
      (g.axis === 'y' && g.mag < 10 && Math.abs(dx) > 3 * Math.abs(dy) && Math.abs(dx) > 4);
    if (fresh) {
      if (g && !g.done) settle();
      g = { x: 0, y: 0, axis: '', done: false, last: now, mag };
    }
    const G = g!;
    G.last = now;
    G.mag = mag;
    clearTimeout(swipeTimer);
    swipeTimer = window.setTimeout(() => {
      if (g && !g.done) settle();
      g = null;
    }, GAP + 20);
    if (G.done || G.axis === 'y') return;
    G.x += dx;
    G.y += dy;
    if (!G.axis) {
      if (Math.hypot(G.x, G.y) < 10) return;
      G.axis = Math.abs(G.x) > 1.2 * Math.abs(G.y) && !scrollsSideways(e.target, G.x) ? 'x' : 'y';
      if (G.axis === 'y') return;
    }
    follow(G.x);
    if (Math.abs(G.x) < SWIPE) return;
    G.done = true;
    slideTo(G.x > 0 ? 1 : -1);
  }

  // On a touch screen: two fingers down, moved mostly sideways.
  let touch: { x: number; y: number; distance: number } | null = null;
  const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  function onTouchStart(e: TouchEvent) {
    typing = false;
    touch = !settings.readOnly && !narrow && e.touches.length === 2 && (e.target as Element).closest('.scroll')
      ? { ...mid(e.touches), distance: Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY) }
      : null;
  }
  function onTouchMove(e: TouchEvent) {
    if (!touch || e.touches.length !== 2) return;
    const distance = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    if (Math.abs(distance - touch.distance) > 15) { touch = null; return; }
    const m = mid(e.touches);
    const dx = m.x - touch.x;
    if (Math.abs(dx) > 80 && Math.abs(dx) > 2 * Math.abs(m.y - touch.y)) {
      slideTo(dx < 0 ? 1 : -1);
      touch = null;
    }
  }

  async function newTab() {
    pop = '';
    if (!ready || closingFlick || switching || previewing) return;
    const id = store.newTabId();
    tabs.ids.splice(tabs.ids.indexOf(tabs.active) + 1, 0, id);
    tabs.names[id] = '';
    await switchTo(id);
    if (tabs.active !== id) {
      tabs.ids = tabs.ids.filter(tab => tab !== id);
      delete tabs.names[id];
      await saveTabs();
    }
  }

  async function closeTab(id = tabs.active) {
    if (settings.readOnly) return;
    pop = '';
    if (!ready || closingFlick || switching || previewing || !tabs.ids.includes(id)) return;
    if (tabs.ids.length === 1) return toast("The last tab can't be closed");
    const title = (id === tabs.active ? store.title(ed.value) : tabs.names[id]) || 'Untitled';
    if (!confirm(`Close “${title}”?\n\nThis deletes the note from this browser and cannot be undone.`)) return;
    const i = tabs.ids.indexOf(id);
    if (id === tabs.active) await switchTo(tabs.ids[i + 1] ?? tabs.ids[i - 1]);
    if (id === tabs.active) return; // the switch didn't happen (another was under way)
    tabs.ids.splice(tabs.ids.indexOf(id), 1);
    delete tabs.names[id];
    histories.delete(id);
    saveTabs();
    await store.remove(id).catch(() => {});
    toast('Tab closed');
  }

  async function flickCloseTab(id: string) {
    if (settings.readOnly || closingFlick || switching || previewing || tabs.ids.length < 2 || !tabs.ids.includes(id)) return;
    closingFlick = true;
    try {
      const index = tabs.ids.indexOf(id);
      const note = id === tabs.active
        ? { text: ed.value, sel: ed.selection[1], scroll: ed.scrollTop, updated: Date.now() }
        : await store.load(id) ?? { text: '', sel: 0, updated: Date.now() };
      const title = store.title(note.text) || 'Untitled';
      if (id === tabs.active) await switchTo(tabs.ids[index + 1] ?? tabs.ids[index - 1]);
      if (id === tabs.active) return;
      await store.flushWrites();
      const next = { ...tabs, ids: tabs.ids.filter(value => value !== id), names: { ...tabs.names } };
      delete next.names[id];
      await store.closeWithTabs(next, id);
      tabs = next;
      clearTimeout(closeUndoTimer);
      if (closedNote) histories.delete(closedNote.id);
      closedNote = { id, index, title, note };
      closeUndoTimer = window.setTimeout(() => { histories.delete(id); closedNote = null; }, 4000);
    } catch { toast('Could not close this tab. Your note is still saved.'); }
    finally { closingFlick = false; }
  }
  async function undoFlickClose() {
    if (!closedNote || closingFlick || switching || settings.readOnly) return;
    closingFlick = true;
    const closed = closedNote;
    clearTimeout(closeUndoTimer);
    try {
      const next = { ...tabs, ids: [...tabs.ids], names: { ...tabs.names, [closed.id]: closed.title } };
      next.ids.splice(Math.min(closed.index, next.ids.length), 0, closed.id);
      await store.restoreWithTabs(next, closed.id, closed.note);
      tabs = next; closedNote = null;
      await switchTo(closed.id);
    } catch { toast('Could not restore the tab. Try Undo again.'); }
    finally { closingFlick = false; }
  }

  function clear() {
    if (settings.readOnly) return;
    pop = '';
    if (!ed.value) return;
    ed.apply(0, ed.value.length, '', [0, 0]);
    ed.focus();
    toast(`Cleared · ${M} Z to undo`);
  }

  async function exportDocument(format: 'pdf' | 'epub' | 'latex' | 'docx') {
    if (exportStatus || sharing) return;
    exportFile = undefined;
    pop = '';
    const text = ed.value;
    const { mode, density } = settings;
    exportError = '';
    exportStatus = `Preparing ${format === 'latex' ? 'LaTeX' : format.toUpperCase()}…`;
    exportController = new AbortController();
    try {
      const { exportNote } = await import('./lib/export');
      offerExport(await exportNote(format, text, mode, density, msg => exportStatus = msg, exportController.signal));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') exportError = (e as Error).message;
    } finally { exportStatus = ''; exportController = undefined; }
  }

  function offerExport(file: File) {
    exportError = '';
    if (canShareFile(file)) exportFile = file;
    else { downloadFile(file); toast('Download started'); }
  }

  // Keep file generation separate from delivery. Native sharing must start
  // directly in a fresh click, even when preparing the export took minutes.
  async function shareExport() {
    if (!exportFile || sharing) return;
    sharing = true;
    exportError = '';
    try {
      await navigator.share({ files: [exportFile] });
      exportFile = undefined;
      toast('File handed to share sheet');
    } catch (e) {
      // Cancelling the sheet keeps the prepared file available for another try.
      if ((e as Error).name !== 'AbortError') exportError = 'Could not share this file. Try again or choose Download.';
    } finally { sharing = false; }
  }

  function downloadExport() {
    if (!exportFile || sharing) return;
    downloadFile(exportFile);
    exportFile = undefined;
    exportError = '';
    toast('Download started');
  }

  function download() {
    if (exportStatus || sharing) return;
    pop = '';
    name = store.title(ed.value);
    exportFile = undefined;
    offerExport(new File([ed.value], store.slug(name) + '.md', { type: 'text/markdown' }));
  }

  // ------------------------------------------------------------ images

  let imageUrl = $state('');
  let imageInput = $state() as HTMLInputElement;
  let fileInput: HTMLInputElement;

  /** Kept images' object URLs, made once per image. */
  async function imageSource(id: string): Promise<string | null> {
    const b = await store.getImage(id);
    return b ? URL.createObjectURL(b) : null;
  }

  let keepingImages = 0;
  async function keepImages(files: File[]): Promise<string[]> {
    keepingImages++;
    try {
      return await Promise.all(files.map((f) => store.putImage(f)));
    } catch (e) {
      toast('Could not keep the image: ' + (e as Error).message);
      throw e;
    } finally { keepingImages--; }
  }

  function openImage() {
    if (settings.readOnly) return;
    if (!ready) return;
    imageUrl = '';
    pop = pop === 'image' ? '' : 'image';
    if (pop) requestAnimationFrame(() => imageInput?.focus());
  }

  function insertUrl(e: SubmitEvent) {
    e.preventDefault();
    const url = imageUrl.trim();
    if (!url) return;
    pop = '';
    ed.focus();
    ed.insertImages([{ url }]);
  }

  function chooseFiles() {
    const files = Array.from(fileInput.files ?? []).filter((f) => f.type.startsWith('image/'));
    fileInput.value = '';
    pop = '';
    ed.focus();
    if (files.length) ed.addImages(files);
  }

  /** Files dropped outside the note: never let the browser open them. */
  function onWindowDrag(e: DragEvent) {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files') && !e.defaultPrevented) {
      e.preventDefault();
      if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none';
    }
  }

  function copy(plain: boolean) {
    pop = '';
    const [a, b] = ed.selection;
    navigator.clipboard.writeText(ed.copyText(plain)).then(
      () => toast(`${a === b ? 'Note' : 'Selection'} copied as ${plain ? 'plain text' : 'Markdown'}`),
      () => toast('Clipboard unavailable'),
    );
  }

  // ------------------------------------------------------------ chrome

  let toastTimer = 0;
  function toast(msg: string) {
    toastMsg = msg;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastMsg = ''), 2200);
  }

  async function setMode(m: Mode) {
    if (m === settings.mode) return;
    busy = true;
    progress = 0;
    await loadFace(m, (p) => (progress = p));
    settings.mode = m;
    document.documentElement.dataset.mode = m;
    busy = false;
  }

  function setDensity(d: store.Density) {
    settings.density = d;
    document.documentElement.dataset.density = d;
  }

  /** The contents: on a wide window the rail (a setting, kept); on a
   *  narrow one a drawer (closes after a jump, never opens on load). */
  let drawer = $state(false);
  const showContents = $derived(narrow ? drawer : settings.outline);

  function toggleOutline() {
    if (narrow) drawer = !drawer;
    else settings.outline = !settings.outline;
    if (narrow ? drawer : settings.outline) outline = z.outline();
  }

  function toggleTheme() {
    const dark = settings.theme ? settings.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    settings.theme = dark ? 'light' : 'dark';
  }

  function setFocus(on: boolean) {
    settings.focus = on;
    surface.classList.toggle('focus', on);
    if (!on) typing = false;
  }

  function setTypewriter(on: boolean) {
    settings.typewriter = on;
    surface.classList.toggle('tw', on);
    ed.typewriter = on;
    if (on) ed.focus();
  }

  let radial = $state<RadialMenu>();
  const radialGroups: RadialAction[] = $derived([
    { id: 'read', label: settings.readOnly ? 'Unlock' : 'Read-only', icon: settings.readOnly ? 'unlock' : 'lock', checked: settings.readOnly, run: toggleReadOnly },
    { label: 'Export', icon: 'export', actions: (['pdf', 'epub', 'docx', 'latex'] as const).map(format => ({
      id: format, label: format === 'latex' ? 'LaTeX .zip' : format.toUpperCase(), icon: 'file', disabled: !!exportStatus || sharing, run: () => { void exportDocument(format); },
    })) },
    { label: 'Type', icon: 'type', actions: MODES.map(([m, label]) => ({ id: m, label, icon: m, checked: settings.mode === m, run: () => { void setMode(m); } })) },
    { label: 'Spacing', icon: 'balanced', actions: DENSITIES.map(([d, label]) => ({ id: d, label, icon: d, checked: settings.density === d, run: () => setDensity(d) })) },
    { label: 'Writing', icon: 'writing', actions: [
      { id: 'focus', label: 'Focus', icon: 'focus', checked: settings.focus, run: () => setFocus(!settings.focus) },
      { id: 'typewriter', label: 'Typewriter', icon: 'typewriter', checked: settings.typewriter, run: () => setTypewriter(!settings.typewriter) },
      { id: 'markup', label: 'All markup', icon: 'markup', checked: settings.raw, disabled: settings.readOnly, run: () => setRaw(!settings.raw) },
      { id: 'spellcheck', label: 'Spellcheck', icon: 'spellcheck', checked: settings.spellcheck, run: () => { settings.spellcheck = !settings.spellcheck; surface.spellcheck = settings.spellcheck; } },
    ] },
    { id: 'tabs', label: 'Tabs', icon: 'tabs', disabled: tabs.ids.length < 2, run: openSwitcher },
    { id: 'theme', label: 'Theme', icon: 'theme', run: toggleTheme },
  ]);

  let mx = 0;
  let my = 0;
  function onMouseMove(e: MouseEvent) {
    if (sw) {
      swMove(e.clientY - swY);
      swY = e.clientY;
      return;
    }
    if (typing && Math.abs(e.clientX - mx) + Math.abs(e.clientY - my) > 6) typing = false;
    mx = e.clientX;
    my = e.clientY;
  }

  function setRaw(on: boolean) {
    if (settings.readOnly) return;
    settings.raw = on;
    surface.classList.toggle('raw', on);
  }

  function jump(h: Heading) {
    ed.focus(false);
    ed.select(h.off, h.off, false);
    ed.scrollToOffset(h.off);
    drawer = false;
  }

  function onKey(e: KeyboardEvent) {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^Digit\d$/.test(e.code)) {
      // Alt 1…9: tabs 1…9; Alt 0: tab 10. (By key position, so it works
      // where Alt with a digit types a character, as on a Mac.)
      e.preventDefault();
      const n = +e.code.slice(5);
      const id = tabs.ids[n === 0 ? 9 : n - 1];
      if (id && ready) switchTo(id);
    } else if (e.altKey && !mod && (e.code === 'KeyN' || e.code === 'KeyW')) {
      e.preventDefault();
      if (!ready) return;
      if (e.code === 'KeyN') newTab();
      else closeTab();
    } else if (mod && k === 's') {
      e.preventDefault();
      if (e.shiftKey) download();
      else save().then(() => toast('Saved in this browser'));
    } else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyI') {
      e.preventDefault();
      openImage();
    } else if (mod && e.key === '.') {
      e.preventDefault();
      toggleOutline();
    } else if (e.altKey && !mod && (e.code === 'KeyT' || e.code === 'KeyM')) {
      e.preventDefault();
      if (e.code === 'KeyT') toggleTheme();
      else setRaw(!settings.raw);

    } else if (e.key === 'Escape' && !e.isComposing) {
      pop = '';
      if (surface?.contains(document.activeElement)) {
        e.preventDefault();
        const selection = document.getSelection();
        const editorSelection = selection && (surface.contains(selection.anchorNode) || surface.contains(selection.focusNode));
        surface.blur();
        if (editorSelection) selection.removeAllRanges();
        typing = false;
      }
    }
  }

  // ------------------------------------------------------------ start

  onMount(() => {
    const mq = window.matchMedia(NARROW);
    const onMq = () => (narrow = mq.matches);
    // iOS can resize/pan the visual viewport without resizing the layout viewport.
    const viewport = window.visualViewport;
    let fittedHeight = 0;
    const fitViewport = () => {
      if (viewport && viewport.scale !== 1) return; // Keep native pinch zoom.
      const height = viewport?.height ?? window.innerHeight;
      const resized = height !== fittedHeight;
      fittedHeight = height;
      document.documentElement.style.setProperty('--viewport-height', `${height}px`);
      document.documentElement.style.setProperty('--viewport-top', `${viewport?.offsetTop ?? 0}px`);
      // Wait for the resized scroll area to lay out. Panning alone must not
      // pull the reader back to the caret while they browse their note.
      if (resized) ed?.ensureCaretVisible();
    };
    const editingFocus = (event: FocusEvent) => {
      touchEditing = (navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches) && event.type === 'focus';
      if (touchEditing) ed?.ensureCaretVisible();
    };
    surface.addEventListener('focus', editingFocus);
    surface.addEventListener('blur', editingFocus);
    fitViewport();
    viewport?.addEventListener('resize', fitViewport);
    viewport?.addEventListener('scroll', fitViewport);
    window.addEventListener('resize', fitViewport);
    mq.addEventListener('change', onMq);
    const flush = () => {
      if (document.hidden) save();
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', save);
    // Not passive: while the switcher is open the wheel steps through tabs instead of scrolling.
    window.addEventListener('keydown', onSwitcherKey, true);
    window.addEventListener('wheel', onSwitcherWheel, { passive: false, capture: true });
    const cancelSwitch = () => swEnd(true);
    window.addEventListener('blur', cancelSwitch);

    (async () => {
      // Start parser fetch/compilation and note storage together. Neither waits
      // for font decoding; the system font stack is usable immediately.
      const [parser, note] = await Promise.all([
        loadAssets(settings.mode, (p) => (progress = p)).then(async wasm => ({ wasm, z: await loadZmd(wasm) })),
        (async () => {
          const known = await store.loadTabs().catch(() => null);
          if (known) tabs = known;
          return { known, saved: await store.load(tabs.active).catch(() => null) };
        })(),
      ]);
      const { wasm } = parser, { known, saved } = note;
      fanWasm = wasm;
      z = parser.z;
      z.init(OPT_ALL);
      ed = new Editor(surface, z, {
        scroller,
        onChange,
        onLink: (href) => window.open(href, '_blank', 'noopener'),
        image: imageSource,
        onFiles: keepImages,
      });
      surface.spellcheck = settings.spellcheck;
      surface.classList.toggle('raw', settings.raw && !settings.readOnly);
      surface.classList.toggle('focus', settings.focus);
      surface.classList.toggle('tw', settings.typewriter);
      ed.typewriter = settings.typewriter;
      (window as unknown as { mdpad: object }).mdpad = { ed, z };
      // The welcome note only on a first visit, not in an empty tab.
      ed.load(saved ? saved.text : known ? '' : welcome, saved?.sel ?? 0);
      if (!known) {
        tabs.names[tabs.active] = store.title(ed.value);
        saveTabs();
      }
      refreshInfo();
      touchTabs = new TouchTabs({
        scroller,
        prepareEnabled: () => ready && narrow,
        enabled: () => ready && narrow && !busy && !switching && !browsingTabs && !pop && !showContents && !dictating && !slideAnim && ed.acceptingDictation,
        ids: () => [...tabs.ids], active: () => tabs.active,
        commit: switchTo,
        create: newTab,
        prepare: async (id) => {
          const saved = await store.load(id);
          const parser = await loadZmd(wasm);
          parser.init(OPT_ALL);
          const page = scroller.cloneNode(false) as HTMLElement;
          page.classList.remove('scroll');
          page.classList.add('pager-preview');
          page.setAttribute('aria-hidden', 'true'); page.inert = true;
          page.style.visibility = 'hidden';
          const root = document.createElement('div');
          root.dataset.placeholder = 'Start writing…'; page.append(root);
          scroller.after(page);
          const preview = new Editor(root, parser, { scroller: page, image: imageSource });
          root.contentEditable = 'false'; root.removeAttribute('role');
          root.classList.replace('ed', 'preview-ed');
          root.classList.toggle('raw', settings.raw);
          preview.load(saved?.text ?? '', saved?.sel ?? 0);
          preview.scrollTop = saved?.scroll ?? 0;
          return { element: page, destroy: () => { preview.destroy(); page.remove(); } };
        },
      });
      ed.readOnly = settings.readOnly;
      readingZoom = new ReadingZoom(scroller, surface, percent => readingPercent = percent);
      readingZoom.enable(settings.readOnly);
      ready = true;
      busy = false;
      if (!window.matchMedia('(pointer: coarse)').matches) ed.focus();
      if (saved?.scroll) ed.scrollTop = saved.scroll;
    })().catch((err) => {
      console.error(err);
      error = String((err as Error).message ?? err);
    });

    return () => {
      surface.removeEventListener('focus', editingFocus);
      surface.removeEventListener('blur', editingFocus);
      mq.removeEventListener('change', onMq);
      viewport?.removeEventListener('resize', fitViewport);
      viewport?.removeEventListener('scroll', fitViewport);
      window.removeEventListener('resize', fitViewport);
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('keydown', onSwitcherKey, true);
      window.removeEventListener('wheel', onSwitcherWheel, { capture: true });
      window.removeEventListener('blur', cancelSwitch);
      readingZoom?.destroy();
      touchTabs?.destroy();
      ed?.destroy();
    };
  });
</script>

<svelte:window onkeydown={onKey} onmousemove={onMouseMove} onmousedown={onMouseDown} onmouseup={onMouseUp} onauxclick={(e) => (sw || (e.button === 1 && !(e.target as Element).closest('a[href], input, textarea'))) && e.preventDefault()} onwheel={onWheel} ontouchstart={onTouchStart} ontouchmove={onTouchMove} ondragover={onWindowDrag} ondrop={onWindowDrag} onfocusout={onFocusOut} />

<div class="workspace" class:touch-editing={touchEditing}>
{#if !ready && !error}
  <div class="startup-shell" role="status"><strong>mdpad</strong><span>Opening your notes…</span></div>
{/if}
<div class="progress" class:done={!busy} style:transform="scaleX({progress})" aria-hidden="true"></div>

{#if sw}
  <button class="switch-cover" aria-label="Choose previewed tab" onmousedown={(e) => e.preventDefault()} onclick={() => swEnd()} onauxclick={(e) => { if (e.button === 1 && sw?.pinned) swEnd(); }}></button>
  {#if sw.pinned}<div class="switch-hint">Scroll to preview · Click to choose · Esc to cancel</div>{/if}
  <TabSwitcher ids={tabs.ids} names={tabs.names} index={sw.index} pos={sw.pos} x={sw.x} y={sw.y} />
{/if}
{#if ready}
  <RadialMenu bind:this={radial} groups={radialGroups} enabled={!busy && !switching && !sw && !fan && !browsingTabs && !dictating && !pop && !drawer} onopen={() => { pop = ''; typing = false; }} />
  <TabDots {toolbarWidth} ids={tabs.ids} active={sw ? tabs.ids[sw.index] : tabs.active} names={tabs.names} hush={typing && !pop} onpick={switchTo} onnew={newTab} onclose={closeTab} onbrowse={browseTabs} onhold={holdBrowse} />
{/if}

{#if ready}
  <Dictation bind:this={dictation} capture={captureDictation} insert={insertDictation} focus={() => { if (!matchMedia('(pointer: coarse)').matches) ed?.focus(false); }} onactive={(active) => { dictating = active; if (active) typing = false; }} />
{/if}

{#if fan}
  <TabFan ids={tabs.ids} names={tabs.names} active={tabs.active} anchor={fan.anchor} pointerId={fan.pointerId} currentText={() => ed.value} createPreview={createFanPreview} readOnly={settings.readOnly} onclose={flickCloseTab} onpick={switchTo} ondismiss={() => fan = null} />
{/if}

{#if browsingTabs}
  <TabBrowser readOnly={settings.readOnly} anchor={tabsAnchor} ids={tabs.ids} active={tabs.active} names={tabs.names} onpick={switchTo} onnew={newTab} onreorder={reorderTabs} onclose={closeTab} ondismiss={() => browsingTabs = false} />
{/if}

<nav bind:clientWidth={toolbarWidth} class="tools" class:ready class:hush={typing && !pop && !dictating} aria-label="Tools">
  <button use:holdTabs={holdBrowse} class="mobile-primary browser-dot" aria-label="Browse tabs" title="Tap to browse tabs · Hold to preview" aria-haspopup="dialog" onclick={browseTabs}><span></span></button>
  <button class="mobile-primary" aria-label="New tab" title="New tab" onclick={newTab}><svg class="i" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
  <button class:on={showContents} title="Contents ({M} .)" aria-label="Contents" aria-pressed={showContents} onclick={toggleOutline}>
    <svg class="i" viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h13" /></svg>
  </button>
  <button class="mobile-primary" aria-label="Copy Markdown" title="Copy Markdown" onclick={() => copy(false)}><svg class="i" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9"/></svg></button>
  <div class="anchor secondary">
    <button class:on={pop === 'copy'} title="Copy" aria-label="Copy" aria-haspopup="menu" aria-expanded={pop === 'copy'} onclick={() => (pop = pop === 'copy' ? '' : 'copy')}>
      <svg class="i" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M15 9V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H9" /></svg>
    </button>
    {#if pop === 'copy'}
      <div class="pop" role="menu">
        <button role="menuitem" onclick={() => copy(false)}>Copy as Markdown</button>
        <button role="menuitem" onclick={() => copy(true)}>Copy as plain text</button>
      </div>
    {/if}
  </div>
  <div class="anchor secondary">
    <button class:on={pop === 'image'} title="Insert image (Alt I)" aria-label="Insert image" disabled={settings.readOnly} aria-haspopup="dialog" aria-expanded={pop === 'image'} onclick={openImage}>
      <svg class="i" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2.5" /><circle cx="9.5" cy="10" r="1.6" /><path d="m5 17 4.5-4.5 3.5 3.5 2.5-2.5L19.5 18" /></svg>
    </button>
    {#if pop === 'image'}
      <div class="pop image" role="dialog" aria-label="Insert image">
        <form onsubmit={insertUrl}>
          <input bind:this={imageInput} bind:value={imageUrl} type="url" placeholder="Image address (https://…)" aria-label="Image address" />
          <button type="submit" class="go" disabled={!imageUrl.trim()}>Insert</button>
        </form>
        <button onclick={() => fileInput.click()}>Choose from this device… <kbd>kept in the browser</kbd></button>
        <p class="hint">Or drop or paste an image into the note. Under it, <code>: text</code> is its caption; <code>{'{'}.wide{'}'}</code> after it lets it span the margins.</p>
      </div>
    {/if}
  </div>
  <input bind:this={fileInput} type="file" accept="image/*" multiple hidden onchange={chooseFiles} />
  <button class="secondary" title="Download .md (⇧{M} S)" aria-label="Download Markdown" onclick={download}>
    <svg class="i" viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14" /></svg>
  </button>
  <button class="secondary" title="Clear note" aria-label="Clear note" disabled={settings.readOnly} onclick={clear}>
    <svg class="i" viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>
  </button>
  <button class:on={dictating} title="Dictation (Alt R)" aria-label="Dictation" disabled={settings.readOnly} aria-pressed={dictating} onclick={openDictation}>
    <svg class="i" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3M9 21h6" /></svg>
  </button>
  <div class="anchor">
    <button class:on={pop === 'more'} title="More" aria-label="More" aria-haspopup="menu" aria-expanded={pop === 'more'} onclick={() => (pop = pop === 'more' ? '' : 'more')}>
      <svg class="i" viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></svg>
    </button>
    <div class="pop" role="menu" hidden={pop !== 'more'}>
      <button role="menuitemcheckbox" aria-checked={settings.readOnly} onclick={toggleReadOnly}>{settings.readOnly ? 'Unlock editing' : 'Lock read-only mode'}</button>
      <hr />
      <div class="mobile-actions">
        <button role="menuitem" disabled={settings.readOnly} onclick={openImage}>Insert image</button>
        <button role="menuitem" onclick={download}>Download Markdown</button>
        <button role="menuitem" onclick={() => copy(false)}>Copy as Markdown</button>
        <button role="menuitem" onclick={() => copy(true)}>Copy as plain text</button>
        <button role="menuitem" disabled={settings.readOnly} onclick={clear}>Clear note</button>
        <hr />
      </div>
      <div class="grp">Export</div>
      <button role="menuitem" disabled={!!exportStatus || sharing} onclick={() => exportDocument('pdf')}>Download PDF</button>
      <button role="menuitem" disabled={!!exportStatus || sharing} onclick={() => exportDocument('epub')}>Download EPUB</button>
      <button role="menuitem" disabled={!!exportStatus || sharing} onclick={() => exportDocument('docx')}>Download DOCX</button>
      <button role="menuitem" disabled={!!exportStatus || sharing} onclick={() => exportDocument('latex')}>Download LaTeX (.zip)</button>
      <hr />
      <div class="grp">Type</div>
      <div class="seg" role="radiogroup" aria-label="Type">
        {#each MODES as [m, label, family] (m)}
          <button role="radio" aria-checked={settings.mode === m} class:on={settings.mode === m} onclick={() => setMode(m)}><span style:font-family={family}>Aa</span> {label}</button>
        {/each}
      </div>
      <div class="font-size-control">
        <label for="text-size">Text size <output>{settings.textScale}%</output></label>
        <input id="text-size" type="range" min="80" max="160" step="5" bind:value={settings.textScale} />
        <button onclick={() => settings.textScale = 100} disabled={settings.textScale === 100}>Reset text size</button>
      </div>
      <div class="grp">Spacing</div>
      <div class="seg three" role="radiogroup" aria-label="Spacing">
        {#each DENSITIES as [d, label, gap] (d)}
          <button role="radio" aria-checked={settings.density === d} class:on={settings.density === d} title={label} onclick={() => setDensity(d)}>
            <svg class="i lines" viewBox="0 0 16 16" aria-hidden="true">
              {#each [0, 1, 2] as k (k)}<path d="M2 {8 + (k - 1) * gap}h{k === 2 ? 8 : 12}" />{/each}
            </svg>
            {label}
          </button>
        {/each}
      </div>
      <label class="row">Focus mode<input class="switch" type="checkbox" role="switch" checked={settings.focus} onchange={(e) => setFocus(e.currentTarget.checked)} /></label>
      <label class="row">Typewriter scrolling<input class="switch" type="checkbox" role="switch" checked={settings.typewriter} onchange={(e) => setTypewriter(e.currentTarget.checked)} /></label>
      <label class="row">Show all markup <kbd>Alt M</kbd><input class="switch" type="checkbox" role="switch" checked={settings.raw} disabled={settings.readOnly} onchange={(e) => setRaw(e.currentTarget.checked)} /></label>
      <label class="row">Spellcheck<input class="switch" type="checkbox" role="switch" checked={settings.spellcheck} onchange={(e) => { settings.spellcheck = e.currentTarget.checked; surface.spellcheck = settings.spellcheck; }} /></label>
      <hr />
      <button role="menuitem" onclick={browseTabs}>Browse tabs</button>
      <button role="menuitem" onclick={newTab}>New tab <kbd>Alt N</kbd></button>
      <button role="menuitem" onclick={() => closeTab()} disabled={settings.readOnly || tabs.ids.length === 1}>Close tab <kbd>Alt W</kbd></button>
      <hr />
      <button role="menuitem" onclick={() => { pop = ''; toggleTheme(); }}>Toggle theme <kbd>Alt T</kbd></button>
      <button role="menuitem" onclick={() => { pop = ''; dictation?.showSettings(); }}>Dictation settings</button>
      <button role="menuitem" onclick={() => { pop = ''; requestAnimationFrame(() => radial?.open()); }}>Quick actions <kbd>Alt /</kbd></button>
      <button role="menuitem" onclick={() => { pop = ''; help.showModal(); }}>Keyboard shortcuts</button>
      <hr />
      <a role="menuitem" href="./about/" target="_blank" rel="noopener">About mdpad <span aria-hidden="true">↗</span></a>
      <div class="app-version" title={buildVersion ? `Build ${buildVersion}` : 'Development build'}>mdpad v{version} · {buildVersion ? buildVersion.slice(0, 8) : 'dev'}</div>
      <PwaStatus {prepareReload} bind:updateState bind:applyUpdate />
    </div>
  </div>
</nav>
{#if pop}<button class="scrim" aria-label="Close" onclick={() => (pop = '')}></button>{/if}

{#if ready && outline.length && !fan && !browsingTabs && !pop && !drawer && !dictating}
  <ContentsScrubber connectEdge={(node) => touchTabs?.attachEdge(node)} headings={outline} locate={() => ed.offsetAtY(window.innerHeight * .33)} onbrowse={toggleOutline} onjump={(h) => { ed.select(h.off, h.off, false); ed.scrollToOffset(h.off); drawer = false; }} />
{/if}

{#if ready && showContents}
  {#if narrow}<button class="contents-scrim" aria-label="Close contents" onclick={toggleOutline}></button>{/if}
  <Contents headings={outline} {scroller} {narrow} hush={typing} locate={(y) => ed.offsetAtY(y)} onjump={jump} />
{/if}

<!-- svelte-ignore a11y_no_noninteractive_tabindex (A locked scroll region needs keyboard focus for arrow/PageDown scrolling.) -->
<div class="scroll" class:ready bind:this={scroller} tabindex={settings.readOnly ? 0 : undefined} role="region" aria-label="Note viewport">
  <div class="reading-stage"><div id="note-editor" bind:this={surface} data-placeholder="Start writing…" aria-label="Note"></div></div>
</div>

{#if ready}<TableScrollbar root={surface} {scroller} />{/if}

{#if ready && settings.readOnly}
  <div class="reading-controls" role="group" aria-label="Read-only zoom">
    <span>Locked</span>
    <button aria-label="Zoom out" disabled={readingPercent <= 50} onclick={() => readingZoom?.set(readingPercent - 10)}>−</button>
    <button aria-label="Reset zoom" title="Reset zoom (double-tap or double-click the note)" onclick={() => readingZoom?.reset()}>{readingPercent}%</button>
    <button aria-label="Zoom in" disabled={readingPercent >= 200} onclick={() => readingZoom?.set(readingPercent + 10)}>+</button>
  </div>
{/if}

<div class="count" class:ready class:hush={typing} aria-live="off">{stats.words.toLocaleString()} {stats.words === 1 ? 'word' : 'words'} · {stats.chars.toLocaleString()} {stats.chars === 1 ? 'char' : 'chars'}</div>

{#if error}
  <div class="fatal"><p>mdpad couldn't start: {error}</p><button onclick={() => location.reload()}>Try again</button></div>
{/if}
{#if exportStatus || exportError || exportFile}
  <div class="export-notice" class:prepared={!!exportFile}>
    <div class="export-message" role={exportError ? 'alert' : 'status'}>
      {#if exportStatus || sharing}
        <span class="export-spinner" aria-hidden="true"></span>
      {:else if exportFile && !exportError}
        <svg class="file-ready" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8.5 14.5l2.5 2.5 5-5"/>
        </svg>
      {/if}
      <span>{exportError || (sharing ? 'Choose a destination in the share sheet…' : exportStatus || 'Ready to save')}
        {#if exportFile}<small>{exportFile.name}</small>{/if}
      </span>
    </div>
    <div class="export-actions">
      {#if exportFile}
        <button class="share-file" disabled={sharing} onclick={shareExport}>Save or share…</button>
        <button disabled={sharing} onclick={downloadExport}>Download</button>
      {/if}
      <button disabled={sharing} onclick={() => { exportController?.abort(); exportError = ''; exportFile = undefined; }}>{exportStatus ? 'Cancel' : 'Dismiss'}</button>
    </div>
  </div>
{/if}
{#if updateState.message && !fan}
  <div class="update-notice">
    <span role="status">{updateState.message}</span>
    {#if updateState.ready}<button onclick={applyUpdate}>Update now</button>{/if}
  </div>
{/if}
{#if closedNote && !fan}
  <div class="close-undo" role="status"><span>Closed “{closedNote.title}”</span><button onclick={undoFlickClose} disabled={settings.readOnly}>Undo</button></div>
{/if}
{#if toastMsg}<div class="toast" role="status">{toastMsg}</div>{/if}

<dialog bind:this={help} onclose={() => { if (!window.matchMedia('(pointer: coarse)').matches) ed?.focus(false); }}>
  <h2>Shortcuts</h2>
  <table>
    <tbody>
      <tr><td><kbd>{M} B</kbd> <kbd>I</kbd> <kbd>E</kbd> <kbd>K</kbd></td><td>Bold, italic, code, link</td></tr>
      <tr><td><kbd>{M} ⇧ X</kbd></td><td>Strikethrough</td></tr>
      <tr><td><kbd>{M} ⇧ H</kbd></td><td>Cycle heading level</td></tr>
      <tr><td><kbd>{M} Enter</kbd></td><td>Toggle task on the line</td></tr>
      <tr><td><kbd>Tab</kbd> <kbd>⇧ Tab</kbd></td><td>Indent, outdent</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Continue list, task or quote</td></tr>
      <tr><td><kbd>{M} click</kbd></td><td>Open link</td></tr>
      <tr><td><kbd>{M} .</kbd></td><td>Contents</td></tr>
      <tr><td><kbd>Alt M</kbd></td><td>Show all markup</td></tr>
      <tr><td><kbd>Alt R</kbd></td><td>Start / stop dictation (opt-in)</td></tr>
      <tr><td><kbd>Alt I</kbd></td><td>Insert image (or drop, paste one)</td></tr>
      <tr><td><kbd>{M} S</kbd> <kbd>{M} ⇧ S</kbd></td><td>Save now, download .md</td></tr>
      <tr><td><kbd>Alt 1</kbd>…<kbd>9</kbd> <kbd>0</kbd></td><td>Go to tab 1…9, 10</td></tr>
      <tr><td>Swipe ⟷ (two fingers on trackpad)</td><td>Next, previous tab</td></tr>
      <tr><td>Hold middle button, sweep</td><td>Sweep outward for options, release to choose</td></tr>
      <tr><td><kbd>Alt /</kbd></td><td>Quick actions with arrow keys and Enter</td></tr>
      <tr><td><kbd>Alt</kbd> + hold middle button, move ↕</td><td>Flip through tabs; release to pick</td></tr>
      <tr><td><kbd>Alt N</kbd> <kbd>Alt W</kbd></td><td>New tab, close tab</td></tr>
      <tr><td><kbd>Alt T</kbd></td><td>Toggle theme</td></tr>
    </tbody>
  </table>
  <p class="muted">Notes save to this browser as you type.</p>
  <form method="dialog"><button>Close</button></form>
</dialog>
</div>

<style>
  .switch-cover { position: fixed; inset: 0; z-index: 58; border: 0; background: transparent; }
  .switch-hint { position: fixed; z-index: 61; bottom: 20px; left: 50%; translate: -50% 0; padding: 8px 15px; background: var(--tx-strong); color: var(--bg); font-size: 12px; border-radius: 20px; pointer-events: none; white-space: nowrap; }
  .workspace { position: fixed; top: var(--viewport-top, 0px); left: 0; width: 100%; height: var(--viewport-height, 100dvh); isolation: isolate; overflow: hidden; background: var(--bg); }
  .scroll { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; overscroll-behavior-x: none; opacity: 0; transition: opacity 0.35s ease; }
  .scroll.ready { opacity: 1; }
  :global(.pager-preview) { position: absolute; inset: 0; overflow: auto; pointer-events: none; z-index: 2; background: var(--bg); }
  :global(.new-note-hint) { position: absolute; right: max(16px, env(safe-area-inset-right)); top: 50%; z-index: 3; pointer-events: none; padding: 10px 14px; border: 1px solid var(--ui); border-radius: 999px; background: var(--bg); color: var(--accent); box-shadow: var(--shadow); font: 12px var(--sans); }
  :global(.new-note-preview) { display: grid; place-items: center; }
  :global(.new-note-cue) { display: grid; justify-items: center; gap: 12px; color: var(--tx-2); font: 14px var(--sans); }
  :global(.new-note-cue::before) { content: '+'; display: grid; place-items: center; width: 48px; height: 48px; border: 1px solid var(--ui-2); border-radius: 50%; font-size: 28px; font-weight: 300; color: var(--accent); }
  :global(.scroll.paging) { user-select: none; -webkit-user-select: none; }
  :global(.scroll.paging .ed) { caret-color: transparent; }

  .progress {
    position: absolute; top: 0; left: 0; right: 0; height: 2px; z-index: 80;
    background: var(--accent); transform-origin: 0 50%; transition: transform 0.2s ease, opacity 0.4s ease 0.15s;
  }
  .progress.done { opacity: 0; }

  .tools {
    position: absolute; top: calc(14px + env(safe-area-inset-top)); right: max(16px, env(safe-area-inset-right)); z-index: 40;
    display: flex; gap: 2px; padding: 3px;
    border-radius: 11px;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(8px);
    opacity: 0; transition: opacity 0.3s ease, box-shadow 0.2s ease;
  }
  .tools.ready { opacity: 1; }
  .tools:hover, .tools:focus-within { box-shadow: 0 0 0 1px var(--ui); }
  .tools > button, .anchor > button {
    display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 8px;
    background: transparent; color: var(--tx-3); cursor: pointer; transition: color 0.15s ease, background-color 0.15s ease;
  }
  .tools button:hover { color: var(--tx); background: var(--ui); }
  .tools button.on { color: var(--accent); }
  .anchor { position: relative; }
  .pop {
    position: absolute; right: 0; top: 38px; z-index: 45; min-width: 252px; max-height: calc(var(--viewport-height, 100dvh) - 80px - env(safe-area-inset-top)); overflow-y: auto; overscroll-behavior: contain; padding: 5px;
    background: var(--bg); border: 1px solid var(--ui); border-radius: 10px; box-shadow: var(--shadow);
  }
  .pop button, .pop label, .pop a {
    display: flex; align-items: center; gap: 9px; width: 100%; height: 32px; padding: 0 9px; border: 0; border-radius: 6px;
    background: transparent; text-align: left; cursor: pointer; font-size: 13px; color: var(--tx); white-space: nowrap;
  }
  .pop a { text-decoration: none; }
  .pop button:hover, .pop label:hover, .pop a:hover { background: var(--bg-2); }
  .pop button:disabled { color: var(--tx-3); cursor: default; background: transparent; }
  .pop kbd { margin-left: auto; }
  .pop.image { width: 340px; }
  .pop.image form { display: flex; gap: 5px; padding: 3px 3px 6px; }
  .pop.image input {
    flex: 1; min-width: 0; height: 32px; padding: 0 10px;
    border: 1px solid var(--ui-2); border-radius: 7px; background: var(--bg); color: var(--tx);
    font: 16px var(--sans); outline: none;
  }
  .pop.image input:focus { border-color: var(--accent); }
  .pop.image .go { width: auto; height: 32px; padding: 0 12px; background: var(--tx-strong); color: var(--bg); border-radius: 7px; }
  .pop.image .go:hover { background: var(--tx); }
  .pop.image .go:disabled { background: var(--ui); color: var(--tx-3); }
  .pop.image kbd { font-size: 10px; }
  .pop .hint { margin: 4px 10px 6px; font: 12px/1.45 var(--sans); color: var(--tx-3); }
  .pop .hint code { font: 11px var(--mono); color: var(--tx-2); }
  .pop .seg { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 3px; margin-bottom: 4px; background: var(--bg-2); border-radius: 8px; }
  .pop .seg button { flex: 1; justify-content: center; height: 30px; border-radius: 6px; color: var(--tx-2); }
  .pop .seg button:hover { background: var(--ui); }
  .pop .seg button.on { background: var(--bg); color: var(--tx); box-shadow: 0 0 0 1px var(--ui), 0 1px 2px #100f0f14; }
  .pop .seg.three { grid-template-columns: 1fr 1fr 1fr; }
  .pop .seg.three button { gap: 5px; padding: 0 6px; font-size: 12px; }
  .pop .seg span { font-size: 15px; }
  .pop .seg svg.lines { width: 14px; height: 14px; flex: none; stroke-width: 1.5; }
  .pop .grp { padding: 4px 6px 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--tx-3); }
  .font-size-control { padding: 8px 6px; }
  .font-size-control label { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
  .font-size-control output { color: var(--tx-2); font-variant-numeric: tabular-nums; }
  .font-size-control input { width: 100%; min-height: 32px; margin: 4px 0; accent-color: var(--accent); }
  .font-size-control button { color: var(--tx-2); }
  .pop .row kbd { margin-left: auto; }
  .pop .row { cursor: pointer; }
  .pop .row kbd + .switch { margin-left: 8px; }
  .switch {
    appearance: none; -webkit-appearance: none; flex: none; margin: 0 0 0 auto;
    position: relative; width: 28px; height: 16px; border-radius: 999px; cursor: pointer;
    background: var(--ui-3); transition: background-color 0.18s ease;
  }
  .switch::after {
    content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
    background: var(--bg); box-shadow: 0 1px 2px #100f0f33; transition: transform 0.18s ease;
  }
  .switch:checked { background: var(--accent); }
  .switch:checked::after { transform: translateX(12px); }
  .switch:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .pop[hidden] { display: none; }
  .pop hr { border: 0; border-top: 1px solid var(--ui); margin: 4px 2px; }
  .scrim { position: absolute; inset: 0; z-index: 39; background: transparent; border: 0; cursor: default; }

  .count {
    position: absolute; right: 20px; bottom: max(14px, env(safe-area-inset-bottom)); z-index: 20; pointer-events: none;
    font-size: 12px; color: var(--tx-3); font-variant-numeric: tabular-nums; letter-spacing: 0.01em;
    opacity: 0; transition: opacity 0.3s ease;
  }
  .count.ready { opacity: 1; }
  /* Focus mode, while typing. */
  .tools.hush, .count.hush { opacity: 0; transition: opacity 0.6s ease; }

  .update-notice { position: fixed; z-index: 210; top: calc(62px + env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); width: min(440px, calc(100vw - 32px)); display: flex; align-items: center; gap: 12px; padding: 12px 16px; border: 1px solid var(--ui); border-radius: 12px; background: var(--bg); color: var(--tx); box-shadow: 0 8px 32px #0001; font-size: 13px; }
  .update-notice span { flex: 1; }
  .update-notice button { flex-shrink: 0; font: inherit; border: 0; border-radius: 6px; padding: 8px 12px; min-height: 44px; background: var(--ui); color: var(--tx); cursor: pointer; }
  .export-notice {
    position: fixed; z-index: 200; bottom: calc(24px + env(safe-area-inset-bottom)); left: 50%; translate: -50% 0;
    display: flex; flex-wrap: wrap; align-items: center; gap: 14px;
    width: min(480px, calc(100vw - 32px)); padding: 16px;
    background: var(--bg); color: var(--tx); border: 1px solid var(--ui); border-radius: 14px;
    box-shadow: 0 6px 24px #100f0f24; font-size: 13px; line-height: 1.4;
  }
  .export-notice.prepared {
    background: var(--tx-strong); color: var(--bg); border-color: transparent;
    box-shadow: 0 8px 32px #100f0f33, 0 2px 6px #100f0f1a;
  }
  .export-message { display: flex; align-items: center; gap: 12px; flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
  .prepared .export-message { font-size: 15px; font-weight: 600; }
  .file-ready { flex: none; width: 26px; height: 26px; color: color-mix(in srgb, var(--accent) 50%, var(--bg)); }
  .export-message small { display: block; margin-top: 3px; font-size: 12px; font-weight: 400; opacity: .82; }
  .export-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .prepared .export-actions { width: 100%; }
  .export-spinner { width: 14px; height: 14px; flex-shrink: 0; border: 2px solid var(--ui); border-top-color: currentColor; border-radius: 50%; animation: export-spin 1s linear infinite; }
  @keyframes export-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .export-spinner { animation: none; } }
  .export-notice button { appearance: none; background: transparent; border: 0; border-radius: 8px; font: inherit; cursor: pointer; padding: 9px 10px; color: inherit; }
  .export-notice button.share-file {
    background: color-mix(in srgb, var(--accent) 40%, var(--bg)); color: var(--tx-strong);
    font-weight: 600; padding-inline: 14px;
  }
  .prepared button:last-child { margin-left: auto; opacity: .8; }
  .export-notice button:enabled:hover { text-decoration: underline; text-underline-offset: 3px; opacity: 1; }
  .export-notice button:disabled { opacity: .5; cursor: default; }
  .export-notice button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  @media (pointer: coarse) { .export-notice button { min-height: 44px; } }
  @media (max-width: 375px) { .export-notice button.share-file { flex-basis: 100%; } }
  @media (prefers-reduced-motion: no-preference) {
    .export-notice.prepared { animation: save-ready 200ms cubic-bezier(.2,.8,.2,1); }
  }
  @keyframes save-ready { from { opacity: .6; transform: translateY(12px); } }
  .app-version { padding: 8px 12px; color: var(--tx-3); font: 11px var(--mono); user-select: text; }
  .close-undo { position: fixed; z-index: 75; left: 50%; bottom: calc(var(--bottom-chrome, 60px) + 16px); transform: translateX(-50%); max-width: calc(100% - 32px); display: flex; align-items: center; gap: 16px; padding: 4px 8px 4px 16px; border: 1px solid var(--ui); border-radius: 12px; background: var(--bg); color: var(--tx); box-shadow: var(--shadow); font: 13px var(--sans); }
  .close-undo span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .close-undo button { min-height: 44px; border: 0; background: none; color: var(--accent); font: 600 13px var(--sans); padding: 8px; cursor: pointer; }
  .toast {
    position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); z-index: 50;
    padding: 8px 14px; border-radius: 9px; background: var(--tx-strong); color: var(--bg); font-size: 13px; box-shadow: var(--shadow);
  }
  .fatal button { margin-top: 12px; min-height: 44px; padding: 8px 18px; border: 1px solid var(--ui-2); border-radius: 8px; background: var(--bg-2); color: var(--tx); font: inherit; cursor: pointer; }
  .fatal { position: absolute; inset: 0; padding: 15vh 24px; background: var(--bg); color: var(--tx); font-size: 15px; z-index: 70; text-align: center; }
  dialog {
    border: 1px solid var(--ui); border-radius: 14px; background: var(--bg); color: var(--tx);
    padding: 22px 26px; box-shadow: var(--shadow); width: min(480px, calc(100% - 24px)); max-height: calc(var(--viewport-height, 100dvh) - 24px); overflow: auto;
  }
  dialog::backdrop { background: color-mix(in srgb, var(--black) 35%, transparent); }
  dialog h2 { margin: 0 0 14px; font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
  dialog td { padding: 5px 18px 5px 0; font-size: 13px; color: var(--tx-2); }
  dialog form { text-align: right; margin-top: 14px; }
  dialog form button { padding: 6px 14px; border-radius: 8px; border: 1px solid var(--ui); background: var(--bg-2); cursor: pointer; font-size: 13px; }
  .mobile-actions, .tools > .mobile-primary { display: none; }
  .browser-dot { touch-action: none; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
  .browser-dot span { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent) 8%, transparent); }
  .contents-scrim { position: absolute; inset: 0; z-index: 29; border: 0; background: #100f0f30; }
  .toast { max-width: calc(100% - 32px); overflow-wrap: anywhere; }
  .tools button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

  @media (max-width: 63.99rem), (pointer: coarse) {
    .tools > button, .anchor > button { width: 44px; height: 44px; color: var(--tx-2); }
    .tools.hush { opacity: 1; }
    .tools:hover, .tools:focus-within { box-shadow: none; }
    .pop button, .pop label, .pop a { min-height: 44px; height: auto; padding-block: 8px; white-space: normal; }
    .pop .seg button { min-height: 44px; }
    .pop.image input, .pop.image .go { height: 44px; }
    .pop.image kbd { display: none; }
    .pop { top: 52px; }
    dialog form button { min-height: 44px; }
  }
  @media (max-width: 63.99rem) {
    .scroll, :global(.pager-preview) { top: var(--chrome-height); bottom: var(--bottom-chrome); scroll-padding-block: 16px 32px; }
    .workspace::after { content: ''; position: absolute; z-index: 30; left: 0; right: 0; bottom: 0; height: var(--bottom-chrome); background: var(--bg); pointer-events: none; }
    .tools {
      top: auto; bottom: calc(8px + env(safe-area-inset-bottom));
      right: max(8px, env(safe-area-inset-right));
      padding: 0; background: var(--bg);
    }
    .anchor { position: static; }
    .pop { top: auto; bottom: calc(100% + 10px); right: 0; min-width: 0; width: min(340px, calc(100vw - 24px - env(safe-area-inset-left) - env(safe-area-inset-right))); max-height: calc(var(--viewport-height, 100dvh) - var(--bottom-chrome) - var(--chrome-height) - 16px); }
    .pop.image { width: min(340px, calc(100vw - 24px - env(safe-area-inset-left) - env(safe-area-inset-right))); }
    .count { bottom: calc(var(--bottom-chrome) + 6px); font-size: 10px; right: max(12px, env(safe-area-inset-right)); background: var(--bg); padding: 3px 6px; border-radius: 4px; }
    .export-notice { bottom: calc(var(--bottom-chrome) + 12px); }
    .toast { bottom: calc(var(--bottom-chrome) + 12px); }
    dialog { padding: 16px; }
    dialog table { width: 100%; table-layout: fixed; }
    dialog td { overflow-wrap: anywhere; padding: 6px 4px; }
    dialog kbd { display: inline-block; margin-block: 2px; }
  }
  @media (max-width: 40rem) {
    .tools > button.secondary, .secondary > button { display: none; }
    .anchor.secondary { display: contents; }
    .mobile-actions { display: block; }
    .pop .row kbd { display: none; }
    .pop .row kbd + .switch { margin-left: auto; }
  }
  @media (max-width: 63.99rem) {
    .workspace :global(.tabs) { display: none; }
    .tools { left: max(12px, env(safe-area-inset-left)); right: max(12px, env(safe-area-inset-right)); bottom: calc(8px + env(safe-area-inset-bottom)); display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); align-items: center; padding: 0; }
    .tools > .mobile-primary { display: grid; }
    .tools > button, .tools > .anchor > button { width: 100%; height: 44px; }
    .tools > button.secondary, .tools > .anchor.secondary > button { display: none; }
    .tools > .anchor.secondary { display: contents; }
    .mobile-actions { display: block; }
    .tools .pop { right: 0; }
  }
  /* The keyboard replaces the mobile navigation while the note has focus.
     No home-indicator inset is needed above an on-screen keyboard. */
  .workspace.touch-editing { --bottom-chrome: 0px; }
  .touch-editing .scroll { bottom: 0; }
  .touch-editing .tools, .touch-editing .count, .touch-editing :global(.tabs) { visibility: hidden; pointer-events: none; }
  .muted { color: var(--tx-3); font-size: 12.5px; }

  @media (prefers-reduced-motion: no-preference) {
    .workspace { transition: background-color 180ms ease; }
    .tools > button, .anchor > button {
      transition: color 120ms, background-color 120ms, scale 140ms cubic-bezier(.2,.8,.2,1);
    }
    .tools > button:enabled:active, .anchor > button:enabled:active { scale: .92; transition-duration: 55ms; }
    .pop button, .pop label, .pop a { transition: background-color 100ms, color 100ms, box-shadow 140ms; }
    .pop:not([hidden]), dialog[open], .close-undo {
      animation: appear 155ms cubic-bezier(.2,.8,.2,1);
    }
    .pop { transform-origin: top right; }
    @media (max-width: 63.99rem) { .pop { transform-origin: bottom right; } }
  }
  @keyframes appear { from { opacity: .55; scale: .98; } }
  @media (prefers-reduced-motion: reduce) {
    .workspace .tools, .workspace .count, .scroll, .progress, .switch, .switch::after,
    .tools > button, .anchor > button { transition: none; }
  }
</style>
