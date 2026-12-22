// The natural voices from the page's side. Fetching them once, keeping them, and asking the worker for speech.
import { FILES, TOTAL, PART, CACHE, LIBS_CACHE, RUNTIME, READY_KEY, VOICES, partKey } from './files.js';
import { bus } from '../bus.js';

export { VOICES, TOTAL };
export const voiceById = (id) => VOICES.find((v) => v.id === id) || VOICES[0];
const AC = window.AudioContext || window.webkitAudioContext;
export const supported = () => !!(AC && window.WebAssembly && window.Worker && window.caches && window.crypto && crypto.subtle && window.BigInt64Array);

// ---- the files on this device ----

export async function installed() {
  if (!supported()) return false;
  try { return !!(await (await caches.open(CACHE)).match(READY_KEY)); } catch (err) { return false; }
}
const hex = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);

export const fetching = { on: false, done: 0, total: TOTAL, error: null, stop: null };
const tell = () => bus.emit('voice', fetching);

async function piece(f, n, signal) {
  const from = n * PART, to = Math.min(f.size, from + PART) - 1;
  let last;
  for (let tries = 0; tries < 4; tries++) {
    if (signal.aborted) throw new Error('stopped');
    try {
      const res = await fetch(f.url, f.parts.length > 1 ? { headers: { Range: `bytes=${from}-${to}` }, signal } : { signal });
      if (!res.ok) throw new Error('answer ' + res.status);
      let buf = await res.arrayBuffer();
      if (buf.byteLength === f.size && f.parts.length > 1) buf = buf.slice(from, to + 1);   // the whole file came instead of a piece
      if (await hex(buf) !== f.parts[n]) throw new Error('changed on the way');
      return buf;
    } catch (err) { last = err; if (signal.aborted) throw new Error('stopped'); await new Promise((r) => setTimeout(r, 700 * (tries + 1) ** 2)); }
  }
  throw last;
}

// Fetches what is still missing. It can be stopped and carried on later without starting again.
export async function download() {
  if (fetching.on) return false;
  const ctl = new AbortController();
  Object.assign(fetching, { on: true, done: 0, error: null, stop: () => ctl.abort() });
  tell();
  let lock = null;
  try { if (navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch (err) { /* the screen may dim, the download goes on */ }
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (quota && quota - usage < TOTAL * 1.15) throw new Error('space');
    }
    const cache = await caches.open(CACHE);
    const libs = await caches.open(LIBS_CACHE);
    if (!await libs.match(RUNTIME)) { const res = await fetch(RUNTIME, { mode: 'cors', signal: ctl.signal }); if (!res.ok) throw new Error('answer ' + res.status); await libs.put(RUNTIME, res); }
    const todo = [];
    for (const f of FILES) for (let n = 0; n < f.parts.length; n++) {
      const size = Math.min(PART, f.size - n * PART);
      if (await cache.match(partKey(f.id, n))) fetching.done += size; else todo.push({ f, n, size });
    }
    tell();
    const line = async () => {
      while (todo.length) {
        const { f, n, size } = todo.shift();
        const buf = await piece(f, n, ctl.signal);
        await cache.put(partKey(f.id, n), new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) } }));
        fetching.done += size; tell();
      }
    };
    const lines = await Promise.allSettled([line(), line()]);
    const bad = lines.find((r) => r.status === 'rejected');
    if (bad) throw bad.reason;
    await cache.put(READY_KEY, new Response('ready'));
    localStorage.removeItem(TRY);
    return true;
  } catch (err) {
    if (err.message !== 'stopped' && err.name !== 'AbortError') {
      console.warn('Voices', err);
      fetching.error = err.message === 'space' || /Quota/i.test(err.name) ? 'There is not enough free space on this device.' : navigator.onLine === false ? 'You are offline. What has arrived so far is kept.' : 'The download stopped. What has arrived so far is kept.';
    }
    return false;
  } finally {
    fetching.on = false; fetching.stop = null;
    if (lock) lock.release().catch(() => {});
    tell();
  }
}
export async function removeVoices() { rest(); fetching.done = 0; fetching.error = null; await caches.delete(CACHE); tell(); }

// ---- making speech ----

// A mark is left before the voice is loaded and taken away once it has spoken. If the iPad ran out of memory
// and closed the page, the mark is still there. After two of those Margin goes back to the iPad voice.
const TRY = 'margin-voice-try';
const tries = () => Number(localStorage.getItem(TRY) || 0);
export const tooMuch = () => tries() >= 2;
export const tryAgain = () => localStorage.removeItem(TRY);

let worker = null, waiting = new Map(), nextId = 1, idle = null, marked = false;
export const pace = { steps: 5, speed: 0, count: 0, heap: 0 };
export let ctx = null;

// Must be called from a tap, or the browser keeps the sound off.
export function wake() {
  if (!AC) return null;
  if (!ctx || ctx.state === 'closed') ctx = new AC();
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (err) { /* older iPadOS */ }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}
const unmark = () => { if (marked) { marked = false; localStorage.setItem(TRY, String(Math.max(0, tries() - 1))); } };
window.addEventListener('pagehide', unmark);

function open() {
  clearTimeout(idle);
  if (worker) return worker;
  localStorage.setItem(TRY, String(tries() + 1)); marked = true;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const mine = worker;
  const fail = (message) => { if (worker !== mine) return; const all = [...waiting.values()]; waiting = new Map(); marked = false; rest(); for (const w of all) w.reject(new Error(message)); };
  worker.onerror = (e) => fail(e.message || 'voice');
  worker.onmessage = ({ data }) => {
    if (data.type === 'ready') { pace.heap = data.heap; return; }
    if (data.type === 'broken') { fail(data.message); return; }
    const w = waiting.get(data.id);
    if (data.type === 'made') {
      if (marked) { marked = false; localStorage.removeItem(TRY); }
      learn(data.audio.length / data.rate, data.ms / 1000);
    }
    if (!w) return;
    waiting.delete(data.id);
    if (data.type === 'made') w.resolve({ audio: data.audio, rate: data.rate }); else if (data.fatal) fail(data.message); else w.reject(new Error(data.message));
  };
  worker.postMessage({ type: 'load' });
  return worker;
}
// Uses finer steps only when the iPad has time to spare, and quicker ones when it does not.
function learn(seconds, took) {
  pace.count++;
  if (pace.count === 1) return;                     // the first one is always slow
  const now = seconds / took * pace.steps / 5;      // as if it had been five steps
  pace.speed = pace.speed ? pace.speed * 0.6 + now * 0.4 : now;
  pace.steps = pace.speed < 1.5 ? 3 : pace.speed > 3.4 ? 8 : 5;
}

export const warm = () => { open(); };
export function say(text, { voice = 'M5', speed = 1 } = {}) {
  const id = nextId++;
  const w = open();
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); w.postMessage({ type: 'make', id, text, voice, speed, steps: pace.steps }); });
}
// Forgets what was asked for but not made yet.
export function drop() { for (const w of waiting.values()) w.reject(new Error('dropped')); waiting = new Map(); if (worker) worker.postMessage({ type: 'drop' }); }
// The voice holds a lot of memory. Give it back when nobody is listening.
export function rest() { clearTimeout(idle); drop(); unmark(); if (worker) { worker.terminate(); worker = null; } }
export function restSoon(ms = 60000) { clearTimeout(idle); idle = setTimeout(rest, ms); }
export const stay = () => clearTimeout(idle);
