// Download what the page needs (zmd.wasm, the fonts) with byte progress, so
// a slow connection shows a progress bar instead of nothing. Only the
// chosen mode's faces load up front; the other loads when picked.

import wasmUrl from '../../zig-out/bin/zmd.wasm?url';
import andada from '../fonts/AndadaPro.woff2?url';
import andadaItalic from '../fonts/AndadaPro-Italic.woff2?url';
import onest from '../fonts/Onest.woff2?url';
import inclusive from '../fonts/InclusiveSans.woff2?url';
import inclusiveItalic from '../fonts/InclusiveSans-Italic.woff2?url';
import mono from '../fonts/GeistMono.woff2?url';

/** The two type modes, after papra's HTML styles. Serif: academic-digital
 *  (Andada Pro for the text, Onest for headings). Sans: the default digital
 *  style (Inclusive Sans throughout). */
export type Mode = 'serif' | 'sans';

/** A saved setting as a mode. Older settings named a face (`font`): the
 *  serif faces (Literata, Andada, Newsreader) map to serif, the rest to sans. */
export function modeOf(v: unknown): Mode {
  if (v === 'serif' || v === 'sans') return v;
  return v === 'literata' || v === 'andada' || v === 'newsreader' ? 'serif' : 'sans';
}

interface Asset {
  url: string;
  /** Expected size when the server doesn't say (or compresses). */
  size: number;
}
interface Font extends Asset {
  family: string;
  style: string;
  weight?: string;
}

const WASM: Asset = { url: wasmUrl, size: 290_000 };
const MONO: Font = { url: mono, size: 72_000, family: 'Geist Mono', style: 'normal' };
const FACES: Record<Mode, Font[]> = {
  serif: [
    { url: andada, size: 82_000, family: 'Andada Pro', style: 'normal', weight: '400 840' },
    { url: andadaItalic, size: 85_000, family: 'Andada Pro', style: 'italic', weight: '400 840' },
    { url: onest, size: 46_000, family: 'Onest', style: 'normal' },
  ],
  sans: [
    { url: inclusive, size: 37_000, family: 'Inclusive Sans', style: 'normal', weight: '300 700' },
    { url: inclusiveItalic, size: 39_000, family: 'Inclusive Sans', style: 'italic', weight: '300 700' },
  ],
};

const loaded = new Set<string>();

async function fetchBytes(a: Asset, report: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(a.url);
  if (!res.ok || !res.body) throw new Error(`${a.url}: ${res.status}`);
  const len = +(res.headers.get('content-length') ?? 0);
  const total = len && !res.headers.get('content-encoding') ? len : a.size;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    report(Math.min(got, total), total);
  }
  report(total, total);
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.buffer;
}

/** Fetch assets in parallel, reporting overall progress 0…1. */
function fetchAll(list: Asset[], onProgress: (p: number) => void): Promise<ArrayBuffer | null>[] {
  const got = list.map(() => 0);
  const totals = list.map((a) => a.size);
  const tick = () => onProgress(got.reduce((x, y) => x + y, 0) / totals.reduce((x, y) => x + y, 0));
  return list.map((a, i) =>
    fetchBytes(a, (l, t) => {
      got[i] = l;
      totals[i] = t;
      tick();
    }).catch(() => {
      got[i] = totals[i];
      tick();
      return null;
    }),
  );
}

async function addFont(f: Font, buf: ArrayBuffer | null) {
  if (!buf) return; // falls back to the next font in the CSS stack
  const face = new FontFace(f.family, buf, { style: f.style, weight: f.weight ?? '100 900', display: 'swap' });
  document.fonts.add(face);
  await face.load().catch(() => {});
  loaded.add(f.url);
}

/** Only the parser gates startup. Fonts swap in independently when ready. */
export async function loadAssets(face: Mode, onProgress: (p: number) => void): Promise<ArrayBuffer> {
  const fonts = [MONO, ...FACES[face]];
  void Promise.all(fetchAll(fonts, () => {})).then(bufs =>
    Promise.all(fonts.map((f, i) => addFont(f, bufs[i]))),
  ).catch(() => { /* System fonts keep the editor usable if a face fails. */ });
  const [wasm] = await Promise.all(fetchAll([WASM], onProgress));
  if (!wasm) throw new Error('could not download zmd.wasm');
  return wasm;
}

/** A mode picked later; resolves at once if its faces are already in. */
export async function loadFace(face: Mode, onProgress: (p: number) => void): Promise<void> {
  const fonts = FACES[face].filter((f) => !loaded.has(f.url));
  if (!fonts.length) return onProgress(1);
  const bufs = await Promise.all(fetchAll(fonts, onProgress));
  await Promise.all(fonts.map((f, i) => addFont(f, bufs[i])));
}
