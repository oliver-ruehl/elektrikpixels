# ElektrikPixels — Ultimate Retro Pixel Studio

[![Live Demo](https://img.shields.io/badge/live-tools.packologe.de%2Felektrikpixels-e7a801?style=flat-square)](https://tools.packologe.de/elektrikpixels/)
[![Amiga](https://img.shields.io/badge/amiga-OCS%2FECS%2FAGA-0055a5?style=flat-square)](https://tools.packologe.de/luxamiga/)
[![C64](https://img.shields.io/badge/c64-VIC--II-7a3fa0?style=flat-square)](https://tools.packologe.de/creapix64/)
[![No build step](https://img.shields.io/badge/stack-HTML%20%2B%20CSS%20%2B%20JS%20%2B%20PHP-3f6b3a?style=flat-square)](#architecture)

**Amiga + C64, one ultimate pixel studio.** Switch between two unmodified, historically faithful retro engines inside a single browser UI that imitates the **LibreSprite / Aseprite desktop workspace** — left colour bar, right vertical tool strip, horizontal context/tool-options bar, bottom layers × frames timeline, and compact status bar — with shared layers, onion skin, frame tags and real-time collaboration.

Live: **https://tools.packologe.de/elektrikpixels/**

No install, no account, no build step, no CDN — plain HTML/CSS/JavaScript plus a small PHP file-storage endpoint.

## Screenshots

| Amiga mode (Tut Ench Amun) | C64 mode (GGDreamtime) |
| :-- | :-- |
| ![ElektrikPixels Amiga](screenshots/amiga.png) | ![ElektrikPixels C64](screenshots/c64.png) |

![Unified Image Converter](screenshots/converter.png)

---

## Feature Overview

- **Two authentic engines in one editor.** `AMIGA` and `C64` mode buttons switch the canvas, palette, tools, file formats and shortcuts without reloading. Both engines are reused unmodified from [Luxamiga](https://tools.packologe.de/luxamiga/) (`LAEngine`) and [Creapix64](https://tools.packologe.de/creapix64/) (`MPEngine`) through a thin mode adapter in `js/app.js`.
- **Shared timeline with frame thumbnails.** Frame strip below the canvas shows live thumbnails; click to select, double-click a thumbnail or press **+ Frame** to duplicate. Page dots above the strip and the ◀ / ▶ buttons also switch frames. Amiga supports up to 48 frames, C64 has 16 pages.
- **Layers.** Add, delete, show/hide and lock overlay layers composited over the engine's base frame (`Background`). Reusable in both modes.
- **Onion skin.** Configure 0–3 previous and 0–3 next frames, with **Red/Blue tint** (previous tinted red, next tinted blue) or **Merge** display.
- **Tiled drawing.** Wrap strokes and stamps across all canvas edges, including diagonal wrap offsets for brushes; toggle with the checkbox or `Shift+T`.
- **Palette editor.** Select historically accurate palettes, pick FG/BK swatches (Ctrl+click sets background), and edit the foreground colour's RGB value inline with the colour picker.
- **Ink modes, symmetry and fills (Amiga).** Color, Matte, Replace, Blend, Smooth ink; None, Mirror X, Mirror Y, 4-way quad and Tile symmetry; Solid, Pattern, Circular gradient, Linear gradient and Vertical gradient fills; filled shapes and optional Amiga pixel aspect.
- **Dither patterns and colour clashes (C64).** 16 8×8 dither patterns, 8 brush slots, round brush option, 8×8 cell grid, 1.2× wide pixel aspect, VIC-II 4-colour-per-cell clash overlay and **Repair Clash**.
- **Import / export.** Import images or `.iff` / `.ilbm` / `.anim` / `.kla` by button, `Ctrl+O` or drag-and-drop; export native `.iff` or `.kla`, PNG, and animated GIF89a with configurable delay centiseconds. In-app **Preview** modal plays the animation with pause and delay controls.
- **Image Converter.** `convert.html` prepares any image for either machine with OKLab/YUV/RGB/Rainbow quantization, Bayer 2×2/4×4/8×8 dithering, brightness/contrast/saturation/blur/threshold, custom palettes, C64 clash enforcement, and one-click **Open in Editor** (undoable).
- **LibreSprite-style tools and actions.** Extra right-strip tools: Eyedropper (`I`), Eraser (`E`), Move (`M`), Rectangular Marquee (`J`), Magic Wand, Spray/Airbrush (`A`) and Contour (`O`), plus Flip Horizontal/Vertical, Rotate 90°, Select All (`Ctrl+A`), Deselect (`Ctrl+D`), Cut/Copy/Paste (`Ctrl+X/C/V`), Delete Selection and Swap FG/BK (`X`) in the menus. Selection marquee is drawn as a dashed cyan overlay.
- **Server persistence and Live Paint.** Per-artwork share IDs with browser-scoped owner tokens, plus real-time multi-user painting over WebSocket.

## Mode Comparison

| | AMIGA | C64 |
| :-- | :-- | :-- |
| Engine | Luxamiga `LAEngine` (unmodified) | Creapix64 `MPEngine` (unmodified) |
| Hardware model | Amiga OCS/ECS/AGA, 10 screen modes (Lo/Med/Hi-Res, PAL/NTSC, interlaced, VGA, Web) | Commodore 64 VIC-II, 320×200 |
| Colours | 2–256 (1–8 bitplanes), EHB and HAM | 16, from 5 palettes (Default, Pepto, Colodore, Jampal, Ptoing) |
| Palettes | Amiga Workbench 32, Amiga EHB 64, Deluxe Paint IV 32, Amiga AGA 256 | Default, Pepto, Colodore, Jampal, Ptoing |
| Frames | Up to 48 frames, 256 undo levels | 16 pages, 32 undo levels |
| Tools | Dot (`S`), Draw (`D`), Line (`V`), Curve (`Q`), Fill (`F`), Rectangle (`R`), Circle (`C`), Ellipse (`E`), Polygon (`W`), Grab Brush (`B`), Text (`T`) | Pixel (`P`), Line (`L`), Rect (`R`), Circle (`E`), Fill (`F`), Grab (`G`) |
| Brush / fill | Built-in Deluxe Paint brushes, custom size (1–16), grabbed brush, 16 patterns, ink modes, symmetry, gradient fills | 16 dither patterns, 8 brush slots, round brush, dither channel painting |
| Hardware constraints | Amiga screen aspect, EHB/HAM | 4 colours per 8×8 cell, clash overlay + repair, 1.2× pixel aspect |
| Native format | IFF/ILBM, ANIM5 | Koala Painter `.kla` (10003 bytes) |
| Common features | Layers, timeline thumbnails, onion skin, tiled drawing, PNG/GIF export, server saves, Live Paint | Layers, timeline thumbnails, onion skin, tiled drawing, PNG/GIF export, server saves, Live Paint |
| Shared link / URL param | `?id=<8hex>`, `?room=<8hex>`, `?mode=amiga` | `?id=<8hex>`, `?room=<8hex>`, `?mode=c64` |

## Controls and Shortcuts

| Input | Action |
| :-- | :-- |
| LMB / RMB | Paint foreground / background colour |
| `Shift` + drag | Snap line to H/V/45°, square rectangle, filled shape |
| `Alt` + drag (Amiga) | Eyedropper: pick foreground colour from canvas |
| `Space` + drag / middle mouse | Pan canvas |
| Mouse wheel | Zoom (0.5×–16×) |
| Mouse wheel over page dots | Switch frame / page |
| `[` / `]` | Previous / next foreground colour |
| `0`–`9` | Select colour index |
| `+` / `-` | Increase / decrease brush size |
| `←` / `→` or `PgDn` / `PgUp` | Previous / next frame or page |
| `G` | Toggle pixel grid |
| `K` | Clear current frame |
| `Shift+T` | Toggle tiled drawing |
| `Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z` | Undo / Redo |
| `Ctrl+O` | Import image or retro file |
| `Ctrl+S` | Server Save |
| `Ctrl+Shift+S` | Save native file + PNG |
| `Ctrl+Shift+P` | Save PNG |
| `Ctrl+Shift+G` | Save animated GIF |
| `Escape` | Cancel curve / polygon, close preview |
| `Enter` (Amiga Polygon) | Finish polygon |

Tool keys are listed in the mode comparison table above. Amiga Curve: click start, click end, drag to bend, click to finish; Polygon: click 3 or more vertices, then `Enter` to commit (or `Esc` to cancel).

## Server API (`api.php`)

Database-free JSON storage in `data/` (protected by `.htaccess`), guarded by `flock` and atomic rename.

| Method | Request | Response |
| :-- | :-- | :-- |
| `GET` | `api.php?share=<8hex>[&owner=<64hex>]` | `{id, data, mode, palette, created, owned, title}` — base64 native file |
| `POST` | `{"share":"<base64>","mode":"amiga"|"c64","palette":int,"owner":"<64hex>","title":"..."}` | `{ok, id, mode}` — new 8-hex share ID |
| `POST` | `{"update":"<8hex>","share":"<base64>","owner":"<64hex>"}` | `{ok, id, mode}` — owner-only overwrite |
| `POST` | `{"delete":"<8hex>","owner":"<64hex>"}` | `{ok, deleted}` — owner-only delete |
| `GET` | `api.php?list` | `{files}` — legacy slot metadata |
| `GET` | `api.php?get=<name>` | `{name, data, size}` — base64 legacy slot |
| `POST` | `{"name":"<allowed>","data":"<base64>"}` | `{ok, name, size}` — legacy slot save |

Allowed legacy slot names: `ep.amiga.iff`, `ep.c64.kla`, `settings.json`, `autosave.json` (max 4 MiB).

**Owner tokens:** a random 32-byte hex token is generated per browser in `localStorage` (`elektrikpixels_owner`) sent as `owner`. The server stores only `SHA-256(token)` in `owner_hash` and enforces it on update/delete. **My Saves** remembers this browser's IDs in `localStorage`; public `?id=<8hex>` links stay readable by anyone, and the URL is never silently reset.

## Live Paint (WebSocket Rooms)

Click **Live Paint** to join a random 8-hex room, or open `?room=<8hex>` directly. The client connects to `wss://<host>/ws?app=elektrikpixels&room=<8hex>` (served by the dependency-free Node WebSocket server on `tools.packologe.de/ws`).

- Authoritative 320×200 indexed buffer per room: Amiga colour index, or `(colour & 15) | (dither << 4)` in C64 mode.
- Sends pixel deltas (`op`), full-buffer sync (`full`) when more than 6000 pixels changed, clear (`clear`), palette changes (`pal`), and throttled peer cursor positions (`cursor`).
- Seeds an empty room from the first painter's canvas; applies the room palette on join; reconnects automatically every 2 seconds after a disconnect.
- Live peer cursors with colour-coded labels and a room/painter-count status indicator; room snapshots are written to `data/live/<room>.bin`.

## Offline and Desktop Use

The editor itself is static: open `index.html` directly from a local copy to paint, use both engines, import/export files and use the Converter with no network connection. Server Saves, Share Links and Live Paint require the PHP/WebSocket host. There is no separate Electron or PWA desktop wrapper in this repository; a local copy of `index.html` plus `css/`, `js/`, `lib/` and `patterns/` is all the offline editor needs.

## Architecture

| Path | Purpose |
| :-- | :-- |
| `index.html`, `css/style.css` | LibreSprite-inspired editor UI (menubar, tabs, left colour bar, context bar, right tool strip, bottom timeline) |
| `js/app.js` | Mode adapter, shared layers/timeline/onion skin/tiled drawing, input, shortcuts, import/export, server persistence |
| `js/libresprite.js` | LibreSprite toolset: eyedropper, eraser, move, marquee, magic wand, spray, contour, transforms, clipboard |
| `js/collab.js` | WebSocket Live Paint client (`window.EPCollab`) |
| `convert.html`, `js/convert.js` | Standalone Image Converter with hand-off to the editor |
| `lib/amiga-data.js` | Luxamiga palettes, 10 screen modes, built-in Deluxe Paint brushes, 16 patterns |
| `lib/amiga-engine.js` | Unmodified Luxamiga engine (`window.LAEngine`): indexed model, DPaint tools, IFF/ILBM/ANIM5, GIF89a, PNG |
| `lib/c64-data.js` | Creapix64 five palettes + 16 8×8 dither patterns (`window.MP_PALETTES`, `window.MP_PATTERNS`) |
| `lib/c64-engine.js` | Unmodified Creapix64 engine (`window.MPEngine`): 16-page VIC-II model, clash detection/repair, `.kla`, PNG |
| `lib/gif.js` | Creapix64 GIF89a/LZW encoder (`window.MPGif`) |
| `patterns/` | Original 8×8 pattern PNGs (`p0.png`–`p15.png`) |
| `api.php`, `data/` | PHP server storage (`data/` blocked by `.htaccess`) |

Both engines are loaded as-is from their parent projects; `js/app.js` normalizes their drawing entry points (`beginEdit`, `commitEdit`, `putPixel`, `stampAt`, `drawLine`, `drawRect`, `drawCircle`, `fillAt`) and frame/palette access, then layers the shared LibreSprite-inspired UI on top.

**Extras (`js/extras.js`):** frame tags persisted per mode, sprite sheet PNG + companion JSON metadata export/import, pixel-perfect stroke cleanup, and pixel-art filters (invert, despeckle, blur, wrap shift). Frame sequences also export as animated GIF89a, and the active frame as PNG or native `.iff`/`.kla`.

## Origin and Credits

ElektrikPixels combines two independent reconstructions of classic 8-bit / 16-bit painting workflows:

- **Luxamiga** — Amiga OCS/ECS/AGA engine, IFF/ILBM/ANIM5 codecs, historically accurate palettes (derived from [PyDPainter](https://github.com/mriale/PyDPainter), Lospec `dpaint-32c`, and Amiga Workbench/EHB tables).
- **Creapix64** — C64 VIC-II engine ported from the native Linux reconstruction of **MegaPaint V1.1** (Megastyle64 / MonstersGoBoom, 2025), originally recovered from `go.exe` via Ghidra decompilation and PE static analysis; five palettes and 16 dither patterns recovered from the same binary.
- **Deluxe Paint** (Electronic Arts, 1985) — the Amiga tool set and drawing conventions that Luxamiga honours, along with the iconic **Tut Ench Amun** demo image by Avril Harrison.
- **[LibreSprite](https://libresprite.github.io/)** — interface and workflow inspiration: left colour bar, right vertical tool bar, horizontal context bar, bottom layers × frames timeline, frame tags, onion skin, tiled mode, pixel-perfect cleanup and sprite-sheet export.
- **Packologe Park** — [https://tools.packologe.de/](https://tools.packologe.de/), home of ElektrikPixels, Luxamiga, Creapix64 and the hiking apps.

See also the standalone projects: [Luxamiga README](../luxamiga/README.md) and [Creapix64 README](../creapix64/README.md).
