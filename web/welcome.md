# Welcome to mdpad

**A quiet place to think, write, and make something worth sharing.**

mdpad is a free, open-source Markdown scratchpad. Open it, start writing, and let a loose thought become a note, an outline, or a finished document. Formatting appears as you type; move your cursor into it to edit the Markdown underneath.

## A scratchpad, with a way out

Think of your tabs as sheets of working paper: quick, temporary spaces for ideas, meeting notes, experiments, and drafts. You don't need to decide where something belongs before you write it.

**Ephemeral is a way of working, not an expiry timer.** Notes save automatically in this browser and stay between visits. There is no account or automatic device sync. When a draft matters, export it. When it's ready for an audience, turn it into a document you can share or publish elsewhere.

Browser storage isn't a permanent archive. Clearing site data, changing browsers, or browser storage cleanup can leave your notes behind. Keep exported copies of anything you want to preserve.

## Make yourself at home

This welcome note is editable. Try changing a sentence, or press **+** for a clean tab and keep this guide nearby.

On mobile, the bottom bar brings together the **dot** for browsing tabs, **+** for a new note, **Contents**, **Copy Markdown**, **Dictation**, and **More (⋯)**. It steps out of the way while the keyboard is open. Dismiss the keyboard to reveal it again.

Open **More** to adjust text size, choose serif or sans-serif type, change spacing or theme, and find export options. **Focus mode** quiets the surrounding interface; **typewriter scrolling** keeps the current line near the middle as you write. **Show all markup** reveals the Markdown source throughout the note.

For longer notes, **Contents** lists your headings. Choose one to jump straight to that section—including any section of this guide.

## Move between ideas

Each tab is a separate note. There is no fixed limit on how many tabs you can create; practical capacity depends on your device and browser storage.

- **Browse:** tap the single dot on mobile, or the tab-browser button on desktop/tablet, to open a compact, searchable list. Choose a note to jump to it. Press and hold a row, drag it up or down, and release to reorder your tabs. The list scrolls at its edges while you drag. Use the × beside a note to close it after confirmation.
- **Swipe:** drag left for the next note and right for the previous one. On the last note, pull left beyond the resistance and release at the “Release to create” cue to make a new tab.
- **Scroll a wide table:** while editing a table, a horizontal drag scrolls its columns. Start a tab swipe outside that table. Tap to place the cursor, or use a native long press for finer positioning and selection.
- **Surf with a mouse:** press and hold the scroll wheel—the middle mouse button—over the note. Move the mouse up or down, or roll the wheel, to preview tabs. Release to choose; press Escape to cancel.
- **Use a trackpad:** swipe horizontally with two fingers to move between notes.

On a keyboard, **Alt N** creates a tab, **Alt W** closes one, and **Alt 1–9** jumps to the first nine tabs (**Alt 0** selects the tenth). You can also close a tab from More. The **+** button stays available even when the tab strip is full.

## Speak, type, and keep your place

Use **Dictation** to turn speech into text. The first time, open its settings, choose a language, and enable it. The speech model needs an initial download, and your browser will ask for microphone access. Recognition runs on your device; once its model is saved, dictation can work offline too.

Place the cursor where you want the words, then start recording. Speech goes at that position, not automatically at the end of the note. On mobile, starting dictation leaves the keyboard closed. Tap the text when you want to type, correct a phrase, or move the insertion point; you can alternate speaking and typing during a recording.

Press **Stop**, **Alt R**, or **Escape** to finish. **Alt R** also starts recording once dictation is enabled. A recording with no speech ends quietly. Switching notes stops the recording so words don't spill into another tab.

## Read without accidental edits

Choose **Lock read-only mode** in More when you want to read. The lock applies across your tabs and stays on when you reopen mdpad. Copying and exporting still work; choose **Unlock editing** in More to write again.

While locked, pinch the note or use the **− / percentage / +** controls to zoom from **50% to 200%**. On desktop, Ctrl + scroll or a trackpad pinch also zooms. Double-tap or double-click the note—or press the percentage—to return to **100%**. Zoomed notes can be panned horizontally without switching tabs.

## Keep it close, even offline

You can use mdpad in a browser tab or install it as an app—a **PWA**—with its own icon and window.

On iPhone or iPad, open it in Safari and use **Share → Add to Home Screen**. In other supported browsers, use **Install mdpad** in More or the browser's install menu.

Before going offline, open More while connected and wait for **Ready offline**. Then you can reopen the app, write, render math and diagrams, and export documents without a connection. Dictation has its own model download. New images linked from the web still need a connection; paste or upload images to keep them on this device.

Installation doesn't add sync or make a backup. Your notes belong to the browser and device where you wrote them. App updates download in the background; if you're already working, an available update can wait until you're ready.

## From rough note to published document

Use **Copy Markdown** for text you want to paste into another writing or publishing tool. Copy commands use your selected text when there is a selection; otherwise they use the whole note.

More offers several ways to take your work with you:

| Format | Useful for |
|:--|:--|
| Markdown | Keeping editable source or moving text into another tool |
| PDF | Sharing a finished document with fixed pages |
| EPUB | Reading a reflowable document on a phone or e-reader |
| DOCX | Continuing to edit in Word-compatible software |
| LaTeX (.zip) | Taking a project into a separate TeX publishing workflow |

Exports are generated on your device. PDF and EPUB use your typography and spacing choices and include available images, math, and diagrams. A Markdown download contains text and image references, not a bundle of uploaded image files; choose a document export when you need an embedded reading copy.

For more about the project and how your notes are stored, open **More → About mdpad**. **More → Keyboard shortcuts** lists the editing commands. On Windows and Linux, use Ctrl where a formatting shortcut shows ⌘ on a Mac.

## A little Markdown to try

The examples below are part of this note. Click or tap into formatted text to see its source, edit it, then move away to see the result.

### Text, lists, and links

Write **bold**, *italic*, ~~struck-through~~, and `inline code`. Link to [mdpad](https://mdpad.ink). Use `#` for a heading, `##` for a section, and `###` for a subsection.

- Start a list with a dash.
- Press Enter to continue it.
- Use Tab or Shift Tab to indent or outdent.

1. Capture a thought.
2. Shape the draft.
3. Export something worth keeping.

- [x] Open a place to write
- [ ] Try a fresh tab
- [ ] Export your first note

> A blockquote starts with `>`.

> [!TIP]
> Try ⌘ B / Ctrl B for bold, I for italic, E for inline code, and K for a link. Undo with ⌘ Z / Ctrl Z.

### Code and math

Put code between lines of three backticks, with a language name after the opening fence:

```javascript
const thought = 'Start small.';
console.log(thought);
```

Inline math fits into a sentence: $e^{i\pi} + 1 = 0$. Put math between lines of `$$` for a display equation:

$$
\int_0^1 x^2\,dx = \tfrac13
$$

### Diagrams

Use a fenced `mermaid` block to draw a diagram. Click the diagram to edit its code, then move the cursor outside the block to render it again.

```mermaid
flowchart LR
    A[A thought] --> B[A few notes]
    B --> C[A first draft]
    C --> D[Export and share]
```

### Images and footnotes

Paste or drop an image into the note, or use **Insert image** in More. A web image uses Markdown like `![Description](https://example.com/image.png)`.

Footnotes keep supporting detail out of the main flow.[^1]

---

[^1]: Write a reference such as `[^1]` in the text and its definition as `[^1]: Your note` elsewhere in the document.
