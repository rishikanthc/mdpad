import type { Mode } from './assets';
import type { Density } from './store';

export const fontNames = (mode: Mode) => mode === 'serif'
  ? ['AndadaPro', 'AndadaPro-Bold', 'AndadaPro-Italic', 'AndadaPro-BoldItalic', 'Onest', 'Onest-Bold', 'GeistMono', 'GeistMono-Bold']
  : ['InclusiveSans', 'InclusiveSans-Bold', 'InclusiveSans-Italic', 'InclusiveSans-BoldItalic', 'GeistMono', 'GeistMono-Bold'];
export function pdfStyle(mode: Mode, density: Density, title: string) {
  const body = mode === 'serif' ? 'Andada Pro' : 'Inclusive Sans';
  const head = mode === 'serif' ? 'Onest' : body;
  const lead = { compact: '.55em', balanced: '.68em', loose: '.85em' }[density];
  return `
#let zmd-document(title: none, author: (), body) = {set document(title: if title == none {${JSON.stringify(title)}} else {title}, author: author); body}
#set page(paper: "a4", margin: (x: 24mm, top: 22mm, bottom: 24mm), numbering: "1", number-align: center)
#set text(font: "${body}", size: 11pt, fill: rgb("40352e"), lang: "en")
#set par(leading: ${lead}, spacing: ${{compact: '.8em', balanced: '1em', loose: '1.3em'}[density]}, justify: false)
#set heading(numbering: none)
#show heading: set text(font: "${head}", fill: rgb("2d241f"), weight: 700)
#show heading: set block(above: 1.7em, below: .65em, sticky: true)
#show heading.where(level: 1): set text(size: 23pt)
#show heading.where(level: 2): set text(size: 16pt)
#show heading.where(level: 3): set text(size: 12pt)
#show raw: set text(font: "Geist Mono", size: 8.5pt)
#show raw.where(block: true): it => block(width: 100%, fill: rgb("f6f3ee"), inset: 11pt, radius: 3pt, breakable: true, it)
#show link: set text(fill: rgb("205ea6"))
#set table(stroke: (rest: none, bottom: .4pt + rgb("ded8ce")), inset: 6pt)
#show figure.caption: set text(size: 9pt, fill: rgb("746b63"))
#import "/mitex/specs/mod.typ": mitex-scope
#let converter = plugin("/mitex/mitex.wasm")
#let zmd-math(tex, display: false) = math.equation(block: display, eval("$" + str(converter.convert_math(bytes(tex), bytes(()))) + "$", scope: mitex-scope))
#show math.equation: set text(font: "New Computer Modern Math")
#let zmd-image(path, alt: none, width: auto, inline: false) = layout(size => {
  let pic = image(path, alt: alt)
  let dims = measure(pic)
  let w = if width == auto {calc.min(dims.width, size.width, 180mm * (dims.width / dims.height))} else {width}
  image(path, alt: alt, width: w, fit: "contain")
})
#let zmd-task(checked) = box(width: 7pt, height: 7pt, stroke: .6pt + rgb("878580"), radius: 1pt, baseline: 10%, fill: if checked {rgb("878580")} else {none})
#let zmd-quote(body) = block(inset: (left: 12pt), stroke: (left: 1.5pt + rgb("ded8ce")), text(fill: rgb("746b63"), body))
#let zmd-callout(kind, title, body) = block(width: 100%, inset: 12pt, fill: rgb("f6f3ee"), radius: 3pt, breakable: true)[#if title != none {strong(title); parbreak()};#body]
`;
}
export function epubStyle(mode: Mode, density: Density) {
  const body = mode === 'serif' ? 'AndadaPro' : 'InclusiveSans';
  const head = mode === 'serif' ? 'Onest' : body;
  const leading = { compact: 1.5, balanced: 1.65, loose: 1.85 }[density];
  return fontNames(mode).map(n => `@font-face{font-family:"${n.replace(/-(Bold)?(Italic)?$/, '')}";src:url("fonts/${n}.ttf");font-style:${n.endsWith('Italic')?'italic':'normal'};font-weight:${n.includes('Bold') ? 700 : 400}}`).join('\n') + `
mark{color:inherit;background:#fff2a8;}
body{font-family:"${body}",serif;line-height:${leading};margin:0 5%;color:#40352e;}
p{margin:0 0 .95em;orphans:3;widows:3;}h1,h2,h3,h4,h5,h6{font-family:"${head}",sans-serif;font-weight:600;line-height:1.25;color:#2d241f;page-break-after:avoid;break-after:avoid;margin:1.8em 0 .65em;}h1{font-size:2.1em;}h2{font-size:1.5em;}h3{font-size:1.15em;}
a{color:#205ea6;}code,pre{font-family:"GeistMono",monospace;font-size:.85em;}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f6f3ee;padding:1em;border-radius:.2em;}blockquote{margin:1.2em 0;padding:0 1em;border-left:2px solid #ded8ce;color:#746b63;}
img,svg{max-width:100%;height:auto;}figure{margin:1.5em 0;text-align:center;page-break-inside:avoid;}figcaption{font-size:.85em;color:#746b63;margin-top:.6em;}table{width:100%;border-collapse:collapse;font-size:.9em;margin:1.2em 0;}th,td{padding:.5em;border-bottom:1px solid #ded8ce;text-align:left;}tr{page-break-inside:avoid;}ul,ol{padding-left:1.5em;}li{margin-bottom:.35em;}.eq{text-align:center;margin:1.5em 0;}.callout{padding:1em;background:#f6f3ee;}.footnotes{font-size:.85em;border-top:1px solid #ded8ce;margin-top:2em;}.hl-k,.hl-t{color:#8b4965}.hl-s{color:#546c37}.hl-c{color:#81776d}.hl-n{color:#a24c24}
`;
}

/** Portable source project: font files are bundled beside main.tex. */
export function latexStyle(mode: Mode, density: Density) {
  const body = mode === 'serif' ? 'AndadaPro' : 'InclusiveSans';
  const head = mode === 'serif' ? 'Onest' : body;
  return String.raw`
\usepackage[a4paper,margin=24mm]{geometry}
\usepackage{titlesec}
\usepackage{setspace}
\usepackage{adjustbox}
\ifPDFTeX
  \errmessage{Use XeLaTeX or LuaLaTeX to load the bundled mdpad fonts}
\else
  \setmainfont{${body}}[Path=fonts/,Extension=.ttf,UprightFont=*,BoldFont=*-Bold,ItalicFont=*-Italic,BoldItalicFont=*-BoldItalic]
  \newfontfamily\mdpadheading{${head}}[Path=fonts/,Extension=.ttf,UprightFont=*,BoldFont=*-Bold]
  \setmonofont{GeistMono}[Path=fonts/,Extension=.ttf,UprightFont=*,BoldFont=*-Bold,Scale=0.85]
\fi
\definecolor{mdpadink}{HTML}{40352E}
\definecolor{mdpadheadingink}{HTML}{2D241F}
\definecolor{mdpadlink}{HTML}{205EA6}
\color{mdpadink}
\hypersetup{colorlinks=true,urlcolor=mdpadlink,linkcolor=mdpadlink}
\setstretch{${{ compact: 1.15, balanced: 1.3, loose: 1.5 }[density]}}
\setlength{\parskip}{${{ compact: 6, balanced: 9, loose: 12 }[density]}pt plus 2pt}
\setlength{\emergencystretch}{3em}
\titleformat{\part}[hang]{\mdpadheading\bfseries\color{mdpadheadingink}\fontsize{23}{28}\selectfont}{}{0pt}{}
\titleformat{\section}{\mdpadheading\bfseries\color{mdpadheadingink}\fontsize{16}{21}\selectfont}{}{0pt}{}
\titleformat{\subsection}{\mdpadheading\bfseries\color{mdpadheadingink}\fontsize{12}{16}\selectfont}{}{0pt}{}
\titlespacing*{\part}{0pt}{20pt}{10pt}
\titlespacing*{\section}{0pt}{18pt}{8pt}
\titlespacing*{\subsection}{0pt}{14pt}{6pt}
\renewcommand{\zmdgraphic}[2][]{\begin{adjustbox}{max width=\linewidth,max totalheight=.72\textheight}\includegraphics[#1]{#2}\end{adjustbox}}
`;
}
