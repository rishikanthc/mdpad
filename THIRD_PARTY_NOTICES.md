# Third-party notices

mdpad's MIT license applies to its original code. Explicitly marked adaptations,
dependencies, and assets below retain their upstream licenses. The production build puts copies in
`dist/licenses/`; keep that directory when distributing the site.

## Fonts

All `.woff2` files in `web/fonts/` are covered by the SIL Open Font License 1.1.
The licenses include the original copyright notices.

| Files | Source | License file in this repository |
| --- | --- | --- |
| `AndadaPro*.woff2` | [Andada Pro](https://github.com/google/fonts/tree/main/ofl/andadapro) | `web/fonts/AndadaPro-OFL.txt` |
| `Onest.woff2` | [Onest](https://github.com/google/fonts/tree/main/ofl/onest) | `web/fonts/Onest-OFL.txt` |
| `InclusiveSans*.woff2` | [Inclusive Sans](https://github.com/google/fonts/tree/main/ofl/inclusivesans) | `web/fonts/InclusiveSans-OFL.txt` |
| `GeistMono.woff2` | [Geist](https://github.com/vercel/geist-font) | `web/fonts/GeistMono-OFL.txt`; `public/licenses/Geist-package-OFL.txt` |
| `Literata*.woff2` | [Literata](https://github.com/google/fonts/tree/main/ofl/literata) | `web/fonts/Literata-OFL.txt` |
| `Newsreader*.woff2` | [Newsreader](https://github.com/google/fonts/tree/main/ofl/newsreader) | `web/fonts/Newsreader-OFL.txt` |

Literata and Newsreader are retained assets; the current interface uses
Andada Pro, Onest, Inclusive Sans, and Geist Mono. The Geist package notice
also preserves Vercel and basement.studio's copyright attribution.

KaTeX supplies additional math fonts. Their copyright notices and reserved
font names were extracted from the bundled `katex@0.19.1` TTF metadata and
are included with the full OFL in `public/licenses/KaTeX-fonts-OFL.txt`.
See [KaTeX's font sources](https://github.com/KaTeX/katex-fonts).

## Parser and colors

- [zmd v0.3.0](https://github.com/rishikanthc/zmd/tree/v0.3.0),
  copyright 2026 Rishikanth Chandrasekaran, is Apache-2.0 licensed.
  Its unmodified license and notice are in `public/licenses/zmd-Apache-2.0.txt`
  and `public/licenses/zmd-NOTICE.txt`. Its entity table includes MIT-licensed
  work from md4c; that attribution and license are preserved in the notice.
  mdpad compiles the Markdown parser, not zmd's native template engine or PCRE2.
- [Flexoki](https://github.com/kepano/flexoki), copyright 2023 Steph Ango,
  supplies the base color palette. Its MIT license is in
  `public/licenses/Flexoki-MIT.txt`.

## JavaScript dependencies

Svelte, KaTeX, Mermaid, and their bundled dependencies retain their respective
licenses. `package-lock.json` records exact installed versions. Vite collects
the license texts of bundled JavaScript packages into
`dist/licenses/npm-dependencies.md` on every production build. Mermaid's
additional third-party notices are copied from its installed package into
`dist/licenses/mermaid-NOTICES.txt`.

Font OFLs, mdpad's license, this document, and the contents of `public/licenses/`
are included alongside that generated file. Build-only tools retain their
license files in their installed npm packages.

## Document export

PDF export uses zmd's Typst exporter and
[typst.ts](https://github.com/Myriad-Dreamin/typst.ts) 0.7.0, including its
WebAssembly compiler (Apache-2.0). The Apache license and Typst's additional
notices are in `public/licenses/typst-ts-Apache-2.0.txt` and
`public/licenses/typst-NOTICE.txt`.

[MiTeX](https://github.com/mitex-rs/mitex) 0.2.4 supplies the local TeX-to-Typst
converter and scope definitions. These files are in
`public/export/mitex/`, with their Apache-2.0 license. mdpad calls the converter
directly. `specs/latex/standard.typ` replaces the external xarrow import with
native Typst arrows; no external Typst packages are downloaded during export.

New Computer Modern Math, by Antonis Tsolomitis, is bundled from
[typst-assets v0.13.1](https://github.com/typst/typst-assets/tree/v0.13.1).
Its GUST Font License and referenced LPPL are in `public/export/`.
The export TTFs are static instances of the app's WOFF2 fonts; their OFLs
are alongside them in `public/export/fonts/`. EPUB downloads include the
font licenses under `META-INF/licenses/`.

EPUB packaging uses zmd and fflate (MIT). Its JavaScript license is included
in the generated npm dependency notices.

## TinyASR (optional dictation)

Dictation downloads the TinyASR WebAssembly runtime, Silero VAD model, and the
selected speech model only after the user enables it. Assets are pinned to
[`39021c5372df3d311c9968583c60331e03ab097b`](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b),
from the upstream repository; they are not included in mdpad's distribution
or its service-worker precache. The downloaded files are cached separately
in the user's browser, and can be removed from the dictation panel.

TinyASR and its speech models are **GPL-3.0-or-later**, not MIT. The upstream
license is included in `public/licenses/TinyASR-GPL-3.0.txt`. The worker adapter and
16 kHz microphone capture are adapted from the upstream web demo and are
marked GPL-3.0-or-later in their source headers.
Silero VAD is MIT licensed, as noted by TinyASR upstream. See
<https://github.com/dkaraush/tinyasr#license> for training-data attribution.

The MIT license on mdpad's existing code does not relicense TinyASR. Any
redistribution of an integrated application must satisfy the applicable
GPL terms, including corresponding source requirements. Loading on demand
is a performance and consent boundary, not an exemption from those terms.
