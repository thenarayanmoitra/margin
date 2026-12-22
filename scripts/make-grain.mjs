// Draws the faint paper grain behind the page. One small grey picture that repeats without a seam.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
const N = 192;
let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = Float32Array.from({ length: N * N }, () => rnd() * 2 - 1);
const at = (a, x, y) => a[((y + N) % N) * N + ((x + N) % N)];
// two sizes of softness, wrapped at the edges, with a slight sideways lay like real paper
const blur = (a, rx, ry) => { const o = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0, n = 0; for (let j = -ry; j <= ry; j++) for (let i = -rx; i <= rx; i++) { s += at(a, x + i, y + j); n++; } o[y * N + x] = s / Math.sqrt(n); } return o; };
const fine = blur(noise, 1, 0), soft = blur(noise, 2, 2);
const raw = Buffer.alloc((N * 2 + 1) * N);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const v = fine[y * N + x] * 0.55 + soft[y * N + x] * 0.6;
  const o = y * (N * 2 + 1) + 1 + x * 2;
  raw[o] = v > 0 ? 255 : 60; raw[o + 1] = Math.min(34, Math.round(Math.abs(v) * (v > 0 ? 26 : 11)));
}
const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
const head = Buffer.alloc(13); head.writeUInt32BE(N, 0); head.writeUInt32BE(N, 4); head[8] = 8; head[9] = 4;
mkdirSync('assets/paper', { recursive: true });
writeFileSync('assets/paper/grain.png', Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
