// Word meanings from the free dictionary at dictionaryapi.dev. No key, no account.
// Every answer is kept on the device, so a word looked up once works offline afterwards.
import { getCachedWord, cacheWord, getMeta, setMeta } from '../db.js';

const API = 'https://api.dictionaryapi.dev/api/v2/entries/en/';

export const cleanWord = (w) => String(w || '').toLowerCase().replace(/[’‘]/g, "'")
  .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/'s$/, '');

// Plainer forms to try when the dictionary does not know the word as written.
export function plainForms(w) {
  const out = [];
  const add = (x) => { if (x && x.length > 2 && x !== w && !out.includes(x)) out.push(x); };
  if (w.endsWith('ies')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('es')) add(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss')) add(w.slice(0, -1));
  if (w.endsWith('ied')) add(w.slice(0, -3) + 'y');
  if (w.endsWith('ed')) { add(w.slice(0, -2)); add(w.slice(0, -1)); if (/(.)\1ed$/.test(w)) add(w.slice(0, -3)); }
  if (w.endsWith('ing')) { add(w.slice(0, -3)); add(w.slice(0, -3) + 'e'); if (/(.)\1ing$/.test(w)) add(w.slice(0, -4)); }
  if (w.endsWith('ly')) add(w.slice(0, -2));
  if (w.endsWith('est')) { add(w.slice(0, -3)); add(w.slice(0, -2)); }
  if (w.endsWith('er')) { add(w.slice(0, -2)); add(w.slice(0, -1)); }
  if (w.includes('-')) add(w.split('-').pop());
  return out;
}

function parse(entries, asked) {
  const first = entries[0] || {};
  let phonetic = first.phonetic || '';
  let origin = '';
  const senses = [];
  for (const e of entries) {
    if (!phonetic) phonetic = e.phonetic || ((e.phonetics || []).find((p) => p.text) || {}).text || '';
    if (!origin && e.origin) origin = e.origin;
    for (const m of e.meanings || []) {
      for (const d of (m.definitions || []).slice(0, 2)) {
        if (d.definition) senses.push({ partOfSpeech: m.partOfSpeech || '', meaning: d.definition, example: d.example || '' });
      }
    }
  }
  if (!senses.length) return null;
  return {
    status: 'ok', asked, word: first.word || asked, phonetic,
    partOfSpeech: senses[0].partOfSpeech, meaning: senses[0].meaning, origin,
    more: senses.slice(1, 5)
  };
}

async function fetchWord(w) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const res = await fetch(API + encodeURIComponent(w), { signal: ctrl.signal });
    if (res.status === 404) return { missing: true };
    if (!res.ok) return { failed: true };
    const data = await res.json();
    return Array.isArray(data) ? { entries: data } : { missing: true };
  } catch (err) {
    return { failed: true };
  } finally { clearTimeout(timer); }
}

// Returns { status } where status is ok, missing (no such word) or offline (could not ask).
export async function lookup(raw) {
  const asked = cleanWord(raw);
  if (!asked) return { status: 'missing', asked, word: asked };
  const cached = await getCachedWord(asked);
  if (cached && cached.payload && (cached.payload.status === 'ok' || Date.now() - new Date(cached.fetchedAt).getTime() < 14 * 86400000)) return cached.payload;
  if (navigator.onLine === false) return { status: 'offline', asked, word: asked };
  let failed = false;
  for (const w of [asked, ...plainForms(asked)].slice(0, 5)) {
    const r = await fetchWord(w);
    if (r.failed) { failed = true; break; }
    if (r.entries) {
      const payload = parse(r.entries, asked);
      if (payload) { await cacheWord(asked, payload); return payload; }
    }
  }
  if (failed) return { status: 'offline', asked, word: asked };
  const miss = { status: 'missing', asked, word: asked };
  await cacheWord(asked, miss);
  return miss;
}

// Counts every look up by year, for the word of the year.
export async function bumpLookup(word, now = new Date()) {
  const key = 'lookups:' + now.getFullYear();
  const map = await getMeta(key, {});
  map[word] = (map[word] || 0) + 1;
  await setMeta(key, map);
  return map[word];
}
export const lookupsFor = (year) => getMeta('lookups:' + year, {});
