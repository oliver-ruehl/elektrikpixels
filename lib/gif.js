/* Creapix64 GIF89a encoder — 16-colour global palette (active C64 palette),
 * LZW compression, Netscape loop extension. No external dependencies. */
(function () {
'use strict';

function makePalette(rgb) {
  const out = new Uint8Array(16 * 3);
  for (let i = 0; i < 16; i++) {
    out[i*3] = rgb[i][0]; out[i*3+1] = rgb[i][1]; out[i*3+2] = rgb[i][2];
  }
  return out;
}

/* LZW encode with code size starting at minCodeSize+1, max 12 bits. */
function lzw(indices, minCodeSize) {
  const clear = 1 << minCodeSize, end = clear + 1;
  let codeSize = minCodeSize + 1, next = end + 1;
  let dict = new Map();
  const out = [];
  let bitBuf = 0, bitCount = 0;
  function emit(code) {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8; bitCount -= 8;
    }
  }
  function reset() {
    dict = new Map();
    codeSize = minCodeSize + 1;
    next = end + 1;
  }
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (dict.has(key)) {
      prefix = dict.get(key);
    } else {
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear);
        reset();
      }
      prefix = k;
    }
  }
  emit(prefix);
  emit(end);
  if (bitCount > 0) out.push(bitBuf & 0xff);
  return new Uint8Array(out);
}

function chunks(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const len = Math.min(255, bytes.length - i);
    parts.push(new Uint8Array([len]));
    parts.push(bytes.subarray(i, i + len));
  }
  parts.push(new Uint8Array([0]));
  return parts;
}

/* frames: array of { indices: Uint8Array(320*200) of 0..15, delayCs: number }
 * palette: Uint8Array(48) RGB triplets */
function encodeGIF(frames, palette, w, h) {
  const parts = [];
  const push = b => parts.push(b instanceof Uint8Array ? b : new Uint8Array(b));
  push(new TextEncoder().encode('GIF89a'));
  // Logical screen descriptor: GCT flag (0x80), 7-bit colour resolution (0x70),
  // GCT size = 3 -> 2^(3+1) = 16 entries (matches our 16-colour C64 palette).
  push([w & 255, w >> 8, h & 255, h >> 8, 0xf3, 0, 0]);
  push(palette);
  // Netscape looping extension (infinite loop)
  push([0x21, 0xff, 0x0b]);
  push(new TextEncoder().encode('NETSCAPE2.0'));
  push([0x03, 0x01, 0x00, 0x00, 0x00]);

  for (const f of frames) {
    const delay = Math.max(2, Math.min(65535, f.delayCs || 12));
    // Graphic control extension
    push([0x21, 0xf9, 0x04, 0x04, delay & 255, delay >> 8, 0x00, 0x00]);
    // Image descriptor
    push([0x2c, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0x00]);
    push([0x04]); // minCodeSize = 4 (16 colours)
    const data = lzw(f.indices, 4);
    for (const c of chunks(data)) push(c);
  }
  push([0x3b]); // trailer

  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

window.MPGif = { encodeGIF, makePalette };
})();
