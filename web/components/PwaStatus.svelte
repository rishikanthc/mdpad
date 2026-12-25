<script lang="ts">
  import { onMount } from 'svelte';

  interface InstallEvent extends Event {
    prompt(): Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  }
  let status = $state<'loading' | 'ready' | 'failed' | 'unavailable'>('loading');
  let update = $state(false);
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
    const sync = () => {
      if (disposed) return;
      if (navigator.serviceWorker.controller || registration?.active?.state === 'activated') status = 'ready';
      update = !!registration?.waiting;
      if (navigator.serviceWorker.controller && !keptImages) {
        keptImages = true;
        navigator.serviceWorker.controller.postMessage({ type: 'KEEP_IMAGES', urls: Array.from(document.images, (image) => image.currentSrc || image.src) });
      }
    };
    const watch = (worker: ServiceWorker | null) => {
      if (!worker) return;
      const change = () => {
        sync();
        if (worker.state === 'redundant' && !navigator.serviceWorker.controller) status = 'failed';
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
      } catch { if (!disposed && status !== 'ready') status = 'failed'; }
    };
    retry = () => { void register(); };
    const check = () => {
      if (document.visibilityState === 'visible') {
        if (status === 'failed') void register();
        else void registration?.update().catch(() => {});
      }
    };
    navigator.serviceWorker?.addEventListener('controllerchange', sync);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', check);
    void register();
    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
      navigator.serviceWorker?.removeEventListener('controllerchange', sync);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', check);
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
  {#if update}<p>An update is ready. Close all mdpad windows and reopen to use it.</p>{/if}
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
