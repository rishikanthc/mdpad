/** A normal click remains the drawer; a deliberate hold starts the experiment. */
export type HoldTabs = (anchor: HTMLElement, pointerId: number) => void;
const holding = new Set<HTMLElement>();
export function holdTabs(node: HTMLElement, open: HoldTabs) {
  let timer = 0, pointer = -1, x = 0, y = 0, suppressUntil = 0;
  function cancel() {
    clearTimeout(timer); timer = 0; pointer = -1;
    holding.delete(node);
    document.documentElement.classList.toggle('tab-gesture', holding.size > 0);
  }
  function clearSelection() {
    const selection = window.getSelection();
    if (pointer !== -1 && !timer && selection && !selection.isCollapsed) selection.removeAllRanges();
  }
  function down(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    e.preventDefault(); // Do not focus the button or begin a native selection drag.
    cancel(); pointer = e.pointerId; x = e.clientX; y = e.clientY;
    holding.add(node); document.documentElement.classList.add('tab-gesture');
    timer = window.setTimeout(() => {
      timer = 0;
      suppressUntil = performance.now() + 600;
      clearSelection();
      node.setPointerCapture(pointer);
      open(node, pointer);
    }, 350);
  }
  function move(e: PointerEvent) {
    if (timer && e.pointerId === pointer && Math.hypot(e.clientX - x, e.clientY - y) > 12) { suppressUntil = performance.now() + 600; cancel(); }
  }
  function end(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    const tap = !!timer && e.type === 'pointerup' && e.pointerType === 'touch';
    // touchstart is cancelled below, so iOS won't synthesize a click. Restore
    // only a genuine short tap, through the same existing drawer click handler.
    if (!timer || e.pointerType === 'touch') suppressUntil = performance.now() + 600;
    cancel();
    if (tap) node.click();
  }
  function abort() { if (pointer !== -1) suppressUntil = performance.now() + 600; cancel(); }
  function key(e: KeyboardEvent) { if (e.key === 'Escape' || e.key === 'Tab') abort(); }
  function click(e: MouseEvent) {
    if (e.detail && performance.now() < suppressUntil) { e.preventDefault(); e.stopImmediatePropagation(); }
  }
  function context(e: Event) { e.preventDefault(); }
  function touchStart(e: TouchEvent) {
    // WebKit's long-press selection/callout recognizer is not reliably stopped
    // by pointer capture or touch-action alone. Scope this to the trigger.
    if (e.touches.length === 1) e.preventDefault();
  }
  function select(e: Event) { if (pointer !== -1) e.preventDefault(); }
  node.addEventListener('pointerdown', down);
  node.addEventListener('touchstart', touchStart, { passive: false });
  node.addEventListener('click', click, true);
  node.addEventListener('contextmenu', context);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', abort);
  window.addEventListener('resize', abort);
  window.addEventListener('keydown', key, true);
  document.addEventListener('selectstart', select, true);
  document.addEventListener('selectionchange', clearSelection);
  return { update(next: HoldTabs) { open = next; }, destroy() {
    cancel(); node.removeEventListener('pointerdown', down); node.removeEventListener('touchstart', touchStart);
    node.removeEventListener('click', click, true); node.removeEventListener('contextmenu', context);
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end); window.removeEventListener('blur', abort);
    window.removeEventListener('resize', abort); window.removeEventListener('keydown', key, true);
    document.removeEventListener('selectstart', select, true); document.removeEventListener('selectionchange', clearSelection);
  } };
}
