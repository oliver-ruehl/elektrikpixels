/* Creapix64 engine — port of src/canvas.c, src/tools.c, src/undo.c
 * 320x200 x 16-page C64 model: c = (colourA | colourB<<4), d = dither bitplane.
 * Koala .kla: 2-byte 0x0401 + 8000 bitmap + 1000 colour RAM + 1000 screen RAM + 1 bg.
 */
(function () {
'use strict';

const W = 320, H = 200, PAGES = 16, CW = 8, CH = 8;
const GW = W / CW, GH = H / CH, PAGE_PIXELS = W * H;
const TOOL_PIXEL = 0, TOOL_LINE = 1, TOOL_RECT = 2, TOOL_CIRCLE = 3, TOOL_FILL = 4, TOOL_GRAB = 5;
const BRUSH_SLOTS = 8, UNDO_DEPTH = 32;

function newPage() {
  return {
    c: new Uint8Array(PAGE_PIXELS),
    d: new Uint8Array(PAGE_PIXELS),
    bg: 0,
    clash: new Uint8Array(GW * GH)
  };
}
function clonePage(p) {
  return { c: new Uint8Array(p.c), d: new Uint8Array(p.d), bg: p.bg, clash: new Uint8Array(p.clash) };
}
function copyPage(dst, src) {
  dst.c.set(src.c); dst.d.set(src.d); dst.bg = src.bg; dst.clash.set(src.clash);
}
function pixelColor(pg, x, y) {
  const i = y * W + x;
  return (pg.d[i] ? (pg.c[i] >> 4) : (pg.c[i] & 15)) & 15;
}

function computeClash(pg) {
  for (let cy = 0; cy < GH; cy++) {
    for (let cx = 0; cx < GW; cx++) {
      const count = new Int8Array(16);
      let distinct = 0;
      for (let y = cy * CH; y < (cy + 1) * CH; y++) {
        for (let x = cx * CW; x < (cx + 1) * CW; x++) {
          const col = pixelColor(pg, x, y);
          if (count[col]++ === 0) distinct++;
        }
      }
      pg.clash[cy * GW + cx] = distinct > 4 ? 1 : 0;
    }
  }
}

function nearestPaletteColor(pal, r, g, b) {
  let best = 0, bd = 1 << 30;
  for (let i = 0; i < 16; i++) {
    const dr = pal[i][0] - r, dg = pal[i][1] - g, db = pal[i][2] - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function repairClash(pg, pal) {
  computeClash(pg);
  for (let cy = 0; cy < GH; cy++) {
    for (let cx = 0; cx < GW; cx++) {
      if (!pg.clash[cy * GW + cx]) continue;
      const count = new Int16Array(16);
      for (let y = cy * 8; y < cy * 8 + 8; y++)
        for (let x = cx * 8; x < cx * 8 + 8; x++)
          count[pixelColor(pg, x, y)]++;
      const keep = [pg.bg & 15, -1, -1, -1];
      for (let slot = 1; slot < 4; slot++) {
        let best = -1, bestc = -1;
        for (let k = 0; k < 16; k++) {
          let used = false;
          for (let j = 0; j < slot; j++) if (keep[j] === k) used = true;
          if (!used && count[k] > bestc) { bestc = count[k]; best = k; }
        }
        keep[slot] = best;
      }
      for (let y = cy * 8; y < cy * 8 + 8; y++) {
        for (let x = cx * 8; x < cx * 8 + 8; x++) {
          const i = y * W + x;
          const col = pixelColor(pg, x, y);
          if (keep.includes(col)) continue;
          let nearest = keep[0], bd = 1 << 30;
          for (let j = 0; j < 4; j++) {
            if (keep[j] < 0) continue;
            const a = pal[col], b = pal[keep[j]];
            const dist = (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
            if (dist < bd) { bd = dist; nearest = keep[j]; }
          }
          if (pg.d[i]) pg.c[i] = (pg.c[i] & 0x0f) | ((nearest & 15) << 4);
          else pg.c[i] = (pg.c[i] & 0xf0) | (nearest & 15);
        }
      }
    }
  }
  computeClash(pg);
}

function renderRGBA(pageData, palIndex, showClash, ditherTransparency) {
  const pal = window.MP_PALETTES[palIndex] || window.MP_PALETTES[0];
  const rgb = pal.rgb;
  const out = new Uint8ClampedArray(PAGE_PIXELS * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const col = (pageData.d[i] ? (pageData.c[i] >> 4) : (pageData.c[i] & 15)) & 15;
      let r = rgb[col][0], g = rgb[col][1], b = rgb[col][2];
      if (ditherTransparency && pageData.d[i]) {
        const v = ((x + y) & 1) ? 60 : 30;
        r = v; g = v; b = v + 8;
      }
      if (showClash && pageData.clash[(y >> 3) * GW + (x >> 3)]) {
        r = (r * 3 + 255) >> 2;
        g = (g * 3) >> 2;
        b = (b * 3) >> 2;
      }
      const o = i * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
  }
  return out;
}

/* ---- Koala .kla codec ---- */
function loadKla(bytes) {
  if (bytes.length < 10003) throw new Error('KLA file too short (' + bytes.length + ')');
  const bitmap = bytes.subarray(2, 2 + 8000);
  const cram = bytes.subarray(0x1f42, 0x1f42 + 1000);
  const sram = bytes.subarray(0x232a, 0x232a + 1000);
  const pg = newPage();
  pg.bg = bytes[0x2712] & 15;
  for (let cell = 0; cell < 1000; cell++) {
    const cx = (cell % 40) * 8, cy = Math.floor(cell / 40) * 8;
    const col = [pg.bg, (cram[cell] >> 4) & 15, sram[cell] & 15, (sram[cell] >> 4) & 15];
    for (let row = 0; row < 8; row++) {
      const bits = bitmap[cell * 8 + row];
      for (let b = 0; b < 4; b++) {
        const bp = (bits >> (6 - b * 2)) & 3;
        const i1 = (cy + row) * W + cx + b * 2;
        pg.c[i1] = pg.c[i1 + 1] = col[bp];
        pg.d[i1] = pg.d[i1 + 1] = 0;
      }
    }
  }
  computeClash(pg);
  return pg;
}

function saveKla(pg) {
  const buf = new Uint8Array(10003);
  buf[0] = 0x01; buf[1] = 0x04;
  buf[0x2712] = pg.bg & 15;
  const bitmap = buf.subarray(2, 2 + 8000);
  const cram = buf.subarray(0x1f42, 0x1f42 + 1000);
  const sram = buf.subarray(0x232a, 0x232a + 1000);
  for (let cell = 0; cell < 1000; cell++) {
    const cx = (cell % 40) * 8, cy = Math.floor(cell / 40) * 8;
    const count = new Int16Array(16);
    for (let y = cy; y < cy + 8; y++)
      for (let x = cx; x < cx + 8; x++)
        count[pixelColor(pg, x, y)]++;
    const keep = [pg.bg & 15, -1, -1, -1];
    let nk = 1;
    for (let pass = 0; pass < 3; pass++) {
      let best = -1, bestc = -1;
      for (let k = 0; k < 16; k++) {
        if (keep.slice(0, nk).includes(k)) continue;
        if (count[k] > bestc) { bestc = count[k]; best = k; }
      }
      keep[nk++] = best;
    }
    cram[cell] = (keep[1] & 15) << 4;
    sram[cell] = ((keep[3] & 15) << 4) | (keep[2] & 15);
    for (let row = 0; row < 8; row++) {
      let bits = 0;
      for (let b = 0; b < 4; b++) {
        const col = pixelColor(pg, cx + b * 2, cy + row);
        let bp = 0;
        for (let j = 1; j < 4; j++) if (keep[j] === col) bp = j;
        bits |= bp << (6 - b * 2);
      }
      bitmap[cell * 8 + row] = bits;
    }
  }
  return buf;
}

function loadPNGToPage(img, palIndex) {
  const pal = (window.MP_PALETTES[palIndex] || window.MP_PALETTES[0]).rgb;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  const pg = newPage();
  for (let i = 0; i < PAGE_PIXELS; i++) {
    pg.c[i] = nearestPaletteColor(pal, data[i*4], data[i*4+1], data[i*4+2]);
    pg.d[i] = 0;
  }
  computeClash(pg);
  return pg;
}

function rgbaToPNGBlob(rgba, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  return new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('PNG encode failed')), 'image/png'));
}

/* ---- State ---- */
class Engine {
  constructor() {
    this.pages = Array.from({ length: PAGES }, newPage);
    this.page = 0;
    this.palette = 0;
    this.fg = 1;
    this.bk = 0;
    this.colorClashView = false;
    this.pixelGrid = false;
    this.cellGrid = false;
    this.ditherTransparency = false;
    this.tool = TOOL_PIXEL;
    this.brushSize = 1;
    this.lineStep = 1;
    this.roundBrush = true;
    this.activePattern = 0;
    this.activeBrushSlot = -1;
    this.hasGrabbed = false;
    this.grabbed = null;
    this.brushes = Array.from({ length: BRUSH_SLOTS }, () => null);
    this.shiftDitherOnly = false;
    this.altColorOnly = false;
    this.undoStack = [];
    this.redoStack = [];
    this.beforeSnapshot = null;
    this.beforePage = 0;
  }
  get current() { return this.pages[this.page]; }
  restoreSnapshot() {
    if (this.beforeSnapshot) copyPage(this.current, this.beforeSnapshot);
  }
  begin() {
    this.beforeSnapshot = clonePage(this.current);
    this.beforePage = this.page;
  }
  commit() {
    if (!this.beforeSnapshot) return false;
    const before = this.beforeSnapshot, page = this.beforePage;
    this.beforeSnapshot = null;
    const cur = this.pages[page];
    if (cur.c.every((v, i) => v === before.c[i] && cur.d[i] === before.d[i]) && cur.bg === before.bg) return false;
    this.undoStack.push({ page, before, after: clonePage(cur) });
    if (this.undoStack.length > UNDO_DEPTH) this.undoStack.shift();
    this.redoStack.length = 0;
    computeClash(cur);
    return true;
  }
  undo() {
    const e = this.undoStack.pop();
    if (!e) return false;
    copyPage(this.pages[e.page], e.before);
    this.page = e.page;
    this.redoStack.push(e);
    return true;
  }
  redo() {
    const e = this.redoStack.pop();
    if (!e) return false;
    copyPage(this.pages[e.page], e.after);
    this.page = e.page;
    this.undoStack.push(e);
    return true;
  }
  applyPixel(x, y, right, ditherOn) {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const pg = this.current, i = y * W + x;
    const a = right ? this.bk : this.fg, b = right ? this.fg : this.bk;
    if (!this.shiftDitherOnly) pg.c[i] = (a & 15) | ((b & 15) << 4);
    if (!this.altColorOnly) pg.d[i] = ditherOn ? 1 : 0;
  }
  stamp(x, y, right) {
    let b = null;
    if (this.activeBrushSlot >= 0 && this.activeBrushSlot < BRUSH_SLOTS && this.brushes[this.activeBrushSlot])
      b = this.brushes[this.activeBrushSlot];
    else if (this.hasGrabbed && this.grabbed) b = this.grabbed;
    if (b) {
      const ox = x - (b.w >> 1), oy = y - (b.h >> 1);
      const pg = this.current;
      for (let by = 0; by < b.h; by++) {
        for (let bx = 0; bx < b.w; bx++) {
          const px = ox + bx, py = oy + by;
          if (px < 0 || px >= W || py < 0 || py >= H) continue;
          const i = py * W + px;
          const col = b.col[by * b.w + bx], dit = b.dit[by * b.w + bx] ? 1 : 0;
          if (this.shiftDitherOnly) {
            if (!this.altColorOnly) pg.d[i] = dit;
          } else if (!this.altColorOnly) {
            pg.c[i] = col;
            pg.d[i] = dit;
          }
        }
      }
      return;
    }
    const pat = window.MP_PATTERNS[this.activePattern] || window.MP_PATTERNS[0];
    const r = Math.floor(this.brushSize / 2);
    for (let dy = -r; dy <= this.brushSize - 1 - r; dy++) {
      for (let dx = -r; dx <= this.brushSize - 1 - r; dx++) {
        if (this.roundBrush && this.brushSize > 2 && dx*dx + dy*dy > r*r + r) continue;
        const px = x + dx, py = y + dy;
        if (px < 0 || px >= W || py < 0 || py >= H) continue;
        const u = ((dx + r) % 8 + 8) % 8, v = ((dy + r) % 8 + 8) % 8;
        const ditherOn = this.activePattern === 0 ? 0 : ((pat[v] >> (7 - u)) & 1);
        this.applyPixel(px, py, right, ditherOn);
      }
    }
  }
  line(x0, y0, x1, y1, right) {
    const step = Math.max(1, this.lineStep);
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, since = step;
    while (true) {
      if (since >= step) { this.stamp(x0, y0, right); since = 0; }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
      since++;
    }
    if (since > 0) this.stamp(x0, y0, right);
  }
  rect(x0, y0, x1, y1, right, filled) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
    const ay = Math.min(y0, y1), by = Math.max(y0, y1);
    for (let y = ay; y <= by; y++)
      for (let x = ax; x <= bx; x++)
        if (filled || x === ax || x === bx || y === ay || y === by) this.stamp(x, y, right);
  }
  circle(cx, cy, r, right, filled) {
    const r2 = r * r;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        const d = (x - cx) ** 2 + (y - cy) ** 2;
        if (filled ? d <= r2 : Math.abs(d - r2) <= r * 2 + 1) this.stamp(x, y, right);
      }
  }
  floodFill(sx, sy, right) {
    if (sx < 0 || sx >= W || sy < 0 || sy >= H) return;
    const pg = this.current;
    const target = pixelColor(pg, sx, sy), repl = right ? this.bk : this.fg;
    if (target === repl && !this.shiftDitherOnly && !this.altColorOnly) return;
    const pat = window.MP_PATTERNS[this.activePattern] || window.MP_PATTERNS[0];
    const done = new Uint8Array(PAGE_PIXELS);
    const stack = [sy * W + sx];
    while (stack.length) {
      const i = stack.pop();
      if (done[i]) continue;
      done[i] = 1;
      const x = i % W, y = (i / W) | 0;
      if (pixelColor(pg, x, y) !== target) continue;
      const ditherOn = this.activePattern === 0 ? 0 : ((pat[y % 8] >> (7 - (x % 8))) & 1);
      this.applyPixel(x, y, right, ditherOn);
      if (x > 0) stack.push(i - 1);
      if (x < W - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - W);
      if (y < H - 1) stack.push(i + W);
    }
  }
  grabBrush(x0, y0, x1, y1) {
    const ax = Math.min(x0, x1), bx = Math.max(x0, x1);
    const ay = Math.min(y0, y1), by = Math.max(y0, y1);
    const w = bx - ax + 1, h = by - ay + 1;
    const col = new Uint8Array(w * h), dit = new Uint8Array(w * h);
    const pg = this.current;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (ay + y) * W + (ax + x);
        col[y * w + x] = pg.c[i];
        dit[y * w + x] = pg.d[i];
      }
    this.grabbed = { w, h, col, dit };
    this.hasGrabbed = true;
    this.activeBrushSlot = -1;
  }
  storeBrushSlot(slot) {
    if (slot < 0 || slot >= BRUSH_SLOTS || !this.grabbed) return;
    const g = this.grabbed;
    this.brushes[slot] = { w: g.w, h: g.h, col: new Uint8Array(g.col), dit: new Uint8Array(g.dit) };
  }
  clearBrush() {
    this.grabbed = null;
    this.hasGrabbed = false;
    this.activeBrushSlot = -1;
    this.brushes = Array.from({ length: BRUSH_SLOTS }, () => null);
  }
  reset() {
    this.pages = Array.from({ length: PAGES }, newPage);
    this.page = 0;
    this.beforeSnapshot = null;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    computeClash(this.current);
  }
  loadPage(pg) {
    this.begin();
    copyPage(this.current, pg);
    computeClash(this.current);
    this.commit();
  }
}

window.MPEngine = {
  W, H, PAGES, GW, GH, BRUSH_SLOTS,
  TOOL_PIXEL, TOOL_LINE, TOOL_RECT, TOOL_CIRCLE, TOOL_FILL, TOOL_GRAB,
  Engine, newPage, clonePage, computeClash, pixelColor, repairClash,
  renderRGBA, loadKla, saveKla, loadPNGToPage, rgbaToPNGBlob
};
})();
