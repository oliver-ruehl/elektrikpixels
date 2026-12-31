/* ElektrikPixels — LibreSprite toolset & actions module.
 * Adds real working drawing/selection/transform tools on top of the unmodified
 * Amiga (LAEngine) and C64 (MPEngine) indexed buffers. No engine changes.
 */
(function () {
'use strict';
const $ = id => document.getElementById(id);
let api = null;
let sel = null;            /* {x0,y0,x1,y1} inclusive pixel rect */
let clipboard = null;      /* {w,h,pix} */
let drag = null;           /* active tool drag state */
let tool = null;

const TOOLS = [
  ['eyedropper', '<path d="M11 2l3 3-2 2-1-1-7 7-1 2-2-2 2-1 7-7-1-1z"/><path d="M2 14l3-3"/>',
    'Eyedropper (I) — LMB foreground, RMB background'],
  ['eraser', '<path d="M3 11l6-6 4 4-6 6H3z"/><path d="M8 3l5 5-2 2-5-5zM2 14h12"/>',
    'Eraser (E) — paint with background colour'],
  ['move', '<path d="M8 1v14M1 8h14M8 1L5 4M8 1l3 3M8 15l-3-3M8 15l3-3M1 8l3-3M1 8l3 3M15 8l-3-3M15 8l-3 3"/>',
    'Move (M) — drag to shift the whole cel or selection'],
  ['select', '<path d="M2 2h4M10 2h4M2 2v4M14 2v4M2 10v4M14 10v4M2 14h4M10 14h4" stroke-dasharray="2 1"/>',
    'Rectangular Marquee (J) — drag to select'],
  ['magic', '<path d="M8 1v3M8 12v3M1 8h3M12 8h3M3 3l2 2M11 11l2 2M13 3l-2 2M5 11l-2 2"/><rect x="6" y="6" width="4" height="4"/>',
    'Magic Wand — select contiguous same-colour area'],
  ['spray', '<circle cx="4" cy="4" r="1"/><circle cx="8" cy="3" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="5" cy="9" r="1"/><circle cx="10" cy="9" r="1"/><circle cx="13" cy="11" r="1"/><circle cx="3" cy="13" r="1"/><circle cx="8" cy="13" r="1"/><circle cx="12" cy="14" r="1"/>',
    'Spray / Airbrush (A) — scatter pixels'],
  ['contour', '<path d="M8 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"/><path d="M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fill="none"/>',
    'Contour (O) — outline contiguous colour regions']
];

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
function put(x, y, c) {
  if (x < 0 || y < 0 || x >= W() || y >= H() || !inSel(x, y)) return;
  pix()[y * W() + x] = c;
}
function get(x, y) {
  if (x < 0 || y < 0 || x >= W() || y >= H()) return 0;
  return pix()[y * W() + x];
}
function copyRect(r) {
  const q = norm(r), w = q.x1 - q.x0 + 1, h = q.y1 - q.y0 + 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = get(q.x0 + x, q.y0 + y);
  return { w, h, pix: out };
}
function finish(label) {
  api.commit();
  if (label) toast(label);
}

/* ---------- tool strip ---------- */
function addToolButtons() {
  const box = $('tools');
  if (!box || box.querySelector('[data-ls-tool]')) return;
  box.appendChild(Object.assign(document.createElement('div'), { className: 'tool-sep' }));
  TOOLS.forEach(([name, svg, title]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tool' + (tool === name ? ' active' : '');
    b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${svg}</svg>`;
    b.title = title;
    b.dataset.lsTool = name;
    b.onclick = () => setTool(name);
    box.appendChild(b);
  });
}
function setTool(name) {
  tool = (tool === name) ? null : name;
  if (tool) api.deactivateBuiltinTools();
  document.querySelectorAll('#tools [data-ls-tool]').forEach(b =>
    b.classList.toggle('active', b.dataset.lsTool === tool));
  if (tool !== 'select' && tool !== 'magic') sel = null;
  api.render();
  toast(tool ? TOOLS.find(t => t[0] === tool)[2] : 'Standard tool');
}
function clearTool() {
  tool = null;
  document.querySelectorAll('#tools [data-ls-tool]').forEach(b => b.classList.remove('active'));
  sel = null;
}
function getTool() { return tool; }

/* ---------- pointer hooks (capture phase, before app.js) ---------- */
function fromEvent(e) {
  const r = api.getCanvas().getBoundingClientRect();
  const z = api.getZoom(), ax = api.getAspect();
  return { x: Math.floor((e.clientX - r.left) / (z * ax)),
           y: Math.floor((e.clientY - r.top) / z) };
}
function sprayAt(cx, cy, col) {
  const rad = Math.max(4, Number($('brushSize') ? $('brushSize').value : 1) * 3);
  for (let i = 0; i < 28; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.random() * rad;
    put(Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d), col);
  }
}
function contourAt(sx, sy, col) {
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
  const src = get(sx, sy), seen = new Uint8Array(W() * H()), stack = [[sx, sy]];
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
function pasteAt(x, y) {
  if (!clipboard) return;
  api.begin();
  for (let j = 0; j < clipboard.h; j++) for (let i = 0; i < clipboard.w; i++)
    put(x + i, y + j, clipboard.pix[j * clipboard.w + i]);
  finish('Pasted');
}
function installPointer() {
  const vp = $('viewport');
  vp.addEventListener('pointerdown', e => {
    if (!tool || e.button === 1) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const p = fromEvent(e), right = e.button === 2;
    const col = right ? api.getBK() : api.getFG();
    if (tool === 'eyedropper') {
      const c = get(p.x, p.y);
      if (right) api.setBK(c); else api.setFG(c);
      toast(`Picked colour ${c}`);
      return;
    }
    if (tool === 'magic') { magicAt(p.x, p.y); return; }
    api.begin();
    drag = { tool, x0: p.x, y0: p.y, x1: p.x, y1: p.y, col, before: new Uint8Array(pix()) };
    if (tool === 'select') {
      sel = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      api.render(); return;
    }
    if (tool === 'move') return;
    if (tool === 'eraser' || tool === 'spray') {
      put(p.x, p.y, api.getBK());
      if (tool === 'spray') sprayAt(p.x, p.y, api.getBK());
      api.render(); return;
    }
    if (tool === 'contour') {
      contourAt(p.x, p.y, col);
      finish('Contour applied'); drag = null;
    }
  }, true);

  vp.addEventListener('pointermove', e => {
    if (!drag || !tool) return;
    e.stopImmediatePropagation(); e.preventDefault();
    const p = fromEvent(e);
    drag.x1 = p.x; drag.y1 = p.y;
    if (drag.tool === 'select') {
      sel = { x0: drag.x0, y0: drag.y0, x1: p.x, y1: p.y };
      api.render(); return;
    }
    if (drag.tool === 'move') {
      pix().set(drag.before);
      const dx = p.x - drag.x0, dy = p.y - drag.y0;
      const r = norm(sel) || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 };
      const snap = copyRect(r);
      for (let j = 0; j < snap.h; j++) for (let i = 0; i < snap.w; i++)
        put(r.x0 + dx + i, r.y0 + dy + j, snap.pix[j * snap.w + i]);
      if (sel) sel = { x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy };
      api.render(); return;
    }
    if (drag.tool === 'eraser') {
      put(p.x, p.y, api.getBK()); api.render(); return;
    }
    if (drag.tool === 'spray') {
      sprayAt(p.x, p.y, api.getBK()); api.render(); return;
    }
  }, true);

  window.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null;
    if (tool === 'select') {
      const q = norm(sel);
      if (q.x0 === q.x1 && q.y0 === q.y1) sel = null;
      toast(sel ? `Selected ${q.x1 - q.x0 + 1}×${q.y1 - q.y0 + 1}` : 'Selection cleared');
    } else if (tool === 'move') finish('Moved');
    else if (tool === 'eraser' || tool === 'spray') finish();
  }, true);
}

/* ---------- actions ---------- */
function transform(name) {
  const r = norm(sel) || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 };
  const snap = copyRect(r);
  const nw = name === 'rot90' ? snap.h : snap.w;
  const nh = name === 'rot90' ? snap.w : snap.h;
  const out = new Uint8Array(nw * nh);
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
function clearSelection() {
  const r = norm(sel); if (!r) { toast('Make a selection first'); return; }
  api.begin();
  const bk = api.getBK();
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) put(x, y, bk);
  finish('Selection deleted');
}
function cut() {
  if (!sel) { toast('Make a selection first'); return; }
  clipboard = copyRect(sel); clearSelection();
}
function copy() {
  clipboard = copyRect(sel || { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 });
  toast('Copied to clipboard');
}
function selectAll() { sel = { x0: 0, y0: 0, x1: W() - 1, y1: H() - 1 }; api.render(); toast('Selected all'); }
function deselect() { sel = null; api.render(); toast('Deselected'); }
function swapColors() {
  const f = api.getFG(), b = api.getBK(); api.setFG(b); api.setBK(f); toast('Swapped FG/BK');
}
const ACTIONS = {
  lsFlipH: () => transform('flipH'),
  lsFlipV: () => transform('flipV'),
  lsRot90: () => transform('rot90'),
  lsCut: cut, lsCopy: copy, lsPaste: () => pasteAt(0, 0), lsDelete: clearSelection,
  lsSelectAll: selectAll, lsDeselect: deselect, lsSwap: swapColors,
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
  clearTool,
  getTool,
  getSelection: () => sel ? norm(sel) : null,
  actions: ACTIONS
};
})();
