<script lang="ts">
  import { onMount } from 'svelte';

  interface InstallEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }
  let status = $state<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  let { prepareReload, updateState = $bindable({ message: '', ready: false }), applyUpdate = $bindable<() => void>(() => {}) }: {
    prepareReload: () => Promise<boolean>;
    updateState?: { message: string; ready: boolean };
    applyUpdate?: () => void;
  } = $props();
  let installed = $state(false);
  let prompt = $state<InstallEvent | null>(null);
  let instructions = $state(false);
  let registration: ServiceWorkerRegistration | undefined;
  let retry = $state<() => void>(() => {});

  async function install() {
    if (!prompt) { instructions = !instructions; return; }
    const event = prompt;
    prompt = null;
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === 'accepted') {
        installed = true;
        void navigator.storage?.persist?.().catch(() => false);
      }
    } catch { instructions = true; }
  }

  onMount(() => {
    const standalone = matchMedia('(display-mode: standalone)');
    const syncInstalled = () => { installed = standalone.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone; };
    syncInstalled();
    const beforeInstall = (event: Event) => { event.preventDefault(); prompt = event as InstallEvent; };
    const didInstall = () => { installed = true; prompt = null; instructions = false; void navigator.storage?.persist?.().catch(() => false); };
    window.addEventListener('beforeinstallprompt', beforeInstall);
    window.addEventListener('appinstalled', didInstall);
    standalone.addEventListener('change', syncInstalled);
    let disposed = false;
    const cleanups: (() => void)[] = [];
    let keptImages = false;
    const pageVersion = document.querySelector<HTMLMetaElement>('meta[name="mdpad-version"]')?.content;
    let newer = false;
    let interacted = false;
    let interaction = 0;
    let reloading = false;
    let checking = false;
    let checkAgain = false;
    let retryReload = 0;
    const touched = () => { interacted = true; interaction++; clearTimeout(retryReload); };
    const activityEvents = ['pointerdown', 'keydown', 'beforeinput', 'input', 'compositionstart', 'drop'];
    activityEvents.forEach(type => window.addEventListener(type, touched, true));
    const announce = () => {
      if (pageVersion) navigator.serviceWorker.controller?.postMessage({ type: 'CLIENT_VERSION', version: pageVersion });
    };
    const reload = async (manual = false) => {
      if (disposed || !newer || reloading || document.hidden || (!manual && interacted)) return;
      // A background version message must not cancel a user's pending click.
      clearTimeout(retryReload);
      // Claiming clients happens during activation. Navigation must wait until
      // activation (including cache maintenance) has finished.
      if (navigator.serviceWorker.controller?.state !== 'activated') {
        retryReload = window.setTimeout(() => { void reload(manual); }, 100);
        return;
      }
      reloading = true;
      const revision = interaction;
      try {
        const safe = await prepareReload();
        if (disposed) return;
        if (!safe || revision !== interaction || document.hidden) {
          updateState = { message: manual ? 'Finish your current action, then update. Your note stays open.' : 'Update ready — it will open next launch, or you can update now.', ready: true };
          reloading = false;
          if (!interacted && !document.hidden) retryReload = window.setTimeout(() => { void reload(); }, 1000);
          return;
        }
        updateState = { message: 'Opening the updated app…', ready: false };
        location.reload();
      } catch {
        interacted = true; // A storage error must not cause an automatic retry loop.
        reloading = false;
        updateState = { message: 'Could not save your note. Update paused; please keep this window open.', ready: true };
      }
    };
    applyUpdate = () => { void reload(true); };
    const versionMessage = (event: MessageEvent) => {
      if (event.source !== navigator.serviceWorker.controller || event.data?.type !== 'APP_VERSION') return;
      newer = !!pageVersion && event.data.version !== pageVersion;
      if (newer) {
        updateState = { message: 'Update ready — it will open next launch, or you can update now.', ready: true };
        void reload();
      }
    };
    navigator.serviceWorker?.addEventListener('message', versionMessage);
    const sync = () => {
      if (disposed) return;
      if (navigator.serviceWorker.controller || registration?.active?.state === 'activated') status = 'ready';
      announce();
      if (navigator.serviceWorker.controller && !keptImages) {
        keptImages = true;
        navigator.serviceWorker.controller.postMessage({ type: 'KEEP_IMAGES', urls: Array.from(document.images, (image) => image.currentSrc || image.src) });
      }
    };
    const watch = (worker: ServiceWorker | null) => {
      if (!worker) return;
      if (navigator.serviceWorker.controller) updateState = { message: 'Downloading app update… You can keep writing.', ready: false };
      const change = () => {
        sync();
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          updateState = { message: 'Finishing app update… Your note stays open.', ready: false };
        }
        if (worker.state === 'redundant') {
          if (!navigator.serviceWorker.controller) status = 'failed';
          else updateState = { message: 'Update download could not finish. We’ll retry when you return online.', ready: false };
        }
      };
      worker.addEventListener('statechange', change);
      cleanups.push(() => worker.removeEventListener('statechange', change));
      change();
    };
    const register = async () => {
      if (!import.meta.env.PROD || !isSecureContext || !('serviceWorker' in navigator)) { status = 'unavailable'; return; }
      status = navigator.serviceWorker.controller ? 'ready' : 'loading';
      try {
        registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
        if (disposed) return;
        sync();
        watch(registration.installing);
        const found = () => watch(registration!.installing);
        registration.addEventListener('updatefound', found);
        const current = registration;
        cleanups.push(() => current.removeEventListener('updatefound', found));
        void check();
      } catch { if (!disposed && status !== 'ready') status = 'failed'; }
    };
    retry = () => { void register(); };
    const check = async () => {
      if (document.hidden || disposed) return;
      if (checking) { checkAgain = true; return; }
      announce();
      if (status === 'failed') { void register(); return; }
      if (!registration) return;
      checking = true;
      try { await registration.update(); } catch { /* Offline: the installed version remains usable. */ }
      finally {
        checking = false;
        if (checkAgain) { checkAgain = false; void check(); }
      }
    };
    const resume = () => {
      if (document.hidden) return;
      interacted = false;
      void check();
      void reload();
    };
    navigator.serviceWorker?.addEventListener('controllerchange', sync);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    void register();
    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
      navigator.serviceWorker?.removeEventListener('controllerchange', sync);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      navigator.serviceWorker?.removeEventListener('message', versionMessage);
      clearTimeout(retryReload);
      activityEvents.forEach(type => window.removeEventListener(type, touched, true));
      window.removeEventListener('beforeinstallprompt', beforeInstall);
      window.removeEventListener('appinstalled', didInstall);
      standalone.removeEventListener('change', syncInstalled);
    };
  });
</script>

<div class="pwa">
  <div class="identity"><span class="fold" aria-hidden="true"></span><span>mdpad</span></div>
  <p role="status" data-offline-status={status}>{status === 'ready' ? 'Ready offline' : status === 'loading' ? 'Preparing for offline use…' : status === 'failed' ? 'Offline setup could not finish.' : 'Offline installation needs HTTPS and a production build.'}</p>
  {#if status === 'failed'}<button onclick={retry}>Retry offline setup</button>{/if}
  {#if !installed}<button onclick={install} disabled={status !== 'ready'}>{prompt ? 'Install mdpad' : 'How to install'}</button>{/if}
  {#if instructions}<p>On iPhone or iPad, open Share → Add to Home Screen in Safari. On Android, use the browser menu → Install app. On desktop, use the install option in the address bar or browser menu.</p>{/if}
  <p>Updates are checked on launch and when you return. Your work is saved before the app reloads.</p>
</div>

<style>
  .pwa { padding: 8px 6px 4px; }
  .identity { display: flex; align-items: center; gap: 6px; font-size: 14px; color: var(--tx-strong); }
  .fold { width: 28px; height: 28px; background: currentColor; mask: url('../../public/fold.svg') center / contain no-repeat; }
  p { font-size: 12px; line-height: 1.5; color: var(--tx-2); margin: 4px 0 8px; max-width: 280px; }
  button { font: inherit; font-size: 13px; text-align: left; color: var(--tx); border: 0; border-radius: 6px; background: var(--bg-2); padding: 8px 10px; min-height: 44px; width: 100%; cursor: pointer; }
  button:hover { background: var(--ui); }
  button:disabled { opacity: .5; cursor: default; }
</style>
