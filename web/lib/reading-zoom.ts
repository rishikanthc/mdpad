/** Zoom only the document, leaving navigation and controls at their normal size. */
export class ReadingZoom {
  private enabled = false;
  private scale = 1;
  private pinch: { distance: number; scale: number; x: number; y: number } | null = null;
  private frame = 0;
  private pending: { percent: number; x: number; y: number } | null = null;
  private tap: { x: number; y: number; time: number } | null = null;
  private lastTap = { x: 0, y: 0, time: -Infinity };
  private observer: ResizeObserver;
  constructor(private viewport: HTMLElement, private page: HTMLElement, private changed: (percent: number) => void) {
    viewport.addEventListener('touchstart', this.start, {passive:false});
    viewport.addEventListener('touchmove', this.move, {passive:false});
    viewport.addEventListener('touchend', this.end, {passive:false});
    viewport.addEventListener('touchcancel', this.cancel);
    viewport.addEventListener('wheel', this.wheel, {passive:false});
    viewport.addEventListener('dblclick', this.doubleClick);
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(viewport);
  }
  enable(value: boolean) {
    if (this.enabled) this.reset();
    this.enabled = value;
    this.cancel();
    this.lastTap.time = -Infinity;
    this.scale = 1;
    this.layout();
    this.viewport.scrollLeft = 0;
    this.changed(100);
  }
  private layout() {
    this.viewport.classList.toggle('reading', this.enabled);
    this.page.style.width = this.enabled ? `${this.viewport.clientWidth}px` : '';
    this.page.style.zoom = this.enabled ? String(this.scale) : '';
  }
  set(percent: number, x = this.viewport.clientWidth / 2, y = this.viewport.clientHeight / 2) {
    if (!this.enabled || !Number.isFinite(percent)) return;
    const scale = Math.max(.5, Math.min(2, percent / 100));
    if (scale === this.scale) return;
    const ratio = scale / this.scale;
    const viewportRect = this.viewport.getBoundingClientRect();
    const pageRect = this.page.getBoundingClientRect();
    // Anchor to rendered content, not a scroll-height ratio: zoom can change
    // viewport-relative padding and browser scroll anchoring independently.
    const screenY = viewportRect.top + y;
    let line = document.elementFromPoint(viewportRect.left + x, screenY)?.closest<HTMLElement>('.ln');
    if (!line || !this.page.contains(line)) {
      line = null;
      // A center point in a paragraph gap still needs a content anchor.
      for (const candidate of this.page.querySelectorAll<HTMLElement>('.ln')) {
        if (!candidate.getBoundingClientRect().height) continue;
        line = candidate;
        if (candidate.getBoundingClientRect().bottom >= screenY) break;
      }
    }
    const lineRect = line?.getBoundingClientRect();
    const within = lineRect ? (viewportRect.top + y - lineRect.top) / lineRect.height : 0;
    const contentX = (viewportRect.left + x - pageRect.left) / this.scale;
    const top = (this.viewport.scrollTop + y) * ratio - y;
    this.scale = scale;
    this.layout();
    const nextPage = this.page.getBoundingClientRect();
    this.viewport.scrollLeft += nextPage.left + contentX * scale - viewportRect.left - x;
    if (line && lineRect) {
      const next = line.getBoundingClientRect();
      this.viewport.scrollTop += next.top + within * next.height - viewportRect.top - y;
    } else this.viewport.scrollTop = top;
    this.changed(Math.round(scale * 100));
  }
  private schedule(percent: number, x = this.viewport.clientWidth / 2, y = this.viewport.clientHeight / 2) {
    this.pending = { percent: Math.max(50, Math.min(200, percent)), x, y };
    if (!this.frame) this.frame = requestAnimationFrame(() => this.flush());
  }
  private flush() {
    cancelAnimationFrame(this.frame); this.frame = 0;
    const pending = this.pending; this.pending = null;
    if (pending) this.set(pending.percent, pending.x, pending.y);
  }
  reset = () => { this.cancel(); this.set(100); };
  private doubleClick = (e: MouseEvent) => {
    if (!this.enabled) return;
    e.preventDefault(); this.reset();
  };
  private wheel = (e: WheelEvent) => {
    if (!this.enabled || !e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation();
    const rect = this.viewport.getBoundingClientRect();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.viewport.clientHeight : 1);
    this.schedule((this.pending?.percent ?? this.scale * 100) * Math.exp(-Math.max(-100, Math.min(100, delta)) * .0015), e.clientX - rect.left, e.clientY - rect.top);
  };
  private start = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (e.touches.length === 2) {
      e.preventDefault(); this.tap = null; this.lastTap.time = -Infinity;
      this.flush();
      const [a,b] = e.touches;
      this.pinch = {distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),scale:this.scale,x:this.viewport.clientWidth/2,y:this.viewport.clientHeight/2};
    } else if (e.touches.length === 1 && !this.pinch) {
      const t=e.touches[0]; this.tap={x:t.clientX,y:t.clientY,time:performance.now()};
    } else this.cancel();
  };
  private move = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (this.pinch && e.touches.length === 2) {
      e.preventDefault();
      const [a,b]=e.touches, p=this.pinch;
      if (p.distance > 0) this.schedule(p.scale*100*Math.pow(Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/p.distance,.65),p.x,p.y);
    } else if (this.tap && e.touches.length === 1 && Math.hypot(e.touches[0].clientX-this.tap.x,e.touches[0].clientY-this.tap.y)>8) this.tap=null;
  };
  private end = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (this.pinch) { e.preventDefault(); this.flush(); if (!e.touches.length) this.cancel(); return; }
    if (this.tap && !e.touches.length) {
      const tap=this.tap, now=performance.now();
      if (now-tap.time<250 && now-this.lastTap.time<300 && Math.hypot(tap.x-this.lastTap.x,tap.y-this.lastTap.y)<24) {
        e.preventDefault(); this.reset(); this.lastTap.time=-Infinity;
      } else this.lastTap={...tap,time:now};
    }
    this.tap=null;
  };
  private cancel = () => { cancelAnimationFrame(this.frame); this.frame=0; this.pending=null; this.pinch=null; this.tap=null; };
  destroy() {
    this.enable(false); this.observer.disconnect();
    this.viewport.removeEventListener('touchstart',this.start);
    this.viewport.removeEventListener('touchmove',this.move);
    this.viewport.removeEventListener('touchend',this.end);
    this.viewport.removeEventListener('touchcancel',this.cancel);
    this.viewport.removeEventListener('wheel',this.wheel);
    this.viewport.removeEventListener('dblclick',this.doubleClick);
  }
}
