// Makes speech away from the page, so page turns stay smooth while the next sentence is prepared.
import { FILES, PART, CACHE, RUNTIME, partKey } from './files.js';

// Some iPads refuse the largest memory the speech runtime asks for. Ask again for less.
const Memory = WebAssembly.Memory;
WebAssembly.Memory = new Proxy(Memory, {
  construct(target, [d]) {
    let err;
    for (const maximum of [d.maximum, 49152, 32768, 24576, 16384]) {
      if (maximum && (maximum > d.maximum || maximum < d.initial)) continue;
      try { const m = new target({ ...d, maximum }); heap = m; return m; } catch (e) { err = e; }
    }
    throw err;
  }
});
let heap = null;

const jobs = [];
let ort = null, S = null, busy = false, loading = null;
const styles = new Map();

async function file(id) {
  const f = FILES.find((x) => x.id === id);
  const cache = await caches.open(CACHE);
  const out = new Uint8Array(f.size);
  for (let n = 0; n < f.parts.length; n++) {
    const res = await cache.match(partKey(id, n));
    if (!res) throw new Error('missing ' + id);
    out.set(new Uint8Array(await res.arrayBuffer()), n * PART);
  }
  return out;
}
const json = async (id) => JSON.parse(new TextDecoder().decode(await file(id)));

async function load() {
  ort = await import(RUNTIME);
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  ort.env.wasm.wasmBinary = await file('ort.wasm');
  const cfg = await json('tts.json');
  const index = await json('unicode_indexer.json');
  const open = async (id) => ort.InferenceSession.create(await file(id), { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false });
  // the biggest goes first, so the memory it needed for reading is used again by the rest
  const sound = await open('vector_estimator.onnx');
  const vocoder = await open('vocoder.onnx');
  const text = await open('text_encoder.onnx');
  const length = await open('duration_predictor.onnx');
  ort.env.wasm.wasmBinary = undefined;
  const chunk = cfg.ttl.chunk_compress_factor;
  S = { index, sound, vocoder, text, length, rate: cfg.ae.sample_rate, dim: cfg.ttl.latent_dim * chunk, hop: cfg.ae.base_chunk_size * chunk };
}
const ready = () => loading || (loading = load());

async function styleOf(voice) {
  if (!styles.has(voice)) {
    const j = await json(voice + '.json');
    const T = (o) => new ort.Tensor('float32', Float32Array.from(o.data.flat(9)), o.dims);
    styles.clear();
    styles.set(voice, { sound: T(j.style_ttl), length: T(j.style_dp) });
  }
  return styles.get(voice);
}
const noise = (n) => { const a = new Float32Array(n); for (let i = 0; i < n; i += 2) { const r = Math.sqrt(-2 * Math.log(Math.max(1e-7, Math.random()))), w = 2 * Math.PI * Math.random(); a[i] = r * Math.cos(w); if (i + 1 < n) a[i + 1] = r * Math.sin(w); } return a; };

async function make({ text, voice, speed, steps }) {
  const st = await styleOf(voice);
  const { index, dim, hop, rate } = S;
  const ids = [];
  for (const c of `<en>${text.normalize('NFKD')}</en>`) { const k = index[c.codePointAt(0)]; if (k !== undefined && k !== null && k >= 0) ids.push(BigInt(k)); }
  const n = ids.length;
  const F = (a, d) => new ort.Tensor('float32', a, d);
  const text_ids = new ort.Tensor('int64', BigInt64Array.from(ids), [1, n]);
  const text_mask = F(new Float32Array(n).fill(1), [1, 1, n]);
  const seconds = (await S.length.run({ text_ids, style_dp: st.length, text_mask })).duration.data[0] / speed;
  const { text_emb } = await S.text.run({ text_ids, style_ttl: st.sound, text_mask });
  const len = Math.max(1, Math.ceil(seconds * rate / hop));
  const latent_mask = F(new Float32Array(len).fill(1), [1, 1, len]);
  let x = noise(dim * len);
  for (let k = 0; k < steps; k++) {
    x = (await S.sound.run({ noisy_latent: F(x, [1, dim, len]), text_emb, style_ttl: st.sound, latent_mask, text_mask, current_step: F(Float32Array.of(k), [1]), total_step: F(Float32Array.of(steps), [1]) })).denoised_latent.data;
  }
  const wav = (await S.vocoder.run({ latent: F(x, [1, dim, len]) })).wav_tts.data;
  return tidy(wav.subarray(0, Math.min(wav.length, Math.floor(seconds * rate))), rate);
}

// Cuts the silence off both ends, evens out the loudness and softens the edges so nothing clicks.
function tidy(a, rate) {
  const w = Math.round(rate * 0.01);
  const loud = (i) => { let s = 0; const e = Math.min(a.length, i + w); for (let k = i; k < e; k++) s += a[k] * a[k]; return Math.sqrt(s / w) > 0.0035; };
  let from = 0, to = a.length;
  while (from + w < to && !loud(from)) from += w;
  while (to - w > from && !loud(to - w)) to -= w;
  from = Math.max(0, from - w * 3); to = Math.min(a.length, to + w * 7);
  const out = a.slice(from, to);
  let sum = 0, n = 0, peak = 0;
  for (let i = 0; i < out.length; i++) { const v = Math.abs(out[i]); if (v > peak) peak = v; if (v > 0.01) { sum += v * v; n++; } }
  const gain = Math.min(6, 0.13 / Math.max(0.01, Math.sqrt(sum / Math.max(1, n))), 0.94 / Math.max(0.01, peak));
  const fade = Math.min(Math.round(rate * 0.008), out.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] *= gain * Math.min(1, i / fade, (out.length - 1 - i) / fade);
  return out;
}

async function run() {
  if (busy) return;
  busy = true;
  while (jobs.length) {
    const job = jobs.shift();
    try {
      await ready();
      const t = performance.now();
      const audio = await make(job);
      postMessage({ type: 'made', id: job.id, audio, rate: S.rate, ms: performance.now() - t }, [audio.buffer]);
    } catch (err) { postMessage({ type: 'failed', id: job.id, message: String(err && err.message || err), fatal: !S }); }
  }
  busy = false;
}

self.onmessage = async ({ data }) => {
  if (data.type === 'load') {
    try { await ready(); postMessage({ type: 'ready', heap: heap ? heap.buffer.byteLength : 0 }); } catch (err) { postMessage({ type: 'broken', message: String(err && err.message || err) }); }
  } else if (data.type === 'make') { jobs.push(data); run(); }
  else if (data.type === 'drop') jobs.length = 0;
};
