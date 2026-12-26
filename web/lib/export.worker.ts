import { loadZmd, OPT_ALL } from './zmd';
import wasmUrl from '../../zig-out/bin/zmd.wasm?url';
import compilerUrl from '@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm?url';
import { createTypstCompiler } from '@myriaddreamin/typst.ts/compiler';
import { loadFonts } from '@myriaddreamin/typst.ts';
import { withPackageRegistry } from '@myriaddreamin/typst.ts/dist/esm/options.init.mjs';
import { zipSync, unzipSync } from 'fflate';
import { pdfStyle, epubStyle, latexStyle, fontNames } from './export-style';
import type { Mode } from './assets';
import type { Density } from './store';

export type ExportFormat = 'pdf' | 'epub' | 'latex' | 'docx';
export interface ExportJob {
  format: ExportFormat; text: string; title: string; base: string; mode: Mode; density: Density;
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
    for (const [name, data] of fonts) z.exportFile('fonts/' + name + '.ttf', data);
    const licenses: Record<string, Uint8Array<ArrayBuffer>> = {};
    if (job.format !== 'pdf') {
      for (const name of new Set(fontNames(job.mode).map(n => n.replace(/-(Bold)?(Italic)?$/, '')))) {
        licenses['licenses/' + name + '-OFL.txt'] = await bytes(job.base + 'fonts/' + name + '-OFL.txt');
      }
    }
    let result: Uint8Array;
    if (job.format === 'epub') {
      result = z.exportDocument(1, epubStyle(job.mode, job.density));
      const entries = unzipSync(result);
      // zmd links its navigation page from landmarks, so EPUB requires it
      // in the spine. Keep it out of the normal reading sequence.
      const opf = new TextDecoder().decode(entries['OEBPS/content.opf']);
      entries['OEBPS/content.opf'] = enc.encode(opf.replace('</spine>', '<itemref idref="nav" linear="no"/></spine>').replace('2000-01-01T00:00:00Z', new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')));
      for (const [path, data] of Object.entries(licenses)) entries['META-INF/' + path] = data;
      result = zipSync({ mimetype: [entries.mimetype, { level: 0 }], ...Object.fromEntries(Object.entries(entries).filter(([n]) => n !== 'mimetype')) });
    } else if (job.format === 'latex') {
      result = zipSync({
        'main.tex': z.exportDocument(2, latexStyle(job.mode, job.density)),
        ...Object.fromEntries(job.files.filter(([key]) => key.startsWith('images/'))),
        ...Object.fromEntries(fonts.map(([name, data]) => ['fonts/' + name + '.ttf', data])),
        ...licenses,
        'README.txt': enc.encode('Compile main.tex with XeLaTeX or LuaLaTeX (twice for references).\nKeep the fonts and images folders alongside main.tex.\nUse a TeX installation with the packages listed in main.tex. No shell escape is needed.\nThe archive is created offline; compiling it requires a TeX installation.\n'),
      });
    } else if (job.format === 'docx') {
      const entries = unzipSync(z.exportDocument(3, JSON.stringify({ serif: job.mode === 'serif', leading: { compact: 1.3, balanced: 1.45, loose: 1.65 }[job.density], after: { compact: 6, balanced: 9, loose: 12 }[job.density] })));
      // zmd's content-based columns need a little more room for the bundled
      // fonts. Use 3pt cell padding so short labels do not split mid-word.
      const styles = new TextDecoder().decode(entries['word/styles.xml']);
      entries['word/styles.xml'] = enc.encode(styles.replaceAll('<w:left w:w="100"', '<w:left w:w="60"').replaceAll('<w:right w:w="100"', '<w:right w:w="60"'));
      for (const [path, data] of Object.entries(licenses)) entries[path] = data;
      const types = new TextDecoder().decode(entries['[Content_Types].xml']);
      entries['[Content_Types].xml'] = enc.encode(types.replace('</Types>', '<Default Extension="txt" ContentType="text/plain"/></Types>'));
      result = zipSync(entries);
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
      const source = new TextDecoder().decode(z.exportDocument(0, pdfStyle(job.mode, job.density, job.title)));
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
