// Binding for zmd.wasm (src/wasm.zig). Works in browsers and Node.

export const OPT = {
  tables: 1 << 0,
  strikethrough: 1 << 1,
  tasklists: 1 << 2,
  autolinks: 1 << 3,
  math: 1 << 4,
  wikilinks: 1 << 5,
  callouts: 1 << 6,
  frontmatter: 1 << 7,
  footnotes: 1 << 8,
  /** `{#id .class key=val}` after headings, paragraphs, captions, images; alone on a line. */
  attributes: 1 << 9,
  /** `::: name` containers (`::: figure`). */
  divs: 1 << 10,
  /** Definition lists and `: caption` paragraphs. */
  deflists: 1 << 11,
  /** `[@id]` cross-references. */
  xrefs: 1 << 12,
  /** `==highlighted text==`. */
  highlight: 1 << 13,
} as const;
export type OptName = keyof typeof OPT;
export const OPT_GFM = OPT.tables | OPT.strikethrough | OPT.tasklists | OPT.autolinks;
export const OPT_ALL = 0x3fff;

/** What an edit replaced: segments [a, bOld) became [a, bNew). */
export interface Change {
  a: number;
  bOld: number;
  bNew: number;
  count: number;
  full: boolean;
}

/** One rendered segment: its live-view HTML, UTF-16 length, flags. */
export interface Segment {
  html: string;
  len: number;
  widget: boolean;
}

export interface Heading {
  level: number;
  off: number;
  text: string;
}

interface Exports {
  memory: WebAssembly.Memory;
  mdp_alloc(n: number): number;
  mdp_free(p: number, n: number): void;
  mdp_init(opts: number): number;
  mdp_set_options(opts: number): number;
  mdp_set_text(p: number, n: number): number;
  mdp_edit(at: number, del: number, p: number, n: number): number;
  mdp_result(): number;
  mdp_render(a: number, b: number): number;
  mdp_out_ptr(): number;
  mdp_out_len(): number;
  mdp_meta_ptr(): number;
  mdp_text_ptr(): number;
  mdp_text_len(): number;
  mdp_outline(): number;
  mdp_html(): number;
  mdp_html_of(p: number, n: number): number;
  mdp_stats(): void;
  mdp_export_file(k: number, kn: number, p: number, n: number): number;
  mdp_export(format: number, p: number, n: number): number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export async function loadZmd(source: string | URL | BufferSource): Promise<Zmd> {
  let inst: WebAssembly.Instance;
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    inst = (await WebAssembly.instantiate(source, {})).instance;
  } else {
    try {
      inst = (await WebAssembly.instantiateStreaming(fetch(source), {})).instance;
    } catch {
      // Servers that don't send application/wasm.
      const buf = await (await fetch(source)).arrayBuffer();
      inst = (await WebAssembly.instantiate(buf, {})).instance;
    }
  }
  return new Zmd(inst.exports as unknown as Exports);
}

export class Zmd {
  private x: Exports;
  private cap = 0;
  private buf = 0;
  constructor(x: Exports) {
    this.x = x;
  }

  private get mem() {
    return new Uint8Array(this.x.memory.buffer);
  }
  private u32(ptr: number, n: number) {
    return new Uint32Array(this.x.memory.buffer, ptr, n);
  }
  private ok(rc: number) {
    if (rc !== 0) throw new Error('zmd: out of memory');
  }

  init(opts: number) {
    this.ok(this.x.mdp_init(opts));
  }

  /** Copy a string into wasm memory (a reused scratch buffer): [ptr, len]. */
  private put(str: string): [number, number] {
    const max = str.length * 3;
    if (max > this.cap) {
      if (this.cap) this.x.mdp_free(this.buf, this.cap);
      this.cap = Math.max(max, 4096);
      this.buf = this.x.mdp_alloc(this.cap);
      if (!this.buf) throw new Error('zmd: out of memory');
    }
    const { written } = enc.encodeInto(str, this.mem.subarray(this.buf, this.buf + this.cap));
    return [this.buf, written];
  }

  exportFile(key: string, data: Uint8Array) {
    const p = this.x.mdp_alloc(data.length);
    if (!p) throw new Error('Not enough memory to export this document.');
    try {
      this.mem.set(data, p);
      const [k, kn] = this.put(key);
      this.ok(this.x.mdp_export_file(k, kn, p, data.length));
    } finally { this.x.mdp_free(p, data.length); }
  }

  exportDocument(format: number, style: string): Uint8Array {
    const [p, n] = this.put(style);
    if (this.x.mdp_export(format, p, n) !== 0) throw new Error('Could not export this document. Check its images and diagrams.');
    return this.mem.slice(this.x.mdp_out_ptr(), this.x.mdp_out_ptr() + this.x.mdp_out_len());
  }

  setText(str: string): Change {
    const [p, n] = this.put(str);
    this.ok(this.x.mdp_set_text(p, n));
    return this.result();
  }
  setOptions(opts: number): Change {
    this.ok(this.x.mdp_set_options(opts));
    return this.result();
  }
  /** Replace `del` UTF-16 units at UTF-16 offset `at` with `ins`. */
  edit(at: number, del: number, ins: string): Change {
    const [p, n] = this.put(ins);
    this.ok(this.x.mdp_edit(at, del, p, n));
    return this.result();
  }

  result(): Change {
    const r = this.u32(this.x.mdp_result(), 5);
    return { a: r[0], bOld: r[1], bNew: r[2], count: r[3], full: r[4] === 1 };
  }

  stats() {
    this.x.mdp_stats();
    const r = this.u32(this.x.mdp_result(), 10);
    return { words: r[7], lines: r[8], chars: r[9] };
  }

  render(a: number, b: number): Segment[] {
    this.ok(this.x.mdp_render(a, b));
    const n = b - a;
    const meta = this.u32(this.x.mdp_meta_ptr(), n * 3 + 1);
    const base = this.x.mdp_out_ptr();
    const mem = this.mem;
    const out: Segment[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const s = meta[i * 3];
      const e = meta[i * 3 + 3];
      out[i] = { html: dec.decode(mem.subarray(base + s, base + e)), len: meta[i * 3 + 1], widget: (meta[i * 3 + 2] & 1) !== 0 };
    }
    return out;
  }

  private outString() {
    const p = this.x.mdp_out_ptr();
    return dec.decode(this.mem.subarray(p, p + this.x.mdp_out_len()));
  }

  outline(): Heading[] {
    this.x.mdp_outline();
    const s = this.outString();
    if (!s) return [];
    return s
      .slice(0, -1)
      .split('\n')
      .map((l) => {
        const [level, , off, ...t] = l.split('\t');
        return { level: +level, off: +off, text: t.join('\t') };
      });
  }

  /** The whole document as HTML. */
  html(): string {
    this.ok(this.x.mdp_html());
    return this.outString();
  }
  /** Any Markdown as HTML, with the document's options. */
  htmlOf(md: string): string {
    const [p, n] = this.put(md);
    this.ok(this.x.mdp_html_of(p, n));
    return this.outString();
  }
  text(): string {
    const p = this.x.mdp_text_ptr();
    return dec.decode(this.mem.subarray(p, p + this.x.mdp_text_len()));
  }
}
