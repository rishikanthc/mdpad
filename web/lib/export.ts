import { loadZmd, OPT_ALL } from './zmd';
import wasmUrl from '../../zig-out/bin/zmd.wasm?url';
import { getImage, slug, title, type Density } from './store';
import type { Mode } from './assets';
import type { ExportJob, ExportFormat } from './export.worker';

/** Prepare a snapshot: edits and tab switches never change an export in flight. */
export async function exportNote(format: ExportFormat, text: string, mode: Mode, density: Density, report: (message: string) => void, signal: AbortSignal) {
  const check = () => { if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError'); };
  check();
  const z = await loadZmd(wasmUrl); z.init(OPT_ALL); z.setText(text);
  const doc = new DOMParser().parseFromString(z.html(), 'text/html');
  const files: ExportJob['files'] = [];
  const enc = new TextEncoder();
  const urls = [...new Set([...doc.querySelectorAll('img[src]')].map(el => el.getAttribute('src')!))];
  for (const [i, url] of urls.entries()) {
    check(); report(`Preparing image ${i + 1} of ${urls.length}…`);
    try {
      let blob: Blob | null;
      if (url.startsWith('img:')) blob = await getImage(url.slice(4));
      else {
        const resolved = new URL(url, location.href);
        if (!['https:', 'http:', 'data:', 'blob:'].includes(resolved.protocol)) throw new Error('Unsupported image address');
        const cache = 'caches' in window ? await caches.open('mdpad-export-images-v1').catch(() => null) : null;
        let response = await cache?.match(resolved.href);
        if (!response) {
          response = await fetch(resolved, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), credentials: 'omit' });
          if (!response.ok) throw new Error('Image unavailable');
          if (cache && /^https?:$/.test(resolved.protocol)) await cache.put(resolved.href, response.clone()).catch(() => {});
        }
        blob = await response.blob();
      }
      if (!blob) throw new Error('Missing image');
      // A PNG snapshot also makes WebP, GIF, AVIF and SVG portable across readers.
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = new Image(); img.src = objectUrl; await img.decode(); check();
        const scale = Math.min(1, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image conversion unavailable');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image conversion failed')), 'image/png'));
        const path = `images/image-${i + 1}.png`;
        files.push([path, new Uint8Array(await png.arrayBuffer())], ['url:' + url, enc.encode(path)]);
      } finally { URL.revokeObjectURL(objectUrl); }
    } catch (e) {
      check();
      const label = doc.querySelectorAll('img')[i]?.getAttribute('alt') || `image ${i + 1}`;
      throw new Error(`Could not include “${label}”. Insert the image from your device, or check its link and connection, then export again.`);
    }
  }
  const diagrams = [...doc.querySelectorAll('pre.mermaid')];
  if (diagrams.length) {
    const { default: mermaid } = await import('mermaid');
    for (const [i, el] of diagrams.entries()) {
      check(); report(`Drawing diagram ${i + 1} of ${diagrams.length}…`);
      const source = el.textContent!.trim();
      const id = 'exportDiagram' + crypto.randomUUID().replaceAll('-', '');
      try {
        const rendered = await mermaid.render(id, source, { config: { theme: 'neutral', flowchart: { minNodeWidth: 100, nodeSpacing: 24, rankSpacing: 28, padding: 12 }, fontFamily: mode === 'serif' ? 'Onest' : 'Inclusive Sans' } });
        const svg = new DOMParser().parseFromString(rendered.svg, 'image/svg+xml');
        const root = svg.documentElement;
        const box = root.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
        if (box?.length === 4) { root.setAttribute('width', String(box[2])); root.setAttribute('height', String(box[3])); }
        // Resolve Mermaid's CSS variables and modern color expressions before
        // handing the SVG to PDF engines and EPUB readers.
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;';
        document.body.append(host); host.append(document.importNode(root, true));
        try {
          const svgRoot = host.firstElementChild!;
          const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d')!;
          const attributes = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'fill-opacity', 'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor'];
          const values = [svgRoot, ...svgRoot.querySelectorAll('*')].map(node => {
            const css = getComputedStyle(node);
            return [node, attributes.map(attr => {
              let value = css.getPropertyValue(attr);
              if ((attr === 'fill' || attr === 'stroke') && value !== 'none' && !value.startsWith('url(')) {
                ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1);
                const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
                value = a === 0 ? 'none' : a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a / 255})`;
              }
              if (attr === 'font-family') value += ', sans-serif';
              return [attr, value];
            })] as const;
          });
          for (const [node, attrs] of values) {
            node.removeAttribute('style');
            for (const [attr, value] of attrs) if (value) node.setAttribute(attr, value);
          }
          const serialized = new XMLSerializer().serializeToString(svgRoot);
          files.push(['diagram:' + source, enc.encode(serialized)]);
          if (format === 'latex' || format === 'docx') {
            const url = URL.createObjectURL(new Blob([serialized], { type: 'image/svg+xml' }));
            try {
              const img = new Image(); img.src = url; await img.decode(); check();
              const scale = Math.min(2, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
              const raster = document.createElement('canvas');
              raster.width = Math.max(1, Math.round(img.naturalWidth * scale)); raster.height = Math.max(1, Math.round(img.naturalHeight * scale));
              raster.getContext('2d')!.drawImage(img, 0, 0, raster.width, raster.height);
              const png = await new Promise<Blob>((resolve, reject) => raster.toBlob(b => b ? resolve(b) : reject(new Error('Diagram conversion failed')), 'image/png'));
              const data = new Uint8Array(await png.arrayBuffer());
              const path = `images/diagram-${i + 1}.png`;
              files.push([path, data], ['diagram-png:' + source, data], ['diagram-path:' + source, enc.encode(path)]);
            } finally { URL.revokeObjectURL(url); }
          }
        } finally { host.remove(); }
      } catch { check(); throw new Error(`Diagram ${i + 1} could not be drawn. Check its Mermaid syntax and export again.`); }
      finally { document.getElementById('d' + id)?.remove(); }
    }
  }
  check(); report(`Preparing ${format === 'latex' ? 'LaTeX' : format.toUpperCase()}…`);
  const result = await new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
    const finish = (error?: Error, bytes?: Uint8Array) => { clearTimeout(timer); signal.removeEventListener('abort', abort); worker.terminate(); error ? reject(error) : resolve(bytes!); };
    const abort = () => finish(new DOMException('Export cancelled', 'AbortError'));
    const timer = setTimeout(() => finish(new Error('This export took too long. Try a smaller document.')), 120000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => finish(new Error('The export engine could not start. Reload the app and try again.'));
    worker.onmessage = ({ data }) => {
      if (data.progress) report(data.progress);
      else if (data.error) finish(new Error(data.error));
      else finish(undefined, data.result);
    };
    const job: ExportJob = { format, text, title: title(text), mode, density, files, base: new URL('./export/', document.baseURI).href };
    worker.postMessage(job);
  });
  check();
  const url = URL.createObjectURL(new Blob([result as Uint8Array<ArrayBuffer>], { type: { pdf: 'application/pdf', epub: 'application/epub+zip', latex: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }[format] }));
  const link = document.createElement('a'); link.href = url; link.download = slug(title(text)) + (format === 'latex' ? '-latex.zip' : '.' + format);
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
