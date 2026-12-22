// The search index. MiniSearch over book text, highlights, notes and saved words.
// This file runs inside a web worker. If workers are not available it runs on the main thread instead.
import { stem, tokenize } from './stem.js';

const DB_NAME = 'margin-search';
const VERSION = 3;
let MiniSearch = null;
let mini = null;
let manifest = { books: {}, mine: [] };
let saveTimer = null;

const options = {
  fields: ['text', 'note'],
  storeFields: ['kind', 'bookId', 'ci', 'start', 'len', 'ref'],
  tokenize,
  // every word is kept twice, as written and as its stem
  processTerm: (term) => {
    const raw = term.toLowerCase().replace(/[’']/g, '');
    if (!raw) return null;
    const s = stem(raw);
    return s && s !== raw ? [raw, s] : raw;
  }
};

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function kvGet(key) {
  const d = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const r = d.transaction('kv').objectStore('kv').get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } finally { d.close(); }
}
async function kvSet(key, value) {
  const d = await idb();
  try {
    await new Promise((resolve, reject) => {
      const tx = d.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally { d.close(); }
}

export async function init(libUrl) {
  if (mini) return status();
  MiniSearch = (await import(libUrl)).default;
  try {
    const saved = await kvGet('index');
    if (saved && saved.version === VERSION && saved.json) {
      mini = MiniSearch.loadJSON(saved.json, options);
      manifest = saved.manifest || manifest;
    }
  } catch (err) { mini = null; }
  if (!mini) { mini = new MiniSearch(options); manifest = { books: {}, mine: [] }; }
  return status();
}

export const status = () => ({ books: Object.keys(manifest.books), docs: mini ? mini.documentCount : 0 });

function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { save().catch(() => {}); }, 2500);
}
export async function save() {
  clearTimeout(saveTimer);
  if (!mini) return;
  await kvSet('index', { version: VERSION, json: JSON.stringify(mini), manifest });
}

function drop(ids) {
  const have = (ids || []).filter((id) => mini.has(id));
  if (have.length) mini.discardAll(have);
}

export function addBook(bookId, docs) {
  drop(manifest.books[bookId]);
  const fresh = docs.filter((d) => !mini.has(d.id));
  mini.addAll(fresh);
  manifest.books[bookId] = fresh.map((d) => d.id);
  saveSoon();
  return status();
}
export function removeBook(bookId) {
  drop(manifest.books[bookId]);
  delete manifest.books[bookId];
  saveSoon();
  return status();
}
// Highlights, notes and saved words are few, so they are simply replaced as a set.
export function setMine(docs) {
  drop(manifest.mine);
  mini.addAll(docs);
  manifest.mine = docs.map((d) => d.id);
  saveSoon();
  return status();
}

export function query(text, { bookId = null, limit = 600 } = {}) {
  const t0 = performance.now();
  const words = tokenize(text).map((w) => w.toLowerCase().replace(/[’']/g, '')).filter(Boolean);
  if (!words.length) return { ms: 0, hits: [], words: [], terms: [] };
  const raw = { tokenize: (s) => [s], processTerm: (t) => t };
  const tree = {
    combineWith: 'AND',
    queries: words.map((w) => ({
      combineWith: 'OR',
      queries: [
        { queries: [w], prefix: true, fuzzy: w.length > 4 ? 0.2 : false, ...raw },
        { queries: [stem(w)], prefix: false, fuzzy: false, ...raw }
      ]
    }))
  };
  const res = mini.search(tree, { ...raw, boost: { note: 1.2 }, filter: bookId ? (r) => r.bookId === bookId : undefined });
  const hits = res.slice(0, limit).map((r) => ({ id: r.id, kind: r.kind, bookId: r.bookId, ci: r.ci, start: r.start, len: r.len, ref: r.ref, score: r.score }));
  // the index terms that matched, so that a typo still marks the right words in the snippet
  const terms = [...new Set(res.slice(0, limit).flatMap((r) => r.terms))].slice(0, 400);
  return { ms: performance.now() - t0, total: res.length, hits, words, terms };
}

export async function reset() {
  mini = new MiniSearch(options);
  manifest = { books: {}, mine: [] };
  await save();
  return status();
}
