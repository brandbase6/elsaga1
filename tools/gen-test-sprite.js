/* Throwaway generator for PLACEHOLDER unit sprites, so we can verify the rotate-to-
 * face + idle/attack-flip pipeline before real art exists. Writes a clearly-directional
 * arrow (apex = "forward = up") to img/units/. Replace these PNGs with real art anytime
 * (same filenames). Run: node tools/gen-test-sprite.js */
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

// --- minimal CRC32 + PNG (8-bit RGBA) encoder ---
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function png(w, h, draw) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const px = draw(x, y); const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = px[0]; raw[o + 1] = px[1]; raw[o + 2] = px[2]; raw[o + 3] = px[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// point-in-triangle
function inTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

const S = 128, C = S / 2;
function make(color, weaponLen) {
  return png(S, S, (x, y) => {
    // body triangle pointing UP (apex near top = forward)
    if (inTri(x, y, C, C - 42, C - 26, C + 34, C + 26, C + 34)) return [...color, 255];
    // a "weapon" bar sticking forward (up) from the apex — longer in the attack frame
    if (x >= C - 4 && x <= C + 4 && y >= C - 42 - weaponLen && y <= C - 42) return [60, 40, 25, 255];
    return [0, 0, 0, 0]; // transparent
  });
}
const dir = path.join(__dirname, '..', 'img', 'units');
fs.writeFileSync(path.join(dir, 'ranger.png'), make([46, 46, 46], 10));          // idle: black-ish elf, short bow
fs.writeFileSync(path.join(dir, 'ranger_attack.png'), make([210, 120, 40], 30)); // attack: orange + drawn bow
console.log('wrote placeholder ranger.png + ranger_attack.png to img/units/');
