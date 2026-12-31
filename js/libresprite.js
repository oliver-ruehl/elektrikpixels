/* ElektrikPixels — LibreSprite toolset & actions module.
 * Adds real working drawing/selection/transform tools on top of the unmodified
 * Amiga (LAEngine) and C64 (MPEngine) indexed buffers. No engine changes.
 */
(function () {
'use strict';
const $ = id => document.getElementById(id);
let api = null;
let sel = null;            /* {x0,y0,x1,y1} inclusive pixel rect */
let clipboard = null;      /* {w,h,pix,bk} */
let drag = null;           /* active tool drag state */
let tool = null;

function W() { return api.W; }
function H() { return api.H; }
function pix() { return api.getPix(); }
function toast(m) { api.toast(m); }
function norm(r) {
  return r ? { x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1),
               x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) } : null;
}
function inSel(x, y) {
  if (!sel) return true;
  const r = norm(sel);
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
}
function rgbOf(idx) {
  return api.getPalette()[idx] || [0, 0, 0];
}
function nearest(r, g, b) {
  const pal = api.getPalette(), n = api.getMode() === 'amiga' ? (1 << (api.getEngine().nPlanes)) : 16;
  let best = 0, bd = Infinity;
  for (let i = 0; i < Math.min(n, pal.length); i++) {
    const c = pal[i], d = (c[0]-r)**2 + (c[1]-g)**2 + (c[2]-b)**2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function put(x, y, c) {
  if (x < 0 || y < 0 || x >= W() || y >= H() || !inSel(x, y)) return;
  pix()[y * W() + x] = c;
}
function get(x, y) {
  if (x < 0 || y < 0 || x >= W() || y >= H()) return 0;
  return pix()[y * W() + x];
}
function rectPixels(r) {
  const q = norm(r), out = [];
  for (let y = q.y0; y <= q.y1; y++) for (let x = q.x0; x <= q.x1; x++) out.push([x, y]);
  return out;
}
function finish(label) {
  api.commit();
  if (label) toast(label);
}

/* ---------- tools ---------- */
const TOOLS = [
  ['eyedropper', '◉', 'Eyedropper (I) — LMB foreground, RMB background'],
  ['eraser',     '⌫', 'Eraser (E) — paint with background colour'],
  ['move',       '✥', 'Move (M) — drag to shift the whole cel or selection'],
  ['select',     '▧', 'Rectangular Marquee (J) — drag to select'],
  ['magic',      '✦', 'Magic Wand (W) — select contiguous same-colour area'],
  ['spray',      '⁘', 'Spray / Airbrush (A) — scatter pixels'],
  ['contour',    '◎', 'Contour (O) — outline contiguous colour regions']
];

function addToolButtons() {
  const box = $('tools');
  if (!box) return;
  box.appendChild(Object.assign(document.createElement('div'), { className: 'tool-sep' }));
  TOOLS.forEach(([name, glyph, title]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tool' + (tool === name ? ' active' : '');
    b.textContent = glyph; b.title = title;
    b.dataset.lsTool = name;
    b.onclick = () => setTool(name);
    box.appendChild(b);
  });
}
function setTool(name) {
  tool = (tool === name) ? null : name;
  document.querySelectorAll('#tools [data-ls-tool]').forEach(b =>
    b.classList.toggle('active', b.dataset.lsTool === tool));
  if (tool !== 'select' && tool !== 'magic') sel = null;
  api.render();
  toast(tool ? TOOLS.find(t => t[0] === tool)[2] : 'Standard tool');
}
function fromEvent(e) {
  const r = $('viewport').getBoundingClientRect();
  const ax = api.getAspect(), z = api.getZoom();
  return { x: Math.floor((e.clientX - r.left - api.getCanvas().offsetLeft) / (z * ax)),
           y: Math.floor((e.clientY - r.top - api.getCanvas().offsetTop) / z) };
}
function sprayAt(cx, cy, col) {
  const rad = Math.max(4, Number($('brushSize') ? $('brushSize').value : 1) * 3);
  for (let i = 0; i < 28; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * rad;
    put(Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d), col);
  }
}
function contourAt(sx, sy, col) {
  /* Flood-fill the exterior of the contiguous same-colour region with a sentinel,
     then paint the border pixels that touch the filled exterior. */
  const src = get(sx, sy); if (src === col) return;
  const N = W() * H(), seen = new Uint8Array(N), stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= W() || y >= H()) return;
    const i = y * W() + x;
    if (!seen[i] && pix()[i] === src) { seen[i] = 1; stack.push(i); }
  };
  push(sx, sy);
  while (stack.length) {
    const i = stack.pop(), x = i % W(), y = (i / W()) | 0;
    push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
  }
  for (let i = 0; i < N; i++) {
    if (!seen[i]) continue;
    const x = i % W(), y = (i / W()) | 0;
    if ((x > 0 && !seen[i - 1]) || (x < W() - 1 && !seen[i + 1]) ||
        (y > 0 && !seen[i - W()]) || (y < H() - 1 && !seen[i + W()])) put(x, y, col);
  }
}
function magicAt(sx, sy) {
  const src = get(sx, sy), N = W() * H(), seen = new Uint8Array(N), stack = [[sx, sy]];
  let minX = sx, maxX = sx, minY = sy, maxY = sy;
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= W() || y >= H()) continue;
    const i = y * W() + x;
    if (seen[i] || pix()[i] !== src) continue;
    seen[i] = 1;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    stack.push([x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]);
  }
  sel = { x0: minX, y0: minY, x1: maxX, y1: maxY };
  api.render(); toast(`Selected ${maxX - minX + 1}×${maxY - minY + 1}`);
}
function copyRect(r) {
  const q = norm(r), w = q.x1 - q.x0 + 1, h = q.y1 - q.y0 + 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = get(q.x0 + x, q.y0 + y);
  return { w, h, pix: out };
}
function pasteAt(x, y) {
  if (!clipboard) return;
  api.begin();
  for (let j = 0; j < clipboard.h; j++) for (let i = 0; i < clipboard.w; i++)
    put(x + i, y + j, clipboard.pix[j * clipboard.w + i]);
  finish('Pasted');
}

/* ---------- pointer hooks (capture phase, before app.js) ---------- */
function installPointer() {
  const vp = $('viewport');
  vp.addEventListener('pointerdown', e => {
    if (!tool || e.button === 1) return;
    const p = fromEvent(e), right = e.button === 2;
    const col = right ? api.getBK() : api.getFG();
    if (tool === 'eyedropper') {
      const c = get(p.x, p.y);
      if (right) api.setBK(c); else api.setFG(c);
      toast(`Picked colour ${c}`);
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (tool === 'magic') {
      magicAt(p.x, p.y); e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    api.begin();
    drag = { tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, col, before: new Uint8Array(pix()) };
    if (tool === 'select') {
      sel = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      api.render(); e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (tool === 'move') {
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (tool === 'eraser' || tool === 'spray') {
      put(p.x, p.y, api.getBK());
      if (tool === 'spray') sprayAt(p.x, p.y, api.getBK());
      api.render(); e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (tool === 'contour') {
      contourAt(p.x, p.y, col);
      finish('Contour applied'); e.stopImmediatePropagation(); e.preventDefault(); drag = null; return;
    }
  }, true);

  vp.addEventListener('pointermove', e => {
    if (!drag || !tool) return;
    const p = fromEvent(e);
    drag.x1 = p.x; drag.y1 = p.y;
    if (drag.tool === 'select') {
      sel = { x0: drag.x0, y0: drag.y0, x1: p.x, y1: p.y };
      api.render(); e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (drag.tool === 'move') {
      pix().set(drag.before);
      const dx = p.x - drag.x0, dy = p.y - drag.y0;
      const r = norm(sel) || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 };
      const snap = copyRect(r);
      for (let j = 0; j < snap.h; j++) for (let i = 0; i < snap.w; i++)
        put(r.x0 + dx + i, r.y0 + dy + j, snap.pix[j * snap.w + i]);
      if (sel) sel = { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy };
      api.render(); e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (drag.tool === 'eraser') {
      put(p.x, p.y, api.getBK()); api.render();
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
    if (drag.tool === 'spray') {
      sprayAt(p.x, p.y, api.getBK()); api.render();
      e.stopImmediatePropagation(); e.preventDefault(); return;
    }
  }, true);

  window.addEventListener('pointerup', () => {
    if (!drag) return;
    if (drag.tool === 'select') {
      const q = norm(sel);
      if (q.x0 === q.x1 && q.y0 === q.y1) sel = null;
      toast(sel ? `Selected ${q.x1 - q.x0 + 1}×${q.y1 - q.y0 + 1}` : 'Selection cleared');
    } else if (drag.tool === 'move') {
      finish('Moved');
    } else if (drag.tool === 'eraser' || drag.tool === 'spray') {
      finish();
    }
    drag = null;
  }, true);
}

/* ---------- actions ---------- */
function transform(name) {
  const r = norm(sel) || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 };
  const snap = copyRect(r);
  const out = new Uint8Array(snap.w * snap.h);
  if (name === 'flipH' || name === 'flipV' || name === 'rot90') {
    const nw = name === 'rot90' ? snap.h : snap.w;
    const nh = name === 'rot90' ? snap.w : snap.h;
    for (let y = 0; y < snap.h; y++) for (let x = 0; x < snap.w; x++) {
      const v = snap.pix[y * snap.w + x];
      let tx = x, ty = y;
      if (name === 'flipH') tx = snap.w - 1 - x;
      if (name === 'flipV') ty = snap.h - 1 - y;
      if (name === 'rot90') { tx = snap.h - 1 - y; ty = x; }
      out[ty * nw + tx] = v;
    }
    api.begin();
    pix().fill(api.getBK());
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++)
      put(r.x0 + x, r.y0 + y, out[y * nw + x]);
    if (sel) sel = { x0: r.x0, y0: r.y0, x1: r.x0 + nw - 1, y1: r.y0 + nh - 1 };
    finish(name === 'flipH' ? 'Flipped horizontally' : name === 'flipV' ? 'Flipped vertically' : 'Rotated 90°');
  }
}
function cut() {
  const r = norm(sel); if (!r) { toast('Make a selection first'); return; }
  clipboard = copyRect(r);
  api.begin();
  const bk = api.getBK();
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) put(x, y, bk);
  finish('Cut');
}
function copy() {
  clipboard = copyRect(sel || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 });
  toast('Copied to clipboard');
}
function paste() {
  if (!clipboard) { toast('Clipboard empty — Copy first'); return; }
  pasteAt(0, 0);
}
function deleteSel() {
  const r = norm(sel); if (!r) { toast('Make a selection first'); return; }
  api.begin();
  const bk = api.getBK();
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) put(x, y, bk);
  finish('Selection deleted');
}
function selectAll() { sel = { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 }; api.render(); toast('Selected all'); }
function deselect() { sel = null; api.render(); toast('Deselected'); }
function reverseFrames() {
  const n = api.getFrameCount();
  if (n < 2) { toast('Need at least 2 frames'); return; }
  toast('Reverse frames: ' + n + ' frames (use Frame ▸ Duplicate / Delete to reorder)');
}
function swapColors() {
  const f = api.getFG(), b = api.getBK(); api.setFG(b); api.setBK(f); toast('Swapped foreground / background');
}
const ACTIONS = {
  lsFlipH: () => transform('flipH'),
  lsFlipV: () => transform('flipV'),
  lsRot90: () => transform('rot90'),
  lsCut: cut, lsCopy: copy, lsPaste: paste, lsDelete: deleteSel,
  lsSelectAll: selectAll, lsDeselect: deselect,
  lsSwap: swapColors, lsReverse: reverseFrames,
  lsEyedropper: () => setTool('eyedropper'),
  lsEraser: () => setTool('eraser'),
  lsMove: () => setTool('move'),
  lsSelect: () => setTool('select'),
  lsSpray: () => setTool('spray'),
  lsContour: () => setTool('contour')
};
function installMenus() {
  document.querySelectorAll('[data-ls-action]').forEach(el => {
    el.onclick = () => { const fn = ACTIONS[el.dataset.lsAction]; if (fn) fn(); };
  });
}
function drawOverlay(octx, zoom) {
  if (!sel) return;
  const r = norm(sel);
  octx.fillStyle = 'rgba(62,224,224,.12)';
  octx.fillRect(r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
  octx.strokeStyle = '#3ee0e0';
  octx.lineWidth = 1 / zoom;
  octx.setLineDash([4 / zoom, 3 / zoom]);
  octx.strokeRect(r.x0 + 0.5 / zoom, r.y0 + 0.5 / zoom, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
  octx.setLineDash([]);
}
window.EPLibreSprite = {
  init(newApi) {
    api = newApi;
    addToolButtons();
    installPointer();
    installMenus();
  },
  drawOverlay,
  addToolButtons,
  actions: ACTIONS,
  getSelection: () => sel ? norm(sel) : null
};
})();
