import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

/** Keep license notices with redistributed fonts and application files. */
function licenses(): Plugin {
  return {
    name: 'mdpad-licenses',
    apply: 'build',
    generateBundle() {
      const files = [
        ['LICENSE', 'licenses/mdpad-MIT.txt'],
        ['THIRD_PARTY_NOTICES.md', 'licenses/README.md'],
        ['node_modules/mermaid/THIRD_PARTY_NOTICES', 'licenses/mermaid-NOTICES.txt'],
        ...readdirSync('web/fonts').filter((f) => f.endsWith('-OFL.txt'))
          .map((f) => [`web/fonts/${f}`, `licenses/${f}`]),
      ];
      for (const [path, fileName] of files) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(path, 'utf8') });
      }
    },
  };
}

/** Emit sw.js with the list of built files to precache. */
function serviceWorker(): Plugin {
  return {
    name: 'mdpad-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      files.push('manifest.webmanifest', 'icon.svg');
      const version = createHash('sha256').update(files.sort().join()).digest('hex').slice(0, 10);
      const src = readFileSync('web/sw.template.js', 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

// Static output in dist/ with relative URLs: serve it from any path.
export default defineConfig({
  base: './',
  plugins: [svelte(), licenses(), serviceWorker()],
  build: {
    target: 'es2022', modulePreload: { polyfill: false }, assetsInlineLimit: 0,
    license: { fileName: 'licenses/npm-dependencies.md' },
  },
  server: { port: 5173 },
});
