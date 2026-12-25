# Welcome to mdpad

A Markdown scratchpad with **live preview**: you write Markdown, and it is styled as you type. The markup steps aside until your caret comes near it. Click into this **bold** word or this [link](https://ziglang.org) to see it.

The parser is *zmd*, written in Zig and compiled to WebAssembly. Each keystroke re-parses only the blocks it touched.

## Try it

- [x] Type anywhere, it's just Markdown
- [ ] Click a box to tick it, or press `⌘ Enter` on the line
- [ ] Press `⌘ B`, `⌘ I`, `⌘ E`, `⌘ K` for bold, italic, code, link
- [ ] Download it as a `.md` file from the toolbar or the ⋯ menu

> [!TIP]
> This note saves to this browser as you type. Clear note in the toolbar or ⋯ menu starts over, and `⌘ Z` brings it back.

## Everything renders

| Syntax | Example |
|:--|:--|
| Emphasis | *italic*, **bold**, ~~struck~~ |
| Code | `inline` and fenced blocks |
| Links | [zmd](https://ziglang.org), <https://example.com> |
| Math | $e^{i\pi} + 1 = 0$ |

```zig
const doc = try zmd.Document.create(gpa, src, .all);
```

$$
\int_0^1 x^2\,dx = \tfrac13
$$

Footnotes work too.[^1] Headings are listed in the outline (`⌘ .`).

## Diagrams

Use a fenced `mermaid` block to draw a diagram. Click the diagram to edit its code, then move the caret outside the block to see it again.

```mermaid
flowchart LR
    A[A thought] --> B[A few notes]
    B --> C[A first draft]
```

---

[^1]: Like this one.
