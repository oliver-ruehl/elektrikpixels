/* ElektrikPixels — unified Amiga / C64 image converter
 * Shared preprocessing (fit, brightness, contrast, saturation, blur, threshold,
 * normalize, invert, mirror H/V), colour-space quantization (RGB / YUV / OKLab /
 * Rainbow), Bayer ordered dithering, and machine-specific output:
 *   Amiga: LAEngine.quantizeImage / saveIFF / rgbaToPNGBlob (.iff, PNG)
 *   C64:   MPEngine.loadPNGToPage style 8x8 clash-aware page (.kla, PNG)
 * "Open in Editor" hands off via localStorage['elektrikpixels_import'].
 */
(function () {
'use strict';

const AD = window.LA_DATA, AE = window.LAEngine;
const ME = window.MPEngine;
const CW = ME.W, CH = ME.H, CN = CW * CH;
const $ = id => document.getElementById(id);

const BAYER = {
  none:     [[0]],
  bayer2x2: [[0,2],[3,1]],
  bayer4x4: [[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]],
  bayer8x8: [
    [0,32,8,40,2,34,10,42],[48,16,56,24,50,18,58,26],
    [12,44,4,36,14,46,6,38],[60,28,52,20,62,30,54,22],
    [3,35,11,43,1,33,9,41],[51,19,59,27,49,17,57,25],
    [15,47,7,39,13,45,5,37],[63,31,55,23,61,29,53,21]
  ]
};

let sourceImage = null, srcName = '';
let amigaOut = null;   /* { w, h, pix, pal, nPlanes, camg, paletteIdx } */
let c64Out = null;     /* { pg, palIdx } */
let mode = 'amiga';
let enabled = new Array(16).fill(true);  /* C64 per-colour enable toggles */

function setStatus(s) { $('outInfo').textContent = s; }
function baseName() { return (srcName.replace(/\.[^.]+$/, '') || 'image'); }

/* ---- Colour-space distance (shared) ---- */
function toSpace(c, space) {
  if (space === 'rgb') return c;
  const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
  switch (space) {
    case 'yuv': return [0.299*r + 0.587*g + 0.114*b,
                        -0.14713*r - 0.28886*g + 0.436*b,
                         0.615*r - 0.51499*g - 0.10001*b];
    case 'oklab': {
      const f = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      const lr = f(r), lg = f(g), lb = f(b);
      const l = Math.cbrt(0.4122214708*lr + 0.5363325363*lg + 0.0514459929*lb);
      const m = Math.cbrt(0.2119034982*lr + 0.6806995451*lg + 0.1073969566*lb);
      const s = Math.cbrt(0.0883024619*lr + 0.2817188376*lg + 0.6299787005*lb);
      return [0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
              1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
              0.0259040371*l + 0.7827717662*m - 0.8086757660*s];
    }
    case 'rainbow': {
      const max = Math.max(r,g,b), min = Math.min(r,g,b), d = max - min;
      let h = 0;
      if (d) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h = (h + 6) % 6;
      }
      return [2*r, h/6, max - min];
    }
    default: return [r, g, b];
  }
}
function dist2(a, b, space) {
  if (space === 'rainbow') {
    let dh = Math.abs(a[1] - b[1]); if (dh > 0.5) dh = 1 - dh;
    return (a[0]-b[0])**2 + (dh * 2.5)**2 + (a[2]-b[2])**2;
  }
  if (space === 'yuv') {
    return (a[0]-b[0])**2 + 0.6*(a[1]-b[1])**2 + 0.6*(a[2]-b[2])**2;
  }
  return (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
}
function buildLUT(pal, space) { return pal.map(c => toSpace(c, space)); }
function nearest(c, lut, allowed, space) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < lut.length; i++) {
    if (allowed && !allowed[i]) continue;
    const d = dist2(c, lut[i], space);
    if (d < bd) { bd = d; best = i; }
  }
  return best < 0 ? (allowed ? allowed.indexOf(true) : 0) : best;
}
function ditherOffset(x, y, matrix, strength) {
  if (!matrix) return 0;
  const mh = matrix.length, mw = matrix[0].length;
  return strength * (matrix[y % mh][x % mw] / (mh * mw) - 0.5);
}

/* ---- Shared preprocessing ---- */
function preprocess(w, h, smooth, fitOverride) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.fillStyle = '#000'; cx.fillRect(0, 0, w, h);
  cx.imageSmoothingEnabled = smooth;
  const fit = fitOverride || $('fit').value;
  if (fit === 'stretch' || fit === 'source') {
    cx.drawImage(sourceImage, 0, 0, w, h);
  } else {
    const sx = w / sourceImage.width, sy = h / sourceImage.height;
    const s = fit === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy);
    const dw = sourceImage.width * s, dh = sourceImage.height * s;
    cx.drawImage(sourceImage, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  const br = +$('bright').value, co = +$('contrast').value;
  const sa = +$('sat').value, bl = +$('blur').value;
  let filter = '';
  if (br) filter += `brightness(${1 + br / 100}) `;
  if (co) filter += `contrast(${1 + co / 100}) `;
  if (sa) filter += `saturate(${1 + sa / 100}) `;
  if (bl) filter += `blur(${bl}px) `;
  if (filter) {
    const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h;
    tmp.getContext('2d').drawImage(cv, 0, 0);
    cx.clearRect(0, 0, w, h);
    cx.filter = filter; cx.drawImage(tmp, 0, 0); cx.filter = 'none';
  }
  const img = cx.getImageData(0, 0, w, h);
  const d = img.data;
  const flipH = $('chkFlipH').checked, flipV = $('chkFlipV').checked;
  if (flipH || flipV) {
    const out = new Uint8ClampedArray(d);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = flipH ? w - 1 - x : x;
      const sy = flipV ? h - 1 - y : y;
      const o = (y * w + x) * 4, i = (sy * w + sx) * 4;
      out[o] = d[i]; out[o+1] = d[i+1]; out[o+2] = d[i+2]; out[o+3] = 255;
    }
    d.set(out);
  }
  const norm = $('chkNorm').checked, inv = $('chkInvert').checked, th = +$('thresh').value;
  let minV = 255, maxV = 0;
  if (norm) {
    for (let i = 0; i < d.length; i += 4) {
      const v = 0.299*d[i] + 0.587*d[i+1] + 0.114*d[i+2];
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  const span = Math.max(1, maxV - minV);
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i+1], b = d[i+2];
    if (inv) { r = 255 - r; g = 255 - g; b = 255 - b; }
    if (norm) {
      r = (r - minV) * 255 / span;
      g = (g - minV) * 255 / span;
      b = (b - minV) * 255 / span;
    }
    if (th > 0) {
      const v = 0.299*r + 0.587*g + 0.114*b >= th ? 255 : 0;
      r = g = b = v;
    }
    d[i] = r; d[i+1] = g; d[i+2] = b; d[i+3] = 255;
  }
  return { cv, data: d };
}

/* ---- Amiga palette ---- */
function parseCustomPalette(str) {
  const out = [];
  for (const tok of str.trim().split(/[\s,;]+/)) {
    const h = tok.replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(h))
      out.push([parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)]);
  }
  return out.length >= 2 ? out.slice(0, 256) : AD.AMIGA32.slice();
}
function amigaPalette() {
  const sel = $('palette').value;
  if (sel === 'custom') return { pal: parseCustomPalette($('customPal').value), idx: 'custom' };
  const p = AD.PALETTES.find(x => x.name === sel) || AD.PALETTES[0];
  return { pal: p.rgb.slice(), idx: sel };
}

/* ---- Amiga target size (screen modes + arbitrary WxH) ---- */
function parseWxH(str) {
  const m = String(str || '').trim().match(/^(\d{1,4})\s*[xX×]\s*(\d{1,4})$/);
  if (!m) return null;
  const w = +m[1], h = +m[2];
  return (w >= 1 && w <= 4096 && h >= 1 && h <= 4096) ? { w, h } : null;
}
function amigaTarget() {
  const fit = $('fit').value;
  const screen = AD.SCREEN_MODES.find(m => m.name === $('screenMode').value) || AD.SCREEN_MODES[0];
  const sm = AD.SCREEN_MODES.find(m => m.name === fit);
  if (sm) return { w: sm.w, h: sm.h, camg: sm.camg, screenMode: sm.name, name: sm.name, fitMode: 'stretch' };
  if (fit === 'source') {
    const w = sourceImage.naturalWidth || sourceImage.width;
    const h = sourceImage.naturalHeight || sourceImage.height;
    return { w, h, camg: screen.camg, screenMode: screen.name, name: 'Source size', fitMode: 'stretch' };
  }
  const custom = fit === 'custom' ? parseWxH($('customSize').value) : parseWxH(fit);
  if (custom) {
    const screenMode = $('screenMode').value === 'custom' ? 'Custom WxH' : screen.name;
    return { w: custom.w, h: custom.h, camg: screen.camg, screenMode,
             name: `${custom.w}×${custom.h} (custom)`, fitMode: 'stretch' };
  }
  if ($('screenMode').value === 'custom') {
    const c = parseWxH($('customSize').value) || { w: 320, h: 200 };
    return { w: c.w, h: c.h, camg: AD.SCREEN_MODES[0].camg, screenMode: 'Custom WxH',
             name: `${c.w}×${c.h} (custom)`, fitMode: fit };
  }
  return { w: screen.w, h: screen.h, camg: screen.camg, screenMode: screen.name, name: screen.name, fitMode: fit };
}
function syncCustomSize() {
  const fit = $('fit').value;
  const wantSize = fit === 'custom' || !!parseWxH(fit) || $('screenMode').value === 'custom';
  $('customSize').hidden = !(mode === 'amiga' && wantSize);
  for (const opt of $('fit').options) {
    if (opt.dataset.amiga) { opt.hidden = !isAmigaMode(); opt.disabled = !isAmigaMode(); }
  }
}
function isAmigaMode() { return $('mode').value === 'amiga'; }

/* ---- Amiga conversion ---- */
function convertAmiga() {
  const t = amigaTarget();
  const w = t.w, h = t.h;
  const { cv, data } = preprocess(w, h, $('chkSmooth').checked, t.fitMode);
  const { pal, idx } = amigaPalette();
  const space = $('metric').value;
  const dither = $('dither').value;
  const matrix = BAYER[dither] || null;
  const strength = +$('strength').value;
  const lut = buildLUT(pal, space);

  /* Base quantization via LAEngine.quantizeImage (exact for RGB without dithering). */
  let pix;
  if (space === 'rgb' && !matrix) {
    pix = AE.quantizeImage(cv, pal, w, h);
  } else {
    pix = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, o = i * 4;
        const off = ditherOffset(x, y, matrix, strength);
        const c = toSpace([
          Math.max(0, Math.min(255, data[o] + off)),
          Math.max(0, Math.min(255, data[o+1] + off)),
          Math.max(0, Math.min(255, data[o+2] + off))
        ], space);
        pix[i] = nearest(c, lut, null, space);
      }
    }
  }
  const nPlanes = Math.max(1, Math.min(8, Math.ceil(Math.log2(pal.length))));
  const maxC = (1 << nPlanes) - 1;
  for (let i = 0; i < pix.length; i++) if (pix[i] > maxC) pix[i] = maxC;
  amigaOut = { w, h, pix, pal, nPlanes, camg: t.camg, paletteIdx: idx, screenMode: t.screenMode };
  c64Out = null;
  showAmigaPreview();
  ['btnIFF','btnPNG','btnEditor'].forEach(id => { $(id).disabled = false; });
  setStatus(`${w}×${h} · ${t.name} · ${pal.length} colours · ${space}${matrix ? ' · ' + dither : ''}`);
}

function showAmigaPreview() {
  const pv = $('preview');
  pv.width = amigaOut.w; pv.height = amigaOut.h;
  pv.getContext('2d').putImageData(
    new ImageData(AE.renderRGBA(amigaOut.pix, amigaOut.w, amigaOut.h, amigaOut.pal), amigaOut.w, amigaOut.h), 0, 0);
}

/* ---- C64 conversion (MPEngine.loadPNGToPage style pipeline) ---- */
function convertC64() {
  const palIdx = +$('palette').value;
  const palRGB = (window.MP_PALETTES[palIdx] || window.MP_PALETTES[0]).rgb;
  const space = $('metric').value;
  const lut = buildLUT(palRGB, space);
  const dither = $('dither').value;
  const matrix = BAYER[dither] || null;
  const strength = +$('strength').value;
  const bg = +$('bgColor').value;
  const lockBg = $('chkBg').checked;
  const enforceClash = $('chkClash').checked;
  const allowed = enabled.slice();
  if (lockBg) allowed[bg] = true;
  if (!allowed.some(Boolean)) allowed[0] = true;

  const { cv, data } = preprocess(CW, CH, true);
  /* loadPNGToPage creates the native 320x200 c/d page from the preprocessed canvas. */
  const pg = ME.loadPNGToPage(cv, palIdx);
  pg.bg = bg;

  const idx = new Uint8Array(CN);
  for (let y = 0; y < CH; y++) {
    for (let x = 0; x < CW; x++) {
      const i = y * CW + x, o = i * 4;
      const off = ditherOffset(x, y, matrix, strength);
      const c = toSpace([
        Math.max(0, Math.min(255, data[o] + off)),
        Math.max(0, Math.min(255, data[o+1] + off)),
        Math.max(0, Math.min(255, data[o+2] + off))
      ], space);
      idx[i] = nearest(c, lut, allowed, space);
    }
  }

  if (enforceClash) {
    /* Per 8x8 cell keep the best 4 colours (including locked bg) and re-quantize the cell. */
    for (let cy = 0; cy < ME.GH; cy++) {
      for (let cx = 0; cx < ME.GW; cx++) {
        const count = new Uint16Array(16);
        for (let y = cy * 8; y < cy * 8 + 8; y++)
          for (let x = cx * 8; x < cx * 8 + 8; x++)
            count[idx[y * CW + x]]++;
        const ranked = [];
        for (let k = 0; k < 16; k++) if (allowed[k]) ranked.push([count[k], k]);
        ranked.sort((a, b) => b[0] - a[0]);
        const keep = new Array(4).fill(-1);
        let nk = 0;
        if (lockBg) keep[nk++] = bg;
        for (const [, k] of ranked) {
          if (nk >= 4) break;
          if (!keep.includes(k)) keep[nk++] = k;
        }
        const cellAllowed = new Array(16).fill(false);
        for (const k of keep) if (k >= 0) cellAllowed[k] = true;
        if (!cellAllowed.some(Boolean)) cellAllowed[0] = true;
        for (let y = cy * 8; y < cy * 8 + 8; y++) {
          for (let x = cx * 8; x < cx * 8 + 8; x++) {
            const i = y * CW + x, o = i * 4;
            const off = ditherOffset(x, y, matrix, strength);
            const c = toSpace([
              Math.max(0, Math.min(255, data[o] + off)),
              Math.max(0, Math.min(255, data[o+1] + off)),
              Math.max(0, Math.min(255, data[o+2] + off))
            ], space);
            idx[i] = nearest(c, lut, cellAllowed, space);
          }
        }
      }
    }
  }
  for (let i = 0; i < CN; i++) { pg.c[i] = idx[i]; pg.d[i] = 0; }
  ME.computeClash(pg);
  c64Out = { pg, palIdx };
  amigaOut = null;
  showC64Preview();
  ['btnKLA','btnPNG','btnEditor'].forEach(id => { $(id).disabled = false; });
  const clashes = pg.clash.reduce((s, v) => s + v, 0);
  setStatus(`${CW}×${CH} · C64 multicolour · ${window.MP_PALETTES[palIdx].name} · ${space}${matrix ? ' · ' + dither : ''} · ${clashes} clash cells`);
}

function showC64Preview() {
  const rgba = ME.renderRGBA(c64Out.pg, c64Out.palIdx, false, false);
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
  cv.getContext('2d').putImageData(new ImageData(rgba, CW, CH), 0, 0);
  const pv = $('preview');
  pv.width = CW * 2; pv.height = CH * 2;
  const cx = pv.getContext('2d');
  cx.imageSmoothingEnabled = false;
  cx.drawImage(cv, 0, 0, CW * 2, CH * 2);
}

function convert() {
  if (!sourceImage) return;
  if (mode === 'amiga') convertAmiga(); else convertC64();
}

/* ---- File loading ---- */
function loadImage(file) {
  if (!file) return;
  const name = file.name.toLowerCase();
  if (/\.(iff|ilbm|anim)$/.test(name)) {
    file.arrayBuffer().then(ab => {
      const d = AE.loadIFF(new Uint8Array(ab));
      const first = (d.frames || [d])[0];
      const cv = document.createElement('canvas');
      cv.width = first.w; cv.height = first.h;
      cv.getContext('2d').putImageData(new ImageData(AE.renderRGBA(first.pix, first.w, first.h, d.pal), first.w, first.h), 0, 0);
      sourceImage = cv; srcName = file.name;
      $('fileName').textContent = `${file.name} (${first.w}×${first.h})`;
      convert();
    }).catch(err => { $('fileName').textContent = 'IFF error: ' + err.message; });
    return;
  }
  if (/\.kla$/i.test(name)) {
    file.arrayBuffer().then(ab => {
      const pg = ME.loadKla(new Uint8Array(ab));
      const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
      cv.getContext('2d').putImageData(new ImageData(ME.renderRGBA(pg, +$('palette').value || 0, false, false), CW, CH), 0, 0);
      sourceImage = cv; srcName = file.name;
      $('fileName').textContent = `${file.name} (${CW}×${CH})`;
      convert();
    }).catch(err => { $('fileName').textContent = 'KLA error: ' + err.message; });
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    sourceImage = img; srcName = file.name;
    $('fileName').textContent = `${file.name} (${img.naturalWidth}×${img.naturalHeight})`;
    convert();
  };
  img.onerror = () => { URL.revokeObjectURL(url); $('fileName').textContent = 'Cannot decode image'; };
  img.src = url;
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---- UI ---- */
function fillPaletteSelect() {
  const sel = $('palette');
  sel.innerHTML = '';
  if (mode === 'amiga') {
    for (const p of AD.PALETTES) sel.add(new Option(p.name, p.name));
    sel.add(new Option('Custom hex list…', 'custom'));
    sel.value = AD.PALETTES[0].name;
    $('customPal').hidden = true;
  } else {
    window.MP_PALETTES.forEach((p, i) => sel.add(new Option(i + ' · ' + p.name, String(i))));
    sel.value = '0';
    $('customPal').hidden = true;
    renderColorChecks(+sel.value);
  }
}
function fillBgSelect() {
  const sel = $('bgColor');
  sel.innerHTML = '';
  window.MP_PALETTES.forEach((p, i) => sel.add(new Option(i + ' · ' + p.name, String(i))));
  sel.value = '0';
}
function renderColorChecks(palIndex) {
  const pal = (window.MP_PALETTES[palIndex] || window.MP_PALETTES[0]).rgb;
  const box = $('colorChecks');
  box.innerHTML = '';
  for (let i = 0; i < 16; i++) {
    const d = document.createElement('div');
    d.className = 'sw' + (enabled[i] ? '' : ' off');
    d.dataset.i = String(i);
    d.style.background = `rgb(${pal[i][0]},${pal[i][1]},${pal[i][2]})`;
    d.title = `Colour ${i} — click to toggle`;
    d.onclick = () => {
      if (enabled.filter(Boolean).length <= 1 && enabled[i]) return;
      enabled[i] = !enabled[i];
      d.classList.toggle('off', !enabled[i]);
      if (sourceImage) convert();
    };
    box.appendChild(d);
  }
}
function applyMode() {
  mode = $('mode').value;
  const isAmiga = mode === 'amiga';
  $('amigaOpts').hidden = !isAmiga;
  $('c64Opts').hidden = isAmiga;
  $('btnIFF').hidden = !isAmiga;
  $('btnKLA').hidden = isAmiga;
  if (!isAmiga && !isAmigaFit($('fit').value)) $('fit').value = 'cover';
  fillPaletteSelect();
  syncCustomSize();
  ['btnIFF','btnKLA','btnPNG','btnEditor'].forEach(id => $(id).disabled = true);
  if (isAmiga) $('preview').width = 320;
  if (sourceImage) convert();
}
function isAmigaFit(v) {
  return v === 'source' || v === 'custom' || !!AD.SCREEN_MODES.find(m => m.name === v) || !!parseWxH(v);
}

function init() {
  const fit = $('fit');
  const srcOpt = document.createElement('option');
  srcOpt.id = 'optionSource'; srcOpt.value = 'source'; srcOpt.textContent = 'Source size (Amiga only)';
  srcOpt.dataset.amiga = '1';
  fit.appendChild(srcOpt);
  /* All 10 SCREEN_MODES as direct target sizes, plus an arbitrary WxH option. */
  for (const m of AD.SCREEN_MODES) {
    const o = new Option(m.name, m.name);
    o.dataset.amiga = '1';
    fit.add(o);
  }
  const customOpt = new Option('Custom WxH…', 'custom');
  customOpt.dataset.amiga = '1';
  fit.add(customOpt);
  $('customSize').value = '320×200';

  for (const m of AD.SCREEN_MODES) $('screenMode').add(new Option(m.name, m.name));
  $('screenMode').add(new Option('Custom WxH…', 'custom'));
  $('screenMode').value = AD.SCREEN_MODES[0].name;
  fillBgSelect();
  applyMode();

  $('mode').onchange = applyMode;
  $('palette').onchange = () => {
    $('customPal').hidden = !(mode === 'amiga' && $('palette').value === 'custom');
    if (mode === 'c64') renderColorChecks(+$('palette').value);
    convert();
  };
  $('file').onchange = e => { if (e.target.files[0]) loadImage(e.target.files[0]); e.target.value = ''; };

  const binds = ['fit','bright','contrast','sat','blur','thresh','metric','dither','strength',
                 'chkNorm','chkInvert','chkFlipH','chkFlipV','chkSmooth','screenMode',
                 'chkClash','chkBg','bgColor'];
  for (const id of binds) $(id).addEventListener('input', convert);
  for (const [id, out] of [['bright','brightOut'],['contrast','contrastOut'],['sat','satOut'],
                           ['blur','blurOut'],['thresh','threshOut'],['strength','strengthOut']]) {
    $(id).addEventListener('input', () => { $(out).textContent = $(id).value; });
  }
  for (const id of ['fit','screenMode']) $(id).addEventListener('change', syncCustomSize);
  $('customPal').addEventListener('input', convert);
  $('customSize').addEventListener('input', convert);

  $('btnReset').onclick = () => {
    enabled.fill(true);
    [['bright',0],['contrast',0],['sat',0],['blur',0],['thresh',0],['strength',32]].forEach(([id, v]) => { $(id).value = v; });
    ['brightOut','contrastOut','satOut','blurOut','threshOut'].forEach(id => { $(id).textContent = '0'; });
    $('strengthOut').textContent = '32';
    ['chkNorm','chkInvert','chkFlipH','chkFlipV','chkBg'].forEach(id => { $(id).checked = false; });
    ['chkSmooth','chkClash'].forEach(id => { $(id).checked = true; });
    $('fit').value = 'cover';
    $('screenMode').value = AD.SCREEN_MODES[0].name;
    $('customSize').value = '320×200';
    $('metric').value = 'oklab';
    $('dither').value = 'bayer4x4';
    $('bgColor').value = '0';
    $('customPal').value = '';
    syncCustomSize();
    if (mode === 'c64') renderColorChecks(+$('palette').value);
    if (sourceImage) convert();
  };

  $('btnIFF').onclick = () => {
    if (!amigaOut) return;
    const bytes = AE.saveIFF(amigaOut.w, amigaOut.h, amigaOut.pix, amigaOut.pal,
                             amigaOut.nPlanes, amigaOut.camg, 0, null);
    download(new Blob([bytes], { type: 'application/octet-stream' }), baseName() + '.iff');
    setStatus('Downloaded .iff');
  };
  $('btnKLA').onclick = () => {
    if (!c64Out) return;
    download(new Blob([ME.saveKla(c64Out.pg)], { type: 'application/octet-stream' }), baseName() + '.kla');
    setStatus('Downloaded .kla');
  };
  $('btnPNG').onclick = () => {
    if (mode === 'amiga' && amigaOut) {
      AE.rgbaToPNGBlob(AE.renderRGBA(amigaOut.pix, amigaOut.w, amigaOut.h, amigaOut.pal), amigaOut.w, amigaOut.h)
        .then(b => { download(b, baseName() + '.png'); setStatus('Downloaded PNG'); });
    } else if (c64Out) {
      ME.rgbaToPNGBlob(ME.renderRGBA(c64Out.pg, c64Out.palIdx, false, false), CW, CH)
        .then(b => { download(b, baseName() + '.png'); setStatus('Downloaded PNG'); });
    }
  };
  $('btnEditor').onclick = () => {
    if (mode === 'amiga' && amigaOut) {
      const pIdx = AD.PALETTES.findIndex(p => p.name === amigaOut.paletteIdx);
      localStorage.setItem('elektrikpixels_import', JSON.stringify({
        mode: 'amiga', w: amigaOut.w, h: amigaOut.h,
        pix: Array.from(amigaOut.pix),
        palette: amigaOut.pal, pal: amigaOut.pal, paletteIdx: pIdx,
        paletteName: amigaOut.paletteIdx,
        nPlanes: amigaOut.nPlanes, camg: amigaOut.camg,
        screenMode: amigaOut.screenMode || $('screenMode').value
      }));
      location.href = 'index.html?import=1';
    } else if (c64Out) {
      const palIdx = c64Out.palIdx;
      localStorage.setItem('elektrikpixels_import', JSON.stringify({
        mode: 'c64', w: CW, h: CH,
        c: Array.from(c64Out.pg.c), d: Array.from(c64Out.pg.d),
        bg: c64Out.pg.bg, palette: palIdx, paletteIdx: palIdx
      }));
      location.href = 'index.html?import=1';
    }
  };

  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); loadImage(e.dataTransfer.files[0]); });
}

init();
})();
