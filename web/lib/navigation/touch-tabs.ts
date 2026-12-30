/** Direct-manipulation paging. No storage, parsing, or layout reads in touchmove. */
export interface PagePreview { element: HTMLElement; destroy(): void }
interface Options {
  scroller: HTMLElement;
  enabled(): boolean;
  prepareEnabled(): boolean;
  ids(): string[];
  active(): string;
  prepare(id: string): Promise<PagePreview>;
  commit(id: string): Promise<void>;
  create(): Promise<void>;
}
interface Drag { x: number; y: number; time: number; lastX: number; lastTime: number; velocity: number; width: number; axis: '' | 'x'; scrollables: { left: number; max: number }[]; left?: string; right?: string }
const NEW_PAGE = '__new_note_preview__';
const creationThreshold = (width: number) => Math.min(140, width * .32);
export class TouchTabs {
  private creationHint?: HTMLDivElement;
  private previews = new Map<string, PagePreview>();
  private generation = 0;
  private drag?: Drag;
  private offset = 0;
  private frame = 0;
  private settling = false;
  private disposed = false;
  private refreshAfter = false;
  private suppressClickUntil = 0;
  constructor(private options: Options) {
    const el = options.scroller;
    el.addEventListener('touchstart', this.start, { passive: true });
    el.addEventListener('touchmove', this.move, { passive: false });
    el.addEventListener('touchend', this.end);
    el.addEventListener('touchcancel', this.cancel);
    el.addEventListener('click', this.click, true);
    el.addEventListener('beforeinput', this.cancel, true);
    window.addEventListener('resize', this.cancel);
    window.visualViewport?.addEventListener('resize', this.cancel);
    document.addEventListener('visibilitychange', this.hidden);
  }
  /** Share an edge control with horizontal paging; vertical movement still
   * belongs to the control. No synthetic events or duplicate gesture state. */
  attachEdge(el: HTMLElement) {
    el.addEventListener('touchstart', this.start, { passive: true });
    el.addEventListener('touchmove', this.move, { passive: false });
    el.addEventListener('touchend', this.end);
    el.addEventListener('touchcancel', this.cancel);
    el.addEventListener('click', this.click, true);
    return () => {
      el.removeEventListener('touchstart', this.start);
      el.removeEventListener('touchmove', this.move);
      el.removeEventListener('touchend', this.end);
      el.removeEventListener('touchcancel', this.cancel);
      el.removeEventListener('click', this.click, true);
    };
  }
  get busy() { return !!this.drag || this.settling; }
  async refresh() {
    if (this.disposed) return;
    if (this.settling) { this.refreshAfter = true; return; }
    if (this.drag) this.reset();
    const generation = ++this.generation;
    this.clearPreviews();
    if (!this.options.prepareEnabled()) return;
    const ids = this.options.ids(), index = ids.indexOf(this.options.active());
    if (index === ids.length - 1) {
      const element = this.options.scroller.cloneNode(false) as HTMLElement;
      element.className = 'pager-preview new-note-preview';
      element.inert = true;
      element.setAttribute('aria-hidden', 'true');
      element.style.visibility = 'hidden';
      const cue = document.createElement('div');
      cue.className = 'new-note-cue'; cue.textContent = 'New note';
      element.append(cue);
      this.options.scroller.after(element);
      this.previews.set(NEW_PAGE, { element, destroy: () => element.remove() });
      this.creationHint = document.createElement('div');
      this.creationHint.className = 'new-note-hint';
      this.creationHint.setAttribute('aria-hidden', 'true');
      this.creationHint.style.visibility = 'hidden';
      element.after(this.creationHint);
    }
    await Promise.all([ids[index - 1], ids[index + 1]].filter(Boolean).map(async id => {
      try {
        const preview = await this.options.prepare(id);
        if (this.disposed || generation !== this.generation) { preview.destroy(); return; }
        preview.element.style.visibility = 'hidden';
        this.previews.set(id, preview);
      } catch { /* Navigation remains available even if a preview cannot be prepared. */ }
    }));
  }
  private clearPreviews() {
    this.creationHint?.remove(); this.creationHint = undefined;
    for (const preview of this.previews.values()) preview.destroy();
    this.previews.clear();
  }
  private reduced() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }
  private start = (event: TouchEvent) => {
    if (event.touches.length !== 1) { this.cancel(); return; }
    if (this.busy || !this.options.enabled()) return;
    const target = event.target as Element;
    if (target.closest('button, input, textarea, select') && !target.closest('.toc-edge')) return;
    // Editing tables belong entirely to the browser's text/scroll gestures:
    // tap places the caret, drag pans, and a held finger selects text. Never
    // take over at an edge (including tables that currently fit the viewport).
    if (target.closest('.sw.on:has(> .tb), .ed.raw .sw:has(> .tb)')) return;
    const scrollables: { left: number; max: number }[] = [];
    for (let el: Element | null = target; el && el !== this.options.scroller; el = el.parentElement) {
      if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) scrollables.push({ left: el.scrollLeft, max: el.scrollWidth - el.clientWidth });
    }
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed) return;
    const point = event.touches[0], rect = this.options.scroller.getBoundingClientRect();
    const ids = this.options.ids(), index = ids.indexOf(this.options.active());
    if (index < 0) return;
    this.drag = { x: point.clientX, y: point.clientY, time: event.timeStamp, lastX: point.clientX, lastTime: event.timeStamp, velocity: 0, width: rect.width, axis: '', scrollables, left: ids[index - 1], right: ids[index + 1] ?? NEW_PAGE };
  };
  private move = (event: TouchEvent) => {
    const d = this.drag;
    if (!d || this.settling) return;
    if (event.touches.length !== 1 || !this.options.enabled()) { this.cancel(); return; }
    const point = event.touches[0], dx = point.clientX - d.x, dy = point.clientY - d.y;
    if (!d.axis) {
      // A held finger belongs to native selection, not navigation.
      if (event.timeStamp - d.time > 280 || Math.abs(dy) > Math.max(10, Math.abs(dx) / 1.35)) { this.cancel(); return; }
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.35) return;
      // Wide tables/code keep their horizontal scrolling while there is room
      // in this direction. At their edge, the same gesture can turn the page.
      if (d.scrollables.some(el => dx < 0 ? el.left < el.max - 1 : el.left > 1)) { this.cancel(); return; }
      if (!event.cancelable) { this.cancel(); return; }
      d.axis = 'x';
      this.options.scroller.classList.add('paging');
      this.options.scroller.style.willChange = 'translate';
      for (const preview of this.previews.values()) {
        preview.element.style.translate = `${this.offset + (preview === this.previews.get(d.left!) ? -d.width : d.width)}px 0`;
        if (!this.reduced()) preview.element.style.visibility = 'visible';
        preview.element.style.willChange = 'translate';
      }
    }
    if (event.cancelable) event.preventDefault();
    else { this.cancel(); return; }
    const dt = event.timeStamp - d.lastTime;
    if (dt > 0) d.velocity = (point.clientX - d.lastX) / dt;
    d.lastX = point.clientX; d.lastTime = event.timeStamp;
    const neighbor = dx < 0 ? d.right : d.left;
    if (neighbor === NEW_PAGE) {
      // Keep the edge's rubber-band feel, then progressively yield after the
      // deliberate distance threshold. Velocity alone never creates a note.
      const distance = Math.abs(dx), threshold = creationThreshold(d.width);
      const resisted = 64 * (1 - Math.exp(-Math.min(distance, threshold) / 200));
      const extra = Math.max(0, distance - threshold);
      this.offset = -Math.min(d.width, resisted + extra * (1 - Math.exp(-extra / 90)));
    } else this.offset = neighbor ? Math.max(-d.width, Math.min(d.width, dx)) : Math.sign(dx) * 64 * (1 - Math.exp(-Math.abs(dx) / 200));
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  };
  private draw() {
    const d = this.drag;
    if (this.creationHint) {
      const show = d && d.right === NEW_PAGE && this.offset < 0 && !this.settling;
      this.creationHint.style.visibility = show ? 'visible' : 'hidden';
      if (show) this.creationHint.textContent = d.x - d.lastX >= creationThreshold(d.width) ? 'Release to create' : 'Pull for a new note';
    }
    if (!d || this.reduced()) return;
    this.options.scroller.style.translate = `${this.offset}px 0`;
    for (const [id, preview] of this.previews) preview.element.style.translate = `${this.offset + (id === d.left ? -d.width : d.width)}px 0`;
  }
  private end = (event: TouchEvent) => {
    const d = this.drag;
    if (!d || this.settling) return;
    if (event.touches.length || !d.axis) { this.cancel(); return; }
    if (event.cancelable) event.preventDefault();
    this.suppressClickUntil = performance.now() + 450;
    // Ignore stale momentum if the user pauses before lifting their finger.
    const velocity = event.timeStamp - d.lastTime < 100 ? d.velocity : 0;
    const next = this.offset < 0 ? d.right : d.left;
    const flick = Math.abs(this.offset) > 30 && Math.abs(velocity) > .45 && Math.sign(velocity) === Math.sign(this.offset);
    const commit = next && (next === NEW_PAGE
      ? d.x - d.lastX >= creationThreshold(d.width)
      : Math.abs(this.offset) > d.width * .27 || flick);
    void this.settle(commit ? next : undefined, velocity * 1000);
  };
  private async settle(id: string | undefined, velocity: number) {
    const d = this.drag!;
    this.settling = true;
    if (this.creationHint) this.creationHint.style.visibility = 'hidden';
    cancelAnimationFrame(this.frame); this.frame = 0;
    const target = id ? (id === d.right ? -d.width : d.width) : 0;
    if (!this.reduced()) await new Promise<void>(resolve => {
      this.animationDone = resolve;
      let previous = performance.now();
      const started = previous;
      const tick = (time: number) => {
        const dt = Math.min(.025, (time - previous) / 1000); previous = time;
        velocity += ((target - this.offset) * 520 - velocity * 44) * dt;
        this.offset += velocity * dt;
        this.draw();
        if (time - started > 650 || (Math.abs(target - this.offset) < .3 && Math.abs(velocity) < 3)) {
          this.offset = target; this.draw(); this.frame = 0; this.animationDone = undefined; resolve();
        } else this.frame = requestAnimationFrame(tick);
      };
      this.frame = requestAnimationFrame(tick);
    });
    if (this.drag !== d || this.disposed) return;
    if (id) {
      // The fully rendered incoming preview covers storage/save latency.
      try {
        if (id === NEW_PAGE) await this.options.create();
        else await this.options.commit(id);
      } finally { this.reset(); }
    } else this.reset();
  }
  private animationDone?: () => void;
  private reset() {
    if (this.creationHint) this.creationHint.style.visibility = 'hidden';
    cancelAnimationFrame(this.frame); this.frame = 0;
    this.animationDone?.(); this.animationDone = undefined;
    this.options.scroller.style.translate = '';
    this.options.scroller.style.willChange = '';
    this.options.scroller.classList.remove('paging');
    for (const preview of this.previews.values()) {
      preview.element.style.visibility = 'hidden';
      preview.element.style.willChange = '';
    }
    this.drag = undefined; this.settling = false;
    if (this.refreshAfter) { this.refreshAfter = false; void this.refresh(); }
  }
  private cancel = () => { this.reset(); };
  private hidden = () => { if (document.hidden) this.cancel(); };
  private click = (event: MouseEvent) => {
    if (performance.now() < this.suppressClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  destroy() {
    this.disposed = true; this.generation++; this.reset(); this.clearPreviews();
    const el = this.options.scroller;
    el.removeEventListener('touchstart', this.start);
    el.removeEventListener('touchmove', this.move);
    el.removeEventListener('touchend', this.end);
    el.removeEventListener('touchcancel', this.cancel);
    el.removeEventListener('click', this.click, true);
    el.removeEventListener('beforeinput', this.cancel, true);
    window.removeEventListener('resize', this.cancel);
    window.visualViewport?.removeEventListener('resize', this.cancel);
    document.removeEventListener('visibilitychange', this.hidden);
  }
}
