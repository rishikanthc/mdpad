import { loadZmd, OPT_ALL } from './zmd';
import wasmUrl from '../../zig-out/bin/zmd.wasm?url';
import compilerUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import { createTypstCompiler } from '@myriaddreamin/typst.ts/compiler';
import { loadFonts } from '@myriaddreamin/typst.ts';
import { withPackageRegistry } from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';
import { zipSync, unzipSync } from 'fflate';
import { pdfStyle, epubStyle, fontNames } from './export-style';
import type { Mode } from './assets';
import type { Density } from './store';

export interface ExportJob {
  format: 'pdf' | 'epub'; text: string; title: string; base: string; mode: Mode; density: Density;
  files: [string, Uint8Array][];
}
const enc = new TextEncoder();
async function bytes(url: string) {
  const r = await fetch(url).catch(() => { throw new Error('Export files are not available yet. Connect once and let offline setup finish.'); });
  if (!r.ok) throw new Error('Export files are not available yet. Connect once and let offline setup finish.');
  return new Uint8Array(await r.arrayBuffer());
}
self.onmessage = async ({ data: job }: MessageEvent<ExportJob>) => {
  try {
    const z = await loadZmd(wasmUrl); z.init(OPT_ALL); z.setText(job.text);
    z.exportFile('metadata:title', enc.encode(job.title));
    for (const [key, data] of job.files) z.exportFile(key, data);
    const fonts = await Promise.all(fontNames(job.mode).map(async n => [n, await bytes(job.base + 'fonts/' + n + '.ttf')] as const));
    let result: Uint8Array;
    if (job.format === 'epub') {
      for (const [name, data] of fonts) z.exportFile('fonts/' + name + '.ttf', data);
      result = z.exportDocument(true, epubStyle(job.mode, job.density));
      const entries = unzipSync(result);
      // zmd links its navigation page from landmarks, so EPUB requires it
      // in the spine. Keep it out of the normal reading sequence.
      const opf = new TextDecoder().decode(entries['OEBPS/content.opf']);
      entries['OEBPS/content.opf'] = enc.encode(opf.replace('</spine>', '<itemref idref="nav" linear="no"/></spine>').replace('2000-01-01T00:00:00Z', new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')));
      const licenses = [...new Set(fontNames(job.mode).map(n => n.replace(/-(Bold)?(Italic)?$/, '')))];
      for (const name of licenses) entries['META-INF/licenses/' + name + '-OFL.txt'] = await bytes(job.base + 'fonts/' + name + '-OFL.txt');
      result = zipSync({ mimetype: [entries.mimetype, { level: 0 }], ...Object.fromEntries(Object.entries(entries).filter(([n]) => n !== 'mimetype')) });
    } else {
      self.postMessage({ progress: 'Typesetting PDF…' });
      const compiler = createTypstCompiler();
      await compiler.init({
        getModule: () => compilerUrl,
        getWrapper: () => import('@myriaddreamin/typst-ts-web-compiler'),
        beforeBuild: [loadFonts([...fonts.map(([, data]) => data), await bytes(job.base + 'NewCMMath-Regular.otf')], { assets: false }), withPackageRegistry({ resolve: () => undefined })],
      });
      const manifest = await (await fetch(job.base + 'mitex/files.json')).json() as string[];
      for (const path of manifest) compiler.mapShadow('/mitex/' + path, await bytes(job.base + 'mitex/' + path));
      for (const [key, data] of job.files) if (key.startsWith('images/')) compiler.mapShadow('/' + key, data);
      const source = new TextDecoder().decode(z.exportDocument(false, pdfStyle(job.mode, job.density, job.title)));
      compiler.addSource('/main.typ', source);
      const output = await compiler.compile({ mainFilePath: '/main.typ', format: 1, diagnostics: 'full' });
      if (!output.result?.length) {
        console.error('PDF typesetting:', JSON.stringify(output.diagnostics));
        throw new Error('PDF typesetting failed. Check the note’s math or embedded Typst content and try again.');
      }
      result = output.result;
    }
    self.postMessage({ result }, { transfer: [result.buffer as ArrayBuffer] });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'Export failed. Please try again.' }); }
};
