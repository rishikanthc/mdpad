// Rendered HTML inside the editor (tables, display math) comes from the
// note itself, so nothing in it may run.

const BAD_TAGS = 'script,iframe,frame,frameset,object,embed,applet,link,meta,base,form,style,noscript,template,portal,input,button,textarea,select';
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'data', 'background', 'srcset']);

/** Strip anything active from `root`. */
export function sanitize(root: Element | DocumentFragment) {
  for (const el of root.querySelectorAll(BAD_TAGS)) el.remove();
  for (const el of root.querySelectorAll('*')) {
    // An image kept in the browser: the editor fills in its address.
    const src = el.localName === 'img' ? el.getAttribute('src') : null;
    if (src?.startsWith('img:')) {
      el.removeAttribute('src');
      el.setAttribute('data-img', src.slice(4));
    }
    for (const at of Array.from(el.attributes)) {
      const n = at.name.toLowerCase();
      if (n.startsWith('on') || n === 'srcdoc' || n === 'style') el.removeAttribute(at.name);
      else if (URL_ATTRS.has(n)) {
        const v = at.value.replace(/[\u0000- ]/g, '').toLowerCase();
        if (/^(javascript|vbscript):/.test(v) || (v.startsWith('data:') && !/^data:image\/(png|gif|jpe?g|webp|avif);/.test(v))) el.removeAttribute(at.name);
      }
    }
  }
}

// ---- images kept in the browser ----

/** Looks up a kept image's address by id (set by the app). */
export type ImageSource = (id: string) => Promise<string | null>;
const shown = new Map<string, string>();

/** Point `img[data-img]` in `roots` at the images they name. */
export function showImages(roots: Element[], source: ImageSource | undefined) {
  for (const r of roots) {
    for (const img of r.querySelectorAll<HTMLImageElement>('img[data-img]')) {
      const id = img.dataset.img!;
      const url = shown.get(id);
      if (url) {
        img.src = url;
        continue;
      }
      if (!source) continue;
      source(id).then(
        (u) => {
          if (u) shown.set(id, u);
          if (!img.isConnected) return;
          if (u) img.src = u;
          else img.classList.add('missing');
        },
        () => img.classList.add('missing'),
      );
    }
  }
}

// ---- math: KaTeX, bundled, loaded the first time a note has math ----

type Render = (tex: string, display: boolean) => string;
let render: Render | null = null;
let loading: Promise<Render> | null = null;
const cache = new Map<string, string>();

function load(): Promise<Render> {
  loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([k]) => {
    const katex = k.default;
    render = (tex, display) => {
      const key = (display ? 'D' : 'I') + tex;
      let html = cache.get(key);
      if (html == null) {
        html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', output: 'htmlAndMathml' });
        if (cache.size > 2000) cache.clear();
        cache.set(key, html);
      }
      return html;
    };
    return render;
  });
  return loading;
}

/** The TeX of an inline math element: its text without the `$` marks. */
function texOf(el: Element): { tex: string; display: boolean } {
  let tex = '';
  let marks = '';
  for (const n of el.childNodes) {
    if (n instanceof Element && n.classList.contains('mk')) { if (!marks) marks = n.textContent ?? ''; }
    else tex += n.textContent;
  }
  return { tex, display: marks.startsWith('$$') || marks.startsWith('\\[') };
}

/**
 * Typeset the math in `roots`: inline math into the `.mw` widget after its
 * source, display math (`x-equation` in a rendered block) in place. Marks
 * `editor` `.kx` once KaTeX is in, which swaps source for rendering.
 */
export function typeset(editor: Element, roots: Element[], done?: () => void) {
  const inline: Element[] = [];
  const blocks: Element[] = [];
  for (const r of roots) {
    for (const w of r.querySelectorAll('.mw')) inline.push(w);
    for (const x of r.querySelectorAll('.bw x-equation')) blocks.push(x);
  }
  if (!inline.length && !blocks.length) return;
  const run = (f: Render) => {
    for (const w of inline) {
      const el = w.previousElementSibling;
      if (!el || !w.isConnected) continue;
      const { tex, display } = texOf(el);
      w.innerHTML = f(tex, display);
    }
    for (const x of blocks) {
      if (!x.isConnected) continue;
      x.innerHTML = f(x.textContent ?? '', x.getAttribute('type') === 'display');
      x.classList.add('tex');
    }
    editor.classList.add('kx');
    done?.();
  };
  if (render) run(render);
  else load().then(run, () => {});
}

// ---- diagrams: Mermaid, loaded the first time a note has one ----

type Mermaid = typeof import('mermaid').default;
let mermaid: Mermaid | null = null;
let mmLoading: Promise<Mermaid> | null = null;
const drawn = new Map<string, string | null>();
let seq = 0;

function loadMermaid(): Promise<Mermaid> {
  mmLoading ??= import('mermaid').then((m) => {
    // Canvas measurement cannot resolve `inherit`. Use the same concrete font
    // when measuring and displaying, independent of the editor's typography.
    m.default.initialize({ startOnLoad: false, securityLevel: 'strict', fontFamily: 'Arial, sans-serif' });
    mermaid = m.default;
    return mermaid;
  });
  return mmLoading;
}

function dark(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
}

/**
 * Draw the Mermaid diagrams (`.bw.dg pre.mermaid`, their code) in `roots`.
 * One that doesn't parse stays as code, marked `.err`.
 */
export function diagrams(roots: Element[], done?: () => void) {
  const pres: HTMLElement[] = [];
  for (const r of roots) for (const p of r.querySelectorAll<HTMLElement>('.bw.dg > pre.mermaid')) pres.push(p);
  if (!pres.length) return;
  const run = async (m: Mermaid) => {
    const theme = dark() ? 'dark' : 'neutral';
    const keyOf = (pre: HTMLElement) => theme + '\n' + (pre.textContent ?? '');
    // Render first (async), then change the DOM in one go, so the editor's
    // MutationObserver sees nothing before `done` takes its records.
    for (const pre of pres) {
      const key = keyOf(pre);
      if (!pre.isConnected || drawn.has(key)) continue;
      let svg: string | null;
      try {
        svg = (await m.render(`mmd-${++seq}`, pre.textContent ?? '', { config: { theme } })).svg;
      } catch {
        svg = null;
      }
      if (drawn.size > 200) drawn.clear();
      drawn.set(key, svg);
    }
    for (const pre of pres) {
      if (!pre.isConnected) continue;
      const svg = drawn.get(keyOf(pre));
      if (svg === undefined) continue;
      const box = pre.parentElement!;
      box.querySelector(':scope > .dgv')?.remove();
      box.classList.toggle('err', svg == null);
      pre.hidden = svg != null;
      if (svg != null) {
        const fig = document.createElement('div');
        fig.className = 'dgv';
        fig.innerHTML = svg;
        box.append(fig);
      }
    }
    done?.();
  };
  (mermaid ? Promise.resolve(mermaid) : loadMermaid()).then(run, () => {});
}
