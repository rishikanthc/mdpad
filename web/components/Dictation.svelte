<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { languages, cacheName, cachePrefix } from '../lib/dictation/models';
  import captureUrl from '../lib/dictation/capture.worklet.js?url';

  let { capture, insert, focus, onactive, notify }: {
    capture: () => boolean;
    insert: (text: string) => boolean;
    focus: () => void;
    onactive: (active: boolean) => void;
    notify: (message: string) => void;
  } = $props();
  type Phase = 'setup' | 'loading' | 'ready' | 'permission' | 'recording' | 'finishing' | 'error';
  let open = $state(false);
  let settings = $state(false);
  let delivery = 0;
  let lastDelivered = '';
  function deliver() {
    if (transcript !== lastDelivered && insert(transcript)) lastDelivered = transcript;
  }
  export function canReload() { return !open; }
  let phase = $state<Phase>('setup');
  let language = $state('en');
  let enabled = $state(false);
  try {
    enabled = localStorage.getItem('mdpad:dictation') === 'on';
    language = localStorage.getItem('mdpad:dictation-language') || 'en';
  } catch { /* storage may be unavailable */ }
  if (!languages.some(l => l.code === language)) language = 'en';
  // Read once: the persisted preference controls the initial panel only.
  (() => { if (enabled) phase = 'ready'; })();
  const chosen = $derived(languages.find(l => l.code === language)!);
  const working = $derived(['loading', 'permission', 'recording', 'finishing'].includes(phase));
  let label = $state('');
  let loaded = $state(0);
  let total = $state(0);
  let transcript = $state('');
  let committed = '';
  let level = $state(0);
  let seconds = $state(0);
  let cached = $state(true);
  let panel = $state<HTMLElement>();
  let worker: Worker | undefined;
  let modelFile = '';
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let generation = 0;
  let timer = 0;
  let watchdog = 0;
  let silent = 0;
  let pending: { type: string; resolve: () => void; reject: (e: Error) => void } | undefined;
  const supported = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.AudioWorkletNode && typeof DecompressionStream !== 'undefined';

  function remember() {
    try {
      localStorage.setItem('mdpad:dictation', enabled ? 'on' : 'off');
      localStorage.setItem('mdpad:dictation-language', language);
    } catch { /* usable for this session */ }
  }
  function expect(type: string, message: object) {
    return new Promise<void>((resolve, reject) => {
      pending = { type, resolve, reject };
      armTimeout();
      worker!.postMessage(message);
    });
  }
  function armTimeout() {
    clearTimeout(watchdog);
    watchdog = window.setTimeout(() => fail('Speech recognition took too long. Please retry. Words already added are kept.'), 120000);
  }
  function closeMic() {
    clearInterval(timer);
    node?.disconnect(); node = undefined;
    stream?.getTracks().forEach(t => t.stop()); stream = undefined;
    void context?.close().catch(() => {}); context = undefined;
    level = 0;
  }
  function dispose() {
    generation++;
    clearInterval(delivery);
    closeMic(); clearTimeout(watchdog);
    pending?.reject(new Error('Cancelled')); pending = undefined;
    worker?.terminate(); worker = undefined; modelFile = '';
    onactive(false);
  }
  function fail(message: string) {
    dispose();
    phase = 'error'; label = message;
  }
  function text(words: { text: string; join?: boolean }[]) {
    return words.map((word, i) => `${i && !word.join && !word.text.startsWith('\n') ? ' ' : ''}${word.text}`).join('');
  }
  function receive({ data }: MessageEvent) {
    if (data.type === 'error') return fail(data.message);
    if (data.type === 'progress') {
      label = data.label; loaded = data.loaded || 0; total = data.total || 0;
      armTimeout();
    }
    if (data.type === 'ready') cached = data.saved;
    if (data.type === 'events') {
      for (const event of data.events) {
        if (event.type === 'commit') {
          committed = [committed, text(event.words)].filter(Boolean).join(' ');
          transcript = committed;
        } else if (event.type === 'replace') {
          committed = text(event.words); transcript = committed;
        } else if (event.type === 'partial') {
          transcript = [committed, text([...event.open, ...event.tail])].filter(Boolean).join(' ');
        }
      }
    }
    if (data.type === 'events') deliver();
    if (data.type === pending?.type) {
      clearTimeout(watchdog);
      const resolve = pending!.resolve; pending = undefined; resolve();
    }
  }
  async function prepare() {
    if (!supported()) { fail('Dictation needs a browser with microphone, AudioWorklet and WebAssembly support over HTTPS (or localhost).'); return false; }
    const attempt = generation;
    enabled = true; remember();
    if (worker && modelFile === chosen.file) return true;
    worker?.terminate();
    phase = 'loading'; label = 'Connecting to the model download…'; total = loaded = 0;
    onactive(true);
    try {
      worker = new Worker(new URL('../lib/dictation/recognizer.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = event => { if (attempt === generation) receive(event); };
      worker.onerror = () => { if (attempt === generation) fail('The speech engine could not run in this browser. Please retry or use a current browser.'); };
      worker.onmessageerror = () => { if (attempt === generation) fail('The speech engine connection was interrupted. Please retry.'); };
      await expect('ready', { type: 'load', language: chosen, cache: cacheName() });
      if (attempt !== generation) return false;
      modelFile = chosen.file; phase = 'ready'; onactive(false);
      label = cached ? 'Model saved in this browser. Ready when you are.' : 'Ready for this session. Browser storage is full or unavailable; the model could not be saved.';
      return true;
    } catch (e) {
      if (attempt === generation) fail((e as Error).message);
      return false;
    }
  }
  async function start() {
    if (working || !capture()) return;
    settings = false; open = true; focus();
    lastDelivered = committed = transcript = '';
    delivery = window.setInterval(deliver, 60);
    phase = 'permission'; label = 'Preparing microphone…';
    const attempt = generation;
    try {
      // Resume within the click/shortcut gesture, before any model cache reads.
      // Otherwise browsers may suspend audio after an asynchronous download.
      if (!supported()) { await prepare(); return; }
      context = new AudioContext();
      const audioReady = context.resume();
      // Attach a handler immediately, even while the model is loading.
      const resumed = audioReady.then(() => null, (e: Error) => e);
      if (!await prepare()) { if (attempt === generation) closeMic(); return; }
      seconds = silent = 0;
      phase = 'permission'; label = 'Allow microphone access in your browser to begin. You can cancel here.';
      onactive(true);
      if (attempt !== generation) return;
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (attempt !== generation) { mic.getTracks().forEach(t => t.stop()); return; }
      if (document.hidden) { mic.getTracks().forEach(t => t.stop()); cancel(); label = 'Recording cancelled because the page is hidden.'; return; }
      stream = mic;
      label = 'Starting microphone…';
      const resumeError = await Promise.race([resumed, new Promise<Error>(resolve => { watchdog = window.setTimeout(() => resolve(new Error('Audio could not start. Try again from the Start dictation button.')), 10000); })]);
      clearTimeout(watchdog);
      if (attempt !== generation) return;
      if (resumeError) throw resumeError;
      stream.getAudioTracks().forEach(t => t.addEventListener('ended', () => {
        if (phase === 'recording') void stop();
      }));
      label = 'Starting microphone…';
      await context!.audioWorklet.addModule(captureUrl);
      if (attempt !== generation) return;
      await expect('started', { type: 'start', language });
      if (attempt !== generation) return;
      node = new AudioWorkletNode(context!, 'mdpad-capture');
      node.port.onmessage = ({ data }) => {
        if (attempt !== generation) return;
        if (data.pcm && worker) {
          const pcm = data.pcm as Float32Array;
          let energy = 0;
          for (const value of pcm) energy += value * value;
          level = Math.min(1, Math.sqrt(energy / pcm.length) * 9);
          if (level > 0.02) silent = seconds;
          worker.postMessage({ type: 'audio', pcm }, [pcm.buffer]);
        }
        if (data.stopped) void finish();
      };
      context!.createMediaStreamSource(stream).connect(node);
      // A connected, silent output keeps processing alive across browsers.
      const mute = context!.createGain(); mute.gain.value = 0;
      node.connect(mute).connect(context!.destination);
      phase = 'recording'; label = 'Listening…';
      timer = window.setInterval(() => {
        seconds++;
        label = seconds - silent >= 8 ? 'No sound detected. Check your microphone or speak closer.' : 'Listening…';
        if (seconds >= 120) void stop();
      }, 1000);
    } catch (e) {
      if (attempt !== generation) return;
      const error = e as DOMException;
      fail(error.name === 'NotAllowedError' ? 'Microphone access was denied. Allow it in your browser’s site settings, then retry.' : error.name === 'NotFoundError' ? 'No microphone found. Connect one and retry.' : `Could not start the microphone: ${error.message}`);
    }
  }
  async function stop() {
    if (phase !== 'recording') return;
    phase = 'finishing'; label = 'Finishing your words…';
    clearInterval(timer);
    // Flush in the audio thread, then stop tracks and finish in FIFO order.
    node?.port.postMessage('stop');
    clearTimeout(watchdog);
    watchdog = window.setTimeout(() => void finish(), 1000);
  }
  let finishing = false;
  async function finish() {
    if (phase !== 'finishing' || finishing) return;
    finishing = true;
    const attempt = generation;
    closeMic();
    try {
      await expect('stopped', { type: 'stop' });
      if (attempt !== generation) return;
      onactive(false);
      deliver();
      // A composing keyboard keeps ownership until compositionend. Delivery
      // stays queued instead of patching its DOM or losing the final words.
      if (transcript !== lastDelivered) {
        label = 'Finishing after your current keystroke…';
        while (attempt === generation && transcript !== lastDelivered) {
          await new Promise(resolve => setTimeout(resolve, 60));
          deliver();
        }
      }
      if (attempt !== generation) return;
      clearInterval(delivery);
      phase = 'ready';
      open = false; label = '';
      if (!transcript.trim()) notify('No speech detected');
    } catch (e) { if (attempt === generation) fail((e as Error).message); }
    finally { finishing = false; }
  }
  export async function toggle() {
    if (phase === 'recording') return stop();
    if (working) { open = true; return; }
    if (enabled) { void start(); return; }
    open = settings = true;
    await tick(); panel?.focus();
  }
  export function showSettings() {
    if (working) { open = true; return; }
    open = settings = true;
  }
  // Switching notes ends ownership immediately; late worker results must
  // never land in the next note. Words already streamed are ordinary edits.
  export function endSession() { if (working) cancel(); }
  function cancel() {
    dispose(); transcript = committed = '';
    phase = enabled ? 'ready' : 'setup'; label = ''; open = false;
  }
  function dismiss() {
    if (working) return;
    open = false; focus();
  }
  async function disable() {
    dispose(); enabled = false; remember(); transcript = '';
    phase = 'loading'; label = 'Removing saved speech models…';
    try { await Promise.all((await caches.keys()).filter(k => k.startsWith(cachePrefix())).map(k => caches.delete(k))); label = ''; }
    catch { label = 'Dictation is off. To remove saved models, clear this site’s browser storage.'; }
    phase = 'setup'; settings = true;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && open && !e.isComposing) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (phase === 'recording') void stop();
      else if (working) cancel();
      else dismiss();
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyR' && !e.isComposing) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) {
        void toggle();
      }
    }
  }
  onMount(() => {
    window.addEventListener('keydown', key, true);
    const hidden = () => { if (document.hidden && phase === 'recording') void stop(); };
    const leave = () => cancel();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', leave);
    return () => {
      dispose(); window.removeEventListener('keydown', key, true);
      document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', leave);
    };
  });
</script>

{#if open}
  {#if settings && !working}
    <div class="dictation" bind:this={panel} tabindex="-1" role="dialog" aria-label="Dictation settings">
      <header><span class="eyebrow">VOICE TO NOTE</span><kbd>Alt R</kbd><button class="close" onclick={dismiss} aria-label="Close dictation">×</button></header>
      <h2>{enabled ? 'Dictation' : 'Write with your voice.'}</h2>
      <p>Speech appears directly in your note. You can type as you speak. Audio stays on your device.</p>
      {#if !enabled}
        <label class="language">Language <select bind:value={language}>{#each languages as l}<option value={l.code}>{l.name}</option>{/each}</select></label>
        <p class="hint">Enabling downloads about {Math.ceil((chosen.bytes + 2822838) / 1e6)} MB from GitHub and saves the model in this browser. Nothing downloads until you enable.</p>
      {/if}
      <div class="actions">
        {#if !enabled}<button class="primary" onclick={start}>Enable & start dictation</button><button onclick={dismiss}>Not now</button>
        {:else}<button class="primary" onclick={start}>Start dictation</button><button onclick={disable}>Turn off & remove model</button>{/if}
      </div>
      <p class="hint">Alt R starts or stops · Esc stops · up to two minutes per recording.</p>
    </div>
  {:else if phase === 'recording' || phase === 'finishing'}
    <div class="dictation recording" aria-label="Dictation controls">
      <span class="voice-dot" class:finishing={phase === 'finishing'} style:--voice-scale={1 + level * 0.6} aria-hidden="true"></span>
      <span class="recording-copy"><span role="status">{label}</span><span class="elapsed" aria-hidden="true">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span></span>
      {#if phase === 'recording'}<button class="plain-stop" onclick={stop} aria-label="Stop dictation">Stop</button>{:else}<button class="plain-stop" onclick={cancel}>Cancel</button>{/if}
    </div>
  {:else}
    <div class="dictation compact" aria-label="Dictation controls">
      <div class="recording-row">
        <div class="signal" class:orbit={phase === 'loading' || phase === 'permission'} aria-hidden="true">
          {#each [0.45, 0.8, 1, 0.65, 0.35] as height, i}<i style:height="{5 + height * 12}px" style:animation-delay="{i * 90}ms"></i>{/each}
        </div>
        <div class="recording-status"><span role="status" class:error={phase === 'error'}>{label}</span></div>
        {#if working}<button onclick={cancel}>Cancel</button>
        {:else}<button class="primary" onclick={start}>{phase === 'error' ? 'Retry dictation' : 'Start dictation'}</button><button class="close" onclick={dismiss} aria-label="Close dictation">×</button>{/if}
      </div>
      {#if phase === 'loading'}
        <progress aria-label={label} max={total || 1} value={total ? loaded : undefined}></progress>
        {#if total}<div class="download">{(loaded / 1e6).toFixed(1)} / {(total / 1e6).toFixed(1)} MB <span>{Math.min(100, Math.floor(loaded / total * 100))}%</span></div>{/if}
      {/if}
    </div>
  {/if}
{/if}

<style>
  .dictation { position: absolute; z-index: 65; right: max(20px, env(safe-area-inset-right)); bottom: max(45px, env(safe-area-inset-bottom)); width: min(370px, calc(100% - 24px)); max-height: calc(var(--viewport-height, 100dvh) - 100px); overflow: auto; padding: 19px; box-sizing: border-box; border: 1px solid var(--ui-2); border-radius: 18px; background: var(--bg); box-shadow: var(--shadow); color: var(--tx); font: 13px/1.5 var(--sans); animation: arrive 320ms cubic-bezier(.16,1,.3,1); outline: none; }
  .dictation:focus-visible { outline: 2px solid var(--cyan); outline-offset: 3px; }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 17px; }
  .eyebrow { color: var(--tx-2); font-size: 10px; letter-spacing: .14em; flex: 1; }
  kbd { font: 10px var(--mono); color: var(--tx-2); background: var(--bg-2); border: 1px solid var(--ui); border-radius: 5px; padding: 3px 5px; }
  button { cursor: pointer; color: var(--tx); background: var(--bg-2); border: 1px solid var(--ui); padding: 9px 12px; border-radius: 9px; font: 12px var(--sans); min-height: 38px; }
  button:hover { background: var(--ui); }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--cyan); outline-offset: 2px; }
  button.close { padding: 0; background: transparent; border: 0; font-size: 22px; min-height: 30px; width: 30px; color: var(--tx-2); }
  .compact { width: min(370px, calc(100% - 24px)); padding: 10px 12px; border-radius: 16px; }
  .recording-row { display: flex; align-items: center; gap: 10px; }
  .recording-status { flex: 1; min-width: 0; font-size: 12px; line-height: 1.4; }
  .dictation.recording { width: auto; max-width: calc(100% - 32px); display: flex; align-items: center; gap: 10px; overflow: visible; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
  .recording-copy { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; min-width: 0; font-size: 11px; color: var(--tx-2); }
  .elapsed { font: 10px var(--mono); font-variant-numeric: tabular-nums; opacity: .7; }
  .voice-dot { position: relative; flex: none; width: 6px; height: 6px; border-radius: 50%; color: var(--cyan); background: currentColor; transform: scale(var(--voice-scale, 1)); transition: transform 120ms ease-out; }
  .voice-dot::after { content: ''; position: absolute; inset: -4px; border: 1px solid currentColor; border-radius: 50%; animation: voice-pulse 2.4s ease-out infinite; }
  .voice-dot.finishing::after { animation-duration: 1.2s; }
  .plain-stop, .plain-stop:hover { flex: none; padding: 0 8px; min-width: 44px; min-height: 44px; background: none; border: 0; border-radius: 0; font-size: 11px; color: var(--tx-2); }
  .plain-stop:hover { color: var(--tx); text-decoration: underline; text-underline-offset: 3px; }
  @keyframes voice-pulse { 0% { opacity: .5; transform: scale(.5); } 80%, 100% { opacity: 0; transform: scale(1.5); } }
  .compact .signal { width: 32px; height: 32px; gap: 2px; }
  .compact button { flex: none; min-height: 44px; }
  h2 { font: 500 18px/1.25 var(--sans); letter-spacing: -.04em; margin: 0 0 4px; color: var(--tx-strong); }
  .signal { flex: none; display: flex; align-items: center; justify-content: center; gap: 3px; width: 48px; height: 48px; border-radius: 50%; background: color-mix(in srgb, var(--cyan) 9%, var(--bg)); color: var(--cyan); transition: box-shadow .3s; }
  .signal i { display: block; width: 3px; border-radius: 4px; background: currentColor; transition: height 90ms ease-out; }
  .orbit i { animation: ripple 1s ease-in-out infinite alternate; }
  p { margin: 14px 0; }
  p:empty { display: none; }
  .hint { font-size: 11px; color: var(--tx-2); margin-bottom: 0; }
  .error { color: var(--red); }
  .language { display: flex; align-items: center; justify-content: space-between; gap: 15px; }
  select { font: inherit; color: var(--tx); background: var(--bg-2); border: 1px solid var(--ui-2); border-radius: 8px; padding: 8px; max-width: 70%; }
  progress { width: 100%; height: 5px; accent-color: var(--cyan); border: 0; border-radius: 8px; overflow: hidden; }
  progress::-webkit-progress-bar { background: var(--ui); }
  progress::-webkit-progress-value { background: var(--cyan); transition: width .2s; }
  .download { display: flex; justify-content: space-between; margin-top: 5px; font: 10px var(--mono); color: var(--tx-2); }
  .actions { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 16px; }
  .primary { background: var(--cyan); color: var(--bg); border-color: transparent; }
  .primary:hover { background: color-mix(in srgb, var(--cyan) 85%, var(--tx)); }
  @keyframes arrive { from { opacity: 0; transform: translateY(12px) scale(.97); } to { opacity: 1; transform: none; } }
  @keyframes ripple { to { transform: scaleY(.35); opacity: .4; } }
  @media (max-width: 63.99rem) { .dictation { bottom: calc(var(--bottom-chrome) + 28px); } }
  @media (max-width: 40rem) { .dictation { right: 12px; } button { min-height: 44px; } }
  @media (prefers-reduced-motion: reduce) { .dictation, .voice-dot::after, .orbit i { animation: none; } .signal i, progress::-webkit-progress-value { transition: none; } .voice-dot { transition: none; transform: none; } }
</style>
