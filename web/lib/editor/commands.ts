// Editing commands as pure functions over the source text: each returns the
// edit to make and the selection after it, or null when it doesn't apply.

export interface Edit {
  at: number;
  del: number;
  ins: string;
  sel: [number, number];
}

const edit = (at: number, end: number, ins: string, a: number, b = a): Edit => ({ at, del: end - at, ins, sel: [a, b] });

export function lineBounds(t: string, pos: number): [number, number] {
  const s = t.lastIndexOf('\n', pos - 1) + 1;
  let e = t.indexOf('\n', pos);
  if (e < 0) e = t.length;
  return [s, e];
}

/** Toggle a symmetric marker (`**`, `*`, `` ` ``, `~~`) around the selection. */
export function wrap(t: string, s: number, e: number, m: string): Edit {
  const sel = t.slice(s, e);
  const n = m.length;
  if (t.slice(s - n, s) === m && t.slice(e, e + n) === m) return edit(s - n, e + n, sel, s - n, e - n);
  if (sel.length >= 2 * n && sel.startsWith(m) && sel.endsWith(m)) return edit(s, e, sel.slice(n, -n), s, e - 2 * n);
  if (s === e) {
    // No selection: wrap the word around the caret, if any.
    const before = /[\p{L}\p{N}_]*$/u.exec(t.slice(Math.max(0, s - 64), s))![0].length;
    const after = /^[\p{L}\p{N}_]*/u.exec(t.slice(e, e + 64))![0].length;
    if (before + after > 0) {
      const w = t.slice(s - before, e + after);
      return edit(s - before, e + after, m + w + m, s + n, s + n);
    }
  }
  return edit(s, e, m + sel + m, s + n, e + n);
}

export function link(t: string, s: number, e: number): Edit {
  const sel = t.slice(s, e);
  if (/^(https?:\/\/|www\.)\S+$/.test(sel)) return edit(s, e, `[](${sel})`, s + 1);
  if (sel) return edit(s, e, `[${sel}](url)`, s + sel.length + 3, s + sel.length + 6);
  return edit(s, e, '[](url)', s + 1);
}

const LIST = /^(\s*)([-*+]|(\d{1,9})([.)]))(\s+)(\[[ xX]\]\s+)?/;
const QUOTE = /^(\s*(?:>\s?)+)/;

/** Enter: continue a list item, task or quote; end it when it's empty. */
export function newline(t: string, s: number, e: number): Edit {
  if (s !== e) return edit(s, e, '\n', s + 1);
  const [ls] = lineBounds(t, s);
  const line = t.slice(ls, s);
  const q = QUOTE.exec(line);
  const prefix = q ? q[1] : '';
  const m = LIST.exec(line.slice(prefix.length));
  if (!m && !q) {
    // Keep the indentation of an indented line.
    const ind = /^[ \t]*/.exec(line)![0];
    return edit(s, s, '\n' + ind, s + 1 + ind.length);
  }
  if (!m) {
    if (!line.slice(prefix.length).trim()) return edit(ls, s, '', ls); // "> " alone: end the quote
    return edit(s, s, '\n' + prefix, s + 1 + prefix.length);
  }
  const marker = prefix + m[0];
  if (!line.slice(marker.length).trim()) {
    if (m[1]) {
      // Empty nested item: outdent it.
      const cut = Math.min(m[1].length, m[2].length + m[5].length);
      return edit(ls + prefix.length, ls + prefix.length + cut, '', s - cut);
    }
    // Empty item: end the list.
    return edit(ls, s, prefix, ls + prefix.length);
  }
  const num = m[3] ? String(+m[3] + 1) + m[4] : m[2];
  const next = prefix + m[1] + num + m[5] + (m[6] ? '[ ] ' : '');
  return edit(s, s, '\n' + next, s + 1 + next.length);
}

/**
 * Backspace right after a list marker, task box or quote marker removes the
 * marker (the markers are drawn as bullets and boxes, so deleting them one
 * character at a time would be invisible).
 */
export function backspaceMarker(t: string, s: number): Edit | null {
  const [ls] = lineBounds(t, s);
  const line = t.slice(ls, s);
  const m = /^(\s*(?:>\s?)*)(\s*)([-*+]|\d{1,9}[.)])(\s+\[[ xX]\])?\s+$/.exec(line) ?? /^(\s*)()((?:>\s?)+)()$/.exec(line);
  if (!m) return null;
  const keep = m[1].length + m[2].length;
  // A task box goes first, then the bullet.
  if (m[4]) return edit(ls + keep + m[3].length, s, ' ', ls + keep + m[3].length + 1);
  return edit(ls + keep, s, '', ls + keep);
}

export function indent(t: string, s: number, e: number, out: boolean): Edit | null {
  const [ls] = lineBounds(t, s);
  const [, le] = lineBounds(t, e > s && t[e - 1] === '\n' ? e - 1 : e);
  const lines = t.slice(ls, le).split('\n');
  if (lines.length === 1 && !out && s === e && !LIST.test(lines[0])) return edit(s, e, '\t', s + 1);
  let first = 0;
  let total = 0;
  const res = lines.map((l, i) => {
    const m = LIST.exec(l);
    const unit = m ? m[2].length + m[5].length : 4;
    let d: number;
    if (out) {
      const lead = /^ */.exec(l)![0].length;
      const tab = lead === 0 && l[0] === '\t';
      d = tab ? -1 : -Math.min(lead, unit);
      l = l.slice(-d);
    } else {
      d = unit;
      l = ' '.repeat(unit) + l;
    }
    if (i === 0) first = d;
    total += d;
    return l;
  });
  if (!total) return null;
  return edit(ls, le, res.join('\n'), Math.max(ls, s + first), e + total);
}

/** Cmd-Enter: tick/untick the task on the caret's line, or make it a task. */
export function toggleTask(t: string, s: number): Edit {
  const [ls, le] = lineBounds(t, s);
  const line = t.slice(ls, le);
  const m = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(line);
  if (m) {
    const at = ls + m[1].length + 1;
    return edit(at, at + 1, m[2] === ' ' ? 'x' : ' ', s);
  }
  const li = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+)/.exec(line);
  if (li) return edit(ls + li[1].length, ls + li[1].length, '[ ] ', s + 4);
  const lead = /^\s*(?:>\s?)*\s*/.exec(line)![0].length;
  return edit(ls + lead, ls + lead, '- [ ] ', s + 6);
}

/** Cycle the heading level of the caret's line: none → # → ## → ### → none. */
export function heading(t: string, s: number, level?: number): Edit {
  const [ls, le] = lineBounds(t, s);
  const line = t.slice(ls, le);
  const m = /^(#{1,6})\s+/.exec(line);
  const cur = m ? m[1].length : 0;
  const next = level ?? (cur >= 3 ? 0 : cur + 1);
  const ins = next ? '#'.repeat(next) + ' ' : '';
  const old = m ? m[0].length : 0;
  return edit(ls, ls + old, ins, Math.max(ls + ins.length, s - old + ins.length));
}

// ---- deletion targets (logical; the browser's own are used when given) ----

let seg: Intl.Segmenter | null = null;
const graphemes = () => (seg ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' }));

export function prevChar(t: string, i: number): number {
  if (i <= 0) return 0;
  if (t.charCodeAt(i - 1) < 0x80) return i - 1;
  const from = Math.max(0, i - 64);
  let last = from;
  for (const g of graphemes().segment(t.slice(from, i))) last = from + g.index;
  return last;
}

export function nextChar(t: string, i: number): number {
  if (i >= t.length) return t.length;
  if (t.charCodeAt(i) < 0x80 && t.charCodeAt(i + 1) < 0x80) return i + 1;
  const it = graphemes().segment(t.slice(i, i + 64))[Symbol.iterator]().next();
  return i + (it.done ? 1 : it.value.segment.length);
}

export function prevWord(t: string, i: number): number {
  const m = /(?:[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]+)?\s*$/u.exec(t.slice(Math.max(0, i - 256), i))!;
  return i - Math.max(1, m[0].length);
}

export function nextWord(t: string, i: number): number {
  const m = /^\s*(?:[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]+)?/u.exec(t.slice(i, i + 256))!;
  return Math.min(t.length, i + Math.max(1, m[0].length));
}
