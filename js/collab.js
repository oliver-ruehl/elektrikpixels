/* ElektrikPixels — real-time collaborative painting over WebSocket.
 * Works in both Amiga and C64 modes; room state is a 320x200 byte buffer
 * (Amiga: colour index; C64: (colour & 15) | (dither << 4)).
 */
(function () {
'use strict';
const WS_URL = (location.protocol === 'https:' ? 'wss://' : 'ws://') +
  location.host + '/ws?app=elektrikpixels&room=';
const ROOM_RE = /^[0-9a-f]{8}$/i;
const W = 320, H = 200, SIZE = W * H;
const PEER_COLORS = ['#ff6b6b', '#4ecdc4', '#ffe66d', '#a78bfa', '#69db7c', '#ff9f43'];

function randomHex(n) {
  const b = new Uint8Array(n);
  if (crypto.getRandomValues) crypto.getRandomValues(b);
  return Array.from(b, v => v.toString(16).padStart(2, '0')).join('');
}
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

let host, ws = null, room = '', myId = randomHex(6), peers = new Map(), count = 0;
let lastSent = null, syncTimer = null, reconnectTimer = null, renderQueued = false;
let lastCursorAt = 0, stopped = false;

function urlWithRoom(r) {
  const u = new URL(location.href);
  if (r) u.searchParams.set('room', r);
  else u.searchParams.delete('room');
  history.replaceState(null, '', u.pathname + u.search);
}
function currentRoom() {
  return (new URLSearchParams(location.search).get('room') || '').toLowerCase();
}
function setStatus() {
  if (host.setStatus) host.setStatus(room ? { room, count } : null);
}
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; host.render(); });
}
function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try { ws.send(JSON.stringify(obj)); return true; } catch (e) {}
  }
  return false;
}
function snapshot() { return host.snapshot(); }
function applyBuffer(b) {
  if (b.length !== SIZE) return;
  host.applyBuffer(b);
  lastSent = new Uint8Array(b);
  scheduleRender();
}
function applyOps(ops) {
  host.applyOps(ops, lastSent);
  scheduleRender();
}
function sync() {
  if (!ws || ws.readyState !== WebSocket.OPEN || !host.active()) return;
  const now = snapshot();
  if (!lastSent || lastSent.length !== SIZE) { lastSent = new Uint8Array(now); return; }
  const ops = [];
  for (let i = 0; i < SIZE; i++) {
    if (now[i] !== lastSent[i]) {
      ops.push([i % W, (i / W) | 0, now[i]]);
      lastSent[i] = now[i];
    }
  }
  if (!ops.length) return;
  if (ops.length > 6000) send({ type: 'full', pix: b64enc(now) });
  else send({ type: 'op', ops });
}
function connect(r) {
  disconnect(false);
  clearInterval(syncTimer);
  syncTimer = setInterval(sync, 55);
  stopped = false;
  room = r;
  urlWithRoom(room);
  const sock = new WebSocket(WS_URL + room);
  ws = sock;
  let seeded = false;
  sock.onopen = () => {
    lastSent = null; peers = new Map(); setStatus();
    if (host.onConnect) host.onConnect();
    host.toast('Live Paint connected — room ' + room);
  };
  sock.onmessage = e => {
    let m;
    try { m = JSON.parse(e.data); } catch (err) { return; }
    if (m.type === 'init') {
      const b = b64dec(m.pix);
      let empty = true;
      for (let i = 0; i < b.length; i++) if (b[i]) { empty = false; break; }
      if (empty && !seeded) {
        const mine = snapshot();
        let any = false;
        for (let i = 0; i < SIZE; i++) if (mine[i]) { any = true; break; }
        if (any) { send({ type: 'full', pix: b64enc(mine) }); lastSent = mine; }
        else lastSent = new Uint8Array(SIZE);
      } else applyBuffer(b);
      seeded = true;
      if (typeof m.pal === 'number' && host.onPalette && host.active()) host.onPalette(m.pal);
      count = m.count || 1; setStatus();
    } else if (m.type === 'op') applyOps(m.ops || []);
    else if (m.type === 'full') applyBuffer(b64dec(m.pix));
    else if (m.type === 'clear') {
      host.applyClear((m.c | 0) & 15);
      if (lastSent) lastSent.fill((m.c | 0) & 15);
      scheduleRender();
    } else if (m.type === 'pal') {
      if (host.onPalette && host.active()) host.onPalette(m.pal);
    } else if (m.type === 'peers') {
      count = m.count || 1; setStatus();
    } else if (m.type === 'cursor') {
      if (m.id && m.id !== myId) {
        peers.set(m.id, { x: m.x, y: m.y, c: m.c, at: Date.now() });
        scheduleRender();
      }
    }
  };
  sock.onclose = () => {
    if (ws === sock) ws = null;
    peers.clear(); count = 0; setStatus();
    if (!stopped && room) {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => { if (!stopped && room) connect(room); }, 2000);
    }
  };
  sock.onerror = () => {};
}
function disconnect(clearUrl) {
  stopped = true;
  clearInterval(syncTimer); syncTimer = null;
  clearTimeout(reconnectTimer);
  if (ws) { try { ws.close(); } catch (e) {} ws = null; }
  peers.clear(); count = 0; room = ''; lastSent = null;
  if (clearUrl) urlWithRoom(null);
  setStatus();
}
function toggle() {
  if (room) { disconnect(true); host.toast('Left Live Paint'); }
  else connect(randomHex(4));
}
function onCursor(x, y, c) {
  if (!room || !ws || ws.readyState !== WebSocket.OPEN) return;
  const now = Date.now();
  if (now - lastCursorAt < 45) return;
  lastCursorAt = now;
  send({ type: 'cursor', id: myId, x, y, c });
}
function onPaletteChanged(idx) {
  if (room) send({ type: 'pal', pal: idx });
}
function modeChanged() { lastSent = null; }
function drawCursors(octx, scale) {
  const now = Date.now();
  let k = 0;
  octx.save();
  octx.scale(scale, scale);
  for (const [id, p] of peers) {
    if (now - p.at > 4000) { peers.delete(id); continue; }
    const col = PEER_COLORS[k++ % PEER_COLORS.length];
    octx.strokeStyle = col; octx.fillStyle = col;
    octx.lineWidth = 1 / scale;
    octx.strokeRect(p.x - 0.5, p.y - 0.5, 1, 1);
    octx.font = `${8 / scale}px monospace`;
    octx.fillText(id.slice(0, 2).toUpperCase(), p.x + 1 / scale, p.y - 1 / scale);
  }
  octx.restore();
}
function init(api) {
  host = api;
  syncTimer = setInterval(sync, 55);
  const r = currentRoom();
  if (ROOM_RE.test(r)) connect(r);
  else setStatus();
}
window.EPCollab = { init, toggle, connect, disconnect, onCursor, onPaletteChanged,
  modeChanged, drawCursors, get room() { return room; } };
})();
