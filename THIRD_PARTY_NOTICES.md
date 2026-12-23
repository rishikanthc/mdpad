# Third-party notices

mdpad's MIT license applies to its own code. The dependencies and assets below
retain their original licenses. The production build puts copies in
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
