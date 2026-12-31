# mdpad

Open [mdpad.ink](https://mdpad.ink/).

mdpad is a Markdown scratchpad that runs in your browser. Formatting appears
as you type; move the caret into it to see and edit the markup. Notes and
pasted images are saved in the browser using IndexedDB.

You can keep as many notes as you need in tabs, paste rich text, add images, and download
a note as Markdown. Code blocks have syntax highlighting. Math uses KaTeX,
and fenced `mermaid` blocks render as diagrams. There are serif and sans-serif
type settings, a heading outline, and support for captions and cross-references.

There is no account or sync server. Clearing the site's browser data deletes
your notes and images, so download anything you want to keep. Images pasted or
dropped into a note use local `img:` links: a downloaded `.md` file includes
those links, **not the image files**. Images linked by URL are fetched from
their original hosts and cached after loading. A URL that has never loaded
still needs a connection; paste or upload an image to store it with your notes.

## Desktop quick actions

Hold the middle mouse button over the note. Seven fixed inner positions run clockwise
from the top: **Read-only, Export, Type, Spacing, Writing, Tabs, Theme**. Read-only and
theme toggle on release. Sliding toward a group immediately reveals its options
on an outer arc with the same center; keep moving outward and release to choose.
The inner ring stays visible and never moves when a submenu opens. Pull inward
to select from the main ring again; return to the center or press Escape to cancel.
There are no dwell timers, replacement menus, or third-level submenus.

The 16 actions include: PDF/EPUB/DOCX/LaTeX export, Serif/Sans,
Compact/Balanced/Loose spacing, focus, typewriter scrolling, all markup,
spellcheck, read-only mode, tab switching, and theme. Disabled actions retain their positions.
Near window edges, the entire menu shifts inward without rotating or reordering.

**Alt /** (or **More → Quick actions**) opens the same menu for keyboard use:
arrows move, Enter opens or selects, Backspace goes back, and Escape closes.
Sweep left to **Tabs** and release to open the carousel. Move up/down or scroll
to preview, click or press Enter to choose, or press Escape to cancel.
**Alt + middle-hold** opens the carousel directly and selects on release.

## Local app / Homebrew

The local app includes the built editor, parser, fonts, and export assets. It
serves only on this computer and does not need access to mdpad.ink.

Install with Homebrew:

```sh
brew install rishikanthc/tap/mdpad
mdpad open
```

Open **http://127.0.0.1:5273**. `mdpad open` also opens your browser;
Ctrl+C stops the server. Use `mdpad --port 5274` if the default port is occupied.
For an optional background server:

```sh
brew services start rishikanthc/tap/mdpad
brew services stop rishikanthc/tap/mdpad
```

Use the same address, port, browser, and profile each time: notes live in that
browser's IndexedDB. The local app has separate notes from mdpad.ink, and
`localhost` has separate storage from `127.0.0.1`. Upgrading Homebrew does not
remove notes; clearing browser data does. Existing online notes are not
migrated automatically. Installation needs GitHub and Homebrew access.
Dictation models and images linked to external URLs still require their hosts.

From a source checkout, run `npm run build`, then `npm start` (or
`npm start -- open`). See [local packaging](docs/homebrew.md) for preparing
and testing a Homebrew package before publication.

## Run locally

You need **Node.js 24**, **Zig 0.17.1**, and **Python 3**. On macOS, Zig is available through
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

The parser is pinned to **zmd v0.3.1**, the release distributed by
[`rishikanthc/tap/zmd`](https://github.com/rishikanthc/homebrew-tap/blob/HEAD/Formula/zmd.rb).
You do not need a separate zmd checkout. `brew install rishikanthc/tap/zmd`
installs its native CLI and library; mdpad instead compiles the same release's
Zig source to WebAssembly because the Homebrew binary cannot run in a browser.
`scripts/prepare-zmd.py` adds mdpad’s highlight extension to a generated copy
of the pinned sources; it never changes the dependency cache.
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

Pushes to `main` deploy independently to GitHub Pages at **mdpad.ink**.
The workflow installs Node and Zig, checks types, builds the app, and runs
parser and offline browser tests before publishing `dist/`. The custom
domain is configured in the repository's Pages settings. The personal
website links to the app and does not build it.

## Public pages and search

The editor's initial HTML contains a short description for visitors without
JavaScript. The app replaces it when it starts. The public [guide](https://mdpad.ink/about/)
explains offline use, storage, installation, and exports without requiring
JavaScript. It is linked from More and works offline after setup.

Search and sharing metadata live in `index.html` and `public/about/index.html`.
Keep the guide's WebApplication structured data aligned with its visible text.
Add public pages to `public/sitemap.xml`; never include users' local notes.
`node tests/discovery.mjs` checks the built pages and offline navigation.

After deploying, submit `https://mdpad.ink/sitemap.xml` in Google Search Console
and Bing Webmaster Tools for the verified domain. Indexing and inclusion in
AI answers depend on those services; metadata does not guarantee either.

## Install and use offline

Open the app online once, then open **More** (⋯). Wait for **Ready offline**:
this means the app, parser, fonts, math and diagram libraries have all been
saved. You can then close and reopen it without a connection, write notes,
add local images, change fonts, render math and diagrams, and export Markdown, PDF, and EPUB.
Installing is optional; offline use also works in a regular browser tab.

Use **Install mdpad** in More when your browser offers it. On iPhone or iPad,
open the site in Safari and choose **Share → Add to Home Screen**. Other
browsers provide installation in their address bar or menu. The installed
app uses the Fold icon and opens in its own window.

If offline setup fails, More offers a retry. Updates download in the
background, with checks on launch, return to the app, and reconnection. A complete
update opens automatically before you start interacting. While you are working,
a notice offers **Update now** instead. Reloading waits for the note and tab
metadata to commit to storage, and pauses during dictation or export. Open older
windows retain their required assets until they reload or close. Notes, saved
images, and downloaded dictation models stay in place; reinstalling is unnecessary.

Offline support requires HTTPS or localhost and a production build;
`npm run dev` does not install a service worker. The first visit and new
remote images require a connection. Browser storage can be cleared or
evicted, so keep exports of notes you need to preserve. Installation requests
persistent storage where the browser supports it, but does not provide a backup.

## Editing

- **More → Text size** adjusts editor text from 80% to 160%, with a reset to the default. The choice is saved in this browser; exported documents retain their existing typography.
- Pasting Markdown with fenced blocks preserves its source even when the clipboard also includes HTML, so Mermaid diagrams can render normally.

- On mobile, the bottom bar contains a single tab-browser dot, new tab, contents, copy Markdown, dictation, and More. Close tab is in More and requires confirmation, even for an empty note. Tap the dot to search and jump between notes. Desktop also has a tab-browser button beside its dots. Swipe a note with one finger to move between tabs. Pull left beyond the last note and release past the threshold to create a new tab. The new-tab button stays within reach regardless of how many notes are open. Trackpads use two fingers.
- `Alt+N` opens a note; `Alt+W` closes it. `Alt+1` through `Alt+9` select a
  note, and `Alt+0` selects the tenth.
- `Alt+R` opens opt-in dictation, then starts/stops recording once enabled.
- Drop or paste an image, or press `Alt+I` to choose a file or enter a URL.
- The menu lets you download Markdown, copy text, and change type settings.

The [welcome note](web/welcome.md) has examples you can edit. Captions use a
line beginning with `:` after a figure or table. Add `{#name}` to give it an
ID and write `[@name]` to refer to it. `{.wide}` lets a figure or table extend
beyond the text column on wider screens.

## Dictation

Click the microphone or press **Alt+R**. Choose a language and select
**Enable & start dictation** to fetch TinyASR's engine, voice detector and selected
model (about 35–37 MB). Opening the panel alone makes no model requests.
Download progress, unpacking, microphone permissions, recording, and finishing
are shown explicitly. After setup, one tap on the microphone or **Alt+R** starts
recording immediately. Words appear directly in the editor while you speak;
there is no transcript dialog or Insert button. **Alt+R**, **Esc**, or **Stop**
ends recording. An unboxed pulsing dot, timer, and plain Stop control keep recording status visible.

You can type while speaking. Recognition revises only its untouched insertion;
typing or moving the cursor seals the words already shown, and subsequent speech
follows the cursor. Undo groups consecutive speech revisions without including
your typed edits. Native keyboard composition finishes before speech changes
the editor. Switching notes stops dictation to keep speech in the right note.
Recognition runs locally in a worker; audio is neither uploaded nor saved.
Recordings stop at two minutes or when the page becomes hidden.

Models are saved in a separate browser cache when storage permits and reused
without downloading again. Storage eviction may require a new download.
**More → Dictation settings → Turn off & remove model** disables dictation and removes that cache. To
choose another language, turn it off and enable again. English, Russian,
Ukrainian, Spanish, Italian, Portuguese, French, and German are available.
Microphone access needs HTTPS or localhost and a browser supporting AudioWorklet,
WebAssembly SIMD, and gzip decompression.

TinyASR and its models use GPL-3.0-or-later. See
[third-party notices](THIRD_PARTY_NOTICES.md#tinyasr-optional-dictation) for
upstream sources, the pinned version, and distribution requirements.

Run `node tests/dictation-live.mjs` for concurrent typing, streaming revisions,
undo/redo, composition, and note-switch coverage. Run `node tests/dictation.mjs` for consent and failure-path
checks. Set `TINYASR_FIXTURES` to a directory containing the pinned
`tinyasr.wasm`, `silero_vad.onnx.gz`, `en-ru-uk.tzf.gz`, and a synthetic mono
16 kHz `speech.wav` that says “Hello world” to also test real recognition,
model reuse, undo, and typing while speaking.
Test fixtures are not shipped with the app.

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
node tests/offline.mjs    # starts its own local servers; build first
node tests/offline.mjs webkit
node tests/mobile-contents.mjs # welcome diagram and short-note navigation
```

The responsive checks cover phone, tablet, desktop, landscape, and reduced-height
viewports. They save screenshots in `test-results/responsive/`. The offline
checks cover reopening the app without a network, lazy-loaded features, image
storage, export, failed installation, updates, and subdirectory isolation.
Run `node tests/offline.mjs webkit` for the full offline/update suite and
`node tests/pwa-launch.mjs` for Chromium launch/resume updates. The latter uses
page-only CDP control so worker debugger attachment cannot interfere with
activation. Both run against the production build and are deployment checks.

Set `CHROME` to use an existing Chromium executable, or install WebKit with
`npx playwright-core install webkit` and run `node tests/e2e.mjs webkit`.
Set `URL` if the preview is served at a different address.

## License and credits

mdpad's original code is [MIT licensed](LICENSE). The TinyASR worker and audio
capture adapter are GPL-3.0-or-later, as are the optional TinyASR runtime and
models. The integrated distribution must meet the GPL terms described in
[third-party notices](THIRD_PARTY_NOTICES.md#tinyasr-optional-dictation).
zmd is Apache-2.0 licensed; bundled fonts
use the SIL Open Font License. The colors are based on
[Flexoki](https://github.com/kepano/flexoki), and the typography and figure
layout draw on papra's HTML styles.

See [third-party notices](THIRD_PARTY_NOTICES.md) for sources and license
files. Production builds include these notices and a generated list of
licenses for the JavaScript dependencies.

## PDF, EPUB, DOCX, and LaTeX

Choose a format under **Export** in More. Exports use the current
Serif or Sans setting and spacing, with a light reading layout. PDF uses
zmd's Typst exporter and a local WebAssembly compiler; EPUB is reflowable
and includes the fonts, though reading apps can override them.

DOCX includes embedded fonts and editable Word headings, tables, equations,
and footnotes. Word-compatible apps may substitute fonts or paginate differently.
Mermaid diagrams include SVG artwork and a PNG fallback.

**Download LaTeX (.zip)** creates a project containing `main.tex`, images,
rendered diagrams, fonts, and their licenses. Extract the ZIP and compile
`main.tex` with XeLaTeX or LuaLaTeX (twice for references). The README in the
archive explains the setup. Creating the ZIP works offline; compiling it
requires a separate TeX installation with the packages listed in the source.

When native file sharing is supported for the exported file, a **Ready to save**
panel offers **Save or share…** and **Download**. The first opens the system share
sheet (including **Save to Files** on iOS where available); destinations on Android
depend on installed apps. File preparation shows progress, and the share sheet
opens only after a fresh tap. Cancelling keeps the prepared snapshot available;
sharing failures allow retry or download. Unsupported files use a normal browser
download. Markdown uses the same flow. The app cannot confirm which destination
you saved to in the system sheet.

All four exports work offline after **Ready offline** appears. Pasted and uploaded images
are included, along with rendered Mermaid diagrams and math. Linked images
must be readable by the browser; a remote server may block downloads even
when it allows the image to be displayed. If an image cannot be included,
export stops with an explanation. Insert that image from your device to
keep it available offline. Animated images export as a still frame, and
large images are fitted to a maximum of 3200 pixels per side.

Export runs from a snapshot, so you can keep writing while the file is
prepared. Cancel stops the export without changing the note.
