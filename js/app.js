/* ElektrikPixels — unified Amiga + C64 pixel studio.
 * Reuses LAEngine (Amiga) and MPEngine (C64) unmodified via a thin mode adapter;
 * adds a shared timeline, layers, tiled drawing, onion skin and collab.
 */
(function () {
'use strict';
const A = window.LAEngine, AD = window.LA_DATA;
const C = window.MPEngine, CD = window.MP_PALETTES, CP = window.MP_PATTERNS;
const $ = id => document.getElementById(id);
const W = 320, H = 200, SIZE = W * H;
const canvas = $('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
let imageData = ctx.createImageData(W, H);

let mode = 'amiga';
let engA = new A.Engine();
let engC = new C.Engine();
const eng = () => mode === 'amiga' ? engA : engC;
/* C64: align dither patterns to canvas pixels so 1px tools paint the visible
   8x8 pattern instead of always sampling bit (0,0). Set bit = dither (BK), clear = FG. */
(function () {
  const baseStamp = engC.stamp.bind(engC);
  engC.stamp = function (x, y, right) {
    if (this.activePattern === 0 || (this.activeBrushSlot >= 0 && this.brushes[this.activeBrushSlot])) {
      baseStamp(x, y, right); return;
    }
    const pat = CD_PATTERNS()[this.activePattern] || CD_PATTERNS()[0];
    const r = Math.floor(this.brushSize / 2);
    for (let dy = -r; dy <= this.brushSize - 1 - r; dy++) for (let dx = -r; dx <= this.brushSize - 1 - r; dx++) {
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      if (this.roundBrush && this.brushSize > 2 && dx * dx + dy * dy > r * r + r) continue;
      const ditherOn = ((pat[((py % 8) + 8) % 8] >> (7 - (((px % 8) + 8) % 8))) & 1);
      this.applyPixel(px, py, right, ditherOn);
    }
  };
})();
function CD_PATTERNS() { return window.MP_PATTERNS || []; }
let zoom = 3, camX = 0, camY = 0, fitMode = true;
let drawing = false, rightBtn = false, panning = false, spaceDown = false;
let shiftDown = false, altDown = false, ctrlDown = false;
let dragX0 = 0, dragY0 = 0, dragX1 = 0, dragY1 = 0, dragActive = false;
let lastDrawX = 0, lastDrawY = 0;
let anchorX = 0, anchorY = 0;
let polyPts = [], curvePts = [], curveCtrl = null, grabMarquee = null;
let activeTool = 'draw';
let previewTimer = null, previewIdx = 0, previewPlaying = false;
let layers = [], activeLayer = 0;   /* shared overlay layers (indexed 0 = base) */
let tileMode = false;
let onionPrev = 1, onionNext = 0, onionStyle = 'tint';
let lastCursor = null;
let thumbTmp = null;

/* ---------- helpers ---------- */
function toast(msg) { $('status').textContent = msg; }
function b64enc(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64dec(b64) {
  const s = atob(b64), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function aspectX() {
  if (mode === 'c64') return $('chkAspect').checked ? 1.2 : 1;
  if (!engA.aspect) return 1;
  const m = AD.SCREEN_MODES.find(s => (s.camg & 0x00070000) === (engA.camg & 0x00070000));
  return m ? Math.max(0.25, Math.min(4, m.aspect / 0.909090909090909)) : 1;
}
function cw() { return mode === 'amiga' ? (engA.w || W) : W; }
function ch() { return mode === 'amiga' ? (engA.h || H) : H; }
function csize() { return cw() * ch(); }
function syncCanvasSize() {
  const w = cw(), h = ch();
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w; canvas.height = h;
    imageData = ctx.createImageData(w, h);
    thumbTmp = null;
    if (window.EPCollab) window.EPCollab.modeChanged();
  }
}
function dispW() { return canvas.width * zoom * aspectX(); }
function dispH() { return canvas.height * zoom; }

/* ---------- mode adapter ---------- */
function frameCount() { return mode === 'amiga' ? engA.frames.length : C.PAGES; }
function frameIndex() { return mode === 'amiga' ? engA.frame : engC.page; }
function setFrameIndex(n) {
  n = Math.max(0, Math.min(frameCount() - 1, n));
  if (mode === 'amiga') engA.frame = n; else engC.page = n;
  if (window.EPCollab) window.EPCollab.modeChanged();
  render();
}
function activePix() {
  return mode === 'amiga' ? engA.current.pix : null;
}
function paletteRGB() {
  if (mode === 'amiga') return engA.pal;
  return (CD[engC.palette] || CD[0]).rgb;
}
function palLen() { return mode === 'amiga' ? 1 << engA.nPlanes : 16; }
function fgColor() { return eng().fg; }
function bkColor() { return mode === 'amiga' ? engA.bk : engC.bk; }
function setFG(c) { eng().fg = c & (palLen() - 1); refreshPalette(); }
function setBK(c) {
  if (mode === 'amiga') engA.bk = c & (palLen() - 1);
  else engC.bk = c & 15;
  refreshPalette();
}
function renderRGBAForFrame(fi) {
  if (mode === 'amiga') {
    const f = engA.frames[fi] || engA.current;
    return A.renderRGBA(f.pix, f.w, f.h, engA.pal);
  }
  const pg = engC.pages[fi] || engC.current;
  return C.renderRGBA(pg, engC.palette, engC.colorClashView, engC.ditherTransparency);
}
/* Normalized drawing entry points for both engines */
let editLayer = null, editBefore = null, editEngineBase = null, editEngineD = null;
const layerUndo = [], layerRedo = [];
function beginEdit() {
  const l = activeOverlayLayer();
  if (l) {
    editLayer = l;
    editBefore = new Uint8Array(l.pix);
    if (mode === 'amiga') {
      editEngineBase = new Uint8Array(engA.current.pix);
      engA.current.pix.set(l.pix);
      engA.begin();   /* snapshot the layer's old pixels, not the base frame */
    } else {
      editEngineBase = new Uint8Array(engC.current.c);
      editEngineD = new Uint8Array(engC.current.d);
      for (let i = 0; i < csize(); i++) engC.current.c[i] = l.pix[i] | ((engC.bk & 15) << 4);
      engC.current.d.fill(0);
      engC.begin();
    }
  } else eng().begin();
}
function restoreEngineAfterLayer() {
  if (mode === 'amiga') {
    engA.current.pix.set(editEngineBase); engA.before = null;
  } else {
    engC.current.c.set(editEngineBase); engC.current.d.set(editEngineD);
    engC.beforeSnapshot = null;
  }
  editEngineBase = null; editEngineD = null;
}
function commitEdit() {
  if (!editLayer) { eng().commit(); return; }
  const l = editLayer, before = editBefore;
  let after;
  if (mode === 'amiga') after = new Uint8Array(engA.current.pix.subarray(0, csize()));
  else {
    after = new Uint8Array(csize());
    for (let i = 0; i < csize(); i++) after[i] = engC.current.c[i] & 15;
  }
  restoreEngineAfterLayer();
  editLayer = null; editBefore = null;
  let changed = false;
  for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) { changed = true; break; }
  if (changed) {
    layerUndo.push({ layer: l, before, after });
    if (layerUndo.length > 64) layerUndo.shift();
    layerRedo.length = 0;
    l.pix.set(after); l.used = true;
  }
}
function putPixel(x, y, right) {
  if (mode === 'amiga') engA.put(x, y, right ? engA.bk : engA.fg);
  else engC.applyPixel(x, y, right, tileDitherOn(x, y));
}
function tileDitherOn(x, y) {
  if (engC.activePattern === 0) return false;
  const pat = CP[engC.activePattern] || CP[0];
  return ((pat[y % 8] >> (7 - (x % 8))) & 1) !== 0;
}
function stampAt(x, y, right) {
  if (mode === 'amiga') engA.stamp(x, y, right ? engA.bk : engA.fg);
  else engC.stamp(x, y, right);
}
function drawLine(x0, y0, x1, y1, right) {
  if (mode === 'amiga') {
    const col = right ? engA.bk : engA.fg;
    engA.line(x0, y0, x1, y1, col, parseInt($('lineStep').value, 10));
  } else engC.line(x0, y0, x1, y1, right);
}
function drawRect(x0, y0, x1, y1, right, filled) {
  if (mode === 'amiga') engA.rect(x0, y0, x1, y1, right ? engA.bk : engA.fg, filled);
  else engC.rect(x0, y0, x1, y1, right, filled);
}
function drawCircle(x0, y0, x1, y1, right, filled) {
  /* Bounding-box semantics (LibreSprite/Aseprite): drag corner to corner */
  const cx = Math.round((x0 + x1) / 2), cy = Math.round((y0 + y1) / 2);
  const rx = Math.abs(x1 - x0), ry = Math.abs(y1 - y0);
  if (mode === 'amiga') {
    if (activeTool === 'ellipse') engA.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), right ? engA.bk : engA.fg, filled);
    else engA.circle(cx, cy, Math.max(1, Math.round(Math.max(rx, ry) / 2)), right ? engA.bk : engA.fg, filled);
  } else {
    const crx = activeTool === 'ellipse' ? Math.max(1, rx) : Math.max(1, Math.round(Math.max(rx, ry) / 2));
    const cry = activeTool === 'ellipse' ? Math.max(1, ry) : crx;
    /* Crisp 1px analytic outline (C64 engine's built-in circle is 2-3px thick) */
    const y0 = cy - cry, y1 = cy + cry, x0 = cx - crx, x1 = cx + crx;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = ((x - cx) / crx) ** 2 + ((y - cy) / cry) ** 2;
      if (filled ? d <= 1 : Math.abs(Math.sqrt(d) - 1) <= 0.5 / Math.min(crx, cry))
        engC.applyPixel(x, y, right, tileDitherOn(x, y));
    }
  }
}
/* 5x7 pixel font for the Text tool (no external font dependency) */
const FONT5X7 = {
  A:['01110','10001','10001','11111','10001','10001','10001'],
  B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01110','10001','10000','10000','10000','10001','01110'],
  D:['11110','10001','10001','10001','10001','10001','11110'],
  E:['11111','10000','10000','11110','10000','10000','11111'],
  F:['11111','10000','10000','11110','10000','10000','10000'],
  G:['01110','10001','10000','10111','10001','10001','01110'],
  H:['10001','10001','10001','11111','10001','10001','10001'],
  I:['11111','00100','00100','00100','00100','00100','11111'],
  J:['00111','00010','00010','00010','10010','10010','01100'],
  K:['10001','10010','10100','11000','10100','10010','10001'],
  L:['10000','10000','10000','10000','10000','10000','11111'],
  M:['10001','11011','10101','10101','10001','10001','10001'],
  N:['10001','11001','10101','10011','10001','10001','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'],
  P:['11110','10001','10001','11110','10000','10000','10000'],
  Q:['01110','10001','10001','10001','10101','10010','01101'],
  R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'],
  T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'],
  V:['10001','10001','10001','10001','10001','01010','00100'],
  W:['10001','10001','10001','10101','10101','11011','10001'],
  X:['10001','10001','01010','00100','01010','10001','10001'],
  Y:['10001','10001','01010','00100','00100','00100','00100'],
  Z:['11111','00001','00010','00100','01000','10000','11111'],
  '0':['01110','10001','10011','10101','11001','10001','01110'],
  '1':['00100','01100','00100','00100','00100','00100','01110'],
  '2':['01110','10001','00001','00110','01000','10000','11111'],
  '3':['11110','00001','00001','01110','00001','00001','11110'],
  '4':['00010','00110','01010','10010','11111','00010','00010'],
  '5':['11111','10000','11110','00001','00001','10001','01110'],
  '6':['01110','10000','10000','11110','10001','10001','01110'],
  '7':['11111','00001','00010','00100','01000','01000','01000'],
  '8':['01110','10001','10001','01110','10001','10001','01110'],
  '9':['01110','10001','10001','01111','00001','00001','01110'],
  '!':['00100','00100','00100','00100','00100','00000','00100'],
  '?':['01110','10001','00001','00110','00100','00000','00100'],
  '.':['00000','00000','00000','00000','00000','00110','00110'],
  '-':['00000','00000','00000','11111','00000','00000','00000'],
  ':':['00000','00100','00100','00000','00100','00100','00000'],
  ' ':['00000','00000','00000','00000','00000','00000','00000']
};
function drawPixelText(x, y, str, col) {
  let cx = x;
  for (const ch of str.toUpperCase()) {
    const rows = FONT5X7[ch] || FONT5X7['?'];
    for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++)
      if (rows[gy][gx] === '1') engA.put(cx + gx, y + gy, col);
    cx += 6;
  }
}
function fillAt(x, y, right) {
  if (mode === 'amiga') engA.fillAt(x, y, right ? engA.bk : engA.fg);
  else engC.floodFill(x, y, right);
}
function doUndo() {
  if (layerUndo.length) {
    const e = layerUndo.pop();
    e.layer.pix.set(e.before);
    layerRedo.push(e);
    toast('Undo layer'); render(); refreshUI(); return;
  }
  if (eng().undo()) { toast('Undo'); render(); refreshUI(); }
}
function doRedo() {
  if (layerRedo.length) {
    const e = layerRedo.pop();
    e.layer.pix.set(e.after); e.layer.used = true;
    layerUndo.push(e);
    toast('Redo layer'); render(); refreshUI(); return;
  }
  if (eng().redo()) { toast('Redo'); render(); refreshUI(); }
}
function clearCurrent() {
  beginEdit();
  if (mode === 'amiga') engA.current.pix.fill(engA.bk);
  else { engC.current.c.fill(engC.bk | (engC.bk << 4)); engC.current.d.fill(0); }
  commitEdit(); render(); refreshUI(); toast('Frame cleared');
}
function newBlankFrame() {
  if (mode === 'amiga') {
    if (!engA.addFrame(false)) return;
    engA.current.pix.fill(engA.bk);
  } else {
    engC.loadPage(C.newPage());
  }
  if (window.EPCollab) window.EPCollab.modeChanged();
  render(); refreshUI();
}
function duplicateFrame() {
  if (mode === 'amiga') {
    if (!engA.addFrame(true)) return;
    engA.current.pix.set(engA.frames[Math.max(0, engA.frame - 1)].pix);
  } else {
    const pg = C.clonePage(engC.current);
    engC.loadPage(pg);
  }
  if (window.EPCollab) window.EPCollab.modeChanged();
  render(); refreshUI(); toast('Frame duplicated');
}
function deleteFrame() {
  if (mode === 'amiga') {
    if (frameCount() <= 1) return;
    engA.deleteFrame();
  } else {
    /* C64 has a fixed 16 pages: clear the current page without destroying another */
    beginEdit();
    engC.current.c.fill(engC.bk | (engC.bk << 4));
    engC.current.d.fill(0);
    C.computeClash(engC.current);
    commitEdit();
    toast('Page cleared (C64 has a fixed 16 pages)');
  }
  if (window.EPCollab) window.EPCollab.modeChanged();
  render(); refreshUI();
}
function beforeSnapshot() {
  if (mode === 'amiga') return engA.before ? new Uint8Array(engA.before.pix) : null;
  return engC.beforeSnapshot ? new Uint8Array(engC.beforeSnapshot.c) : null;
}
function restoreBefore() {
  if (mode === 'amiga') { if (engA.before) engA.current.pix.set(engA.before.pix); }
  else if (engC.beforeSnapshot) engC.restoreSnapshot();
  render();
}

/* ---------- shared overlay layers (LibreSprite-inspired) ---------- */
function newLayer(name) {
  return { name: name || ('Layer ' + (layers.length + 1)), visible: true, locked: false, pix: new Uint8Array(csize()), used: false };
}
function resetLayers() { layers = [newLayer('Background')]; activeLayer = 0; layerUndo.length = 0; layerRedo.length = 0; editLayer = null; refreshLayers(); }
function activeOverlayLayer() {
  const l = layers[activeLayer];
  return (l && l.visible && !l.locked && activeLayer > 0) ? l : null;
}
function refreshLayers() {
  const box = $('layers');
  box.innerHTML = '';
  layers.forEach((l, i) => {
    const row = document.createElement('div');
    row.className = 'layer' + (i === activeLayer ? ' active' : '');
    row.innerHTML = `<input type="checkbox" ${l.visible ? 'checked' : ''} title="Visible">` +
      `<span class="lname">${l.name}</span>` +
      `<button class="lvis" title="Toggle lock">${l.locked ? '🔒' : '·'}</button>`;
    row.onclick = e => {
      if (e.target.tagName === 'INPUT') { l.visible = e.target.checked; render(); return; }
      if (e.target.classList.contains('lvis')) { l.locked = !l.locked; refreshLayers(); return; }
      activeLayer = i; refreshLayers();
    };
    box.appendChild(row);
  });
}
/* Drawing on a transparent overlay layer writes indices 1..N; composited over base in render */
function wrapXY(x, y) { const cw = cw(), ch = ch(); return [((x % cw) + cw) % cw, ((y % ch) + ch) % ch]; }
function overlayPut(x, y, col) {
  if (x < 0 || x >= cw() || y < 0 || y >= ch()) return;
  const l = activeOverlayLayer();
  if (!l) return;
  const [wx, wy] = wrapXY(x, y);
  l.pix[wy * cw() + wx] = col; l.used = true;
}
function tileOffsets() {
  const w = cw(), h = ch();
  return [[0,0], [-w,0], [w,0], [0,-h], [0,h], [-w,-h], [w,-h], [-w,h], [w,h]];
}
function tilePoints(x, y) {
  return tileMode ? tileOffsets().map(([dx, dy]) => wrapXY(x + dx, y + dy)) : [[x, y]];
}

/* ---------- rendering ---------- */
function render() {
  syncCanvasSize();
  const CW = cw(), CH = ch(), CS = CW * CH;
  const bgVisible = !layers[0] || layers[0].visible;
  let rgba;
  if (editLayer && editEngineBase) {
    const pal = paletteRGB();
    rgba = new Uint8ClampedArray(CS * 4);
    for (let i = 0; i < CS; i++) {
      const idx = mode === 'amiga' ? editEngineBase[i] : (editEngineBase[i] & 15);
      const c = pal[idx % pal.length] || [0,0,0];
      rgba[i*4] = c[0]; rgba[i*4+1] = c[1]; rgba[i*4+2] = c[2]; rgba[i*4+3] = 255;
    }
  } else rgba = bgVisible ? renderRGBAForFrame(frameIndex()) : new Uint8ClampedArray(CS * 4);
  const onionOn = !editLayer && bgVisible && $('chkOnion') && $('chkOnion').checked;
  if (onionOn && (onionPrev > 0 || onionNext > 0)) {
    const layersOnion = [];
    for (let d = onionPrev; d >= 1; d--) {
      const idx = frameIndex() - d;
      if (idx >= 0) layersOnion.push([renderRGBAForFrame(idx), 0.35 / d, 'prev']);
    }
    for (let d = onionNext; d >= 1; d--) {
      const idx = frameIndex() + d;
      if (idx < frameCount()) layersOnion.push([renderRGBAForFrame(idx), 0.25 / d, 'next']);
    }
    if (layersOnion.length) {
      const dst = imageData.data;
      for (let i = 0; i < CS; i++) {
        let r = rgba[i*4], g = rgba[i*4+1], b = rgba[i*4+2], a = rgba[i*4+3];
        for (const [src, op, kind] of layersOnion) {
          const sa = (src[i*4+3] / 255) * op;
          if (sa <= 0) continue;
          let sr = src[i*4], sg = src[i*4+1], sb = src[i*4+2];
          if (onionStyle === 'tint') {
            if (kind === 'prev') { sr = Math.min(255, sr * 0.5 + 255 * 0.5); sg *= 0.4; sb *= 0.4; }
            else { sb = Math.min(255, sb * 0.5 + 255 * 0.5); sr *= 0.4; sg *= 0.4; }
          }
          r = Math.round(r * (1 - sa) + sr * sa);
          g = Math.round(g * (1 - sa) + sg * sa);
          b = Math.round(b * (1 - sa) + sb * sa);
          a = 255;
        }
        dst[i*4] = r; dst[i*4+1] = g; dst[i*4+2] = b; dst[i*4+3] = a;
      }
      ctx.putImageData(imageData, 0, 0);
    } else ctx.putImageData(new ImageData(rgba, CW, CH), 0, 0);
  } else ctx.putImageData(new ImageData(rgba, CW, CH), 0, 0);

  /* Composite visible overlay layers */
  const pal = paletteRGB();
  for (const l of layers) {
    if (!l.visible || l === layers[0]) continue;
    const live = (l === editLayer);
    if (!live && !l.used) continue;
    const img = ctx.getImageData(0, 0, CW, CH);
    for (let i = 0; i < CS; i++) {
      const idx = live ? (mode === 'amiga' ? engA.current.pix[i] : (engC.current.c[i] & 15)) : l.pix[i];
      if (!idx) continue;
      const rgb = pal[idx % pal.length] || [255, 255, 255];
      img.data[i*4] = rgb[0]; img.data[i*4+1] = rgb[1]; img.data[i*4+2] = rgb[2]; img.data[i*4+3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  canvas.style.width = dispW() + 'px'; canvas.style.height = dispH() + 'px';
  canvas.style.left = camX + 'px'; canvas.style.top = camY + 'px';
  const ov = ensureOverlay();
  ov.style.width = dispW() + 'px'; ov.style.height = dispH() + 'px';
  ov.style.left = camX + 'px'; ov.style.top = camY + 'px';
  drawOverlay();
  $('zoomLabel').textContent = `Zoom ${zoom.toFixed(1)}×`;
  $('frameLabel').textContent = `${mode === 'amiga' ? 'Frame' : 'Page'} ${frameIndex() + 1} / ${frameCount()}`;
  $('frameLabelBottom').textContent = String(frameIndex() + 1);
  $('undoInfo').textContent = `Undo: ${eng().undoStack.length + layerUndo.length} · Redo: ${eng().redoStack.length + layerRedo.length} · ${canvas.width}×${canvas.height} · ${palLen()} colours`;
  refreshTimeline();
}
function ensureOverlay() {
  let ov = $('overlay');
  const nw = Math.max(1, Math.round(dispW())), nh = Math.max(1, Math.round(dispH()));
  if (ov.width !== nw || ov.height !== nh) { ov.width = nw; ov.height = nh; }
  ov.style.cssText = 'position:absolute;pointer-events:none;image-rendering:pixelated;z-index:2';
  return ov;
}
function drawOverlay() {
  const ov = ensureOverlay(), octx = ov.getContext('2d');
  const sx = zoom * aspectX(), sy = zoom;
  octx.clearRect(0, 0, ov.width, ov.height);
  octx.save();
  octx.scale(sx, sy);
  if ($('chkGrid').checked && zoom >= 3) {
    const gw = mode === 'c64' && $('chkCell').checked ? 8 : 16;
    octx.strokeStyle = 'rgba(255,255,255,.22)'; octx.lineWidth = 1 / zoom;
    for (let x = 0; x <= cw(); x += gw) { octx.beginPath(); octx.moveTo(x + 0.5 / zoom, 0); octx.lineTo(x + 0.5 / zoom, H); octx.stroke(); }
    for (let y = 0; y <= ch(); y += gw) { octx.beginPath(); octx.moveTo(0, y + 0.5 / zoom); octx.lineTo(W, y + 0.5 / zoom); octx.stroke(); }
  }
  if (grabMarquee) {
    const ax = Math.min(grabMarquee.x0, grabMarquee.x1), ay = Math.min(grabMarquee.y0, grabMarquee.y1);
    const bw = Math.abs(grabMarquee.x1 - grabMarquee.x0) + 1, bh = Math.abs(grabMarquee.y1 - grabMarquee.y0) + 1;
    octx.fillStyle = 'rgba(112,192,255,.18)'; octx.fillRect(ax, ay, bw, bh);
    octx.strokeStyle = '#fff'; octx.lineWidth = 1 / zoom;
    octx.setLineDash([4 / zoom, 3 / zoom]); octx.strokeRect(ax, ay, bw, bh); octx.setLineDash([]);
    octx.fillStyle = '#ffb84d'; octx.font = `${Math.max(9, 11 / zoom)}px monospace`;
    octx.fillText(`${bw}×${bh}`, ax, Math.max(10 / zoom, ay - 3 / zoom));
  }
  octx.restore();
  if (window.EPCollab) window.EPCollab.drawCursors(octx, zoom * aspectX());
}
function refreshTimeline() {
  const box = $('timeline');
  if (box.childElementCount !== frameCount()) {
    box.innerHTML = '';
    for (let i = 0; i < frameCount(); i++) {
      const c = document.createElement('canvas');
      c.width = 60; c.height = 38; c.className = 'thumb';
      c.onclick = () => setFrameIndex(i);
      c.ondblclick = () => { setFrameIndex(i); duplicateFrame(); };
      box.appendChild(c);
    }
  }
  const tmp = thumbTmp || (thumbTmp = Object.assign(document.createElement('canvas'), { width: cw(), height: ch() }));
  const tmpCtx = tmp.getContext('2d', { willReadFrequently: true });
  Array.from(box.children).forEach((c, i) => {
    c.classList.toggle('active', i === frameIndex());
    const rgba = renderRGBAForFrame(i);
    tmpCtx.putImageData(new ImageData(rgba, cw(), ch()), 0, 0);
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false; g.drawImage(tmp, 0, 0, c.width, c.height);
  });
  const dots = $('pageDots');
  if (dots.childElementCount !== frameCount()) {
    dots.innerHTML = '';
    for (let i = 0; i < frameCount(); i++) {
      const d = document.createElement('i');
      d.onclick = () => setFrameIndex(i);
      dots.appendChild(d);
    }
  }
  Array.from(dots.children).forEach((d, i) => d.className = (i === frameIndex() ? 'active' : ''));
}

/* ---------- palette & UI refresh ---------- */
function refreshPalette() {
  const box = $('palette'), n = palLen(), pal = paletteRGB();
  box.innerHTML = '';
  box.style.gridTemplateColumns = `repeat(${n > 32 ? 16 : 8}, 1fr)`;
  for (let i = 0; i < n; i++) {
    const [r, g, b] = pal[i] || [0, 0, 0];
    const s = document.createElement('button');
    s.className = 'swatch' + (i === fgColor() ? ' fg' : '') + (i === bkColor() ? ' bk' : '');
    s.style.background = `rgb(${r},${g},${b})`;
    s.title = `Colour ${i}`;
    s.onclick = e => { if (e.ctrlKey || e.metaKey) setBK(i); else setFG(i); };
    box.appendChild(s);
  }
  const fc = pal[fgColor()] || [0,0,0], bc = pal[bkColor()] || [0,0,0];
  $('fgSwatch').style.background = `rgb(${fc.join(',')})`;
  $('bkSwatch').style.background = `rgb(${bc.join(',')})`;
  $('palEditor').value = '#' + fc.map(v => v.toString(16).padStart(2, '0')).join('');
  const hex = $('fgHex'); if (hex) hex.textContent = $('palEditor').value.toUpperCase();
  const idx = $('bgColor'); if (idx) idx.textContent = 'Idx-' + fgColor();
}
function refreshUI() {
  $('modeAmiga').classList.toggle('active', mode === 'amiga');
  $('modeC64').classList.toggle('active', mode === 'c64');
  $('amigaScreenRow').hidden = mode !== 'amiga';
  $('amigaColorsRow').hidden = mode !== 'amiga';
  $('amigaOptions').hidden = mode !== 'amiga';
  const c64AspectRow = $('c64AspectRow'); if (c64AspectRow) c64AspectRow.hidden = mode !== 'c64';
  $('c64Options').hidden = mode !== 'c64';
  $('c64Checks').hidden = mode !== 'c64';
  $('btnRepair').hidden = mode !== 'c64';
  $('tagline').textContent = mode === 'amiga'
    ? 'Amiga OCS/ECS/AGA · 2–256 colours · IFF/ILBM/ANIM'
    : 'Commodore 64 VIC-II · 16 colours + dither · Koala .kla';

  const sel = $('paletteSel');
  sel.innerHTML = '';
  if (mode === 'amiga') {
    AD.PALETTES.forEach(p => sel.add(new Option(p.name, p.name)));
    sel.value = AD.PALETTES[engA.paletteIdx] ? AD.PALETTES[engA.paletteIdx].name : AD.PALETTES[0].name;
  } else {
    CD.forEach((p, i) => sel.add(new Option(p.name, String(i))));
    sel.value = String(engC.palette);
  }
  $('brushSize').max = mode === 'amiga' ? '16' : '128';
  $('brushSize').value = String(eng().brushSize);
  $('sizeOut').textContent = String(eng().brushSize);
  $('lineStep').value = String(eng().lineStep || 1);
  $('chkAspect').checked = engC.aspect;
  $('chkRound').checked = engC.roundBrush;
  $('chkCell').checked = engC.cellGrid;
  $('chkClash').checked = engC.colorClashView;
  $('chkDitherTr').checked = engC.ditherTransparency;
  $('chkOnion').checked = $('chkOnion').checked;
  $('btnOnion').classList.toggle('active', $('chkOnion').checked);
  $('chkTile').checked = tileMode;

  /* tools */
  const tools = mode === 'amiga'
    ? [['Dot','s'],['Draw','d'],['Line','v'],['Curve','q'],['Fill','f'],['Rectangle','r'],['Circle','c'],['Ellipse','e'],['Polygon','w'],['Grab Brush','b'],['Text','t']]
    : [['Pixel','p'],['Line','l'],['Rectangle','r'],['Circle','e'],['Fill','f'],['Grab','g']];
  if (!tools.some(t => t[0].toLowerCase() === activeTool)) activeTool = tools[0][0].toLowerCase();
  const tbox = $('tools'); tbox.innerHTML = '';
  const ICON_ALIAS = {
    dot:'dot', draw:'pencil', pixel:'dot', line:'line', curve:'curve', fill:'paint_bucket',
    rectangle:'rectangle', rect:'rectangle', circle:'ellipse', ellipse:'filled_ellipse',
    polygon:'polygon', poly:'polygon', 'grab brush':'hand', brush:'hand', grab:'hand', text:'text'
  };
  tools.forEach(([name, key], idx) => {
    if (idx > 0 && (name === 'Line' || name === 'Fill' || name === 'Grab' || name === 'Grab Brush' || name === 'Curve'))
      tbox.appendChild(Object.assign(document.createElement('div'), { className: 'tool-sep' }));
    const b = document.createElement('button');
    b.type = 'button';
    const iconName = ICON_ALIAS[name.toLowerCase()] || name.toLowerCase();
    b.appendChild(window.EPIcons ? window.EPIcons.make(iconName) : document.createTextNode(name[0]));
    b.className = 'tool' + (activeTool === name.toLowerCase() ? ' active' : '');
    b.title = `${name} (${key.toUpperCase()})`;
    b.onclick = () => setTool(name.toLowerCase());
    tbox.appendChild(b);
  });
  refreshPatterns(); refreshSlots(); refreshPalette(); refreshLayers(); render();
}
function setTool(name) {
  activeTool = name; cancelPolygon(); cancelCurve(); grabMarquee = null;
  refreshUI();
}
function syncModifiers() {
  engC.altColorOnly = altDown;
  engC.shiftDitherOnly = shiftDown;
  engA.filled = shiftDown;
}
function toggleTimeline() {
  const td = $('timeline-dock'); if (!td) return;
  td.hidden = !td.hidden;
  if (!td.hidden && fitMode) fitCanvas(); else render();
}
let patUse = 'fill';   /* 'fill' | 'brush' for Amiga patterns */
function patternBits(rows) {
  const bits = new Uint8Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++)
    bits[y * 8 + x] = (rows[y] >> (7 - x)) & 1;
  return bits;
}
function refreshPatterns() {
  const box = $('patterns'); box.innerHTML = '';
  const row = $('patUseRow'); if (row) row.hidden = mode !== 'amiga';
  const fillBtn = $('patAsFill'), brushBtn = $('patAsBrush');
  if (fillBtn) fillBtn.classList.toggle('active', patUse === 'fill');
  if (brushBtn) brushBtn.classList.toggle('active', patUse === 'brush');
  const pats = mode === 'amiga' ? AD.PATTERNS : CP;
  const pal = paletteRGB();
  pats.forEach((rows, idx) => {
    const c = document.createElement('canvas'); c.width = 24; c.height = 24;
    c.className = 'pat' + ((mode === 'amiga' ? engA.pattern : engC.activePattern) === idx ? ' active' : '');
    const g = c.getContext('2d');
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const on = (rows[y] >> (7 - x)) & 1;
      /* C64: set bit = dither bit (upper nibble = BK on LMB), cleared = FG */
      const fgOn = mode === 'amiga' ? on : (idx === 0 || !on);
      g.fillStyle = fgOn ? `rgb(${pal[fgColor()].join(',')})` : `rgb(${pal[bkColor()].join(',')})`;
      g.fillRect(x * 3, y * 3, 3, 3);
    }
    c.title = mode === 'amiga'
      ? `Pattern ${idx} — use as ${patUse}`
      : `C64 dither pattern ${idx} (brush + fill)`;
    c.onclick = () => {
      if (mode === 'amiga') {
        engA.pattern = idx;
        if (patUse === 'fill') {
          engA.fillType = 'pattern';
          $('fillSel').value = 'pattern';
          toast(`Pattern ${idx} set as Fill`);
        } else {
          engA.brush = { w: 8, h: 8, bits: patternBits(rows) };
          engA.brushIdx = -1; engA.sizeBrush = false; engA.brushSize = 1;
          $('brushSel').value = 'custom'; $('brushSize').value = '1'; $('sizeOut').textContent = '1';
          toast(`Pattern ${idx} set as Brush`);
        }
      } else {
        engC.activePattern = idx;
        toast(`C64 dither pattern ${idx}`);
      }
      refreshPatterns(); render();
    };
    box.appendChild(c);
  });
}
function refreshSlots() {
  const box = $('slots'); box.innerHTML = '';
  if (mode !== 'c64') { box.hidden = true; $('btnClearBrush').hidden = true; return; }
  box.hidden = false; $('btnClearBrush').hidden = false;
  for (let i = 0; i < C.BRUSH_SLOTS; i++) {
    const b = document.createElement('button');
    b.className = (engC.activeBrushSlot === i ? 'active' : '') + (engC.brushes[i] ? ' has' : '');
    b.textContent = String(i + 1);
    b.title = `Brush slot ${i + 1} — click select, Alt+click store`;
    b.onclick = e => { if (e.altKey) engC.storeBrushSlot(i); else engC.activeBrushSlot = engC.activeBrushSlot === i ? -1 : i; refreshSlots(); };
    box.appendChild(b);
  }
}

/* ---------- pointer input ---------- */
function screenToCanvas(sx, sy) {
  const ax = aspectX();
  const x = Math.floor((sx - camX) / (zoom * ax)), y = Math.floor((sy - camY) / zoom);
  return { x, y, inside: x >= 0 && x < cw() && y >= 0 && y < ch() };
}
function pointerToViewport(e) {
  const r = $('viewport').getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function snapStraight(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0, ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax > 2 * ay) return [x1, y0];
  if (ay > 2 * ax) return [x0, y1];
  const d = Math.round((ax + ay) / 2), sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1;
  return [x0 + d * sx, y0 + d * sy];
}
function redrawPolyPreview(col, cursor) {
  if (!engA.before || polyPts.length < 1) return;
  engA.current.pix.set(engA.before.pix);
  const pts = cursor ? polyPts.concat([cursor]) : polyPts;
  if (polyPts.length >= 3 && shiftDown)
    engA.polygon(polyPts, col, true);
  for (let i = 0; i + 1 < pts.length; i++)
    engA.putLine(pts[i][0], pts[i][1], pts[i+1][0], pts[i+1][1], col);
  if (pts.length === 1) engA.put(pts[0][0], pts[0][1], col);
  /* Mark placed vertices so the shape is easy to follow */
  for (const [vx, vy] of polyPts) engA.put(vx, vy, col);
}
function finishPoly() {
  if (polyPts.length < 3 || mode !== 'amiga') return;
  if (engA.before) engA.current.pix.set(engA.before.pix);
  engA.polygon(polyPts, rightBtn ? engA.bk : engA.fg, shiftDown);
  engA.commit(); polyPts = [];
  toast('Polygon done'); render();
}
function cancelPolygon() { polyPts = []; if (engA.before) { engA.current.pix.set(engA.before.pix); engA.before = null; } }
function curveControlFromCursor(cx, cy) {
  const p0 = curvePts[0], p2 = curvePts[1];
  const mx = (p0[0] + p2[0]) / 2, my = (p0[1] + p2[1]) / 2;
  const lim = Math.max(W, H);
  const clamp = v => Math.max(-lim, Math.min(lim, v));
  return [mx + clamp(2 * (cx - mx)), my + clamp(2 * (cy - my))];
}
function redrawCurvePreview(col) {
  if (!engA.before || curvePts.length !== 2) return;
  engA.current.pix.set(engA.before.pix);
  engA.quadCurve(curvePts[0], curveCtrl, curvePts[1], col, 1);
}
function cancelCurve() { curvePts = []; curveCtrl = null; if (engA.before) { engA.current.pix.set(engA.before.pix); engA.before = null; } }
function applyPoint(x, y) {
  const layer = activeOverlayLayer();
  if (layer) {
    const col = rightBtn ? bkColor() : fgColor();
    if (activeTool === 'fill' || activeTool === 'flood') { overlayPut(x, y, col); }
    else for (const [tx, ty] of tilePoints(x, y)) overlayPut(tx, ty, col);
  } else if (activeTool === 'fill' || activeTool === 'flood') {
    fillAt(x, y, rightBtn);
  } else {
    for (const [tx, ty] of tilePoints(x, y)) stampAt(tx, ty, rightBtn);
  }
  render();
}
$('viewport').addEventListener('contextmenu', e => e.preventDefault());
$('viewport').addEventListener('dblclick', () => { if (polyPts.length >= 3 && mode === 'amiga') finishPoly(); });
$('viewport').addEventListener('pointerdown', e => {
  $('viewport').setPointerCapture(e.pointerId);
  const v = pointerToViewport(e);
  if (e.button === 1 || spaceDown) {
    panning = true; lastPanX = e.clientX; lastPanY = e.clientY; return;
  }
  rightBtn = e.button === 2;
  syncModifiers();
  const curLayer = layers[activeLayer];
  if (curLayer && (curLayer.locked || !curLayer.visible)) {
    toast(curLayer.locked ? 'Layer locked — unlock to draw' : 'Layer hidden — show it to draw'); return;
  }
  const p = screenToCanvas(v.x, v.y);
  if (!p.inside) return;
  if (altDown && mode === 'amiga') { /* eyedropper */ setFG(engA.current.pix[p.y * W + p.x]); return; }
  drawing = true; dragX0 = dragX1 = lastDrawX = p.x; dragY0 = dragY1 = lastDrawY = p.y;
  anchorX = p.x; anchorY = p.y;
  const filled = shiftDown;
  const multiClick = (activeTool === 'curve' || activeTool === 'polygon') && mode === 'amiga';
  if (!multiClick) beginEdit();
  if (activeTool === 'draw' || activeTool === 'pixel' || activeTool === 'dot' || activeTool === 'line') {
    dragActive = activeTool !== 'dot' && activeTool !== 'pixel';
    applyPoint(p.x, p.y);
  } else if (activeTool === 'fill' || activeTool === 'flood') {
    if (tileMode) for (const [tx, ty] of tilePoints(p.x, p.y)) fillAt(tx, ty, rightBtn);
    else fillAt(p.x, p.y, rightBtn);
    dragActive = false;
  } else if (activeTool === 'rectangle' || activeTool === 'circle' || activeTool === 'ellipse') {
    dragActive = true;
  } else if (activeTool === 'curve' && mode === 'amiga') {
    if (!curvePts.length) { engA.begin(); curvePts = [[p.x, p.y]]; curveCtrl = null; toast('Curve: click end point'); }
    else if (curvePts.length === 1) {
      curvePts.push([p.x, p.y]); curveCtrl = curveControlFromCursor(p.x, p.y);
      redrawCurvePreview(rightBtn ? engA.bk : engA.fg);
      toast('Curve: move or drag to bend, click to finish (Esc cancels)');
    } else {
      const col = rightBtn ? engA.bk : engA.fg;
      engA.quadCurve(curvePts[0], curveCtrl, curvePts[1], col, 1);
      engA.commit(); curvePts = []; curveCtrl = null;
      toast('Curve done');
    }
  } else if (activeTool === 'polygon' && mode === 'amiga') {
    const col = rightBtn ? engA.bk : engA.fg;
    if (!polyPts.length) {
      engA.begin(); polyPts = [[p.x, p.y]];
      toast('Polygon: click points, Enter or double-click to finish (Esc cancels)');
    } else if (rightBtn && polyPts.length >= 3) {
      finishPoly();
    } else {
      polyPts.push([p.x, p.y]);
      redrawPolyPreview(col, null);
      toast('Polygon: Enter or double-click to finish (Esc cancels)');
    }
  } else if (activeTool === 'grab brush' || activeTool === 'grab') {
    if (mode === 'amiga') { grabMarquee = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; dragActive = true; }
    else { /* C64 grab tool */ dragActive = true; }
  } else if (activeTool === 'text' && mode === 'amiga') {
    const txt = prompt('Text (uppercase):');
    if (txt) {
      const col = rightBtn ? engA.bk : engA.fg;
      drawPixelText(p.x, p.y, txt, col);
    }
    dragActive = false;
  } else dragActive = true;
  render();
});
let lastPanX = 0, lastPanY = 0;
$('viewport').addEventListener('pointermove', e => {
  if (panning) { camX += e.clientX - lastPanX; camY += e.clientY - lastPanY; lastPanX = e.clientX; lastPanY = e.clientY; render(); return; }
  const v = pointerToViewport(e), p = screenToCanvas(v.x, v.y);
  if (p.inside) {
    lastCursor = p;
    const cp = $('cursorPos');
    if (cp) cp.textContent = `${p.x}, ${p.y}`;
    if (window.EPCollab) window.EPCollab.onCursor(p.x, p.y, fgColor());
  }
  if (activeTool === 'curve' && curvePts.length === 2 && mode === 'amiga' && engA.before && p.inside) {
    curveCtrl = curveControlFromCursor(p.x, p.y);
    redrawCurvePreview(rightBtn ? engA.bk : engA.fg);
    render(); return;
  }
  if (activeTool === 'polygon' && polyPts.length && mode === 'amiga' && engA.before) {
    redrawPolyPreview(rightBtn ? engA.bk : engA.fg, p.inside ? [p.x, p.y] : null);
    render(); return;
  }
  if (!drawing || !p.inside) return;
  dragX1 = p.x; dragY1 = p.y;
  const filled = shiftDown;
  if (activeTool === 'grab brush' || activeTool === 'grab') {
    if (grabMarquee) { grabMarquee.x1 = p.x; grabMarquee.y1 = p.y; render(); }
    return;
  }
  if (dragActive && ['draw','line'].includes(activeTool)) {
    let x = p.x, y = p.y;
    const straight = activeTool === 'line' || (shiftDown && eng().before);
    if (shiftDown && eng().before) [x, y] = snapStraight(anchorX, anchorY, x, y);
    const fromX = straight ? anchorX : lastDrawX, fromY = straight ? anchorY : lastDrawY;
    if (straight) {
      if (mode === 'amiga' && engA.before) engA.current.pix.set(engA.before.pix);
      else if (mode === 'c64') engC.restoreSnapshot();
    }
    if (tileMode) {
      for (const [dx, dy] of tileOffsets())
        drawLine(wrapXY(fromX + dx, fromY + dy)[0], wrapXY(fromX + dx, fromY + dy)[1],
                 wrapXY(x + dx, y + dy)[0], wrapXY(x + dx, y + dy)[1], rightBtn);
    } else drawLine(fromX, fromY, x, y, rightBtn);
    lastDrawX = x; lastDrawY = y;
    dragX1 = x; dragY1 = y; render(); return;
  }
  if (dragActive && ['rectangle','circle','ellipse'].includes(activeTool)) {
    if (mode === 'amiga' && engA.before) { engA.current.pix.set(engA.before.pix); }
    else if (mode === 'c64') engC.restoreSnapshot();
    let x1 = p.x, y1 = p.y;
    if (shiftDown) {
      if (activeTool === 'rectangle') { const s = Math.max(Math.abs(x1 - dragX0), Math.abs(y1 - dragY0)); x1 = dragX0 + Math.sign(x1 - dragX0 || 1) * s; y1 = dragY0 + Math.sign(y1 - dragY0 || 1) * s; }
      else { const s = Math.max(Math.abs(x1 - dragX0), Math.abs(y1 - dragY0)); x1 = dragX0 + Math.sign(x1 - dragX0 || 1) * s; y1 = dragY0 + Math.sign(y1 - dragY0 || 1) * s; }
    }
    if (tileMode) {
      for (const [dx, dy] of tileOffsets()) {
        const ax = dragX0 + dx, ay = dragY0 + dy, bx = x1 + dx, by = y1 + dy;
        if (activeTool === 'rectangle') drawRect(ax, ay, bx, by, rightBtn, filled);
        else drawCircle(ax, ay, bx, by, rightBtn, filled);
      }
    } else {
      if (activeTool === 'rectangle') drawRect(dragX0, dragY0, x1, y1, rightBtn, filled);
      else drawCircle(dragX0, dragY0, x1, y1, rightBtn, filled);
    }
    render();
  }
});
$('viewport').addEventListener('pointerup', e => {
  if (panning) { panning = false; return; }
  if (!drawing) return;
  drawing = false;
  if (activeTool === 'grab brush' || activeTool === 'grab') {
    if (grabMarquee) {
      const ax = Math.min(grabMarquee.x0, grabMarquee.x1), bx = Math.max(grabMarquee.x0, grabMarquee.x1);
      const ay = Math.min(grabMarquee.y0, grabMarquee.y1), by = Math.max(grabMarquee.y0, grabMarquee.y1);
      if (mode === 'amiga' && (bx - ax >= 1 || by - ay >= 1)) {
        const b = engA.grabBrush(ax, ay, bx, by);
        engA.brushSize = 1; engA.sizeBrush = false;
        $('brushSel').value = 'custom'; $('brushSize').value = '1'; $('sizeOut').textContent = '1';
        toast(`Brush grabbed: ${b.w}×${b.h}`);
      } else if (mode === 'c64') {
        engC.grabBrush(ax, ay, bx, by); toast('Brush grabbed');
      }
      grabMarquee = null;
    }
  } else if (!['poly','polygon','curve','fill','flood'].includes(activeTool)) {
    commitEdit();
  }
  render(); refreshUI();
});
$('viewport').addEventListener('wheel', e => {
  e.preventDefault();
  if (fitMode) { fitMode = false; }
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  zoom = Math.max(0.5, Math.min(16, zoom * factor));
  render();
}, { passive: false });

/* ---------- server persistence, owner tokens, sharing ---------- */
const OWNER_KEY = 'elektrikpixels_owner', SAVES_KEY = 'elektrikpixels_saves';
function ownerToken() {
  let t;
  try { t = localStorage.getItem(OWNER_KEY); } catch (e) {}
  if (!t || !/^[0-9a-f]{32,128}$/i.test(t)) {
    const b = new Uint8Array(32); if (crypto.getRandomValues) crypto.getRandomValues(b);
    t = Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(OWNER_KEY, t); } catch (e) {}
  }
  return t;
}
function getMySaves() {
  try { const a = JSON.parse(localStorage.getItem(SAVES_KEY) || '[]'); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}
function rememberSave(id) {
  const list = getMySaves().filter(s => s && s.id !== id);
  list.unshift({ id, created: new Date().toISOString(), mode });
  try { localStorage.setItem(SAVES_KEY, JSON.stringify(list.slice(0, 50))); } catch (e) {}
  refreshSaveList();
}
function refreshSaveList() {
  const sel = $('saveList'); if (!sel) return;
  sel.innerHTML = '<option value="">My Saves…</option>';
  for (const s of getMySaves())
    sel.add(new Option(s.id + ' · ' + (s.mode || '?') + (s.created ? ' · ' + s.created.slice(0, 16).replace('T', ' ') : ''), s.id));
}
function nativeBytes() {
  return mode === 'amiga'
    ? A.saveIFF(engA.w, engA.h, engA.current.pix, engA.pal, engA.nPlanes, engA.camg, engA.bk, null)
    : C.saveKla(engC.current);
}
async function serverSave(shareOnly) {
  try {
    const payload = {
      share: b64enc(nativeBytes()), mode, palette: mode === 'amiga' ? engA.paletteIdx : engC.palette,
      owner: ownerToken(), title: document.title
    };
    const r = await fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await r.json();
    if (!r.ok || !j.id) throw new Error(j.error || 'save failed');
    rememberSave(j.id);
    const url = new URL(location.href);
    url.searchParams.set('id', j.id);
    history.replaceState(null, '', url.pathname + url.search);
    if (!shareOnly) toast('Saved with ID ' + j.id);
    return url.toString();
  } catch (e) { toast('Server save failed: ' + e.message); }
}
async function createShareLink() {
  const link = await serverSave(true);
  if (!link) return;
  try { await navigator.clipboard.writeText(link); toast('Share link copied: ' + link); }
  catch (e) { toast('Share link: ' + link); }
}
async function deleteShared(id) {
  if (!confirm('Delete saved artwork ' + id + ' from the server?')) return;
  try {
    const r = await fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete: id, owner: ownerToken() }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'delete failed');
    try { localStorage.setItem(SAVES_KEY, JSON.stringify(getMySaves().filter(s => s.id !== id))); } catch (e) {}
    refreshSaveList(); toast('Deleted save ' + id);
  } catch (e) { toast('Delete failed: ' + e.message); }
}
async function loadShared(id) {
  try {
    const r = await fetch('api.php?share=' + encodeURIComponent(id) + '&owner=' + encodeURIComponent(ownerToken()), { cache: 'no-store' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'not_found');
    const bytes = b64dec(j.data);
    const targetMode = j.mode === 'c64' ? 'c64' : 'amiga';
    if (targetMode !== mode) switchMode(targetMode, true);
    if (targetMode === 'amiga') {
      const form = A.loadIFF(bytes);
      engA.begin(); engA.w = form.w; engA.h = form.h;
      engA.frames = (form.frames || [form]).map(f => ({ w: f.w, h: f.h, pix: f.pix }));
      engA.frame = 0; engA.setPalette(form.pal, form.nPlanes); engA.camg = form.camg; engA.commit();
      if (typeof j.palette === 'number' && AD.PALETTES[j.palette]) {
        engA.paletteIdx = j.palette; engA.setPalette(AD.PALETTES[j.palette].rgb, engA.nPlanes);
      }
    } else {
      engC.loadPage(C.loadKla(bytes));
      if (typeof j.palette === 'number' && j.palette >= 0 && j.palette < CD.length) engC.palette = j.palette;
    }
    if (window.EPCollab) window.EPCollab.modeChanged();
    refreshUI(); toast('Loaded ' + targetMode + ' drawing (' + id + ')');
  } catch (e) { toast('Shared link unavailable (' + id + ') — address kept'); }
}
async function serverLoad() {
  const id = new URLSearchParams(location.search).get('id');
  if (id && /^[0-9a-f]{8}$/i.test(id)) { await loadShared(id.toLowerCase()); return; }
  const latest = getMySaves()[0];
  if (latest) { await loadShared(latest.id); return; }
  toast('No server save yet — press Server Save');
}

/* ---------- import / export ---------- */
async function importFile(file) {
  if (!file) return;
  const name = file.name.toLowerCase();
  if (/\.(kla)$/.test(name)) {
    switchMode('c64', true); engC.loadPage(C.loadKla(new Uint8Array(await file.arrayBuffer())));
    refreshUI(); toast('Loaded .kla'); return;
  }
  if (/\.(iff|ilbm|anim)$/.test(name)) {
    file.arrayBuffer().then(ab => {
      switchMode('amiga', true);
      const form = A.loadIFF(new Uint8Array(ab));
      engA.begin(); engA.w = form.w; engA.h = form.h;
      engA.frames = (form.frames || [form]).map(f => ({ w: f.w, h: f.h, pix: f.pix }));
      engA.frame = 0; engA.setPalette(form.pal, form.nPlanes); engA.camg = form.camg; engA.commit();
      syncCanvasSize(); resetLayers(); fitCanvas();
      refreshUI(); toast('Loaded ' + (form.frames ? 'ANIM' : 'IFF'));
    });
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (mode === 'amiga') {
      engA.begin(); engA.frames = [{ w: W, h: H, pix: A.quantizeImage(img, engA.pal, W, H) }];
      engA.frame = 0; engA.commit();
    } else {
      engC.loadPage(C.loadPNGToPage(img, engC.palette));
    }
    refreshUI(); toast('Imported ' + file.name);
  };
  img.src = url;
}
async function exportPNG() {
  const blob = mode === 'amiga'
    ? await A.rgbaToPNGBlob(A.renderRGBA(engA.current.pix, engA.w, engA.h, engA.pal), engA.w, engA.h)
    : await C.rgbaToPNGBlob(C.renderRGBA(engC.current, engC.palette, false, false), W, H);
  download(blob, 'elektrikpixels.png'); toast('Saved PNG');
}
function exportNative() {
  const blob = new Blob([nativeBytes()], { type: 'application/octet-stream' });
  download(blob, mode === 'amiga' ? 'elektrikpixels.iff' : 'elektrikpixels.kla');
  toast('Saved ' + (mode === 'amiga' ? 'IFF/ILBM' : 'Koala .kla'));
}
function collectFrames() {
  const out = [];
  const delay = Math.max(2, Math.min(255, parseInt($('gifDelay').value, 10) || 10));
  if (mode === 'amiga') {
    for (const f of engA.frames) out.push({ indices: f.pix, delayCs: delay });
  } else {
    for (const pg of engC.pages) {
      const idx = new Uint8Array(SIZE);
      for (let i = 0; i < SIZE; i++) idx[i] = C.pixelColor(pg, i % W, (i / W) | 0);
      out.push({ indices: idx, delayCs: delay, empty: !pg.c.some((v, i) => v || pg.d[i]) });
    }
  }
  return mode === 'amiga' ? out : out.filter(f => !f.empty);
}
function exportGIF() {
  const frames = collectFrames();
  if (!frames.length) { toast('Nothing to export'); return; }
  const pal = mode === 'amiga' ? engA.pal.slice(0, 1 << engA.nPlanes) : (CD[engC.palette] || CD[0]).rgb;
  const bytes = mode === 'amiga'
    ? A.saveGIF(frames.map(f => f.indices), cw(), ch(), pal, frames[0].delayCs, true)
    : window.MPGif.encodeGIF(frames, window.MPGif.makePalette(pal), W, H);
  download(new Blob([bytes], { type: 'image/gif' }), 'elektrikpixels.gif');
  toast('Saved animated GIF');
}

/* ---------- animation preview ---------- */
function openPreview() { $('previewModal').hidden = false; previewIdx = 0; previewPlaying = true; playPreview(); }
function closePreview() { $('previewModal').hidden = true; previewPlaying = false; clearInterval(previewTimer); }
function playPreview() {
  clearInterval(previewTimer);
  const frames = collectFrames();
  if (!frames.length) return;
  const pctx = $('previewCanvas').getContext('2d'), pal = paletteRGB();
  const PW = cw(), PH = ch();
  $('previewCanvas').width = PW; $('previewCanvas').height = PH;
  const step = () => {
    const f = frames[previewIdx % frames.length];
    const rgba = A.renderRGBA(f.indices, PW, PH, pal);
    pctx.putImageData(new ImageData(rgba, PW, PH), 0, 0);
    $('previewFrameInfo').textContent = `Frame ${(previewIdx % frames.length) + 1} / ${frames.length}`;
    previewIdx++;
  };
  step();
  previewTimer = setInterval(step, (parseInt($('previewDelay').value, 10) || 10) * 10);
}

/* ---------- mode switching ---------- */
function switchMode(newMode, silent) {
  if (newMode === mode) return;
  mode = newMode;
  if (window.EPCollab) window.EPCollab.modeChanged();
  if (window.EPExtras) { window.EPExtras.frameTags.reload(); refreshTags(); }
  syncCanvasSize();
  resetLayers();
  fitCanvas();
  refreshUI();
  if (!silent) toast('Switched to ' + (mode === 'amiga' ? 'Amiga' : 'C64') + ' mode');
}

/* ---------- collab adapter ---------- */
function collabSnapshot() {
  if (mode === 'amiga') return new Uint8Array(engA.current.pix.subarray(0, SIZE));
  const pg = engC.current, out = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i++) {
    const col = pg.d[i] ? (pg.c[i] >> 4) : (pg.c[i] & 15);
    out[i] = (col & 15) | (pg.d[i] ? 16 : 0);
  }
  return out;
}
function collabApplyBuffer(b) {
  if (mode === 'amiga') {
    if (engA.current.w !== W || engA.current.h !== H) engA.resize(W, H);
    engA.current.pix.set(b);
  } else {
    const pg = engC.current;
    for (let i = 0; i < SIZE; i++) {
      const col = b[i] & 15;
      pg.c[i] = col | ((pg.bg & 15) << 4);
      pg.d[i] = (b[i] >> 4) & 1;
    }
  }
}
function collabApplyOps(ops, lastSent) {
  if (mode === 'amiga') {
    const pix = engA.current.pix;
    for (const o of ops) {
      const x = o[0] | 0, y = o[1] | 0, c = o[2] | 0;
      if (x < 0 || x >= W || y < 0 || y >= H || c < 0 || c > 255) continue;
      const i = y * W + x; pix[i] = c; if (lastSent) lastSent[i] = c;
    }
  } else {
    const pg = engC.current;
    for (const o of ops) {
      const x = o[0] | 0, y = o[1] | 0, v = o[2] | 0;
      if (x < 0 || x >= W || y < 0 || y >= H || v < 0 || v > 255) continue;
      const i = y * W + x, col = v & 15;
      pg.c[i] = col | ((pg.bg & 15) << 4); pg.d[i] = (v >> 4) & 1;
      if (lastSent) lastSent[i] = v;
    }
  }
}
function collabApplyClear(c) {
  if (mode === 'amiga') engA.current.pix.fill(c & 255);
  else { const v = c & 15; engC.current.c.fill(v | (v << 4)); engC.current.d.fill(0); }
}
function setLiveStatus(info) {
  const el = $('liveStatus');
  if (!info) { el.hidden = true; $('btnLive').classList.remove('live-on'); return; }
  el.hidden = false; $('btnLive').classList.add('live-on');
  el.textContent = `Live · room ${info.room} · ${info.count} painter${info.count === 1 ? '' : 's'}`;
}
function onLivePalette(idx) {
  if (mode === 'amiga' && AD.PALETTES[idx]) {
    engA.paletteIdx = idx; engA.setPalette(AD.PALETTES[idx].rgb, AD.PALETTES[idx].plane);
    $('paletteSel').value = AD.PALETTES[idx].name;
  } else if (mode === 'c64' && idx >= 0 && idx < CD.length) {
    engC.palette = idx; $('paletteSel').value = String(idx);
  }
  refreshUI();
}

/* ---------- wiring ---------- */
function initUI() {
  /* mode buttons */
  $('modeAmiga').onclick = () => switchMode('amiga');
  $('modeC64').onclick = () => switchMode('c64');

  /* palette */
  $('paletteSel').onchange = () => {
    if (mode === 'amiga') {
      const p = AD.PALETTES.find(x => x.name === $('paletteSel').value) || AD.PALETTES[0];
      engA.paletteIdx = AD.PALETTES.indexOf(p); engA.setPalette(p.rgb, p.plane);
      $('numColors').value = String(1 << p.plane); $('numColorsOut').textContent = String(1 << p.plane);
    } else {
      engC.palette = +$('paletteSel').value;
      if (window.EPCollab) window.EPCollab.onPaletteChanged(engC.palette);
    }
    refreshUI();
  };
  $('palEditor').oninput = () => {
    const h = $('palEditor').value;
    const rgb = [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
    if (mode === 'amiga') engA.pal[engA.fg] = rgb;
    else { const p = CD[engC.palette]; p.rgb[engC.fg] = rgb; }
    refreshPalette(); render();
  };
  $('numColors').onchange = () => {
    const n = parseInt($('numColors').value, 10);
    engA.nPlanes = Math.max(1, Math.min(8, Math.round(Math.log2(n))));
    const p = AD.PALETTES.find(x => x.plane === engA.nPlanes) || AD.PALETTES[0];
    engA.paletteIdx = AD.PALETTES.indexOf(p); engA.setPalette(p.rgb, engA.nPlanes);
    $('numColorsOut').textContent = String(1 << engA.nPlanes);
    refreshUI();
  };
  for (const m of AD.SCREEN_MODES) $('screenSel').add(new Option(m.name, m.name));
  $('screenSel').onchange = () => {
    const m = AD.SCREEN_MODES.find(s => s.name === $('screenSel').value);
    if (m) { engA.setScreenMode(m, true); resetLayers(); syncCanvasSize(); fitCanvas(); refreshUI(); toast('Screen: ' + m.name); }
  };
  for (let i = 0; i < AD.BRUSHES.length; i++) $('brushSel').add(new Option(AD.BRUSHES[i].name, String(i)));
  $('brushSel').add(new Option('Custom size', 'size'));
  $('brushSel').add(new Option('Custom (grabbed)', 'custom'));
  if ($('patAsFill')) $('patAsFill').onclick = () => { patUse = 'fill'; refreshPatterns(); toast('Patterns used as Fill'); };
  if ($('patAsBrush')) $('patAsBrush').onclick = () => { patUse = 'brush'; refreshPatterns(); toast('Patterns used as Brush'); };
  $('brushSel').onchange = () => {
    const v = $('brushSel').value;
    if (v === 'custom') { engA.sizeBrush = false; if (engA.brush) engA.brushIdx = -1; }
    else if (v === 'size') { engA.sizeBrush = true; engA.brush = null; engA.brushIdx = -1; }
    else { engA.brush = null; engA.brushIdx = parseInt(v, 10); engA.sizeBrush = false; engA.brushSize = 1; $('brushSize').value = '1'; $('sizeOut').textContent = '1'; }
  };
  $('brushSize').oninput = () => {
    const v = parseInt($('brushSize').value, 10);
    eng().brushSize = v; $('sizeOut').textContent = String(v);
    if (mode === 'amiga') { engA.sizeBrush = true; engA.brush = null; engA.brushIdx = -1; $('brushSel').value = 'size'; }
  };
  $('lineStep').oninput = () => {
    engA.lineStep = parseInt($('lineStep').value, 10);
    engC.lineStep = parseInt($('lineStep').value, 10);
    $('stepOut').textContent = $('lineStep').value;
  };
  $('fillSel').onchange = () => { engA.fillType = $('fillSel').value; };
  $('modeSel').onchange = () => { engA.drawMode = $('modeSel').value; };
  $('symmSel').onchange = () => { engA.symmetry = $('symmSel').value; };
  $('chkAspectAmiga').onchange = () => { engA.aspect = $('chkAspectAmiga').checked; render(); };
  $('chkAspect').onchange = () => render();
  $('chkRound').onchange = () => { engC.roundBrush = $('chkRound').checked; };
  $('chkCell').onchange = () => { engC.cellGrid = $('chkCell').checked; render(); };
  $('chkClash').onchange = () => { engC.colorClashView = $('chkClash').checked; render(); };
  $('chkDitherTr').onchange = () => { engC.ditherTransparency = $('chkDitherTr').checked; render(); };
  $('chkGrid').onchange = render;
  $('chkOnion').onchange = () => { $('btnOnion').classList.toggle('active', $('chkOnion').checked); render(); };
  $('chkTile').onchange = () => { tileMode = $('chkTile').checked; toast(tileMode ? 'Tiled drawing ON' : 'Tiled drawing OFF'); };
  $('onionPrev').oninput = () => { onionPrev = +$('onionPrev').value; render(); };
  $('onionNext').oninput = () => { onionNext = +$('onionNext').value; render(); };
  $('onionStyle').onchange = () => { onionStyle = $('onionStyle').value; render(); };

  /* layers */
  $('btnAddLayer').onclick = () => { layers.push(newLayer()); activeLayer = layers.length - 1; refreshLayers(); toast('Layer added'); };
  $('btnDelLayer').onclick = () => { if (layers.length > 1) { layers.splice(activeLayer, 1); activeLayer = Math.min(activeLayer, layers.length - 1); refreshLayers(); render(); } };
  $('btnClearBrush').onclick = () => { if (mode === 'c64') engC.clearBrush(); toast('Brush cleared'); };

  /* frames */
  $('btnPrev').onclick = () => setFrameIndex(frameIndex() - 1);
  $('btnNext').onclick = () => setFrameIndex(frameIndex() + 1);
  $('btnAddFrame').onclick = duplicateFrame;
  $('btnDelFrame').onclick = deleteFrame;
  $('btnUndo').onclick = doUndo;
  $('btnRedo').onclick = doRedo;
  $('btnFit').onclick = () => fitCanvas();
  $('btnOnion').onclick = () => { $('chkOnion').checked = !$('chkOnion').checked; $('chkOnion').onchange(); };
  $('btnPreview').onclick = openPreview;
  $('btnRepair').onclick = () => { C.repairClash(engC.current, CD[engC.palette]); C.computeClash(engC.current); render(); toast('Colour clashes repaired'); };
  $('previewClose').onclick = closePreview;
  $('previewPlayPause').onclick = () => { previewPlaying = !previewPlaying; $('previewPlayPause').textContent = previewPlaying ? 'Pause' : 'Play'; if (previewPlaying) playPreview(); else clearInterval(previewTimer); };
  $('previewDelay').oninput = () => { $('gifDelay').value = $('previewDelay').value; if (previewPlaying) playPreview(); };
  $('previewDownload').onclick = exportGIF;

  /* file & server */
  $('btnLoad').onclick = () => $('fileInput').click();
  $('fileInput').onchange = e => { importFile(e.target.files[0]); e.target.value = ''; };
  $('btnNew').onclick = clearCurrent;
  $('btnSave').onclick = () => { exportNative(); exportPNG(); };
  $('btnSaveNative').onclick = exportNative;
  $('btnSavePNG').onclick = exportPNG;
  $('btnSaveGIF').onclick = exportGIF;
  $('btnSheet').onclick = () => {
    if (window.EPExtras) { window.EPExtras.exportSpriteSheet({ padding: 0, name: 'elektrikpixels' }); toast('Sprite sheet PNG + JSON exported'); }
  };
  $('btnAddTag').onclick = () => {
    if (!window.EPExtras) return;
    const name = $('tagName').value.trim() || ('tag' + (window.EPExtras.frameTags.list().length + 1));
    window.EPExtras.frameTags.add(name, frameIndex(), frameIndex());
    $('tagName').value = ''; refreshTags(); toast('Frame tag "' + name + '" added');
  };
  $('btnDelTag').onclick = () => {
    const sel = $('tagList').value;
    if (sel !== '' && window.EPExtras) { window.EPExtras.frameTags.remove(Number(sel)); refreshTags(); }
  };
  for (const [id, name] of [['btnFilterInvert','invert'],['btnFilterDespeckle','despeckle'],
      ['btnFilterBlur','blur'],['btnFilterShiftH','shiftH'],['btnFilterShiftV','shiftV']]) {
    $(id).onclick = () => applyExtraFilter(name);
  }
  $('btnImportSheet').onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/*';
    inp.onchange = async () => {
      if (!inp.files[0] || !window.EPExtras) return;
      const cols = parseInt(prompt('Columns in sprite sheet:', '4') || '4', 10);
      const rows = parseInt(prompt('Rows in sprite sheet:', '4') || '4', 10);
      const frames = await window.EPExtras.importSpriteSheet(inp.files[0], cols, rows, W, H);
      installImportedFrames(frames);
    };
    inp.click();
  };
  $('btnServerSave').onclick = () => serverSave(false);
  $('btnServerLoad').onclick = serverLoad;
  $('btnShare').onclick = createShareLink;
  $('btnLive').onclick = () => window.EPCollab && window.EPCollab.toggle();
  $('btnDeleteSave').onclick = () => {
    const id = $('saveList').value;
    if (!id) { toast('Select one of your saves first'); return; }
    deleteShared(id);
  };
  $('saveList').onchange = async e => {
    const id = e.target.value; if (!id) return;
    await loadShared(id);
    const u = new URL(location.href); u.searchParams.set('id', id);
    history.replaceState(null, '', u.pathname + u.search);
    e.target.value = '';
  };

  const invPal = $('btnInvertPalette');
  if (invPal) invPal.onclick = () => {
    if (mode !== 'amiga') { toast('Palette inversion is available in Amiga mode'); return; }
    const n = 1 << engA.nPlanes;
    for (let i = 0; i < n; i++) engA.pal[i] = [255 - engA.pal[i][0], 255 - engA.pal[i][1], 255 - engA.pal[i][2]];
    refreshPalette(); render(); toast('Palette inverted');
  };
  const t1 = $('btnTimelineToggle'), t2 = $('btnTimelineBtn');
  if (t1) t1.onclick = () => { closeMenus(); toggleTimeline(); };
  if (t2) t2.onclick = toggleTimeline;
  const menus = Array.from(document.querySelectorAll('#menubar .menu'));
  const closeMenus = () => menus.forEach(m => m.classList.remove('open'));
  const openMenu = m => { closeMenus(); m.classList.add('open'); };
  menus.forEach(m => {
    const trig = m.querySelector('.menu-trigger');
    trig.onclick = e => { e.stopPropagation(); openMenu(m); };
    trig.onpointerenter = () => { if (menus.some(x => x.classList.contains('open'))) openMenu(m); };
  });
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#menubar .menu')) closeMenus();
  });
  document.querySelector('#menubar').addEventListener('click', e => {
    if (e.target.closest('.menu-pop .menuitem')) closeMenus();
  }, true);
  document.querySelectorAll('[data-click]').forEach(el => {
    el.onclick = () => { const t = $(el.dataset.click); if (t) t.click(); };
  });
  document.querySelectorAll('[data-check]').forEach(el => {
    el.onclick = () => { const t = $(el.dataset.check); if (t) { t.checked = !t.checked; t.dispatchEvent(new Event('change')); } };
  });

  /* wheel over page dots */
  $('pageDots').addEventListener('wheel', e => {
    e.preventDefault();
    setFrameIndex(frameIndex() + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });

  /* drag & drop */
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();
    if (e.dataTransfer.files[0]) importFile(e.dataTransfer.files[0]);
  });
}
function fitCanvas() {
  const vp = $('viewport');
  const vw = vp.clientWidth - 60, vh = vp.clientHeight - 60;
  if (vw < 100 || vh < 100) return;
  zoom = Math.max(0.5, Math.min(12, Math.min(vw / (cw() * aspectX()), vh / ch())));
  camX = Math.round((vp.clientWidth - dispW()) / 2);
  camY = Math.round((vp.clientHeight - dispH()) / 2);
  fitMode = true; render();
}
function refreshToolsUI() { refreshUI(); }
function refreshTags() {
  const sel = $('tagList');
  if (!sel || !window.EPExtras) return;
  const list = window.EPExtras.frameTags.list();
  sel.innerHTML = '';
  for (const t of list) sel.add(new Option(`${t.name} (${t.from}–${t.to})`, String(list.indexOf(t))));
}
function applyExtraFilter(name) {
  if (!window.EPExtras) return;
  const pal = paletteRGB();
  beginEdit();
  if (mode === 'amiga') {
    const out = window.EPExtras.applyFilter(name, engA.current.pix, W, H, pal);
    engA.current.pix.set(out.subarray(0, engA.current.pix.length));
  } else {
    const idx = new Uint8Array(SIZE);
    for (let i = 0; i < SIZE; i++) idx[i] = C.pixelColor(engC.current, i % W, (i / W) | 0);
    const out = window.EPExtras.applyFilter(name, idx, W, H, pal);
    const pg = engC.current;
    for (let i = 0; i < SIZE; i++) {
      const col = out[i] & 15;
      pg.c[i] = col | ((pg.bg & 15) << 4); pg.d[i] = 0;
    }
  }
  commitEdit(); render(); toast('Filter: ' + name);
}
function installImportedFrames(frames) {
  if (!frames || !frames.length) { toast('No frames imported'); return; }
  if (mode === 'amiga') {
    engA.begin();
    engA.frames = frames.map(f => ({ w: W, h: H, pix: new Uint8Array(f.subarray(0, SIZE)) }));
    engA.frame = 0; engA.commit();
  } else {
    engC.page = 0;
    frames.slice(0, C.PAGES).forEach((f, p) => {
      const pg = C.newPage();
      for (let i = 0; i < SIZE; i++) { const col = f[i] & 15; pg.c[i] = col | ((pg.bg & 15) << 4); }
      C.computeClash(pg); engC.pages[p] = pg;
    });
  }
  if (window.EPCollab) window.EPCollab.modeChanged();
  refreshUI(); toast('Imported ' + Math.min(frames.length, frameCount()) + ' frames from sheet');
}

/* ---------- keyboard ---------- */
window.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea')) return;
  const K = e.key.toLowerCase(), k = e.key;
  if ((e.ctrlKey || e.metaKey) && K === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
  if ((e.ctrlKey || e.metaKey) && K === 'y') { e.preventDefault(); doRedo(); return; }
  if ((e.ctrlKey || e.metaKey) && K === 's') { e.preventDefault(); serverSave(false); return; }
  if ((e.ctrlKey || e.metaKey) && K === 'o') { e.preventDefault(); $('fileInput').click(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && K === 'p') { e.preventDefault(); exportPNG(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && K === 'g') { e.preventDefault(); exportGIF(); return; }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && K === 's') { e.preventDefault(); $('btnSave').click(); return; }
  shiftDown = e.shiftKey; altDown = e.altKey; ctrlDown = e.ctrlKey || e.metaKey; syncModifiers();
  if (e.code === 'Space') { spaceDown = true; e.preventDefault(); }
  if (e.key === 'Escape') { document.querySelectorAll('#menubar .menu.open').forEach(m => m.classList.remove('open')); cancelCurve(); cancelPolygon(); closePreview(); return; }
  if (e.key === 'Enter' && polyPts.length >= 3 && mode === 'amiga') {
    e.preventDefault(); finishPoly(); return;
  }
  if (k === 'ArrowRight' || k === 'PageUp') { e.preventDefault(); setFrameIndex(frameIndex() + 1); return; }
  if (k === 'ArrowLeft' || k === 'PageDown') { e.preventDefault(); setFrameIndex(frameIndex() - 1); return; }
  if (e.shiftKey && K === 't') { $('chkTile').checked = !$('chkTile').checked; $('chkTile').onchange(); return; }
  if (k === 'Tab') { e.preventDefault(); toggleTimeline(); return; }
  if (k === 'F3') { e.preventDefault(); $('chkOnion').checked = !$('chkOnion').checked; $('chkOnion').onchange(); return; }
  if (k === 'F7') { e.preventDefault(); openPreview(); return; }
  if (K === 'x' && !e.ctrlKey && !e.metaKey) {
    const f = fgColor(), bk = bkColor(); setFG(bk); setBK(f); toast('Swapped FG/BK'); return;
  }
  if (k === 'Home') { e.preventDefault(); setFrameIndex(0); return; }
  if (k === 'End') { e.preventDefault(); setFrameIndex(frameCount() - 1); return; }
  if (k === 'Enter' && !polyPts.length) { e.preventDefault(); openPreview(); return; }
  if (k === '+' || k === '=' || k === '-') {
    eng().brushSize = Math.max(1, Math.min(mode === 'amiga' ? 16 : 128, eng().brushSize + (k === '-' ? -1 : 1)));
    $('brushSize').value = eng().brushSize; $('sizeOut').textContent = eng().brushSize;
    if (mode === 'amiga') { engA.sizeBrush = true; engA.brush = null; engA.brushIdx = -1; $('brushSel').value = 'size'; }
    return;
  }
  if (k === '[') { setFG((fgColor() + palLen() - 1) % palLen()); return; }
  if (k === ']') { setFG((fgColor() + 1) % palLen()); return; }
  if (K === 'k' && !e.ctrlKey && !e.metaKey) { clearCurrent(); return; }
  if (K === 'g' && !e.ctrlKey && !e.metaKey) { $('chkGrid').checked = !$('chkGrid').checked; render(); return; }
  const toolKeys = mode === 'amiga'
    ? { s:'dot', d:'draw', v:'line', q:'curve', f:'fill', r:'rectangle', c:'circle', e:'ellipse', w:'polygon', b:'grab brush', t:'text',
        n:'dot', y:'curve', u:'rectangle', o:'ellipse' }
    : { p:'pixel', l:'line', r:'rectangle', e:'circle', f:'fill', g:'grab',
        s:'pixel', u:'rectangle', o:'circle', b:'grab', d:'pixel', v:'line', c:'circle' };
  if (toolKeys[K]) { setTool(toolKeys[K]); return; }
  if (K === 'i') { /* eyedropper */ setTool(activeTool); if (lastCursor && mode === 'amiga') setFG(engA.current.pix[lastCursor.y * W + lastCursor.x]); return; }
  if (K === 'm' || K === 'h' || K === 'z') { toast('Use Space-drag to pan and wheel to zoom'); return; }
  if (/^[0-9]$/.test(k) && Number(k) < palLen()) setFG(Number(k));
});
window.addEventListener('keyup', e => {
  shiftDown = e.shiftKey; altDown = e.altKey; ctrlDown = e.ctrlKey || e.metaKey; syncModifiers();
  if (e.code === 'Space') spaceDown = false;
});
window.addEventListener('blur', () => { shiftDown = altDown = ctrlDown = spaceDown = false; syncModifiers(); });
window.addEventListener('resize', () => { if (fitMode) fitCanvas(); else render(); });

/* ---------- init ---------- */
function applyImport() {
  try {
    const raw = localStorage.getItem('elektrikpixels_import');
    if (!raw) return;
    const p = JSON.parse(raw);
    localStorage.removeItem('elektrikpixels_import');
    if (p.mode === 'c64') {
      switchMode('c64', true);
      const pg = C.newPage(); pg.c.set(p.c); pg.d.set(p.d); pg.bg = p.bg || 0;
      C.computeClash(pg); engC.loadPage(pg);
      if (typeof p.palette === 'number') engC.palette = p.palette;
    } else {
      switchMode('amiga', true);
      engA.begin(); engA.frames = [{ w: p.w || W, h: p.h || H, pix: new Uint8Array(p.pix) }];
      engA.frame = 0; engA.commit();
      if (typeof p.paletteIdx === 'number' && AD.PALETTES[p.paletteIdx] && !p.pal) {
        engA.paletteIdx = p.paletteIdx; engA.setPalette(AD.PALETTES[p.paletteIdx].rgb, AD.PALETTES[p.paletteIdx].plane);
      } else if (Array.isArray(p.pal)) {
        const n = p.nPlanes || engA.nPlanes;
        engA.setPalette(p.pal, n);
        const match = AD.PALETTES.findIndex(q => q.name === p.paletteName);
        engA.paletteIdx = match >= 0 ? match : 0;
      }
      if (typeof p.camg === 'number') {
        engA.camg = p.camg;
        const sm = AD.SCREEN_MODES.find(s => s.name === p.screenMode || s.camg === p.camg);
        if (sm && $('screenSel')) $('screenSel').value = sm.name;
      }
    }
    syncCanvasSize(); resetLayers(); fitCanvas();
    refreshUI(); toast('Imported from Converter — Ctrl+Z to undo');
  } catch (e) { toast('Import failed: ' + e.message); }
}
function init() {
  initUI();
  resetLayers();
  if (window.EPCollab) window.EPCollab.init({
    active: () => true,
    snapshot: collabSnapshot,
    applyBuffer: collabApplyBuffer,
    applyOps: collabApplyOps,
    applyClear: collabApplyClear,
    render, toast, setStatus: setLiveStatus, onPalette: onLivePalette
  });
  const hostApi = {
      getMode: () => mode,
      getEngine: eng,
      getPalette: paletteRGB,
      renderRGBA: renderRGBAForFrame,
      getCanvas: () => canvas,
      getZoom: () => zoom,
      setZoom: z => { zoom = z; fitMode = false; render(); },
      getAspect: aspectX,
      begin: beginEdit,
      abort: () => { if (mode === 'amiga') engA.before = null; else engC.beforeSnapshot = null; },
      commit: () => { commitEdit(); render(); refreshUI(); if (window.EPCollab) window.EPCollab.modeChanged(); },
      getFG: fgColor, getBK: bkColor, setFG, setBK,
      getPix: () => mode === 'amiga' ? engA.current.pix : engC.current.c,
      getFrameCount: frameCount,
      getFrameIndex: frameIndex,
      setFrameIndex,
      addFrame: duplicateFrame,
      delFrame: deleteFrame,
      undo: doUndo, redo: doRedo,
      toast, render, W, H
  };
  if (window.EPExtras) {
    window.EPExtras.init(hostApi);
    refreshTags();
  }
  refreshSaveList();
  refreshUI();
  fitCanvas();
  const params = new URLSearchParams(location.search);
  if (params.get('import') === '1') applyImport();
  const id = params.get('id');
  if (id && /^[0-9a-f]{8}$/i.test(id)) loadShared(id.toLowerCase());
  else if (params.get('mode') === 'c64') switchMode('c64', true);
}
init();
})();
