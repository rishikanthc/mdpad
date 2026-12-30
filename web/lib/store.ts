import { modeOf, type Mode } from './assets';

/** Line-height and spacing, tightest to most open. */
export type Density = 'compact' | 'balanced' | 'loose';
const DENSITIES: Density[] = ['compact', 'balanced', 'loose'];

// The notes, in IndexedDB: one record per tab, keyed by its id, and a
// `tabs` record with their order, the active one and their titles. The first
// tab's id is `note`, the key the single note had before tabs, so an old
// note opens as tab 1. Settings in localStorage (read before first paint).

const DB = 'mdpad';
const STORE = 'kv';
const KEY = 'note';
const TABS = 'tabs';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export interface Saved {
  text: string;
  sel: number;
  updated: number;
  /** Scroll position when last left. */
  scroll?: number;
}

export interface Tabs {
  ids: string[];
  active: string;
  /** Each tab's title (its first heading or line), for the dots' tooltips. */
  names: Record<string, string>;
}

async function store(mode: IDBTransactionMode) {
  return (await db()).transaction(STORE, mode).objectStore(STORE);
}

// Request success is not a durable save: wait for the transaction to commit.
const writes = new Set<Promise<void>>();
function writeRecords(records: [string, unknown][], removals: string[] = []): Promise<void> {
  const pending = (async () => {
    const database = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE, 'readwrite');
      for (const [key, value] of records) tx.objectStore(STORE).put(value, key);
      for (const key of removals) tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not save notes'));
    });
  })();
  writes.add(pending);
  void pending.then(() => writes.delete(pending), () => writes.delete(pending));
  return pending;
}

export async function flushWrites() {
  while (writes.size) await Promise.all([...writes]);
}

/** The tabs; null before there were any (a first visit, or a note from before tabs). */
export async function loadTabs(): Promise<Tabs | null> {
  const t = (await req((await store('readonly')).get(TABS))) as Tabs | undefined;
  if (!t || !Array.isArray(t.ids) || !t.ids.length) return null;
  if (!t.ids.includes(t.active)) t.active = t.ids[0];
  t.names ??= {};
  return t;
}

export async function saveTabs(t: Tabs) {
  await writeRecords([[TABS, JSON.parse(JSON.stringify(t))]]);
}

export const firstTab = (): Tabs => ({ ids: [KEY], active: KEY, names: {} });
export const newTabId = () => 'note:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export async function load(id = KEY): Promise<Saved | null> {
  const v = (await req((await store('readonly')).get(id))) as Saved | undefined;
  if (v || id !== KEY) return v ?? null;
  // mdpad v1 kept notes in localStorage: bring over the last one.
  const old = localStorage.getItem('mdpad:active');
  const text = old && localStorage.getItem('mdpad:note:' + old);
  return text ? { text, sel: 0, updated: Date.now() } : null;
}

export async function save(id: string, v: Saved) {
  await writeRecords([[id, v]]);
}

/** Commit tab membership and its note together, including Undo restoration. */
export async function closeWithTabs(tabs: Tabs, id: string) {
  await writeRecords([[TABS, JSON.parse(JSON.stringify(tabs))]], [id]);
}
export async function restoreWithTabs(tabs: Tabs, id: string, note: Saved) {
  await writeRecords([[TABS, JSON.parse(JSON.stringify(tabs))], [id, JSON.parse(JSON.stringify(note))]]);
}

export async function remove(id: string) {
  await req((await store('readwrite')).delete(id));
}

// ---- images ----
//
// Dropped, pasted and chosen images live in the same store, keyed
// `img:<hash>` (the first 16 hex digits of their SHA-256, so the same image
// is kept once). A note names one as `![alt](img:<hash>)`.

/** Keep an image; returns its URL for the note (`img:…`). */
export async function putImage(b: Blob): Promise<string> {
  const bytes = await b.arrayBuffer();
  let id: string;
  try {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    id = Array.from(h.slice(0, 8), (x) => x.toString(16).padStart(2, '0')).join('');
  } catch {
    id = Date.now().toString(16) + Math.random().toString(16).slice(2, 10);
  }
  const key = 'img:' + id;
  const database = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(STORE, 'readwrite');
    // Store bytes rather than a file-backed Blob: WebKit can fail to persist
    // a File after the chooser has released it. The hash still deduplicates it.
    tx.objectStore(STORE).put({ bytes, type: b.type }, key);
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Could not save image'));
  });
  return key;
}

/** An image kept by `putImage`, by its id (the part after `img:`). */
export async function getImage(id: string): Promise<Blob | null> {
  const v = await req((await store('readonly')).get('img:' + id));
  if (v instanceof Blob) return v; // Images saved by earlier versions.
  return v?.bytes instanceof ArrayBuffer ? new Blob([v.bytes], { type: v.type || 'application/octet-stream' }) : null;
}

export interface Settings {
  focus: boolean;
  typewriter: boolean;
  mode: Mode;
  density: Density;
  textScale: number;
  spellcheck: boolean;
  raw: boolean;
  readOnly: boolean;
  outline: boolean;
  theme: '' | 'light' | 'dark';
}

const DEFAULTS: Settings = { focus: false, typewriter: false, mode: 'sans', density: 'compact', textScale: 100, spellcheck: false, raw: false, readOnly: false, outline: true, theme: '' };

export function loadSettings(): Settings {
  try {
    const { font, ...saved } = JSON.parse(localStorage.getItem('mdpad:settings3') || '{}');
    const s = { ...DEFAULTS, ...saved };
    s.readOnly = saved.readOnly === true;
    s.mode = modeOf(saved.mode ?? font);
    if (!DENSITIES.includes(s.density)) s.density = 'compact';
    if (typeof s.textScale !== 'number' || !Number.isFinite(s.textScale)) s.textScale = 100;
    s.textScale = Math.max(80, Math.min(160, s.textScale));
    return s as Settings;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem('mdpad:settings3', JSON.stringify(s));
}

/** A file name for the note: its first heading or line. */
export function title(text: string): string {
  for (const l of text.slice(0, 4000).split('\n')) {
    const c = l
      .replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)+/, '')
      .replace(/[*_`~]|!?\[([^\]]*)\]\([^)]*\)/g, (_m, t) => t ?? '')
      .trim();
    if (c && !/^(---+|```|~~~|\$\$|\||:::|!\[)/.test(l.trim()) && !/^(---+|```|~~~|\$\$|\|)/.test(c)) return c.slice(0, 80);
  }
  return '';
}

export const slug = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'note';

export function download(name: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
