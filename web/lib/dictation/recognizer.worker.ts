// SPDX-License-Identifier: GPL-3.0-or-later
// Adapted from TinyASR’s web integration; see THIRD_PARTY_NOTICES.md.
import { BASE, type Language } from './models';

// The worker owns WASM and all audio buffers. No audio ever leaves this worker.
type Engine = { memory: WebAssembly.Memory } & Record<string, (...args: number[]) => number>;
let engine: Engine;
let model = 0;
let session = 0;
let saved = true;
const send = (message: object) => self.postMessage(message);
const memory = () => new Uint8Array(engine.memory.buffer);
function string(p: number) {
  if (!p) return '';
  const m = memory();
  let end = p;
  while (end < m.length && m[end]) end++;
  return new TextDecoder().decode(m.subarray(p, end));
}
function put(bytes: Uint8Array): [number, number] {
  const p = engine.tinyasr_alloc(bytes.length);
  memory().set(bytes, p);
  return [p, bytes.length];
}
const free = ([p, n]: [number, number]) => engine.tinyasr_dealloc(p, n);
async function asset(path: string, size: number, label: string, cache: Cache | undefined) {
  const url = BASE + path;
  const hit = await cache?.match(url);
  send({ type: 'progress', label: hit ? `Reading saved ${label}…` : `Downloading ${label}…`, loaded: 0, total: size });
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  const heartbeat = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => controller.abort(), 30000);
  };
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  heartbeat();
  try {
    const response = hit ?? await fetch(url, { signal: controller.signal, credentials: 'omit' });
    if (!response.ok || !response.body) throw new Error(`Could not download ${label} (${response.status}). Check your connection and retry.`);
    const reader = response.body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      heartbeat();
      parts.push(value); loaded += value.length;
      send({ type: 'progress', label: hit ? `Reading saved ${label}…` : `Downloading ${label}…`, loaded, total: size });
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error(`The ${label} download stalled. Check your connection and retry.`);
    throw error;
  } finally { clearTimeout(timeout!); }
  if (loaded !== size) {
    if (hit) await cache?.delete(url);
    throw new Error(`The ${label} download was incomplete. Please retry.`);
  }
  const blob = new Blob(parts);
  if (!hit && cache) await cache.put(url, new Response(blob)).catch(() => { saved = false; });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    send({ type: 'progress', label: `Unpacking ${label}…` });
    return new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return bytes.buffer;
}
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      const language = data.language as Language;
      let cache: Cache | undefined;
      try { cache = await caches.open(data.cache); } catch { saved = false; }
      const wasm = await asset('web/tinyasr.wasm', 885977, 'speech engine', cache);
      const vad = await asset('models/silero_vad.onnx.gz', 1936861, 'voice detector', cache);
      const bytes = await asset(`models/${language.file}.tzf.gz`, language.bytes, `${language.name} model`, cache);
      send({ type: 'progress', label: 'Preparing speech recognition…' });
      engine = new WebAssembly.Instance(new WebAssembly.Module(wasm), { env: { now: () => performance.now() / 1000 } }).exports as Engine;
      const a = put(new Uint8Array(bytes)), v = put(new Uint8Array(vad));
      const err = engine.tinyasr_alloc(512);
      model = engine.tinyasr_load(...a, ...v, err, 512);
      const message = string(err);
      free(a); free(v); engine.tinyasr_dealloc(err, 512);
      if (!model) throw new Error(message || 'This device could not load the speech model.');
      send({ type: 'ready', saved });
    } else if (data.type === 'start') {
      const lang = put(new TextEncoder().encode(data.language + '\0'));
      const err = engine.tinyasr_alloc(512);
      memory()[err] = 0;
      session = engine.tinyasr_session_new(model, lang[0], engine.tinyasr_clock(), 1, 0, err, 512);
      const message = string(err);
      free(lang); engine.tinyasr_dealloc(err, 512);
      if (!session) throw new Error(message || 'Could not start speech recognition.');
      send({ type: 'started' });
    } else if (data.type === 'audio' && session) {
      const pcm = data.pcm as Float32Array;
      const p = engine.tinyasr_alloc(pcm.byteLength);
      new Float32Array(engine.memory.buffer, p, pcm.length).set(pcm);
      try { send({ type: 'events', events: JSON.parse(string(engine.tinyasr_session_push(session, p, pcm.length))) }); }
      finally { engine.tinyasr_dealloc(p, pcm.byteLength); }
    } else if (data.type === 'stop' && session) {
      send({ type: 'events', events: JSON.parse(string(engine.tinyasr_session_finish(session))) });
      engine.tinyasr_session_free(session); session = 0;
      send({ type: 'stopped' });
    }
  } catch (error) {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
