"""Overlay mdpad's ==highlight== extension on the pinned zmd sources.

Work in Zig's generated directory, never mutate the dependency cache. Exact
matches deliberately fail on upstream changes so the overlay must be reviewed.
"""
from pathlib import Path
import shutil
import sys

source, output = map(Path, sys.argv[1:])
shutil.copytree(source, output, dirs_exist_ok=True)

def replace(file, before, after):
    path = output / file
    text = path.read_text()
    if text.count(before) != 1:
        raise RuntimeError(f'Pinned zmd source changed: {file}: {before!r}')
    path.write_text(text.replace(before, after))

replace('node.zig', '    xref = 48,', '    xref = 48,\n    highlight = 49,')
replace('node.zig', '    _reserved: u19 = 0,', '    highlight: bool = false,\n    _reserved: u18 = 0,')
replace('node.zig', '.xrefs = true };', '.xrefs = true, .highlight = true };')
replace('syntax/inline.zig', "        if (opts.strikethrough) p.special['~'] = true;", "        if (opts.strikethrough) p.special['~'] = true;\n        if (opts.highlight) p.special['='] = true;")
replace('syntax/inline.zig', "                    '*', '_', '~' => {", "                    '*', '_', '~', '=' => {")
replace('syntax/inline.zig', "if (c == '~' and run > 2)", "if ((c == '~' and run > 2) or (c == '=' and run != 2))")
replace('syntax/inline.zig', 'var ob: [3][2][3]u32', 'var ob: [4][2][3]u32')
replace('syntax/inline.zig', "                '_' => 1,\n                else => 2,", "                '_' => 1,\n                '=' => 3,\n                else => 2,")
replace('syntax/inline.zig', "                    if (d.ch == '~') {", "                    if (d.ch == '~' or d.ch == '=') {")
replace('syntax/inline.zig', "if (d.ch == '~') dcnt else", "if (d.ch == '~' or d.ch == '=') dcnt else")
replace('syntax/inline.zig', "if (d.ch == '~') .strikethrough else", "if (d.ch == '=') .highlight else if (d.ch == '~') .strikethrough else")
replace('html.zig', '.strikethrough => try r.raw("<del>"),', '.strikethrough => try r.raw("<del>"),\n            .highlight => try r.raw("<mark>"),')
replace('html.zig', '.strikethrough => try r.raw("</del>"),', '.strikethrough => try r.raw("</del>"),\n            .highlight => try r.raw("</mark>"),')
replace('exporters/html.zig', '.strikethrough => try w.wrapInlines("del", i),', '.strikethrough => try w.wrapInlines("del", i),\n            .highlight => try w.wrapInlines("mark", i),')
replace('exporters/typst.zig', '.strikethrough => try w.wrap("#strike[", i),', '.strikethrough => try w.wrap("#strike[", i),\n            .highlight => try w.wrap("#highlight[", i),')
replace('exporters/latex.zig', '.strikethrough => try w.wrap("\\\\zmdstrike{", i),', '.strikethrough => try w.wrap("\\\\zmdstrike{", i),\n            .highlight => try w.wrap("\\\\colorbox{yellow!35}{", i),')
replace('exporters/docx.zig', '.strikethrough => try w.inlinesWith(.{ .strike = true }, i),', '.strikethrough => try w.inlinesWith(.{ .strike = true }, i),\n            .highlight => try w.inlinesWith(.{ .shading = "FFF2A8" }, i),')

# Do not let an autolink inside a Markdown link destination swallow the
# closing parenthesis and following formatting delimiters (including ==).
replace('syntax/inline.zig', "    while (k < end and !scan.isWs(src[k]) and src[k] != '<') : (k += 1) {}", """    var parens: usize = 0;
    while (k < end and !scan.isWs(src[k]) and src[k] != '<') : (k += 1) {
        if (src[k] == '(') parens += 1;
        if (src[k] == ')') {
            if (parens == 0) break;
            parens -= 1;
        }
    }""")
