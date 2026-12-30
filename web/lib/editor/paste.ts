// Smart paste: what the clipboard holds, as Markdown.
//
//   - a URL pasted over selected text links the text: [text](url)
//   - rich text (web pages, Google Docs) converts to Markdown
//   - spreadsheet cells (an HTML table or tab-separated text) become a table
//
// Everything else pastes as plain text. HTML is parsed with DOMParser, which
// runs no scripts and loads nothing.

const URL_RE = /^(https?:\/\/|mailto:|www\.)\S+$/i;

export interface PasteContext {
  /** The selected text the paste replaces. */
  selected: string;
  /** The caret is inside a code block (paste as is). */
  inCode: boolean;
  /** The caret's line has text before it (a fenced block needs its own line). */
  midLine: boolean;
  /** VS Code says which language it copied from. */
  lang?: string;
}

export function smartPaste(plain: string, html: string, cx: PasteContext): string {
  plain = plain.replace(/\r\n?/g, '\n');
  if (cx.inCode) return plain;
  const selected = cx.selected;
  const p = plain.trim();
  if (selected && !selected.includes('\n') && URL_RE.test(p) && !URL_RE.test(selected.trim())) {
    const url = /^www\./i.test(p) ? 'https://' + p : p;
    return `[${selected}](${url})`;
  }
  // Markdown copied from a rich-text/code viewer often also has HTML <pre>
  // data. Converting that wraps the existing fences in another code block,
  // preventing Mermaid (and the rest of the Markdown) from rendering.
  if (/^ {0,3}(?:`{3,}|~{3,})[^\n]*\n/m.test(plain)) return plain;
  // Code: VS Code says so, an editor's HTML is all monospace, or it reads like code.
  const editorHtml = !!html && /font-family:[^;"]*(mono|menlo|consolas|courier|monaco)/i.test(html) && !isRich(html);
  if (cx.lang || editorHtml || (!html && looksLikeCode(plain))) {
    if (plain.includes('\n') && !/^\s*(```|~~~)/m.test(plain)) return fence(plain, normalizeLang(cx.lang) || guessLang(plain), cx.midLine);
  }
  if (html && isRich(html)) {
    const md = htmlToMarkdown(html);
    if (md.trim()) return md;
  }
  const tsv = tsvTable(plain);
  if (tsv) return tsv;
  return plain;
}

/** Leave the caret outside a completed diagram at the end of a paste. */
export function finishDiagramPaste(markdown: string): string {
  let open: { marker: string; size: number; diagram: boolean } | undefined;
  let diagramEnd = -1;
  let offset = 0;
  for (const line of markdown.split('\n')) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (match) {
      const [, marker, info] = match;
      if (!open) {
        open = { marker: marker[0], size: marker.length, diagram: info.trim() === 'mermaid' };
      } else if (marker[0] === open.marker && marker.length >= open.size && !info.trim()) {
        if (open.diagram) diagramEnd = offset + line.length;
        open = undefined;
      }
    }
    offset += line.length + 1;
  }
  if (open || diagramEnd < 0 || markdown.slice(diagramEnd).trim() || markdown.endsWith('\n\n')) return markdown;
  return markdown + (markdown.endsWith('\n') ? '\n' : '\n\n');
}

// ---- code ----

function fence(code: string, lang: string, midLine: boolean): string {
  code = code.replace(/^\n+|\s+$/g, '');
  // Strip the indentation every line shares.
  const ind = Math.min(...code.split('\n').filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0].length));
  if (ind > 0 && isFinite(ind)) code = code.split('\n').map((l) => l.slice(Math.min(ind, /^[ \t]*/.exec(l)![0].length))).join('\n');
  const f = code.includes('```') ? '~~~' : '```';
  return (midLine ? '\n' : '') + f + lang + '\n' + code + '\n' + f + '\n';
}

const CODE_LINE = /[;{}()[\]]\s*$|^\s*(\/\/|\/\*|\*\/|#include|#!|import\s|from\s\S+\simport|export\s|def\s|class\s|fn\s|pub\s|const\s|let\s|var\s|func\s|package\s|return\b|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|else\b|try\b|catch\b|async\s|await\s|public\s|private\s|static\s|struct\s|enum\s|impl\s|use\s|module\s|SELECT\s|INSERT\s|<\/?[a-z][\w-]*[\s>])|=>|:=|->|::|\+\+|&&|\|\|/;

/** Several lines, most of them shaped like code, few like prose or Markdown. */
export function looksLikeCode(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length < 2) return false;
  let code = 0;
  let md = 0;
  let prose = 0;
  for (const l of lines) {
    if (CODE_LINE.test(l)) code++;
    if (/^\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|\|)/.test(l)) md++;
    if (/[a-z]{3,}[.!?]["')\]]?$/i.test(l.trim()) && l.trim().split(/\s+/).length > 6) prose++;
  }
  return code / lines.length >= 0.5 && md / lines.length < 0.3 && prose / lines.length < 0.3;
}

const LANGS: [string, RegExp][] = [
  ['zig', /@import\(|\bpub fn\b|\bcomptime\b|\btry\s+\w+\(|:\s*\*std\.|\.\{\s*\.\w+\s*=/],
  ['rust', /\bfn\s+\w+\s*\(.*\)\s*(->|\{)|\blet\s+mut\b|\bimpl\b|::new\(|println!/],
  ['go', /^package\s+\w+|\bfunc\s+(\(\w+\s+\*?\w+\)\s*)?\w+\(|:=\s/m],
  ['python', /^\s*(def|class)\s+\w+.*:\s*$|^\s*(import|from)\s+[\w.]+(\s+import\b.*)?$|\bself\.|print\(/m],
  ['typescript', /:\s*(string|number|boolean|void)\b|\binterface\s+\w+\s*\{|\btype\s+\w+\s*=/],
  ['javascript', /\b(const|let|var)\s+\w+\s*=|=>|\bfunction\b|console\.log|\brequire\(|import\s.+\sfrom\s/],
  ['c', /^#include\s*[<"]|\bint\s+main\s*\(|\bprintf\(/m],
  ['java', /\bpublic\s+(static\s+)?(class|void)\b|System\.out\./],
  ['swift', /\bfunc\s+\w+\(.*\)\s*(->\s*\w+\s*)?\{|\bguard\s+let\b|\bvar\s+\w+\s*:\s*\w+/],
  ['sql', /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE)\s/im],
  ['html', /^\s*<(!doctype|html|div|span|p|head|body|section)[\s>]/im],
  ['css', /^[\w.#:\-\s,>[\]="]+\{\s*$|^\s*[\w-]+\s*:\s*[^;]+;\s*$/m],
  ['sh', /^\s*(\$\s|npm\s|npx\s|cd\s|git\s|brew\s|sudo\s|export\s+\w+=|echo\s)/m],
];

function guessLang(code: string): string {
  const t = code.trim();
  if (/^[[{]/.test(t) && /[\]}]$/.test(t)) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {}
  }
  for (const [lang, re] of LANGS) if (re.test(code)) return lang;
  return '';
}

function normalizeLang(l?: string): string {
  if (!l || l === 'plaintext') return '';
  return ({ typescriptreact: 'tsx', javascriptreact: 'jsx', shellscript: 'sh', cpp: 'cpp' } as Record<string, string>)[l] ?? l;
}

/** HTML worth converting: real structure or formatting, not just styled text (code editors). */
function isRich(html: string): boolean {
  return (
    /<(h[1-6]|p|li|ul|ol|table|blockquote|pre|img|strong|em|del|s|mark|math|a\s[^>]*href)[\s>]/i.test(html) ||
    /<(b|i)[\s>]/i.test(html) ||
    /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic|line-through/i.test(html)
  );
}

// ---- tab-separated values ----

function tsvTable(text: string): string | null {
  const lines = text.replace(/\n+$/, '').split('\n');
  if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return null;
  const rows = lines.map((l) => l.split('\t'));
  const cols = rows[0].length;
  if (cols < 2 || !rows.every((r) => r.length === cols)) return null;
  return mdTable(rows.map((r) => r.map((c) => c.trim())));
}

function mdTable(rows: string[][]): string {
  const cols = Math.max(...rows.map((r) => r.length));
  const cell = (c: string) => c.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ') || ' ';
  const line = (r: string[]) => '| ' + Array.from({ length: cols }, (_, i) => cell(r[i] ?? '')).join(' | ') + ' |';
  const out = [line(rows[0]), '|' + ' --- |'.repeat(cols)];
  for (const r of rows.slice(1)) out.push(line(r));
  return out.join('\n');
}

// ---- HTML → Markdown ----

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script,style,noscript,template,head,meta,link,title')) el.remove();
  const out: string[] = [];
  blocks(doc.body, out);
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

const BLOCK = new Set([
  'p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'figure', 'figcaption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'hr', 'dl', 'dt', 'dd',
  'google-sheets-html-origin',
]);

const BLOCK_SEL = Array.from(BLOCK).join(',');

/** Block-level children of `parent` as Markdown blocks, appended to `out`. */
function blocks(parent: Node, out: string[]) {
  let buf = '';
  const flush = () => {
    const t = buf.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
    if (t) out.push(t);
    buf = '';
  };
  for (const n of parent.childNodes) {
    if (n.nodeType === 3) buf += collapse(n.textContent ?? '');
    else if (n instanceof Element) {
      const tag = n.localName;
      if (tag === 'br' && !buf.trim()) continue;
      if (BLOCK.has(tag)) {
        flush();
        block(n, out);
      } else if (n.querySelector(BLOCK_SEL)) {
        // An inline wrapper around blocks (Google Docs wraps everything in a <b>).
        flush();
        blocks(n, out);
      } else buf += inline(n);
    }
  }
  flush();
}

function block(el: Element, out: string[]) {
  const tag = el.localName;
  if (/^h[1-6]$/.test(tag)) {
    const t = inline(el).replace(/\s*\n\s*/g, ' ').trim();
    if (t) out.push('#'.repeat(+tag[1]) + ' ' + t);
  } else if (tag === 'ul' || tag === 'ol') {
    const l = list(el);
    if (l) out.push(l);
  } else if (tag === 'blockquote') {
    const sub: string[] = [];
    blocks(el, sub);
    if (sub.length) out.push(sub.join('\n\n').split('\n').map((l) => (l ? '> ' + l : '>')).join('\n'));
  } else if (tag === 'pre') {
    const code = el.textContent?.replace(/\n$/, '') ?? '';
    const lang = /(?:language|lang)-([\w+-]+)/.exec(`${el.querySelector('code')?.className ?? ''} ${el.className}`)?.[1] ?? '';
    const fence = code.includes('```') ? '~~~' : '```';
    out.push(fence + lang + '\n' + code + '\n' + fence);
  } else if (tag === 'table') {
    const rows = Array.from((el as HTMLTableElement).rows).map((r) => Array.from(r.cells).map((c) => inline(c).trim()));
    if (rows.length) out.push(mdTable(rows));
  } else if (tag === 'hr') {
    out.push('---');
  } else blocks(el, out);
}

function list(el: Element): string {
  const ordered = el.localName === 'ol';
  let n = +(el.getAttribute('start') ?? 1) || 1;
  const lines: string[] = [];
  const visit = (parent: Element) => {
    for (const child of parent.childNodes) {
      if (!(child instanceof Element)) {
        if (child.nodeType !== 3) continue;
        const text = collapse(child.textContent ?? '').trim();
        if (text) lines.push(text);
        continue;
      }
      if (child.localName === 'li') {
        const explicit = child.getAttribute('value');
        if (ordered && explicit && /^-?\d+$/.test(explicit)) n = Number(explicit);
        const box = child.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]') as HTMLInputElement | null;
        const prefix = (ordered ? `${n++}.` : '-') + ' ';
        const marker = prefix + (box ? (box.checked || box.hasAttribute('checked') ? '[x] ' : '[ ] ') : '');
        const parts: string[] = [];
        blocks(child, parts);
        const pad = ' '.repeat(prefix.length);
        // Keep paragraphs, nested lists and following text in their original
        // order. Blank lines preserve block boundaries within the parent item.
        lines.push(marker + parts.join('\n\n').trim().replace(/\n(?=[^\n])/g, '\n' + pad));
      } else if (child.localName === 'ul' || child.localName === 'ol') {
        const sub = list(child);
        if (sub) lines.push(lines.length ? sub.split('\n').map(line => '  ' + line).join('\n') : sub);
      } else if (child.querySelector('li')) {
        // Clipboard HTML may put web-component or styling wrappers between a
        // list and its items. Traverse them instead of silently skipping them.
        visit(child);
      } else {
        const parts: string[] = [];
        block(child, parts);
        lines.push(...parts);
      }
    }
  };
  visit(el);
  return lines.join('\n');
}

function inline(el: Element): string {
  const tag = el.localName;
  // Math renderers carry the original TeX alongside the visual glyph tree.
  // Copy that source once, rather than concatenating the visual/accessibility
  // representations into unreadable text.
  const annotation = (tag === 'math' || el.classList.contains('katex') || el.classList.contains('katex-display'))
    ? el.querySelector('annotation[encoding="application/x-tex"]') : null;
  if (annotation) {
    const tex = annotation.textContent?.trim();
    if (tex) return el.classList.contains('katex-display') ? `$$${tex}$$` : `$${tex}$`;
  }
  const kids = () => Array.from(el.childNodes).map((c) => (c.nodeType === 3 ? escape(collapse(c.textContent ?? '')) : c instanceof Element ? inline(c) : '')).join('');
  const style = (el.getAttribute('style') ?? '').toLowerCase();
  switch (tag) {
    case 'br':
      return '\\\n';
    case 'img': {
      const src = el.getAttribute('src') ?? '';
      if (!src || src.startsWith('data:')) return '';
      return `![${(el.getAttribute('alt') ?? '').replace(/[[\]]/g, '')}](${src})`;
    }
    case 'a': {
      const href = el.getAttribute('href') ?? '';
      const text = kids().trim();
      if (!href || /^(javascript|data|vbscript):/i.test(href) || href.startsWith('#')) return text;
      if (!text) return '';
      return text === href ? `<${href}>` : `[${text}](${href.replace(/ /g, '%20')})`;
    }
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt': {
      const t = (el.textContent ?? '').replace(/\s+/g, ' ');
      if (!t.trim()) return t;
      const tick = t.includes('`') ? '``' : '`';
      return tick + (tick === '``' ? ' ' + t + ' ' : t) + tick;
    }
    case 'input':
      return '';
  }
  // Emphasis by tag, or by style (Google Docs, Word).
  let s = kids();
  const bold = ((tag === 'strong' || tag === 'b') && !/font-weight:\s*(normal|[1-4]00)/.test(style)) || /font-weight:\s*(bold|[6-9]00)/.test(style);
  const italic = tag === 'em' || tag === 'i' || /font-style:\s*italic/.test(style);
  const strike = tag === 's' || tag === 'del' || tag === 'strike' || /line-through/.test(style);
  const mono = /font-family:[^;]*(mono|courier|consolas|menlo)/.test(style);
  if (tag === 'mark') s = wrap(s, '==');
  if (mono) s = wrap(s, '`');
  if (strike) s = wrap(s, '~~');
  if (italic) s = wrap(s, '*');
  if (bold) s = wrap(s, '**');
  return s;
}

/** Wrap in a marker, keeping edge whitespace outside it (`**a **` isn't bold). */
function wrap(s: string, m: string): string {
  const core = s.trim();
  if (!core) return s;
  const lead = /^\s*/.exec(s)![0];
  const trail = /\s*$/.exec(s)![0];
  return lead + m + core + m + trail;
}

function collapse(t: string): string {
  return t.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
}

/** Escape what would read as Markdown syntax in plain text. */
function escape(t: string): string {
  return t.replace(/([\\`*])/g, '\\$1').replace(/(^|\s)_|_(\s|$)/g, (m) => m.replace('_', '\\_'));
}
