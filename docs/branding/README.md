# Fold

`public/fold.svg` is the editable source: two paths, a transparent crease and `fill="currentColor"`. The shape follows the original Fold concept, with a few irregularities at the brush tip. It uses no raster images, filters or fonts.

Inline the SVG to inherit CSS `color`. If you use it through an `<img>`, parent CSS cannot change its fill. For a single-color mark in the interface, a CSS mask also works:

```css
.fold {
  width: 32px;
  height: 32px;
  background: currentColor;
  mask: url('/fold.svg') center / contain no-repeat;
}
```

Use a base-relative URL when hosting in a subdirectory.

The exported palette is Flexoki paper (`#fffcf0`) and charcoal (`#282726`). `icon.svg` follows the system color scheme. `icon-light.svg` and `icon-dark.svg` let the app's explicit theme choice override it. The app updates its favicon when that choice changes.

Run `npm run icons` after editing the source. This regenerates the three tiled SVGs, 180/192/512 px PNGs, and the light/dark preview. The script uses Playwright and defaults to Chrome's macOS path; set `CHROME` to your Chromium executable on other systems.

Installed icons use a fixed paper background. Their artwork fits inside the maskable safe area; the operating system supplies the outer shape. The 180 px version is for Apple touch icons. These exports are checked in, so ordinary builds don't require Chrome.

Open `preview.html` to inspect both colors at 16, 24, 32, 48 and 64 px. The preview is generated from the same SVG source. All artwork in this directory and the exported icons use the repository's MIT license.
