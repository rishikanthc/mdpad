import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
    writeBundle(options) {
      const dir = options.dir ?? 'dist';
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`.slice(dir.length + 1))
        .filter((file) => file !== 'sw.js' && !file.endsWith('.map')).sort();
      const template = readFileSync('web/sw.template.js', 'utf8');
      const hash = createHash('sha256').update(template);
      for (const file of files) hash.update(file).update(readFileSync(`${dir}/${file}`));
      const version = hash.digest('hex').slice(0, 16);
      const index = `${dir}/index.html`;
      writeFileSync(index, readFileSync(index, 'utf8').replace('</head>', `<meta name="mdpad-version" content="${version}"></head>`));
      const source = template.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files));
      writeFileSync(`${dir}/sw.js`, source);
    },
  };
}

// Static output in dist/ with relative URLs: serve it from any path.
export default defineConfig({
  base: './',
  plugins: [svelte(), licenses(), serviceWorker()],
  build: {
    rollupOptions: { input: { main: 'index.html', about: 'about/index.html' } },
    target: 'es2022', modulePreload: { polyfill: false }, assetsInlineLimit: 0,
    license: { fileName: 'licenses/npm-dependencies.md' },
  },
  server: { port: 5173 },
});
