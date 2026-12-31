/* ElektrikPixels — LibreSprite-inspired power features (additive module).
 * Exposes window.EPExtras; never touches app.js or lib/*.js.
 * Call EPExtras.init(api) with { getMode, getEngine, getPalette, renderRGBA,
 * toast, render, W, H } once the editor is ready.
 */
(function () {
'use strict';

let api = null;

/* ---------- small helpers ---------- */
function host() {
  return api || {
    getMode: () => 'amiga', getEngine: () => null, getPalette: () => [],
    renderRGBA: () => null, toast: () => {}, render: () => {}, W: 320, H: 200
  };
}
function mode() {
  const m = host().getMode();
  return m === 'c64' ? 'c64' : 'amiga';
}
function size() {
  const a = host();
  return { W: Math.max(1, a.W || 320), H: Math.max(1, a.H || 200) };
}
function palette() {
  const p = host().getPalette();
  return Array.isArray(p) && p.length ? p : [[0, 0, 0]];
}
function engine() {
  try { return host().getEngine() || null; } catch (e) { return null; }
}
function notify(msg) {
  try { host().toast(msg); } catch (e) {}
}
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function frameCount() {
  const a = host(), e = engine();
  if (e) {
    if (Array.isArray(e.frames) && e.frames.length) return e.frames.length;
    if (Array.isArray(e.pages) && e.pages.length) return e.pages.length;
  }
  return mode() === 'c64' ? 16 : 1;
}
function durationCs() {
  const e = engine();
  if (e && typeof e.delayCs === 'number') return e.delayCs;
  /* app.js reads gifDelay from the DOM; keep metadata self-contained */
  try {
    const el = document.getElementById('gifDelay');
    if (el) return Math.max(2, Math.min(255, parseInt(el.value, 10) || 10));
  } catch (err) {}
  return 10;
}
function nearestColor(pal, r, g, b, alpha) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const c = pal[i];
    if (alpha !== undefined && c && c.length > 3 && c[3] < 128) continue;
    const dr = r - (c[0] || 0), dg = g - (c[1] || 0), db = b - (c[2] || 0);
    const d = dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function rgbOf(pal, idx) {
  const c = pal[idx] || [0, 0, 0];
  return [c[0] || 0, c[1] || 0, c[2] || 0];
}
function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
}

/* ---------- frame tags (in-memory + localStorage per mode) ---------- */
const tagsStore = { amiga: [], c64: [] };
function tagsKey(m) { return 'elektrikpixels_tags_' + (m === 'c64' ? 'c64' : 'amiga'); }
function loadTags(m) {
  const k = tagsKey(m);
  try {
    const raw = localStorage.getItem(k);
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) {
      tagsStore[m] = arr
        .filter(t => t && typeof t.name === 'string')
        .map(t => ({ name: t.name, from: Math.max(0, t.from | 0), to: Math.max(0, t.to | 0) }));
      return;
    }
  } catch (e) {}
  tagsStore[m] = [];
}
function saveTags(m) {
  try { localStorage.setItem(tagsKey(m), JSON.stringify(tagsStore[m])); } catch (e) {}
}
function currentTags() {
  const m = mode();
  if (!tagsStore[m]) loadTags(m);
  return tagsStore[m];
}
const frameTags = {
  add(name, from, to) {
    const list = currentTags();
    const n = frameCount();
    let a = Math.max(0, Math.min(n - 1, parseInt(from, 10) || 0));
    let b = Math.max(0, Math.min(n - 1, parseInt(to === undefined || to === null ? from : to, 10) || 0));
    if (a > b) { const t = a; a = b; b = t; }
    const tag = { name: String(name || 'Tag ' + (list.length + 1)), from: a, to: b };
    list.push(tag);
    saveTags(mode());
    return tag;
  },
  remove(i) {
    const list = currentTags();
    const idx = i | 0;
    if (idx < 0 || idx >= list.length) return false;
    list.splice(idx, 1);
    saveTags(mode());
    return true;
  },
  list() {
    return currentTags().map(t => ({ name: t.name, from: t.from, to: t.to }));
  },
  tagsAt(frame) {
    const f = frame | 0;
    return currentTags().filter(t => f >= t.from && f <= t.to).map(t => ({ name: t.name, from: t.from, to: t.to }));
  },
  tagAt(frame) {
    const hits = this.tagsAt(frame);
    return hits.length ? hits[0] : null;
  },
  exportTags() {
    return this.list();
  },
  reload() { loadTags(mode()); return this.list(); }
};

/* ---------- sprite sheet export ---------- */
async function exportSpriteSheet(options) {
  const opt = options || {};
  const a = host();
  const { W, H } = size();
  const pad = Math.max(0, opt.padding | 0);
  const n = frameCount();
  if (n < 1) { notify('Nothing to export'); return null; }
  const cols = Math.max(1, opt.cols | 0 || Math.ceil(Math.sqrt(n)));
  const rows = Math.max(1, opt.rows | 0 || Math.ceil(n / cols));
  const sheetW = cols * W + (cols + 1) * pad;
  const sheetH = rows * H + (rows + 1) * pad;
  const cv = makeCanvas(sheetW, sheetH);
  const ctx = cv.getContext('2d');
  const frames = [];
  const delay = durationCs();
  const base = opt.name || 'elektrikpixels';

  for (let i = 0; i < n; i++) {
    const col = i % cols, row = Math.floor(i / cols);
    const x = pad + col * (W + pad), y = pad + row * (H + pad);
    const rgba = a.renderRGBA(i);
    if (rgba) {
      const fc = makeCanvas(W, H);
      fc.getContext('2d').putImageData(new ImageData(rgba, W, H), 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(fc, x, y);
    }
    frames.push({ index: i, x, y, w: W, h: H, duration: delay });
  }

  const meta = {
    frames, cols, rows, mode: mode(),
    frameWidth: W, frameHeight: H, padding: pad,
    tags: frameTags.exportTags()
  };

  const pngBlob = await new Promise((res, rej) =>
    cv.toBlob(b => b ? res(b) : rej(new Error('PNG encode failed')), 'image/png'));
  const jsonBlob = new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' });
  const pngName = base + '-sheet.png', jsonName = base + '-sheet.json';
  downloadBlob(pngBlob, pngName);
  downloadBlob(jsonBlob, jsonName);
  notify('Saved sprite sheet (' + n + ' frames, ' + cols + '×' + rows + ')');
  return { blob: pngBlob, meta, pngName, jsonName, jsonBlob };
}

/* ---------- pixel-perfect stroke cleanup ---------- */
function pointKey(x, y) { return x + ',' + y; }
function parsePoint(p) {
  if (Array.isArray(p)) return [p[0] | 0, p[1] | 0];
  return [p.x | 0, p.y | 0];
}
/* LibreSprite/Aseprite-style pixel-perfect: drop L-corner pixels whose
 * horizontal and vertical neighbours exist but the joining diagonal does not.
 * Repeat until no more pixels can be removed. Endpoints are always kept. */
function pixelPerfect(points) {
  if (!Array.isArray(points) || points.length < 3) return (points || []).slice();
  let list = [];
  const seen = new Set();
  for (const p of points) {
    const [x, y] = parsePoint(p);
    const k = pointKey(x, y);
    if (!seen.has(k)) { seen.add(k); list.push([x, y]); }
  }
  if (list.length < 3) return list;

  let changed = true;
  while (changed) {
    changed = false;
    const set = new Set(list.map(p => pointKey(p[0], p[1])));
    const next = [];
    for (let i = 0; i < list.length; i++) {
      const [x, y] = list[i];
      let drop = false;
      if (i > 0 && i < list.length - 1) {
        const left = set.has(pointKey(x - 1, y)), right = set.has(pointKey(x + 1, y));
        const up = set.has(pointKey(x, y - 1)), down = set.has(pointKey(x, y + 1));
        if (left && up && !set.has(pointKey(x - 1, y - 1))) drop = true;
        else if (right && up && !set.has(pointKey(x + 1, y - 1))) drop = true;
        else if (left && down && !set.has(pointKey(x - 1, y + 1))) drop = true;
        else if (right && down && !set.has(pointKey(x + 1, y + 1))) drop = true;
      }
      if (drop) changed = true;
      else next.push([x, y]);
    }
    list = next;
  }
  return list;
}

/* ---------- sprite sheet import ---------- */
function loadImage(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image decode failed')); };
    img.src = url;
  });
}
async function importSpriteSheet(file, cols, rows, fw, fh) {
  if (!file) return [];
  const d = size();
  const c = Math.max(1, cols | 0 || 1);
  const r = Math.max(1, rows | 0 || 1);
  const w = Math.max(1, fw | 0 || d.W);
  const h = Math.max(1, fh | 0 || d.H);
  const pal = palette();
  const img = await loadImage(file);
  const cv = makeCanvas(c * w, r * h);
  const ctx = cv.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0, c * w, r * h);
  const data = ctx.getImageData(0, 0, c * w, r * h).data;
  const out = [];
  for (let row = 0; row < r; row++) {
    for (let col = 0; col < c; col++) {
      const buf = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const si = ((row * h + y) * (c * w) + (col * w + x)) * 4;
          buf[y * w + x] = nearestColor(pal, data[si], data[si + 1], data[si + 2], data[si + 3]);
        }
      }
      out.push(buf);
    }
  }
  return out;
}

/* ---------- pixel-art filters ---------- */
function applyFilter(name, pix, w, h, pal) {
  const p = (pal && pal.length) ? pal : palette();
  const n = Math.max(1, p.length);
  const len = w * h;
  const src = (ArrayBuffer.isView(pix) || Array.isArray(pix)) ? pix : new Uint8Array(len);
  const out = new Uint8Array(len);

  function at(x, y) {
    const xx = ((x % w) + w) % w, yy = ((y % h) + h) % h;
    return src[yy * w + xx] % n;
  }

  if (name === 'invert') {
    for (let i = 0; i < len; i++) out[i] = (n - 1 - (src[i] % n) + n) % n;
    return out;
  }
  if (name === 'shiftH') {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[y * w + ((x + 1) % w)] = src[y * w + x] % n;
    return out;
  }
  if (name === 'shiftV') {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) out[((y + 1) % h) * w + x] = src[y * w + x] % n;
    return out;
  }
  if (name === 'despeckle' || name === 'blur') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const rs = [], gs = [], bs = [];
        let sr = 0, sg = 0, sb = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const rgb = rgbOf(p, at(x + dx, y + dy));
            sr += rgb[0]; sg += rgb[1]; sb += rgb[2];
            if (name === 'despeckle') { rs.push(rgb[0]); gs.push(rgb[1]); bs.push(rgb[2]); }
          }
        }
        const r = name === 'despeckle' ? rs.sort((a, b) => a - b)[4] : Math.round(sr / 9);
        const g = name === 'despeckle' ? gs.sort((a, b) => a - b)[4] : Math.round(sg / 9);
        const b = name === 'despeckle' ? bs.sort((a, b) => a - b)[4] : Math.round(sb / 9);
        out[y * w + x] = nearestColor(p, r, g, b);
      }
    }
    return out;
  }
  throw new Error('Unknown filter: ' + name);
}

/* ---------- public module ---------- */
function init(newApi) {
  api = newApi || api;
  loadTags('amiga'); loadTags('c64');
  return window.EPExtras;
}
window.EPExtras = {
  init,
  exportSpriteSheet,
  pixelPerfect,
  frameTags,
  importSpriteSheet,
  applyFilter,
  exportTags: () => frameTags.exportTags()
};
})();
