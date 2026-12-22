// Makes the ambient sounds for reading sessions from nothing but random numbers, filters and small models of
// drops, embers, waves and crickets. No recordings are used, so the result is ours to give away.
// Every sound is stereo, 40 seconds long and joins its own beginning. See assets/sounds/LICENSES.md.
// Run on a Mac: node scripts/make-sounds.mjs    (afconvert, which comes with macOS, packs them as AAC)
import { writeFileSync, mkdirSync, rmSync, mkdtempSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sounds');
const tmp = mkdtempSync(join(tmpdir(), 'margin-sounds-'));
mkdirSync(out, { recursive: true });
const SR = 44100, N = SR * 40, TAIL = SR * 2;      // the tail repeats the start, and the player folds it over the join

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const noise = (r) => { const y = new Float32Array(N); for (let i = 0; i < N; i++) y[i] = r() * 2 - 1; return y; };
// Filters run over the loop twice, so the end flows into the beginning.
function biquad(x, type, hz, q = 0.707) {
  const w = 2 * Math.PI * hz / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (type === 'lp') { b1 = 1 - c; b0 = b2 = b1 / 2; } else if (type === 'hp') { b1 = -(1 + c); b0 = b2 = -b1 / 2; } else { b0 = al; b1 = 0; b2 = -al; }
  const y = new Float32Array(N); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let k = 0; k < 2; k++) for (let i = 0; i < N; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
const lp = (x, hz, q) => biquad(x, 'lp', hz, q), hp = (x, hz, q) => biquad(x, 'hp', hz, q), bp = (x, hz, q) => biquad(x, 'bp', hz, q);
function brown(r) { const w = noise(r), y = new Float32Array(N); let s = 0; for (let k = 0; k < 2; k++) for (let i = 0; i < N; i++) { s = s * 0.9985 + w[i] * 0.04; y[i] = s; } return y; }
const level = (x, rms) => { let s = 0; for (const v of x) s += v * v; const g = rms / (Math.sqrt(s / x.length) || 1); for (let i = 0; i < x.length; i++) x[i] *= g; return x; };
const mix = (...xs) => { const y = new Float32Array(N); for (const x of xs) for (let i = 0; i < N; i++) y[i] += x[i]; return y; };
const shape = (x, f) => { for (let i = 0; i < N; i++) x[i] *= f(i / N, i); return x; };
// A slow drift made of whole turns, so it repeats exactly.
function drift(r, depth, turns) { const p = turns.map((t) => [t, r() * 6.283, 0.5 + r() * 0.5]); const all = p.reduce((s, q) => s + q[2], 0); return (t) => 1 + depth * p.reduce((s, [k, a, g]) => s + g * Math.sin(6.283185 * k * t + a), 0) / all; }
// Adds one short sound at a moment and a place between left and right.
function put(L, R, at, pan, grain) { const gl = Math.cos(pan * Math.PI / 2), gr = Math.sin(pan * Math.PI / 2), lag = Math.round((pan - 0.5) * 26); for (let i = 0; i < grain.length; i++) { L[(at + i + Math.max(0, lag)) % N] += grain[i] * gl; R[(at + i + Math.max(0, -lag)) % N] += grain[i] * gr; } }
// A small soft room.
function room(x, r, { size = 1, damp = 3200, wet = 0.25 }) {
  const y = new Float32Array(N);
  for (const [ms, g] of [[29.7, 0.74], [37.1, 0.72], [41.1, 0.7], [43.7, 0.68]]) {
    const d = Math.round(ms * size * (0.97 + r() * 0.06) * SR / 1000), buf = new Float32Array(d); let k = 0, s = 0; const a = 1 - Math.exp(-6.283 * damp / SR);
    for (let p = 0; p < 2; p++) for (let i = 0; i < N; i++) { const o = buf[k]; s += a * (o - s); buf[k] = x[i] + s * g; k = (k + 1) % d; if (p) y[i] += o * 0.25; }
  }
  for (let i = 0; i < N; i++) y[i] = x[i] * (1 - wet) + y[i] * wet;
  return y;
}
const blank = () => new Float32Array(N);

function rain() {
  const r = rng(11), side = [];
  const swell = drift(r, 0.16, [1, 2, 3, 5]);
  for (let c = 0; c < 2; c++) side.push(mix(
    level(shape(lp(hp(noise(r), 900), 7200), swell), 0.024),       // the fine spray
    level(lp(hp(noise(r), 250), 1500), 0.03),                       // rain on leaves and earth
    level(lp(brown(r), 160), 0.02)));                               // the weight of it, far away
  const L = blank(), R = blank();
  for (let k = 0; k < 40 * 150; k++) {                              // drops close by, each with its own small ring
    const f = 900 + r() ** 1.6 * 5200, tau = (0.0016 + r() * 0.005) * SR, a = 0.05 * r() ** 3 + 0.003, n = Math.ceil(tau * 6), g = new Float32Array(n), bend = 1 + r() * 0.25;
    for (let i = 0; i < n; i++) g[i] = a * Math.exp(-i / tau) * Math.sin(6.283185 * f * (1 + bend * 0.04 * i / n) * i / SR) * Math.min(1, i / 12);
    put(L, R, Math.floor(r() * N), 0.1 + r() * 0.8, g);
  }
  for (let k = 0; k < 40 * 3; k++) {                                // heavier drips from a gutter
    const f = 420 + r() * 700, tau = (0.012 + r() * 0.02) * SR, a = 0.016 + r() * 0.03, n = Math.ceil(tau * 5), g = new Float32Array(n);
    for (let i = 0; i < n; i++) g[i] = a * Math.exp(-i / tau) * Math.sin(6.283185 * (f * i / SR + 90 * (i / SR) ** 2 * 40)) * Math.min(1, i / 40);
    put(L, R, Math.floor(r() * N), 0.2 + r() * 0.6, g);
  }
  return [mix(side[0], room(L, r, { wet: 0.3 })), mix(side[1], room(R, r, { wet: 0.3 }))];
}

function fireplace() {
  const r = rng(23), side = [];
  const breathe = drift(r, 0.34, [3, 5, 8, 13, 21]), lick = drift(r, 0.5, [19, 31, 47, 71]);
  for (let c = 0; c < 2; c++) side.push(mix(
    level(shape(lp(brown(r), 210), (t) => breathe(t) * (0.8 + 0.2 * lick(t))), 0.05),       // the low roar of the flame
    level(shape(lp(hp(noise(r), 350), 1400), (t) => Math.max(0.1, lick(t))), 0.0035),        // flutter
    level(lp(hp(noise(r), 2600), 7000), 0.0009)));
  const L = blank(), R = blank();
  const crack = (a, bright) => { const tau = (0.0007 + r() * 0.0032) * SR, n = Math.ceil(tau * 9), g = new Float32Array(n), f = 700 + r() * bright, f2 = f * (1.7 + r()); for (let i = 0; i < n; i++) g[i] = a * Math.exp(-i / tau) * ((r() * 2 - 1) * 0.6 + Math.sin(6.283185 * f * i / SR) * 0.6 + Math.sin(6.283185 * f2 * i / SR) * 0.3) * Math.min(1, i / 5); return g; };
  let t = 0;
  while (t < 40) {                                                  // crackles come in little flurries with rests between
    t += 0.12 - Math.log(1 - r() * 0.98) * 0.42;
    const many = r() < 0.3 ? 4 + Math.floor(r() * 13) : 1 + Math.floor(r() * 3), pan = 0.25 + r() * 0.5; let at = t;
    for (let k = 0; k < many; k++) { put(L, R, Math.floor(at * SR) % N, Math.min(0.9, Math.max(0.1, pan + (r() - 0.5) * 0.2)), crack(0.05 + 0.34 * r() ** 2.8, 4200)); at += 0.006 + r() ** 2 * 0.09; }
  }
  for (let k = 0; k < 7; k++) {                                     // now and then a log settles
    const at = Math.floor((k * 5.7 + r() * 4) * SR) % N, n = Math.ceil(0.16 * SR), g = new Float32Array(n), f = 85 + r() * 60;
    for (let i = 0; i < n; i++) g[i] = 0.075 * Math.exp(-i / (0.03 * SR)) * Math.sin(6.283185 * f * i / SR) * Math.min(1, i / 60);
    const pan = 0.35 + r() * 0.3; put(L, R, at, pan, g); put(L, R, at + 300, pan, crack(0.3, 1800));
  }
  return [mix(side[0], room(L, r, { size: 1.2, damp: 2600, wet: 0.26 })), mix(side[1], room(R, r, { size: 1.2, damp: 2600, wet: 0.26 }))];
}

function sea() {
  const r = rng(37);
  // the loudness of each wave over time, a slow gathering, the break and a long run up the sand
  const waves = [[1.5, 1, 0.4], [10.2, 0.72, 0.62], [17.4, 0.95, 0.3], [26.6, 0.8, 0.56], [34.2, 0.66, 0.45]];
  const env = (from, peak, tail) => { const e = blank(); for (const [at, a] of waves) for (let i = 0; i < 12 * SR; i++) { const x = i / SR - from; const v = x < 0 ? 0 : x < peak ? (x / peak) ** 2.2 : Math.exp(-(x - peak) / tail); e[(Math.floor(at * SR) + i) % N] += v * a; } return e; };
  const body = env(0, 2.9, 1.5), crash = env(2.2, 0.75, 1.15), foam = env(2.8, 0.9, 2.5);
  const sides = [];
  for (let c = 0; c < 2; c++) {
    const lag = c * Math.round(0.13 * SR), e = (x) => (_, i) => x[(i + lag) % N];
    const a = level(shape(lp(brown(r), 420), e(body)), 0.052), b = level(shape(lp(hp(noise(r), 240), 2100), e(crash)), 0.036), d = level(shape(lp(hp(noise(r), 2000), 8200), e(foam)), 0.0145);
    sides.push(mix(a, b, d, level(lp(brown(r), 260), 0.017), level(lp(hp(noise(r), 500), 2600), 0.0035)));
  }
  return sides;
}

function garden() {
  const r = rng(41), L = blank(), R = blank();
  const air = drift(r, 0.4, [1, 2, 3, 4]);
  // each cricket keeps its own pitch, beat, distance and place
  for (const [f, gap, pulses, a, pan] of [[4310, 0.92, 3, 0.034, 0.22], [4620, 1.27, 4, 0.023, 0.76], [4080, 1.61, 3, 0.018, 0.55], [4850, 0.78, 2, 0.012, 0.9], [3890, 2.05, 5, 0.013, 0.08]]) {
    const beats = Math.round(40 / gap), every = N / beats, on = drift(r, 0.55, [2, 3, 5]);
    for (let b = 0; b < beats; b++) {
      if (r() < 0.07) continue;
      const at = Math.floor(b * every + (r() - 0.5) * 0.05 * SR + N) % N, loud = a * Math.max(0.15, on(b / beats)) * (0.85 + r() * 0.3), fp = f * (1 + (r() - 0.5) * 0.006);
      for (let p = 0; p < pulses; p++) { const n = Math.floor(0.019 * SR), g = new Float32Array(n); for (let i = 0; i < n; i++) g[i] = loud * Math.sin(Math.PI * i / n) ** 1.4 * (Math.sin(6.283185 * fp * i / SR) + 0.16 * Math.sin(6.283185 * fp * 2 * i / SR)) * (0.8 + 0.1 * p); put(L, R, at + Math.floor(p * 0.036 * SR), pan, g); }
    }
  }
  const wind = () => mix(level(shape(lp(hp(noise(r), 180), 900), air), 0.007), level(lp(brown(r), 240), 0.009), level(shape(lp(hp(noise(r), 1500), 4200), air), 0.0009));
  return [mix(wind(), room(L, r, { size: 1.9, damp: 5200, wet: 0.42 })), mix(wind(), room(R, r, { size: 1.9, damp: 5200, wet: 0.42 }))];
}

function hush() {
  const r = rng(53), shared = brown(r);
  return [0, 1].map(() => { const own = brown(r); const y = blank(); for (let i = 0; i < N; i++) y[i] = shared[i] * 0.55 + own[i] * 0.7; return lp(hp(y, 38), 900); });
}

function save(name, [L, R], rms) {
  let s = 0, peak = 0;
  for (let i = 0; i < N; i++) { s += L[i] * L[i] + R[i] * R[i]; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
  const g = Math.min(rms / Math.sqrt(s / (2 * N)), 0.92 / peak), n = N + TAIL, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(L[i % N] * g * 32767), 44 + i * 4); b.writeInt16LE(Math.round(R[i % N] * g * 32767), 46 + i * 4); }
  const wav = join(tmp, name + '.wav'), file = join(out, name + '.m4a');
  writeFileSync(wav, b);
  execFileSync('afconvert', ['-f', 'm4af', '-d', 'aac', '-b', '128000', '-q', '127', wav, file]);
  console.log(`${name}.m4a ${(statSync(file).size / 1024).toFixed(0)} KB, level ${(20 * Math.log10(Math.sqrt(s / (2 * N)) * g)).toFixed(1)} dB, peak ${(20 * Math.log10(peak * g)).toFixed(1)} dB`);
}
const ALL = { rain: [rain, 0.075], fireplace: [fireplace, 0.07], sea: [sea, 0.085], garden: [garden, 0.045], hush: [hush, 0.085] };
for (const name of process.argv[2] ? process.argv.slice(2) : Object.keys(ALL)) save(name, ALL[name][0](), ALL[name][1]);
rmSync(tmp, { recursive: true, force: true });
