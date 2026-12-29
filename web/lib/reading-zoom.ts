/** Zoom only the document, leaving navigation and controls at their normal size. */
export class ReadingZoom {
  private enabled = false;
  private scale = 1;
  private pinch: { distance: number; scale: number; x: number; y: number } | null = null;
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
    const ratio = scale / this.scale;
    const left = (this.viewport.scrollLeft + x) * ratio - x;
    const top = (this.viewport.scrollTop + y) * ratio - y;
    this.scale = scale;
    this.layout();
    this.viewport.scrollLeft = left;
    this.viewport.scrollTop = top;
    this.changed(Math.round(scale * 100));
  }
  reset = () => this.set(100);
  private doubleClick = (e: MouseEvent) => {
    if (!this.enabled) return;
    e.preventDefault(); this.reset();
  };
  private wheel = (e: WheelEvent) => {
    if (!this.enabled || !e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation();
    const rect = this.viewport.getBoundingClientRect();
    this.set(this.scale * 100 * Math.exp(-e.deltaY * .005), e.clientX - rect.left, e.clientY - rect.top);
  };
  private start = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (e.touches.length === 2) {
      e.preventDefault(); this.tap = null; this.lastTap.time = -Infinity;
      const [a,b] = e.touches, rect = this.viewport.getBoundingClientRect();
      this.pinch = {distance:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),scale:this.scale,x:(a.clientX+b.clientX)/2-rect.left,y:(a.clientY+b.clientY)/2-rect.top};
    } else if (e.touches.length === 1 && !this.pinch) {
      const t=e.touches[0]; this.tap={x:t.clientX,y:t.clientY,time:performance.now()};
    } else this.cancel();
  };
  private move = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (this.pinch && e.touches.length === 2) {
      e.preventDefault();
      const [a,b]=e.touches, p=this.pinch;
      if (p.distance > 0) this.set(p.scale*100*Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/p.distance,p.x,p.y);
    } else if (this.tap && e.touches.length === 1 && Math.hypot(e.touches[0].clientX-this.tap.x,e.touches[0].clientY-this.tap.y)>8) this.tap=null;
  };
  private end = (e: TouchEvent) => {
    if (!this.enabled) return;
    if (this.pinch) { e.preventDefault(); if (!e.touches.length) this.cancel(); return; }
    if (this.tap && !e.touches.length) {
      const tap=this.tap, now=performance.now();
      if (now-tap.time<250 && now-this.lastTap.time<300 && Math.hypot(tap.x-this.lastTap.x,tap.y-this.lastTap.y)<24) {
        e.preventDefault(); this.reset(); this.lastTap.time=-Infinity;
      } else this.lastTap={...tap,time:now};
    }
    this.tap=null;
  };
  private cancel = () => { this.pinch=null; this.tap=null; };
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
