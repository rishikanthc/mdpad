# Welcome to mdpad

mdpad is a Markdown scratchpad. Basically, open it and start writing. You can have several notes open in tabs, paste Markdown, dictate, and export when you're done. It's free and open source, and runs in your browser without an account.

The idea is ephemeral notes and export for publishing. Open a tab for something you're working on, use it, and close it when you're done. If you need to keep it or share it, export it as Markdown or a document.

Ephemeral doesn't mean the app deletes your notes after a while. They save automatically and stay between visits. But they live in your browser, on your device. There's no automatic sync, and clearing browser data can remove them. Keep an exported copy of anything important.

## Writing

Press **+** for a new note. You can also edit this welcome note.

Type or paste Markdown and it renders as you go. Move the cursor into formatted text to edit the Markdown underneath. There are examples below for headings, lists, tables, code, math, and Mermaid diagrams.

On mobile, the bottom bar has the tab dot, **+**, **Contents**, **Copy Markdown**, **Dictation**, and **More (⋯)**. It hides when the keyboard is open. Dismiss the keyboard to get it back.

Text size, font, spacing, and theme are in **More**. There's also **Show all markup** if you want to see the source throughout the note. **Focus mode** hides some of the surrounding UI while typing. **Typewriter scrolling** keeps the line you're editing near the middle of the screen.

## Getting around tabs

There isn't a fixed tab limit. Create as many as you need, subject to your device and browser storage. The **+** button stays visible even when there are lots of tabs.

Tap the **dot** on mobile, or the tab-browser button on desktop/tablet, to open the tabs list. You can search it, select a note, or press and hold a row to drag it into a different position. The list scrolls at its edges while you drag. The **×** closes a tab after confirmation.

A few other ways to navigate:

- **Swipe left or right** on mobile to move to the next or previous note. On the last note, pull left a little further and release at **Release to create** to open a new tab.
- **Hold the mouse wheel down** over the note, then move up or down or roll the wheel to browse tabs. Release to switch. Escape cancels.
- **Swipe horizontally with two fingers** on a trackpad to change tabs.
- **Alt N** creates a tab; **Alt W** closes one. **Alt 1–9** selects the first nine tabs, and **Alt 0** selects the tenth.

### The hold-and-slide tab browser

There's also a hold-and-slide tab browser. It's experimental; the regular tabs list is still there.

Briefly hold the tab dot or tab-browser button, then slide onto a card without releasing. You get a larger preview of that note using the same formatting as the editor. Release to open it. Move back to the button where you started and release to cancel. Escape works too.

For a few tabs, the cards stay close together so you don't have to reach across the screen. With lots of tabs, holding at either end keeps moving through them and gradually speeds up. Move back into the row to stop advancing.

You can also close a tab from here. Move onto its card, **flick upwards and release**. There's no confirmation for this gesture. Pull back into the row before releasing to cancel, or use **Undo within four seconds** after closing. You can't close the last tab, or close tabs while read-only mode is on.

## Contents and section navigation

**Contents** lists the headings in your note. Select one to jump to that section.

The right-edge swipe control is another experiment. The idea is similar to scrolling with a watch crown, except you're moving your finger vertically:

1. Start on the slim handle at the right edge and move up or down to browse the headings. Your note stays where it is for now.
2. Move left away from the edge. You can keep moving vertically to adjust the selection.
3. Release to jump to the highlighted section. You don't need to finish inside the Contents panel. To cancel, return to the right edge and release.

Faster swipes move through more headings. Holding near the top or bottom of the screen continues browsing. Branch lines and the parent heading path help distinguish sections from subsections. You can also just tap the handle to open the regular Contents list.

## Dictation

You can alternate between speaking and typing. Dictation inserts at your cursor, rather than always adding text to the end of the note. You can type corrections or move the cursor during a recording, then continue speaking from that position.

On first use, open Dictation settings, choose a language, and enable it. Enabling it downloads a speech model of about **32–34 MB**, depending on the language, plus about **3 MB** for the speech engine and voice detector. Nothing downloads until you enable it. Your browser also asks for microphone permission. Recognition runs on your device. Once the model is saved, it can work offline too.

Use the microphone button to start. On mobile, this doesn't bring up the keyboard; tap the text when you want to type. **Stop**, **Alt R**, or **Escape** ends recording. **Alt R** also starts it once enabled. Switching notes stops the recording. If no speech is detected, it ends quietly.

## Read-only mode and zoom

Open **More → Lock read-only mode** when you want to read without accidentally editing. It applies across tabs and stays on when you reopen mdpad. Copying and exporting still work. Choose **Unlock editing** to write again.

While locked, pinch to zoom between **50% and 200%**, or use the **− / percentage / +** controls. On desktop, Ctrl + scroll or a trackpad pinch also zooms. Double-tap or double-click the note to reset to **100%**. Pressing the percentage does the same thing.

You can pan a zoomed note horizontally without switching tabs.

## Wide tables

Drag horizontally across a table to scroll its columns together. In edit mode, tap to place the cursor, or use the device's native long press for more precise positioning and selection. Start a tab swipe outside the table.

## Copying and exporting

Use **Copy Markdown** to paste into another app. If you have text selected, it copies that selection; otherwise it copies the whole note.

The export options are in **More**:

| Format | Use |
|:--|:--|
| Markdown | Keep the source or move it to another editor or publishing tool |
| PDF | Share a document with fixed pages |
| EPUB | Read on a phone or e-reader |
| DOCX | Continue editing in Word-compatible software |
| LaTeX (.zip) | Continue in a TeX workflow |

Exports are generated on your device. PDF and EPUB use your typography and spacing settings and include available images, math, and diagrams. Markdown export contains text and image references, not a bundle of uploaded image files.

## Installing and using offline

You can install mdpad as a PWA so it opens in its own window. On iPhone or iPad, open it in Safari and choose **Share → Add to Home Screen**. In other supported browsers, use **Install mdpad** in More or the browser's install menu.

Before going offline, open More while connected and wait for **Ready offline**. You can then reopen the app, write, render diagrams and math, and export without a connection. Dictation needs its separate model download. New images linked from the web still need a connection; pasted or uploaded images are stored locally.

Installing doesn't add sync or make a backup. Your notes stay in your browser, on your device. Updates download in the background and can wait while you're working.

This same guide is in **More → About mdpad**. **More → Keyboard shortcuts** has the editing shortcuts. Use Ctrl on Windows and Linux where a formatting shortcut shows ⌘ on a Mac.

## Markdown examples

The examples below are part of this note. Click or tap into formatted text to see its source, edit it, then move away to see the result.

### Text, lists, and links

Write **bold**, *italic*, ~~struck-through~~, ==highlighted text==, and `inline code`. Link to [mdpad](https://mdpad.ink). Use `#` for a heading, `##` for a section, and `###` for a subsection.

- Start a list with a dash.
- Press Enter to continue it.
- Use Tab or Shift Tab to indent or outdent.

1. Write a note.
2. Edit it.
3. Export it.

- [x] Create a note
- [ ] Review the note
- [ ] Export a copy

> A blockquote starts with `>`.

> [!TIP]
> Try ⌘ B / Ctrl B for bold, I for italic, E for inline code, and K for a link. Undo with ⌘ Z / Ctrl Z.

### Code and math

Put code between lines of three backticks, with a language name after the opening fence:

```javascript
const message = 'Hello';
console.log(message);
```

Inline math fits into a sentence: $e^{i\pi} + 1 = 0$. Use `$...$` or `\(...\)` and tap the equation to edit its LaTeX. Put math between lines of `$$` for a display equation:

$$
\int_0^1 x^2\,dx = \tfrac13
$$

### Diagrams

Use a fenced `mermaid` block to draw a diagram. Click the diagram to edit its code, then move the cursor outside the block to render it again.

```mermaid
flowchart LR
    A[Write] --> B[Edit]
    B --> C[Export]
```

### Images and footnotes

Paste or drop an image into the note, or use **Insert image** in More. A web image uses Markdown like `![Description](https://example.com/image.png)`.

Footnotes keep supporting detail out of the main flow.[^1]

---

[^1]: Write a reference such as `[^1]` in the text and its definition as `[^1]: Your note` elsewhere in the document.
