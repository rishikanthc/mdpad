// The live-preview editor: Markdown styled in place, its markup hidden
// except around the caret. No framework, no editor library; zmd is the only
// parser.
//
// The surface is a contenteditable <div> holding one element per segment
// (see src/wasm.zig): a top-level block and the blank lines after it, as one
// <div class="ln"> per source line. Every source character is in exactly one
// text node, in order, so DOM positions and text offsets map both ways by
// counting characters (`posOf`, `pointAt`).
//
// The browser keeps the caret, the selection, scrolling and spellcheck. The
// editor owns the text: it cancels every `beforeinput`, applies the edit to
// zmd, re-renders the segments zmd says changed and puts the caret back.
// What it cannot cancel (IME composition, some mobile keyboards) it reads
// back from the DOM afterwards and diffs (`reconcile`).

import type { Change, Segment, Zmd } from '../zmd';
import * as cmd from './commands';
import { History, type Kind, type Sel } from './history';
import { diagrams, sanitize, showImages, typeset, type ImageSource } from './widgets';
import { finishDiagramPaste, smartPaste } from './paste';

export interface EditorOptions {
  /** The element that scrolls (defaults to the surface's parent). */
  scroller?: HTMLElement;
  /** After every change to the text; `ms` is the edit's cost. */
  onChange?: (ms: number) => void;
  onSelect?: (sel: Sel) => void;
  /** Cmd/Ctrl-click on a link or wiki link. */
  onLink?: (href: string) => void;
  onWiki?: (target: string) => void;
  /** The address of an image kept in the browser (`img:<id>` in the note). */
  image?: ImageSource;
  /** Keep dropped or pasted image files; their URLs for the note, in order. */
  onFiles?: (files: File[]) => Promise<string[]>;
}

type SegEl = HTMLDivElement & { _i: number };

const CHUNK = 64;

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export class Editor {
  readonly root: HTMLDivElement;
  private scroller: HTMLElement;
  private o: EditorOptions;
  private z: Zmd;
  private text = '';
  private segs: SegEl[] = [];
  private lens: number[] = [];
  private starts: number[] = [0];
  private dirtyFrom = 0;
  private hist = new History();
  private sel: Sel = [0, 0];
  private tpl = document.createElement('template');
  private mo: MutationObserver;
  private composing = false;
  /** Foreign DOM mutations not yet reconciled. */
  private pending: MutationRecord[] = [];
  private pointerDown = false;
  private scrollQueued = false;
  // What is revealed now.
  private onLines: Element[] = [];
  private onSegs: Element[] = [];
  private onEls: Element[] = [];
  private onChunks: Element[] = [];
  private raf = 0;
  /** Keep the caret's line at a fixed height (40% of the view). */
  typewriter = false;
  private locked = false;
  get readOnly() { return this.locked; }
  set readOnly(value: boolean) {
    if (value === this.locked) return;
    if (value) {
      this.reconcile();
      this.composing = false;
      this.root.blur();
      this.clearActive();
      this.pointerDown = false;
    }
    this.locked = value;
    this.root.contentEditable = String(!value);
    this.root.setAttribute('aria-readonly', String(value));
  }
  /** The last caret move came from the mouse (typewriter mode leaves those alone). */
  private viaPointer = false;

  constructor(root: HTMLDivElement, z: Zmd, o: EditorOptions = {}) {
    this.root = root;
    this.z = z;
    this.o = o;
    this.scroller = o.scroller ?? root.parentElement!;
    root.contentEditable = 'true';
    root.classList.add('ed');
    root.setAttribute('role', 'textbox');
    root.setAttribute('aria-multiline', 'true');
    root.translate = false;
    if (!root.hasAttribute('spellcheck')) root.spellcheck = false;

    this.mo = new MutationObserver((recs) => {
      this.pending.push(...recs);
      if (!this.composing) this.reconcile();
    });
    this.mo.observe(root, { childList: true, subtree: true, characterData: true });

    root.addEventListener('beforeinput', this.onBeforeInput);
    root.addEventListener('keydown', this.onKeyDown);
    root.addEventListener('compositionstart', this.onCompStart);
    root.addEventListener('compositionend', this.onCompEnd);
    root.addEventListener('copy', this.onCopy);
    root.addEventListener('cut', this.onCut);
    root.addEventListener('paste', this.onPaste);
    root.addEventListener('dragstart', this.onDragStart);
    this.scroller.addEventListener('wheel', this.onWheel, { passive: false });
    this.scroller.addEventListener('pointerdown', this.stopScroll, true);
    this.scroller.addEventListener('keydown', this.stopScroll, true);
    // On the scroller: an image dropped in the margins goes in too.
    this.scroller.addEventListener('drop', this.onDrop);
    this.scroller.addEventListener('dragover', this.onDragOver);
    this.scroller.addEventListener('dragleave', this.onDragLeave);
    root.addEventListener('mousedown', this.onMouseDown);
    root.addEventListener('click', this.onClick);
    root.addEventListener('focus', this.onFocus);
    root.addEventListener('blur', this.onBlur);
    // Touch compatibility mousedown runs AFTER pointerup. Pair it with
    // mouseup, otherwise a tap leaves .press (and the hidden caret) stuck.
    window.addEventListener('mouseup', this.onPressEnd, true);
    window.addEventListener('pointercancel', this.onPressEnd, true);
    document.addEventListener('selectionchange', this.onSelectionChange);
  }

  destroy() {
    this.mo.disconnect();
    window.removeEventListener('mouseup', this.onPressEnd, true);
    window.removeEventListener('pointercancel', this.onPressEnd, true);
    document.removeEventListener('selectionchange', this.onSelectionChange);
    cancelAnimationFrame(this.raf);
    if (this.slices) clearTimeout(this.slices.timer);
    this.mark?.remove();
    this.stopScroll();
    this.scroller.removeEventListener('wheel', this.onWheel);
    this.scroller.removeEventListener('pointerdown', this.stopScroll, true);
    this.scroller.removeEventListener('keydown', this.stopScroll, true);
    this.scroller.removeEventListener('drop', this.onDrop);
    this.scroller.removeEventListener('dragover', this.onDragOver);
    this.scroller.removeEventListener('dragleave', this.onDragLeave);
  }

  // ---------------------------------------------------------------- API

  /** Never patch the DOM while a native keyboard owns an unfinished edit. */
  get acceptingDictation() {
    return !this.locked && !this.composing && !this.pending.length;
  }

  get value() {
    return this.text;
  }
  /** [start, end], read from the DOM (selectionchange is handled a frame late). */
  get selection(): Sel {
    if (document.activeElement === this.root) {
      const s = this.domSel();
      if (s) this.sel = s;
    }
    return [Math.min(...this.sel), Math.max(...this.sel)] as Sel;
  }

  /** Replace the document (no undo). */
  load(text: string, sel = 0) {
    this.stopScroll();
    text = text.replace(/\r\n?/g, '\n');
    this.text = text;
    this.hist.clear();
    this.clearActive();
    this.patch(this.z.setText(text));
    this.select(Math.min(sel, text.length), undefined, document.activeElement === this.root);
  }

  /** Swap in another undo history (one per tab); returns the one it replaces. */
  swapHistory(h: History): History {
    const old = this.hist;
    this.hist = h;
    return old;
  }

  get scrollTop() {
    return this.scroller.scrollTop / (this.locked ? Number(this.root.dataset.readingScale) || 1 : 1);
  }
  set scrollTop(v: number) {
    this.stopScroll();
    this.scroller.scrollTop = v * (this.locked ? Number(this.root.dataset.readingScale) || 1 : 1);
  }

  setOptions(opts: number) {
    const s = this.selection;
    this.clearActive();
    this.patch(this.z.setOptions(opts));
    this.select(s[0], s[1], false);
  }

  /** Typeset new segments' math and show their kept images; the widgets' DOM changes are ours. */
  private math(els: Element[]) {
    typeset(this.root, els, () => this.mo.takeRecords());
    showImages(els, this.o.image);
    diagrams(els, () => this.mo.takeRecords());
  }

  /** Number the figure and table captions and the labelled equations, in
   *  order (`data-n`, drawn by CSS as "Figure 2." and "(3)"; a caption's
   *  later lines carry its classes too), and label the cross-references:
   *  `[@fig-x]` reads "Figure 2", `[@eq-x]` "Equation 3", `[@some-heading]`
   *  the heading's text, off the caret (`data-label`). A heading answers to
   *  its `{#id}` and to its slug (GitHub's: lower case, spaces to hyphens,
   *  punctuation gone). One that names nothing stays as written. */
  private number() {
    let f = 0;
    let t = 0;
    let q = 0;
    const labels = new Map<string, string>();
    const put = (id: string | null, label: string) => {
      if (id && !labels.has(id)) labels.set(id, label);
    };
    const nums = (el: Element, n: number) => {
      const v = String(n);
      if (el.getAttribute('data-n') !== v) el.setAttribute('data-n', v);
    };
    for (const l of this.root.querySelectorAll('.ln.fc, .ln.tc, .bw.eq, .ln.h1, .ln.h2, .ln.h3, .ln.h4, .ln.h5, .ln.h6')) {
      const c = l.classList;
      if (c.contains('eq')) {
        nums(l, ++q);
        put(l.getAttribute('data-id'), 'Equation ' + q);
      } else if (c.contains('fc') || c.contains('tc')) {
        const fig = c.contains('fc');
        if (l.previousElementSibling?.classList.contains(fig ? 'fc' : 'tc')) continue;
        const n = fig ? ++f : ++t;
        nums(l, n);
        put(l.getAttribute('data-id'), (fig ? 'Figure ' : 'Table ') + n);
      } else {
        // A heading: its text, without its markup and `{…}`.
        let text = '';
        const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (!n.parentElement!.closest('.lm, .attr, .mk, .w')) text += n.nodeValue;
        text = text.trim();
        if (!text) continue;
        put(l.getAttribute('data-id'), text);
        put(Editor.slug(text), text);
      }
    }
    for (const x of this.root.querySelectorAll('.el.xref')) {
      const id = x.querySelector('.xt')?.textContent ?? '';
      const label = labels.get(id);
      if (label == null) x.removeAttribute('data-label');
      else if (x.getAttribute('data-label') !== label) x.setAttribute('data-label', label);
    }
  }

  /** Focus the note, the caret where it was; `scroll`: bring it into view. */
  focus(scroll = true) {
    if (this.locked) return;
    this.root.focus({ preventScroll: true });
    this.select(this.sel[0], this.sel[1], scroll);
  }

  /** Select [a, b] (UTF-16 offsets; b is the focus) and scroll to it. */
  select(a: number, b = a, scroll = true) {
    const n = this.text.length;
    a = Math.max(0, Math.min(a, n));
    b = Math.max(0, Math.min(b, n));
    this.sel = [a, b];
    // Markup shows around the caret only while there is a caret.
    if (this.hasFocus()) this.reveal(Math.min(a, b), Math.max(a, b));
    if (document.activeElement === this.root || scroll) {
      const [an, ao] = this.pointAt(a);
      const [fn, fo] = a === b ? [an, ao] : this.pointAt(b);
      const ds = document.getSelection();
      if (ds && (ds.anchorNode !== an || ds.anchorOffset !== ao || ds.focusNode !== fn || ds.focusOffset !== fo)) {
        ds.setBaseAndExtent(an, ao, fn, fo);
      }
    }
    if (scroll) this.queueScroll();
    this.o.onSelect?.(this.sel);
  }

  private motionFrame = 0;
  private wheelTarget: number | null = null;
  private stopScroll = () => {
    cancelAnimationFrame(this.motionFrame);
    this.motionFrame = 0;
    this.wheelTarget = null;
  };

  private glide(target: () => number, duration: number) {
    this.stopScroll();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.scroller.scrollTop = target();
      return;
    }
    const from = this.scroller.scrollTop;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      this.scroller.scrollTop = from + (target() - from) * (1 - (1 - t) ** 3);
      if (t < 1) this.motionFrame = requestAnimationFrame(step);
      else this.stopScroll();
    };
    this.motionFrame = requestAnimationFrame(step);
  }

  private onWheel = (e: WheelEvent) => {
    // Some mice report a fixed pixel notch. Leave continuous pixel streams,
    // zoom and sideways swipes to the browser.
    const mode = e.deltaMode;
    const dy = e.deltaY;
    const pixel = mode === WheelEvent.DOM_DELTA_PIXEL;
    const notch = Math.abs(dy) === 100 || Math.abs(dy) === 120;
    if (!e.cancelable || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ||
        e.deltaX || !dy || (pixel && !notch) ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.stopScroll();
      return;
    }
    const view = this.scroller;
    const unit = pixel ? 1 : mode === WheelEvent.DOM_DELTA_PAGE ? view.clientHeight : parseFloat(getComputedStyle(this.root).lineHeight);
    const top = Math.max(0, Math.min(view.scrollHeight - view.clientHeight, (this.wheelTarget ?? view.scrollTop) + dy * unit));
    e.preventDefault();
    this.glide(() => top, 125);
    this.wheelTarget = top;
  };

  /** Scroll so that offset `at` is near the top. */
  scrollToOffset(at: number) {
    const [node] = this.pointAt(at);
    const el = node instanceof Element ? node : node.parentElement!;
    const line = el.closest('.ln') ?? el;
    // Offscreen chunks can change height as they enter the viewport.
    this.glide(() => {
      const top = line.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop;
      return Math.max(0, Math.min(top - 80, this.scroller.scrollHeight - this.scroller.clientHeight));
    }, 165);
  }

  /** The text offset of what sits at window height `y` (client px) in the
   *  column, or -1 if nothing of the note is there. */
  offsetAtY(y: number): number {
    const box = this.root.getBoundingClientRect();
    if (y < box.top) return -1;
    const el = document.elementFromPoint(box.left + box.width / 2, y);
    if (!el || !this.root.contains(el)) return -1;
    // The column's padding: above the text, or past its end.
    if (el === this.root) return y > box.top + box.height / 2 ? this.text.length : -1;
    return this.posOf(el, 0) ?? -1;
  }

  /** Make an edit as the user would: undoable, caret after it. */
  apply(at: number, del: number, ins: string, sel?: Sel, kind: Kind = 'other') {
    if (this.locked) return;
    const t0 = performance.now();
    ins = ins.replace(/\r\n?/g, '\n');
    const before = this.sel.slice() as Sel;
    const after: Sel = sel ?? [at + ins.length, at + ins.length];
    this.hist.record({ at, removed: this.text.slice(at, at + del), inserted: ins, before, after, kind, time: t0 });
    this.splice(at, del, ins);
    // Moving a DOM selection into an unfocused contenteditable can summon
    // the mobile keyboard. Speech keeps an internal caret until the user taps.
    this.select(after[0], after[1], kind !== 'dictation' || document.activeElement === this.root);
    this.o.onChange?.(performance.now() - t0);
  }

  undo() {
    if (this.locked) return;
    const s = this.hist.undo();
    if (!s) return;
    const t0 = performance.now();
    this.splice(s.at, s.inserted.length, s.removed);
    this.select(s.before[0], s.before[1]);
    this.o.onChange?.(performance.now() - t0);
  }

  redo() {
    if (this.locked) return;
    const s = this.hist.redo();
    if (!s) return;
    const t0 = performance.now();
    this.splice(s.at, s.removed.length, s.inserted);
    this.select(s.after[0], s.after[1]);
    this.o.onChange?.(performance.now() - t0);
  }

  /** The selection (or the whole note) as Markdown, or as plain text with the markup gone. */
  copyText(plain: boolean): string {
    const [a, b] = this.selection;
    const md = a === b ? this.text : this.text.slice(a, b);
    if (!plain) return md;
    // Rendered by zmd, read back as text (DOMParser runs nothing).
    const doc = new DOMParser().parseFromString(this.z.htmlOf(md).replace(/<\/(p|h[1-6]|pre|blockquote|ul|ol|table|figure|figcaption|section)>/g, '$&\n'), 'text/html');
    for (const back of doc.querySelectorAll('a.back')) back.remove(); // footnotes' ↩
    return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  /** Formatting and structure commands (the toolbar and shortcuts). */
  command(name: 'bold' | 'italic' | 'code' | 'strike' | 'link' | 'task' | 'heading' | 'indent' | 'outdent') {
    const [s, e] = this.selection;
    const t = this.text;
    const r =
      name === 'bold' ? cmd.wrap(t, s, e, '**')
      : name === 'italic' ? cmd.wrap(t, s, e, '*')
      : name === 'code' ? cmd.wrap(t, s, e, '`')
      : name === 'strike' ? cmd.wrap(t, s, e, '~~')
      : name === 'link' ? cmd.link(t, s, e)
      : name === 'task' ? cmd.toggleTask(t, s)
      : name === 'heading' ? cmd.heading(t, s)
      : cmd.indent(t, s, e, name === 'outdent');
    if (r) {
      this.hist.break();
      this.apply(r.at, r.del, r.ins, r.sel);
      this.hist.break();
    }
  }

  /** A heading's id as GitHub makes it. */
  static slug(t: string) {
    return t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');
  }

  // ---------------------------------------------------------- rendering

  /** Apply an edit to the text and zmd, and re-render what it changed. */
  private splice(at: number, del: number, ins: string) {
    this.text = this.text.slice(0, at) + ins + this.text.slice(at + del);
    this.patch(this.z.edit(at, del, ins));
  }

  private patch(ch: Change, force?: [number, number]) {
    if (ch.full && !force && this.slices) {
      // Everything is replaced: drop the unfinished load.
      clearTimeout(this.slices.timer);
      this.slices = null;
    }
    this.flushAll();
    let a = ch.full ? 0 : ch.a;
    let bOld = ch.full ? this.segs.length : ch.bOld;
    let bNew = ch.full ? ch.count : ch.bNew;
    if (force) {
      // Also replace segments the DOM changed behind our back ([fa, fb) in
      // the old numbering; segments after bOld shift by bNew - bOld).
      const d = bNew - bOld;
      a = Math.min(a, force[0]);
      bOld = Math.max(bOld, force[1]);
      bNew = bOld + d;
    }
    const fresh = this.z.render(a, bNew);
    if (a === 0 && bOld === this.segs.length && fresh.length > 4 * CHUNK) {
      this.loadSliced(fresh);
      this.number();
      this.after(0);
      return;
    }
    // Captions numbered before or after: the numbers may have moved.
    // Captions, equations, references or headings before or after: numbers
    // and labels may have moved (headings matter only if something refers).
    const NUMBERED = /ln[^"]* (fc|tc)\b|bw eq|el xref/;
    const HEAD = /class="ln[^"]* h[1-6]\b/;
    let caps = fresh.some((sg) => NUMBERED.test(sg.html));
    for (let i = a; i < bOld && !caps; i++) caps = !!this.segs[i]?.querySelector('.fc, .tc, .eq, .xref');
    if (!caps && (fresh.some((sg) => HEAD.test(sg.html)) || this.segs.slice(a, bOld).some((e) => e?.querySelector('.h1, .h2, .h3, .h4, .h5, .h6')))) {
      caps = !!this.root.querySelector('.el.xref');
    }
    let html = '';
    for (const s of fresh) html += s.widget ? `<div class="seg sw">${s.html}</div>` : `<div class="seg">${s.html}</div>`;
    this.tpl.innerHTML = html;
    const frag = this.tpl.content;
    const els = Array.from(frag.children) as SegEl[];
    for (let i = 0; i < fresh.length; i++) if (fresh[i].widget) sanitize(els[i].firstElementChild!);
    this.place(a, bOld, els);
    this.math(els);
    this.segs.splice(a, bOld - a, ...els);
    this.lens.splice(a, bOld - a, ...fresh.map((s) => s.len));
    for (let i = a; i < this.segs.length; i++) this.segs[i]._i = i;
    if (caps) this.number();
    this.after(a);
  }

  private after(a: number) {
    this.dirtyFrom = Math.min(this.dirtyFrom, a);
    this.root.classList.toggle('empty', this.text.length === 0);
    // Our own mutations are not news.
    this.mo.takeRecords();
    // Revealed elements may have been replaced.
    this.onLines = this.onLines.filter((e) => e.isConnected);
    this.onSegs = this.onSegs.filter((e) => e.isConnected);
    this.onEls = this.onEls.filter((e) => e.isConnected);
    this.onChunks = this.onChunks.filter((e) => e.isConnected);
  }

  /**
   * Put new segment elements in place of segments [a, bOld). Segments live
   * in chunks of ~CHUNK, each `content-visibility: auto`, so the browser
   * skips layout and paint for the ones off screen.
   */
  private place(a: number, bOld: number, els: SegEl[]) {
    const mk = (kids: Element[]) => {
      const c = document.createElement('div');
      c.className = 'chunk';
      c.append(...kids);
      return c;
    };
    if (a === 0 && bOld === this.segs.length) {
      this.root.textContent = '';
      for (let i = 0; i < els.length; i += CHUNK) this.root.append(mk(els.slice(i, i + CHUNK)));
      return;
    }
    const ref = this.segs[bOld] ?? null;
    let parent = (ref ?? this.segs[a - 1])?.parentElement ?? null;
    const emptied = new Set<HTMLElement>();
    for (let i = a; i < bOld; i++) {
      const p = this.segs[i].parentElement!;
      this.segs[i].remove();
      if (!p.firstChild) emptied.add(p);
    }
    if (!parent || !parent.isConnected) {
      parent = mk([]);
      this.root.insertBefore(parent, ref?.parentElement ?? null);
    }
    parent.insertBefore(this.tpl.content, ref && ref.parentElement === parent ? ref : null);
    for (const p of emptied) if (!p.firstChild) p.remove();
    if (!parent.firstChild) parent.remove();
    else if (parent.childElementCount > 2 * CHUNK) {
      const kids = Array.from(parent.children);
      let after: Element = parent;
      for (let i = CHUNK; i < kids.length; i += CHUNK) {
        const c = mk(kids.slice(i, i + CHUNK));
        after.after(c);
        after = c;
      }
    }
  }

  // ---- time-sliced loading of long documents ----
  //
  // A long note's chunks start empty, sized by an estimate; the chunk the
  // caret needs is built at once, the rest in short background tasks,
  // nearest first. Anything that needs the whole DOM (an edit, a repair)
  // finishes the job synchronously first.

  private slices: { chunks: HTMLElement[]; html: string[]; left: number; near: number; timer: number } | null = null;

  private loadSliced(fresh: Segment[]) {
    if (this.slices) clearTimeout(this.slices.timer);
    this.root.textContent = '';
    const n = fresh.length;
    this.segs = new Array(n);
    this.lens = fresh.map((s) => s.len);
    const chunks: HTMLElement[] = [];
    const html: string[] = [];
    for (let c = 0; c * CHUNK < n; c++) {
      let h = '';
      let lines = 0;
      for (let i = c * CHUNK; i < Math.min(n, (c + 1) * CHUNK); i++) {
        const sg = fresh[i];
        h += sg.widget ? `<div class="seg sw">${sg.html}</div>` : `<div class="seg">${sg.html}</div>`;
        lines += Math.ceil(sg.len / 90) + 1;
      }
      const el = document.createElement('div');
      el.className = 'chunk';
      el.style.containIntrinsicSize = `auto ${lines * 26}px`;
      chunks.push(el);
      html.push(h);
    }
    this.root.append(...chunks);
    this.slices = { chunks, html, left: chunks.length, near: 0, timer: 0 };
    this.fill(0);
    this.schedule();
  }

  private fill(c: number) {
    const p = this.slices;
    if (!p || !p.html[c]) return;
    this.tpl.innerHTML = p.html[c];
    p.html[c] = '';
    const els = Array.from(this.tpl.content.children) as SegEl[];
    for (let j = 0; j < els.length; j++) {
      const el = els[j];
      el._i = c * CHUNK + j;
      this.segs[el._i] = el;
      if (el.classList.contains('sw')) sanitize(el.firstElementChild!);
    }
    p.chunks[c].append(this.tpl.content);
    this.math(els);
    if (els.some((e) => e.querySelector('.fc, .tc, .eq, .xref'))) this.number();
    p.chunks[c].style.containIntrinsicSize = '';
    this.mo.takeRecords();
    if (--p.left === 0) {
      clearTimeout(p.timer);
      this.slices = null;
    }
  }

  private schedule() {
    const p = this.slices;
    if (!p) return;
    p.timer = window.setTimeout(() => {
      const t0 = performance.now();
      // Outward from the chunk last asked for.
      for (let d = 0; this.slices && performance.now() - t0 < 6 && d <= p.chunks.length; ) {
        const lo = p.near - d;
        const hi = p.near + d;
        if (lo >= 0 && p.html[lo]) this.fill(lo);
        else if (hi < p.chunks.length && p.html[hi]) this.fill(hi);
        else d++;
      }
      this.schedule();
    });
  }

  private flushAll() {
    const p = this.slices;
    if (!p) return;
    for (let c = 0; c < p.chunks.length && this.slices; c++) this.fill(c);
  }

  /** Segment element i, built now if its chunk is still pending. */
  private seg(i: number): SegEl | undefined {
    if (!this.segs[i] && this.slices && i < this.segs.length) {
      this.slices.near = Math.floor(i / CHUNK);
      this.fill(this.slices.near);
    }
    return this.segs[i];
  }

  /** Offset of the end of segment i's last line. */
  private segEnd(i: number): number {
    return this.start(i) + this.lens[i] - (i < this.segs.length - 1 && this.lens[i] > 0 ? 1 : 0);
  }

  private start(i: number): number {
    if (this.dirtyFrom <= i) {
      const st = this.starts;
      st.length = this.segs.length + 1;
      for (let k = Math.max(1, this.dirtyFrom); k <= this.segs.length; k++) st[k] = st[k - 1] + this.lens[k - 1];
      this.dirtyFrom = Infinity;
    }
    return this.starts[i];
  }

  /** The segment holding offset `at` (the last one starting at or before it). */
  private segAt(at: number): number {
    this.start(0);
    const st = this.starts;
    let lo = 0;
    let hi = this.segs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (st[mid] <= at) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }

  /** The line of `seg` holding segment-relative offset `rel`. */
  private lineAt(seg: SegEl, rel: number): HTMLElement | null {
    const kids = seg.children;
    let lo = kids.length && !kids[0].classList.contains('ln') ? 1 : 0;
    let hi = kids.length;
    if (lo >= hi) return null;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (+kids[mid].getAttribute('data-o')! <= rel) lo = mid + 1;
      else hi = mid;
    }
    return kids[Math.max(lo - 1, kids[0].classList.contains('ln') ? 0 : 1)] as HTMLElement;
  }

  /** Offset → DOM point. */
  private pointAt(at: number): [Node, number] {
    const si = this.segAt(at);
    const seg = this.seg(si);
    if (!seg) return [this.root, 0];
    const rel = at - this.start(si);
    const line = this.lineAt(seg, rel);
    if (!line) return [seg, 0];
    let left = rel - +line.getAttribute('data-o')!;
    const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let last: Text | null = null;
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
      const n = t.data.length;
      if (left <= n) return [t, left];
      left -= n;
      last = t;
    }
    return last ? [last, last.data.length] : [line, 0];
  }

  /** DOM point → offset, or null when it is outside the text. */
  private posOf(node: Node | null, off: number): number | null {
    if (!node || !this.root.contains(node)) return null;
    if (node === this.root || (node instanceof Element && node.classList.contains('chunk'))) {
      const kids = (node as Element).children;
      if (off >= kids.length) {
        const last = (node === this.root ? kids[kids.length - 1]?.lastElementChild : kids[kids.length - 1]) as SegEl | undefined;
        return last ? this.segEnd(last._i) : this.text.length;
      }
      const first = (node === this.root ? kids[off].firstElementChild : kids[off]) as SegEl | null;
      return first ? this.start(first._i) : 0;
    }
    const el = node instanceof Element ? node : node.parentElement!;
    const line = el.closest('.ln') as HTMLElement | null;
    if (!line) {
      const seg = el.closest('.seg') as SegEl | null;
      if (!seg) return null;
      const s = this.start(seg._i);
      if (node === seg && off >= seg.children.length) return this.segEnd(seg._i);
      if (node === seg && seg.children[off]?.classList.contains('ln')) return s + +seg.children[off].getAttribute('data-o')!;
      return s; // in a widget
    }
    const seg = line.parentElement as SegEl;
    const r = document.createRange();
    r.setStart(line, 0);
    r.setEnd(node, off);
    return this.start(seg._i) + +line.getAttribute('data-o')! + r.toString().length;
  }

  private domSel(): Sel | null {
    const ds = document.getSelection();
    if (!ds || !ds.rangeCount) return null;
    const a = this.posOf(ds.anchorNode, ds.anchorOffset);
    const f = this.posOf(ds.focusNode, ds.focusOffset);
    if (a == null || f == null) return null;
    return [a, f];
  }

  // ------------------------------------------------------ reveal markup

  /** Mark the lines, segments and inline elements around [a, b] `.on`. */
  private reveal(a: number, b: number) {
    const lines: Element[] = [];
    const segs: Element[] = [];
    const els: Element[] = [];
    // Segments whose block (not just the blank lines after it) holds the
    // caret: those show tables, math and fences as source.
    const blocks: Element[] = [];
    for (const at of a === b ? [a] : [a, b]) {
      const si = this.segAt(at);
      const seg = this.seg(si);
      if (!seg) continue;
      const rel = at - this.start(si);
      const line = this.lineAt(seg, rel);
      if (line && !lines.includes(line)) lines.push(line);
      if (!segs.includes(seg)) segs.push(seg);
      const gap = !line || (line.classList.contains('bl') && !/\b(cb|mb|fm|hb|tb|q|li|dv)\b/.test(line.className));
      if (!gap && !blocks.includes(seg)) blocks.push(seg);
    }
    for (const seg of segs as SegEl[]) {
      const s = this.start(seg._i);
      const lo = Math.max(a, s) - s;
      const hi = Math.min(b, s + this.lens[seg._i]) - s;
      for (const el of seg.querySelectorAll('.el')) {
        if (+el.getAttribute('data-a')! <= hi && +el.getAttribute('data-b')! >= lo) els.push(el);
      }
    }
    this.swap(this.onLines, lines);
    // The caret's chunk renders normally: WebKit misplaces the caret inside
    // content-visibility: auto.
    const chunks = [...new Set(segs.map((e) => e.parentElement!))];
    this.swap(this.onSegs, blocks);
    this.swap(this.onEls, els);
    this.swap(this.onChunks, chunks);
    this.onLines = lines;
    this.onSegs = blocks;
    this.onEls = els;
    this.onChunks = chunks;
  }

  private swap(old: Element[], now: Element[]) {
    for (const e of old) if (!now.includes(e)) e.classList.remove('on');
    for (const e of now) if (!old.includes(e)) e.classList.add('on');
  }

  private clearActive() {
    this.swap(this.onLines, []);
    this.swap(this.onSegs, []);
    this.swap(this.onEls, []);
    this.swap(this.onChunks, []);
    this.onLines = [];
    this.onSegs = [];
    this.onEls = [];
    this.onChunks = [];
  }

  /** Recheck the caret after keyboard/viewport resizing without changing focus. */
  ensureCaretVisible() {
    if (document.activeElement === this.root) this.queueScroll();
  }

  private queueScroll() {
    if (this.scrollQueued || this.motionFrame) return;
    this.scrollQueued = true;
    this.raf = requestAnimationFrame(() => {
      this.scrollQueued = false;
      if (!this.motionFrame) this.scrollToCaret();
    });
  }

  private scrollToCaret() {
    const ds = document.getSelection();
    if (!ds || !ds.rangeCount || !this.root.contains(ds.focusNode)) return;
    const r = document.createRange();
    r.setStart(ds.focusNode!, ds.focusOffset);
    let rect = r.getBoundingClientRect();
    if (!rect.height) {
      const n = ds.focusNode!;
      rect = (n instanceof Element ? n : n.parentElement!).getBoundingClientRect();
    }
    const box = this.scroller.getBoundingClientRect();
    if (this.typewriter && !this.viaPointer) {
      const d = (rect.top + rect.bottom) / 2 - (box.top + box.height * 0.4);
      const top = Math.max(0, this.scroller.scrollTop + d);
      if (Math.abs(top - this.scroller.scrollTop) > 2) this.glide(() => top, 95);
      return;
    }
    const m = Math.min(60, box.height / 4);
    if (rect.bottom > box.bottom - m) this.scroller.scrollTop += rect.bottom - box.bottom + m;
    else if (rect.top < box.top + m) this.scroller.scrollTop -= box.top + m - rect.top;
  }

  // ------------------------------------------------------------- events

  private selQueued = false;

  /** selectionchange can fire several times a frame: handle it once, before paint. */
  private onSelectionChange = () => {
    if (this.selQueued) return;
    this.selQueued = true;
    requestAnimationFrame(() => {
      this.selQueued = false;
      this.syncSelection();
    });
  };

  private selectedTables = new Set<Element>();

  // Rendered tables are non-selectable widgets. Native selection paint can
  // stop at the prose column even when the range spans the entire table.
  private highlightTables(ds: Selection | null) {
    const next = new Set<Element>();
    if (ds && !ds.isCollapsed && ds.rangeCount && this.root.contains(ds.anchorNode) && this.root.contains(ds.focusNode)) {
      const range = ds.getRangeAt(0);
      for (const table of this.root.querySelectorAll('.bw.t')) {
        if (range.intersectsNode(table)) next.add(table);
      }
    }
    for (const table of this.selectedTables) if (!next.has(table)) table.classList.remove('in-selection');
    for (const table of next) if (!this.selectedTables.has(table)) table.classList.add('in-selection');
    this.selectedTables = next;
  }

  private syncSelection() {
    if (this.composing) return;
    const ds = document.getSelection();
    if (this.selectedTables.size || (ds && !ds.isCollapsed)) this.highlightTables(ds);
    if (!ds || !this.root.contains(ds.focusNode)) return;
    const s = this.domSel();
    if (!s) return;
    this.sel = s;
    // Revealing markup moves text; don't do it under a dragging pointer.
    if (!this.pointerDown && this.hasFocus()) this.reveal(Math.min(s[0], s[1]), Math.max(s[0], s[1]));
    if (s[0] === s[1] && !this.pointerDown && this.hasFocus() &&
        ((this.typewriter && !this.viaPointer) || navigator.maxTouchPoints > 0)) this.queueScroll();
    this.o.onSelect?.(s);
  }

  private onPressEnd = () => {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    const s = this.domSel();
    if (s) {
      this.sel = s;
      this.reveal(Math.min(...s), Math.max(...s));
    }
    this.root.classList.remove('press');
    if (s && s[0] === s[1] && navigator.maxTouchPoints > 0) this.ensureCaretVisible();
  };

  private hasFocus() {
    return document.activeElement === this.root && document.hasFocus();
  }

  // Also fire when the window gains or loses focus.
  private onFocus = () => {
    if (this.locked) return;
    this.root.classList.add('focused');
    const s = this.domSel() ?? this.sel;
    this.reveal(Math.min(s[0], s[1]), Math.max(s[0], s[1]));
  };

  private onBlur = (event: FocusEvent) => {
    this.root.classList.remove('focused', 'press');
    this.pointerDown = false;
    this.hist.break();
    const next = event.relatedTarget;
    if (next instanceof HTMLElement && next.hasAttribute('data-editor-scrollbar')) {
      // Keyboard access to a table's scrollbar must not replace its source
      // with the rendered table underneath the user mid-scroll.
      next.addEventListener('blur', () => this.clearActive(), { once: true });
    } else this.clearActive();
  };

  private current(): Sel {
    const s = this.domSel() ?? this.sel;
    this.sel = s;
    return [Math.min(s[0], s[1]), Math.max(s[0], s[1])];
  }

  private replace(a: number, b: number, ins: string, kind: Kind = 'other') {
    this.apply(a, b - a, ins, undefined, kind);
  }

  private rangeOf(e: InputEvent): Sel | null {
    const rs = e.getTargetRanges?.();
    if (!rs || !rs.length) return null;
    const r = rs[0];
    const a = this.posOf(r.startContainer, r.startOffset);
    const b = this.posOf(r.endContainer, r.endOffset);
    if (a == null || b == null || a === b) return null;
    return [Math.min(a, b), Math.max(a, b)];
  }

  private onBeforeInput = (e: InputEvent) => {
    this.stopScroll();
    if (this.locked) { e.preventDefault(); return; }
    const t = e.inputType;
    if (this.composing || e.isComposing || t === 'insertCompositionText' || t === 'deleteCompositionText' || t === 'insertFromComposition') return;
    // Some mobile keyboard/autocorrection edits cannot be cancelled. Leave
    // their DOM and target range alone: the browser still owns this edit.
    // Applying it here as well moves the caret and can duplicate newlines
    // (or insert a correction at a stale caret). The mutation observer will
    // reconcile the completed native edit into text/history exactly once.
    if (!e.cancelable) return;
    const replacement = t === 'insertReplacementText' ? this.rangeOf(e) : null;
    // Autocorrection can target a word away from the selection. If the
    // keyboard omits that range, let its native edit tell us what changed
    // rather than guessing that it belongs at the current caret.
    if (t === 'insertReplacementText' && !replacement) return;
    e.preventDefault();
    const [a, b] = this.current();
    const text = this.text;
    switch (t) {
      case 'insertText':
      case 'insertReplacementText': {
        const data = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
        const r = replacement ?? [a, b];
        if (data || r[0] !== r[1]) this.replace(r[0], r[1], data, t === 'insertText' && data.length === 1 ? 'type' : 'other');
        break;
      }
      case 'insertParagraph': {
        const r = cmd.newline(text, a, b);
        this.hist.break();
        this.apply(r.at, r.del, r.ins, r.sel);
        break;
      }
      case 'insertLineBreak':
        this.hist.break();
        this.replace(a, b, '\n');
        break;
      case 'insertFromPaste':
        this.paste(e.dataTransfer?.getData('text/plain') ?? e.data ?? '', e.dataTransfer?.getData('text/html') ?? '');
        break;
      case 'insertFromDrop':
      case 'insertFromYank':
      case 'insertFromPasteAsQuotation': {
        const data = e.dataTransfer?.getData('text/plain') ?? e.data ?? '';
        this.hist.break();
        this.replace(a, b, data);
        break;
      }
      case 'deleteContentBackward':
      case 'deleteContentForward':
      case 'deleteWordBackward':
      case 'deleteWordForward':
      case 'deleteSoftLineBackward':
      case 'deleteSoftLineForward':
      case 'deleteHardLineBackward':
      case 'deleteHardLineForward':
      case 'deleteEntireSoftLine':
      case 'deleteContent':
      case 'deleteByCut': {
        if (a !== b) {
          this.replace(a, b, '', 'delete');
          break;
        }
        const back = t.endsWith('Backward') || t === 'deleteContent';
        if (t === 'deleteContentBackward') {
          const m = cmd.backspaceMarker(text, a);
          if (m) {
            this.hist.break();
            this.apply(m.at, m.del, m.ins, m.sel);
            break;
          }
        }
        let r: Sel | null = null;
        if (t === 'deleteContentBackward') r = [cmd.prevChar(text, a), a];
        else if (t === 'deleteContentForward') r = [a, cmd.nextChar(text, a)];
        else r = this.rangeOf(e);
        if (!r) {
          const [ls, le] = cmd.lineBounds(text, a);
          if (t.startsWith('deleteWord')) r = back ? [cmd.prevWord(text, a), a] : [a, cmd.nextWord(text, a)];
          else r = back ? [ls === a ? Math.max(0, a - 1) : ls, a] : [a, le === a ? Math.min(text.length, a + 1) : le];
        }
        if (r[0] !== r[1]) this.replace(r[0], r[1], '', 'delete');
        break;
      }
      case 'historyUndo':
        this.undo();
        break;
      case 'historyRedo':
        this.redo();
        break;
      case 'formatBold':
        this.command('bold');
        break;
      case 'formatItalic':
        this.command('italic');
        break;
      case 'formatStrikeThrough':
        this.command('strike');
        break;
      case 'formatIndent':
        this.command('indent');
        break;
      case 'formatOutdent':
        this.command('outdent');
        break;
      default:
        // Rich-text formatting and anything else: not in a Markdown file.
        break;
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.locked) return;
    this.viaPointer = false;
    if (e.isComposing || this.composing) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
      this.rawPaste = true;
      setTimeout(() => (this.rawPaste = false), 500);
      return;
    }
    if (mod && !e.altKey) {
      let done = true;
      // Select all of the source: the browser's own select-all starts at the
      // first visible character, after any hidden markup.
      if (k === 'a' && !e.shiftKey) this.select(0, this.text.length, false);
      else if (k === 'z') e.shiftKey ? this.redo() : this.undo();
      else if (k === 'y' && !isMac) this.redo();
      else if (k === 'b' && !e.shiftKey) this.command('bold');
      else if (k === 'i' && !e.shiftKey) this.command('italic');
      else if (k === 'e' && !e.shiftKey) this.command('code');
      else if (k === 'x' && e.shiftKey) this.command('strike');
      else if (k === 'k' && !e.shiftKey) this.command('link');
      else if (k === 'enter') this.command('task');
      else if (k === 'h' && e.shiftKey) this.command('heading');
      else done = false;
      if (done) e.preventDefault();
      return;
    }
    if (e.key === 'Tab' && !mod && !e.altKey) {
      e.preventDefault();
      this.current();
      this.command(e.shiftKey ? 'outdent' : 'indent');
      return;
    }
    // Rendered tables and math hide their source lines, so the browser's
    // caret would skip them: step into the source instead.
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !mod && !e.altKey && !e.shiftKey && this.stepIntoBlock(e.key === 'ArrowDown')) {
      e.preventDefault();
      this.hist.break();
      return;
    }
    // A caret jump ends the current undo group.
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') this.hist.break();
  };

  /** ↑/↓ from the line next to a rendered table or math block: into its source. */
  private stepIntoBlock(down: boolean): boolean {
    const ds = document.getSelection();
    if (!ds || !ds.isCollapsed || !ds.focusNode || !this.root.contains(ds.focusNode)) return false;
    const n = ds.focusNode;
    const line = (n instanceof Element ? n : n.parentElement)?.closest('.ln') as HTMLElement | null;
    if (!line) return false;
    // The line in that direction, across segments.
    const hidden = (l: Element | null) => !!l && /\b(tb|mb|cb)\b/.test(l.className) && l.parentElement!.classList.contains('sw') && !l.parentElement!.classList.contains('on');
    let next: Element | null = down ? line.nextElementSibling : line.previousElementSibling;
    if (next && !next.classList.contains('ln')) next = null; // the widget itself
    if (!next) {
      let seg = (down ? line.parentElement!.nextElementSibling : line.parentElement!.previousElementSibling) as Element | null;
      if (!seg) {
        const chunk = line.parentElement!.parentElement!;
        const nc = (down ? chunk.nextElementSibling : chunk.previousElementSibling) as Element | null;
        seg = nc ? (down ? nc.firstElementChild : nc.lastElementChild) : null;
      }
      while (seg && !seg.querySelector(':scope > .ln')) seg = (down ? seg.nextElementSibling : seg.previousElementSibling) as Element | null;
      next = seg ? (down ? seg.querySelector(':scope > .ln') : seg.lastElementChild) : null;
    }
    if (!hidden(next)) return false;
    // Only from the line's first/last visual row (long lines wrap).
    const r = document.createRange();
    r.setStart(n, ds.focusOffset);
    const cr = r.getBoundingClientRect();
    const lr = line.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(line).lineHeight) || 24;
    if (cr.height && (down ? lr.bottom - cr.bottom > lh * 0.6 : cr.top - lr.top > lh * 0.6)) return false;
    const seg = next!.parentElement as SegEl;
    const src = Array.from(seg.querySelectorAll(':scope > .ln.tb, :scope > .ln.mb'));
    const target = down ? src[0] : src[src.length - 1];
    if (!target) return false;
    const at = this.posOf(n, ds.focusOffset);
    if (at == null) return false;
    const col = at - (this.text.lastIndexOf('\n', at - 1) + 1);
    const ts = this.start(seg._i) + +target.getAttribute('data-o')!;
    let te = this.text.indexOf('\n', ts);
    if (te < 0) te = this.text.length;
    this.select(Math.min(ts + col, te));
    return true;
  }

  private onMouseDown = (e: MouseEvent) => {
    if (this.locked) return;
    if (e.button === 1) return; // the middle button is the app's (quick actions / Alt: tab previews)
    this.viaPointer = true;
    const t = e.target as Element;
    this.hist.break();
    // The rendered table/math: put the caret in its source instead.
    const bw = t.closest('.bw');
    if (bw) {
      e.preventDefault();
      const seg = bw.parentElement as SegEl;
      this.root.focus({ preventScroll: true });
      this.select(this.start(seg._i), undefined, false);
      return;
    }
    const mw = t.closest('.mw');
    if (mw) {
      e.preventDefault();
      const source = mw.previousElementSibling;
      const seg = mw.closest('.seg') as SegEl;
      if (source && seg) {
        const delimiter = source.querySelector('.mk')?.textContent?.length ?? 1;
        this.root.focus({ preventScroll: true });
        this.select(this.start(seg._i) + +source.getAttribute('data-a')! + delimiter, undefined, false);
      }
      return;
    }
    const iw = t.closest('.iw');
    if (iw) {
      e.preventDefault();
      const img = iw.previousElementSibling;
      const seg = iw.closest('.seg') as SegEl;
      if (img && seg) {
        this.root.focus({ preventScroll: true });
        this.select(this.start(seg._i) + +img.getAttribute('data-b')!, undefined, false);
      }
      return;
    }
    const tk = t.closest('.tk');
    if (tk && e.button === 0) {
      e.preventDefault();
      const at = this.posOf(tk.firstChild, 1);
      if (at != null) {
        const keep = this.sel.slice() as Sel;
        const on = this.text[at] === ' ';
        this.hist.break();
        this.apply(at, 1, on ? 'x' : ' ', keep);
        this.hist.break();
      }
      return;
    }
    if (e.button === 0) {
      this.pointerDown = true;
      // The caret lands in the layout before its markup is revealed (on
      // mouseup), then moves with the text: hide it until then.
      this.root.classList.add('press');
    }
  };

  private onClick = (e: MouseEvent) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (!mod) return;
    const x = (e.target as Element).closest('.el.xref[data-label]');
    if (x) {
      // A cross-reference: to the caption it names.
      e.preventDefault();
      const id = x.querySelector('.xt')?.textContent ?? '';
      const heads = '.ln.h1, .ln.h2, .ln.h3, .ln.h4, .ln.h5, .ln.h6';
      const cap =
        Array.from(this.root.querySelectorAll('.ln[data-id], .bw.eq[data-id]')).find((l) => l.getAttribute('data-id') === id) ??
        Array.from(this.root.querySelectorAll(heads)).find((l) => Editor.slug((l.textContent ?? '').replace(/^\s*#+\s*/, '').replace(/\s*\{[^}]*\}\s*$/, '')) === id);
      const seg = cap?.closest('.seg') as SegEl | null;
      if (cap && seg) {
        const at = this.start(seg._i) + (cap.classList.contains('bw') ? 0 : +cap.getAttribute('data-o')!);
        this.select(at, at, false);
        this.scrollToOffset(at);
      }
      return;
    }
    const el = (e.target as Element).closest('.el.link, .el.wiki, .el.img');
    if (!el) return;
    const seg = el.closest('.seg') as SegEl;
    const s = this.start(seg._i);
    const src = this.text.slice(s + +el.getAttribute('data-a')!, s + +el.getAttribute('data-b')!);
    e.preventDefault();
    if (el.classList.contains('wiki')) {
      const m = /^\[\[([^\]|#]+)/.exec(src);
      if (m) this.o.onWiki?.(m[1].trim());
      return;
    }
    const url = el.querySelector('.url')?.textContent ?? src.replace(/^<|>$/g, '');
    let href = url.trim();
    if (/^www\./i.test(href)) href = 'https://' + href;
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && /^[^\s@]+@[^\s@]+$/.test(href)) href = 'mailto:' + href;
    if (href && !/^(javascript|vbscript|data):/i.test(href)) this.o.onLink?.(href);
  };

  private onCopy = (e: ClipboardEvent) => {
    const [a, b] = this.current();
    if (a === b || !e.clipboardData) return;
    e.preventDefault();
    const md = this.text.slice(a, b);
    e.clipboardData.setData('text/plain', md);
  };

  private onCut = (e: ClipboardEvent) => {
    if (this.locked) { e.preventDefault(); return; }
    const [a, b] = this.current();
    if (a === b) return;
    this.onCopy(e);
    this.hist.break();
    this.replace(a, b, '', 'delete');
  };

  private onPaste = (e: ClipboardEvent) => {
    if (this.locked) { e.preventDefault(); return; }
    const cd = e.clipboardData;
    if (!cd) return;
    e.preventDefault();
    // A screenshot or a copied image file: kept, and put in as a figure.
    const imgs = Array.from(cd.files).filter((f) => f.type.startsWith('image/'));
    if (imgs.length && !cd.getData('text/plain').trim()) {
      this.addImages(imgs, this.caretBlock());
      return;
    }
    if (this.rawPaste) {
      // ⌘⇧V: paste and match style, as is.
      this.rawPaste = false;
      const [a, b] = this.current();
      this.hist.break();
      this.replace(a, b, cd.getData('text/plain'));
      this.hist.break();
      return;
    }
    let lang: string | undefined;
    try {
      lang = JSON.parse(cd.getData('vscode-editor-data') || '{}').mode;
    } catch {}
    this.paste(cd.getData('text/plain'), cd.getData('text/html'), lang);
  };

  private rawPaste = false;

  /** Paste as Markdown: links over a selection, rich text and tables converted (paste.ts). */
  private paste(plain: string, html: string, lang?: string) {
    const [a, b] = this.current();
    const si = this.segAt(a);
    const line = this.segs[si] && this.lineAt(this.segs[si], a - this.start(si));
    const inCode = !!line && /\b(cb|mb|fm|hb)\b/.test(line.className);
    const ls = this.text.lastIndexOf('\n', a - 1) + 1;
    let md = smartPaste(plain, html, { selected: this.text.slice(a, b), inCode, midLine: this.text.slice(ls, a).trim() !== '', lang });
    if (!inCode) md = finishDiagramPaste(md);
    if (!md && a === b) return;
    this.hist.break();
    this.replace(a, b, md);
    this.hist.break();
  }

  private onDragStart = (e: DragEvent) => {
    // Moving text by dragging would edit the DOM directly.
    e.preventDefault();
  };

  // ---- images: dropped, pasted, inserted ----
  //
  // An image goes in as a paragraph of its own (a figure), at a line
  // boundary: dropped, at the boundary nearest the pointer, shown by a mark
  // while dragging; pasted or inserted, before the caret's line (at its
  // start) or after it. A paragraph it lands inside is split there. Code,
  // math, tables and front matter are never split: it goes before or after
  // the whole block.

  private mark: HTMLDivElement | null = null;
  private markTimer = 0;

  /** An image is being dragged (files, or one from a page). */
  private static carriesImage(dt: DataTransfer | null) {
    if (!dt) return false;
    const types = Array.from(dt.types);
    if (types.includes('Files')) return Array.from(dt.items).some((i) => i.kind === 'file' && (i.type.startsWith('image/') || !i.type));
    return false;
  }

  /** The text column's left and right edges (client px): inside the chunks' gutters. */
  private column(): [number, number] {
    const c = this.root.querySelector('.chunk') ?? this.root;
    const r = c.getBoundingClientRect();
    const cs = getComputedStyle(c);
    return [r.left + parseFloat(cs.paddingLeft), r.right - parseFloat(cs.paddingRight)];
  }

  /** Where a block dropped at window point (x, y) goes: its offset and the y of the boundary. */
  private dropTarget(y: number): { at: number; y: number } {
    const box = this.root.getBoundingClientRect();
    const [left, right] = this.column();
    let el = document.elementFromPoint((left + right) / 2, y);
    if (el && !this.root.contains(el)) el = null;
    const n = this.text.length;
    const seg = el?.closest('.seg') as SegEl | null;
    if (!el || !seg) {
      // The column's padding, or past the text.
      const first = this.segs.find((s) => s?.isConnected && s.getBoundingClientRect().height > 0);
      const top = first ? first.getBoundingClientRect().top : box.top;
      return y < top ? { at: 0, y: top } : { at: n, y: Math.min(y, this.root.getBoundingClientRect().bottom) };
    }
    const s = this.start(seg._i);
    const line = el.closest('.ln') as HTMLElement | null;
    const whole = !line || /\b(cb|mb|fm|hb|tb|fence)\b/.test(line.className);
    if (whole) {
      // Before or after the block (its trailing blank lines stay after it).
      const r = seg.getBoundingClientRect();
      if (y < (r.top + r.bottom) / 2) return { at: s, y: r.top };
      let at = s + this.lens[seg._i];
      const blank = Array.from(seg.querySelectorAll(':scope > .ln.bl')).find((l) => {
        let k = l.nextElementSibling;
        while (k && k.classList.contains('bl')) k = k.nextElementSibling;
        return !k;
      }) as HTMLElement | undefined;
      let yy = r.bottom;
      if (blank) {
        at = s + +blank.getAttribute('data-o')!;
        yy = blank.getBoundingClientRect().top;
      }
      return { at: Math.min(at, n), y: yy };
    }
    const r = line.getBoundingClientRect();
    const ls = s + +line.getAttribute('data-o')!;
    if (y < (r.top + r.bottom) / 2) return { at: ls, y: r.top };
    const le = this.text.indexOf('\n', ls);
    return { at: le < 0 ? n : le + 1, y: r.bottom };
  }

  /** Where a pasted or inserted block goes: at the caret line's start, or after it. */
  private caretBlock(): number {
    const [a] = this.current();
    const t = this.text;
    const ls = t.lastIndexOf('\n', a - 1) + 1;
    if (a === ls) return a;
    const le = t.indexOf('\n', a);
    return le < 0 ? t.length : le + 1;
  }

  /** Put Markdown in as block(s) of its own at line boundary `at`, blank lines around it. */
  insertBlock(md: string, at = this.caretBlock()) {
    if (this.locked) return;
    const t = this.text;
    at = Math.max(0, Math.min(at, t.length));
    const before = t.slice(0, at);
    const after = t.slice(at);
    const pre = at === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const post = after === '' || after.startsWith('\n') ? '\n' : '\n\n';
    const end = at + pre.length + md.length;
    this.hist.break();
    this.apply(at, 0, pre + md + post, [end, end]);
    this.hist.break();
    if (document.activeElement !== this.root) this.root.focus({ preventScroll: true });
  }

  /** Images as figures: `![alt](url)`, one paragraph each. */
  insertImages(imgs: { url: string; alt?: string }[], at?: number) {
    const esc = (u: string) => (/[\s()<>]/.test(u) ? `<${u.replace(/[<>]/g, encodeURIComponent)}>` : u);
    const md = imgs.map((i) => `![${(i.alt ?? '').replace(/[[\]\\]/g, '')}](${esc(i.url)})`).join('\n\n');
    if (md) this.insertBlock(md, at);
  }

  /** Keep image files (onFiles) and put them in at `at`. */
  async addImages(files: File[], at = this.caretBlock()) {
    if (this.locked) return;
    if (!this.o.onFiles || !files.length) return;
    // Mark the spot: edits made while the files are kept move it.
    const before = this.text.slice(0, at);
    const urls = await this.o.onFiles(files);
    if (!this.text.startsWith(before)) at = this.caretBlock();
    const alt = (f: File) => f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').replace(/^(image|screenshot|img)\b.*$/i, '').trim();
    this.insertImages(urls.map((url, k) => ({ url, alt: alt(files[k]) })), at);
  }

  private showMark(y: number) {
    if (!this.mark) {
      this.mark = document.createElement('div');
      this.mark.className = 'drop-mark';
      this.mark.setAttribute('aria-hidden', 'true');
      document.body.append(this.mark);
    }
    const [left, right] = this.column();
    const st = this.mark.style;
    st.left = left + 'px';
    st.width = right - left + 'px';
    st.top = y + 'px';
    this.mark.classList.add('on');
    clearTimeout(this.markTimer);
    this.markTimer = window.setTimeout(() => this.hideMark(), 200);
  }

  private hideMark() {
    clearTimeout(this.markTimer);
    this.mark?.classList.remove('on');
  }

  private onDragOver = (e: DragEvent) => {
    if (this.locked) { e.preventDefault(); return; }
    if (!Editor.carriesImage(e.dataTransfer) || !this.o.onFiles) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
    this.showMark(this.dropTarget(e.clientY).y);
  };

  private onDragLeave = (e: DragEvent) => {
    if (!this.scroller.contains(e.relatedTarget as Node | null)) this.hideMark();
  };

  private onDrop = (e: DragEvent) => {
    if (this.locked) { e.preventDefault(); return; }
    const dt = e.dataTransfer;
    if (!dt) return;
    this.hideMark();
    const files = Array.from(dt.files).filter((f) => f.type.startsWith('image/'));
    if (files.length) {
      e.preventDefault();
      if (this.o.onFiles) this.addImages(files, this.dropTarget(e.clientY).at);
      return;
    }
    if (Array.from(dt.types).includes('Files')) {
      e.preventDefault(); // not an image: nothing to put in
      return;
    }
    // An image dragged from a page: its address, as a figure.
    const html = dt.getData('text/html');
    const m = /<img\b[^>]*\bsrc="(https?:[^"]+)"/i.exec(html);
    if (m && !/<(p|div|span|a)\b[^>]*>[^<]*\w/i.test(html.replace(/<img\b[^>]*>/gi, ''))) {
      e.preventDefault();
      const alt = /<img\b[^>]*\balt="([^"]*)"/i.exec(html)?.[1] ?? '';
      const tx = document.createElement('textarea');
      tx.innerHTML = m[1];
      const ta = document.createElement('textarea');
      ta.innerHTML = alt;
      this.insertImages([{ url: tx.value, alt: ta.value }], this.dropTarget(e.clientY).at);
      return;
    }
    const data = dt.getData('text/plain');
    e.preventDefault();
    if (!data) return;
    let at: number | null = null;
    const d = document as Document & { caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null };
    if (d.caretPositionFromPoint) {
      const p = d.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) at = this.posOf(p.offsetNode, p.offset);
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) at = this.posOf(r.startContainer, r.startOffset);
    }
    at ??= this.selection[1];
    this.hist.break();
    this.apply(at, 0, data);
  };

  // --------------------------------------------- IME and the safety net

  private onCompStart = () => {
    if (this.locked) return;
    this.composing = true;
  };

  private onCompEnd = () => {
    // The final composition input follows compositionend in some browsers.
    setTimeout(() => {
      this.composing = false;
      this.reconcile();
    });
  };

  /**
   * The DOM changed without us (IME, a keyboard that ignores
   * preventDefault, an extension): read the changed segments back as text,
   * apply the difference as one edit and re-render them.
   */
  private reconcile() {
    if (this.locked) { this.pending = []; this.mo.takeRecords(); return; }
    this.flushAll();
    const recs = this.pending.concat(this.mo.takeRecords());
    this.pending = [];
    let intact = true;
    let k = 0;
    outer: for (const c of this.root.childNodes) {
      if (!(c instanceof HTMLElement) || !c.classList.contains('chunk')) {
        intact = false;
        break;
      }
      for (const sg of c.childNodes) {
        if (sg !== this.segs[k++]) {
          intact = false;
          break outer;
        }
      }
    }
    if (k !== this.segs.length) intact = false;
    // Segments touched since the last render.
    let lo = Infinity;
    let hi = -1;
    if (intact) {
      const touched = (n: Node) => {
        const el = n instanceof Element ? n : n.parentElement;
        const seg = el?.closest('.seg') as SegEl | null;
        if (seg && seg.parentElement?.parentElement === this.root) {
          lo = Math.min(lo, seg._i);
          hi = Math.max(hi, seg._i);
        }
      };
      for (const r of recs) touched(r.target);
      const ds = document.getSelection();
      if (ds?.focusNode && this.root.contains(ds.focusNode)) touched(ds.focusNode);
      if (hi < 0) return;
    } else {
      lo = 0;
      hi = this.segs.length - 1;
    }

    const ds = document.getSelection();
    const mark = ds && ds.rangeCount ? { node: ds.focusNode!, off: ds.focusOffset } : null;
    // The text is every line in DOM order, joined by newlines.
    const lines: string[] = [];
    let cur: string | null = null;
    let cLine = -1;
    let cCol = 0;
    const here = () => {
      cLine = lines.length;
      cCol = cur?.length ?? 0;
    };
    const end = () => {
      if (cur !== null) lines.push(cur);
      cur = null;
    };
    const text = (t: Text) => {
      cur ??= '';
      if (mark && mark.node === t) {
        cLine = lines.length;
        cCol = cur.length + mark.off;
      }
      cur += t.data;
    };
    const isBlock = (e: Element) => e.localName === 'div' || e.localName === 'p' || e.localName === 'li';
    // Inside a line: text, inline elements; <br> and nested blocks break it.
    const inline = (n: Element) => {
      const cs = n.childNodes;
      for (let i = 0; i < cs.length; i++) {
        if (mark && mark.node === n && mark.off === i) here();
        const c = cs[i];
        if (c.nodeType === 3) text(c as Text);
        else if (c instanceof Element && !c.classList.contains('w')) {
          if (c.localName === 'br') {
            // A trailing <br> only holds an empty line open.
            if (c.nextSibling || !isBlock(n)) {
              cur ??= '';
              end();
              cur = '';
            }
          } else if (isBlock(c)) {
            if (cur) end();
            cur = '';
            inline(c);
          } else inline(c);
        }
      }
      if (mark && mark.node === n && mark.off >= cs.length) here();
    };
    // Segments and the surface: blocks are lines.
    const container = (n: Element) => {
      const cs = n.childNodes;
      for (let i = 0; i < cs.length; i++) {
        if (mark && mark.node === n && mark.off === i) here();
        const c = cs[i];
        if (c.nodeType === 3) text(c as Text);
        else if (c instanceof Element && !c.classList.contains('w')) {
          if (c.classList.contains('seg') || c.classList.contains('chunk')) {
            end();
            container(c);
            end();
          } else if (isBlock(c)) {
            end();
            cur = '';
            inline(c);
            end();
          } else {
            cur ??= '';
            inline(c);
          }
        }
      }
      if (mark && mark.node === n && mark.off >= cs.length) here();
    };
    const from = intact ? this.start(lo) : 0;
    const to = intact ? this.start(hi) + this.lens[hi] : this.text.length;
    if (intact) for (let i = lo; i <= hi; i++) container(this.segs[i]);
    else container(this.root);
    end();
    let out = lines.join('\n');
    if (lines.length && to < this.text.length) out += '\n';
    let caret = -1;
    if (cLine >= 0) {
      caret = cCol;
      for (let k = 0; k < cLine && k < lines.length; k++) caret += lines[k].length + 1;
    }

    const old = this.text.slice(from, to);
    let p = 0;
    const max = Math.min(old.length, out.length);
    while (p < max && old.charCodeAt(p) === out.charCodeAt(p)) p++;
    let q = 0;
    while (q < max - p && old.charCodeAt(old.length - 1 - q) === out.charCodeAt(out.length - 1 - q)) q++;
    const at = from + p;
    const del = old.length - p - q;
    const ins = out.slice(p, out.length - q);
    const t0 = performance.now();
    if (del || ins) {
      this.hist.record({ at, removed: this.text.slice(at, at + del), inserted: ins, before: this.sel.slice() as Sel, after: [at + ins.length, at + ins.length], kind: 'other', time: t0 });
      this.text = this.text.slice(0, at) + ins + this.text.slice(at + del);
      const ch = this.z.edit(at, del, ins);
      this.patch(intact ? ch : { ...ch, full: true }, intact ? [lo, hi + 1] : undefined);
    } else {
      this.patch({ a: lo, bOld: hi + 1, bNew: hi + 1, count: this.segs.length, full: !intact });
    }
    const c = caret >= 0 ? Math.min(from + caret, this.text.length) : at + ins.length;
    this.select(c, c);
    if (del || ins) this.o.onChange?.(performance.now() - t0);
  }
}
