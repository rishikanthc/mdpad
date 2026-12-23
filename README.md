# mdpad

mdpad is a Markdown scratchpad that runs in your browser. Formatting appears
as you type; move the caret into it to see and edit the markup. Notes and
pasted images are saved in the browser using IndexedDB.

You can keep up to ten notes in tabs, paste rich text, add images, and download
a note as Markdown. Code blocks have syntax highlighting. Math uses KaTeX,
and fenced `mermaid` blocks render as diagrams. There are serif and sans-serif
type settings, a heading outline, and support for captions and cross-references.

There is no account or sync server. Clearing the site's browser data deletes
your notes and images, so download anything you want to keep. Images pasted or
dropped into a note use local `img:` links: a downloaded `.md` file includes
those links, **not the image files**. Images linked by URL are fetched from
their original hosts.

## Run locally

You need **Node.js 24** and **Zig 0.17.1**. On macOS, Zig is available through
Homebrew:

```sh
brew install zig
git clone https://github.com/rishikanthc/mdpad.git
cd mdpad
npm ci
npm run dev
```

Open the address Vite prints (normally <http://localhost:5173>).
The first build downloads the pinned zmd source, so it needs internet access.

The parser is pinned to **zmd v0.3.0**, the release distributed by
[`rishikanthc/tap/zmd`](https://github.com/rishikanthc/homebrew-tap/blob/HEAD/Formula/zmd.rb).
You do not need a separate zmd checkout. `brew install rishikanthc/tap/zmd`
installs its native CLI and library; mdpad instead compiles the same release's
Zig source to WebAssembly because the Homebrew binary cannot run in a browser.
The release URL and content hash are in `build.zig.zon`.

## Build and serve

```sh
npm run build
npm run preview
```

The output is in `dist/`. Serve that directory with any static web server;
opening `index.html` directly from disk is not supported. URLs are relative,
so the app can also live under a subdirectory. Deploy the whole directory,
including `licenses/`.

A service worker caches the app for offline use after the first successful
load. Service workers require HTTPS, except on localhost.

## Editing

- Use the dots at the top left to switch notes, or swipe horizontally.
- `Alt+N` opens a note; `Alt+W` closes it. `Alt+1` through `Alt+9` select a
  note, and `Alt+0` selects the tenth.
- Drop or paste an image, or press `Alt+I` to choose a file or enter a URL.
- The menu lets you download Markdown, copy text, and change type settings.

The [welcome note](web/welcome.md) has examples you can edit. Captions use a
line beginning with `:` after a figure or table. Add `{#name}` to give it an
ID and write `[@name]` to refer to it. `{.wide}` lets a figure or table extend
beyond the text column on wider screens.

## Working on the code

The app uses Svelte 5 and Vite. The editor itself is plain TypeScript.

- `src/wasm.zig` wraps zmd's incremental parser and renders source segments.
- `web/lib/editor/` handles input, selection, history, paste, and widgets.
- `web/lib/store.ts` stores notes; `web/lib/assets.ts` loads fonts and WASM.
- `web/App.svelte` and `web/components/` provide the surrounding interface.

To check types and compare incremental parsing with full rendering:

```sh
npm run check
npm run build
npm run fuzz
```

The fuzz test uses a fixed seed by default. You can pass an iteration count
and seed with `npm run fuzz -- 20000 42`.

For browser tests, install Playwright's matching Chromium build:

```sh
npx playwright-core install chromium
npm run preview -- --port 4173
```

In another terminal:

```sh
node tests/e2e.mjs
node tests/latency.mjs
node tests/responsive.mjs # add webkit to use WebKit
```

The responsive checks cover phone, tablet, desktop, landscape, and reduced-height
viewports. They save screenshots in `test-results/responsive/`.

Set `CHROME` to use an existing Chromium executable, or install WebKit with
`npx playwright-core install webkit` and run `node tests/e2e.mjs webkit`.
Set `URL` if the preview is served at a different address.

## License and credits

mdpad is [MIT licensed](LICENSE). zmd is Apache-2.0 licensed; bundled fonts
use the SIL Open Font License. The colors are based on
[Flexoki](https://github.com/kepano/flexoki), and the typography and figure
layout draw on papra's HTML styles.

See [third-party notices](THIRD_PARTY_NOTICES.md) for sources and license
files. Production builds include these notices and a generated list of
licenses for the JavaScript dependencies.
