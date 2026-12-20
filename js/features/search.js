// Search everything. Talks to the index in its worker, keeps the index in step with the library,
// and turns raw hits into grouped results with snippets.
import { LIBS } from '../lib.js';
import { list, getBookContent, getChapterHtml } from '../db.js';
import { bus } from '../bus.js';
import { chapterText } from '../import/clean.js';
import { stem, tokensWithPositions } from './stem.js';
import { getLayout, pageOf } from './pace.js';
import { debounce } from '../util.js';
import { esc } from '../ui.js';

const BLOCK = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'TD', 'TH', 'FIGCAPTION', 'DT', 'DD', 'DIV']);
const MAX_CHUNK = 900;

// ---- the worker ----
let worker = null, local = null, seq = 0, ready = null;
const waiting = new Map();
export const state = { indexing: false, done: 0, total: 0 };

async function call(type, ...args) {
  if (local) return local[type](...args);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, type, args });
  });
}

async function start() {
  try {
    worker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.error) w.reject(new Error(e.data.error)); else w.resolve(e.data.result);
    };
    const failed = new Promise((resolve, reject) => { worker.onerror = (e) => reject(new Error(e.message || 'worker failed')); });
    await Promise.race([call('init', LIBS.minisearch), failed, new Promise((resolve, reject) => setTimeout(() => reject(new Error('worker timeout')), 12000))]);
    worker.onerror = (e) => console.warn('Search worker', e.message);
  } catch (err) {
    // No module workers here. The same engine runs on this thread instead.
    console.warn('Search runs without a worker', err.message);
    if (worker) { try { worker.terminate(); } catch (e) { /* fine */ } }
    for (const w of waiting.values()) w.reject(new Error('worker gone'));
    waiting.clear();
    worker = null;
    local = await import('./search-engine.js');
    await local.init(LIBS.minisearch);
  }
}

// ---- turning a chapter into pieces to index ----
// Offsets are positions in the chapter text, the same ones the reader uses.
export function chapterChunks(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const walker = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT);
  const blocks = [];
  let pos = 0, last = null, cur = null, n;
  while ((n = walker.nextNode())) {
    let el = n.parentNode;
    while (el && el !== t.content && !BLOCK.has(el.tagName)) el = el.parentNode;
    if (el !== last || !cur) { cur = { start: pos, text: '' }; blocks.push(cur); last = el; }
    cur.text += n.data;
    pos += n.data.length;
  }
  const chunks = [];
  let open = null;
  const push = (c) => { if (c.text.trim()) chunks.push(c); };
  for (const b of blocks) {
    if (!b.text.trim()) continue;
    if (b.text.length > MAX_CHUNK) {
      if (open) { push(open); open = null; }
      let at = 0;
      while (at < b.text.length) {
        let end = Math.min(b.text.length, at + MAX_CHUNK);
        if (end < b.text.length) {
          const cut = b.text.lastIndexOf('. ', end);
          end = cut > at + 300 ? cut + 2 : (b.text.lastIndexOf(' ', end) > at + 300 ? b.text.lastIndexOf(' ', end) + 1 : end);
        }
        push({ start: b.start + at, text: b.text.slice(at, end) });
        at = end;
      }
    } else if (open && open.text.length < 160 && open.text.length + b.text.length <= MAX_CHUNK && b.start === open.start + open.text.length) {
      open.text += b.text; open.joins.push(open.text.length - b.text.length);
    } else {
      if (open) push(open);
      open = { start: b.start, text: b.text, joins: [] };
    }
  }
  if (open) push(open);
  return chunks;
}

async function bookDocs(book) {
  const rows = await getBookContent(book.id);
  const docs = [];
  for (const row of rows) {
    for (const c of chapterChunks(row.html || '')) {
      docs.push({ id: `p:${book.id}:${row.chapterIndex}:${c.start}`, kind: 'book', bookId: book.id, ci: row.chapterIndex, start: c.start, len: c.text.length, text: c.text });
    }
  }
  return docs;
}

async function mineDocs() {
  const books = new Set((await list('books')).map((b) => b.id));
  const docs = [];
  for (const h of await list('highlights')) {
    if (h.kind === 'bookmark' || !h.text || !books.has(h.bookId)) continue;
    docs.push({ id: 'h:' + h.id, kind: 'mine', bookId: h.bookId, ci: h.chapterIndex, start: h.start, len: h.end - h.start, ref: h.id, text: h.text, note: h.note || '' });
  }
  for (const w of await list('words')) {
    docs.push({ id: 'w:' + w.id, kind: 'word', bookId: w.bookId || null, ci: w.chapterIndex, start: w.offset, len: (w.word || '').length, ref: w.id, text: w.word, note: w.meaning || '' });
  }
  return docs;
}

const idle = () => new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 600 }) : setTimeout(r, 80)));

// Brings the index in step with the library. Safe to call often.
let syncing = null, again = false;
export function syncIndex() {
  if (syncing) { again = true; return syncing; }
  syncing = (async () => {
    try {
      if (!ready) ready = start();
      await ready;
      do {
        again = false;
        const st = await call('status');
        const books = (await list('books')).filter((b) => !b.fixed);
        const want = new Set(books.map((b) => b.id));
        for (const id of st.books) if (!want.has(id)) await call('removeBook', id);
        const todo = books.filter((b) => !st.books.includes(b.id));
        state.indexing = todo.length > 0; state.done = 0; state.total = todo.length;
        if (todo.length) bus.emit('search-index', state);
        for (const b of todo) {
          await idle();
          await call('addBook', b.id, await bookDocs(b));
          state.done++;
          bus.emit('search-index', state);
        }
        await call('setMine', await mineDocs());
        state.indexing = false;
        bus.emit('search-index', state);
      } while (again);
    } catch (err) {
      console.error('Search index', err);
      state.indexing = false;
    } finally { syncing = null; }
  })();
  return syncing;
}

const mineSoon = debounce(() => syncIndex(), 1500);
export function watchLibrary() {
  bus.on('book-added', () => syncIndex());
  bus.on('reindex', () => mineSoon());
  bus.on('change', ({ table }) => { if (table === 'books' || table === 'highlights' || table === 'words') mineSoon(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && ready) call('save').catch(() => {}); });
}

// ---- snippets ----
// m is { words, terms }. words are what was typed, terms are the index terms that matched.
function matcher(m) {
  const words = m.words || [];
  const stems = words.map((w) => stem(w));
  const terms = m.terms instanceof Set ? m.terms : new Set(m.terms || []);
  return (token) => {
    const low = token.toLowerCase().replace(/[’']/g, '');
    const s = stem(low);
    for (let i = 0; i < words.length; i++) { if (low.startsWith(words[i]) || s === stems[i]) return true; }
    return terms.has(low) || terms.has(s);
  };
}

// Cuts a short piece of text around the first match and marks every match in it.
export function snippet(text, m, { width = 112 } = {}) {
  const isMatch = matcher(m);
  const tokens = tokensWithPositions(text);
  const hits = tokens.filter((t) => isMatch(t.text));
  const forms = [...new Set(hits.map((t) => t.text.toLowerCase()))];
  const first = hits[0] || null;
  let from = 0, to = text.length;
  if (text.length > width + 40) {
    const centre = first ? first.start : 0;
    from = Math.max(0, centre - Math.round(width * 0.35));
    if (from > 0) { const sp = text.indexOf(' ', from); from = sp !== -1 && sp < centre ? sp + 1 : from; }
    to = Math.min(text.length, from + width);
    if (to < text.length) { const sp = text.lastIndexOf(' ', to); if (sp > from + 40) to = sp; }
  }
  let out = from > 0 ? '…' : '';
  let at = from;
  for (const h of hits) {
    if (h.start < from || h.end > to) continue;
    out += esc(text.slice(at, h.start)) + '<mark>' + esc(text.slice(h.start, h.end)) + '</mark>';
    at = h.end;
  }
  out += to < text.length ? esc(text.slice(at, to).replace(/[\s,;:]+$/, '')) + '…' : esc(text.slice(at, to)).replace(/\s+$/, '');
  return { html: out.replace(/\s+/g, ' '), first, forms };
}

export function markAll(text, m) {
  const isMatch = matcher(m);
  let out = '', at = 0;
  for (const t of tokensWithPositions(text)) {
    if (!isMatch(t.text)) continue;
    out += esc(text.slice(at, t.start)) + '<mark>' + esc(text.slice(t.start, t.end)) + '</mark>';
    at = t.end;
  }
  return out + esc(text.slice(at));
}

// ---- searching ----
const textCache = new Map();
async function chapterTextOf(bookId, ci) {
  const key = bookId + ':' + ci;
  if (!textCache.has(key)) {
    if (textCache.size > 60) textCache.delete(textCache.keys().next().value);
    textCache.set(key, chapterText((await getChapterHtml(bookId, ci)) || ''));
  }
  return textCache.get(key);
}

// Fills in the snippet, page and link target for one hit in a book.
export async function fillHit(hit, book, m) {
  if (hit.html) return hit;
  const text = (await chapterTextOf(book.id, hit.ci)).slice(hit.start, hit.start + hit.len);
  const s = snippet(text, m);
  const layout = await getLayout(book.id);
  hit.html = s.html;
  hit.forms = s.forms;
  hit.at = hit.start + (s.first ? s.first.start : 0);
  hit.flash = s.first ? s.first.end - s.first.start : 0;
  hit.page = pageOf(book, layout, hit.ci, hit.at);
  return hit;
}

export async function searchAll(text, { bookId = null } = {}) {
  const t0 = performance.now();
  if (!ready) ready = start();
  await ready;
  const res = await call('query', text, { bookId });
  const books = new Map((await list('books')).map((b) => [b.id, b]));
  const groups = new Map();
  const mineIds = [], wordIds = [];
  for (const h of res.hits) {
    if (h.kind === 'book') {
      const book = books.get(h.bookId);
      if (!book) continue;
      if (!groups.has(h.bookId)) groups.set(h.bookId, { book, hits: [], best: h.score });
      groups.get(h.bookId).hits.push(h);
    } else if (h.kind === 'mine') mineIds.push(h.ref);
    else if (h.kind === 'word') wordIds.push(h.ref);
  }
  for (const g of groups.values()) g.hits.sort((a, b) => a.ci - b.ci || a.start - b.start);
  const bookGroups = [...groups.values()].sort((a, b) => b.best - a.best);
  const hl = new Map((await list('highlights')).map((h) => [h.id, h]));
  const wd = new Map((await list('words')).map((w) => [w.id, w]));
  const mine = mineIds.map((id) => hl.get(id)).filter((h) => h && books.has(h.bookId) && (!bookId || h.bookId === bookId)).map((h) => ({ highlight: h, book: books.get(h.bookId) }));
  const words = wordIds.map((id) => wd.get(id)).filter((w) => w && (!bookId || w.bookId === bookId)).map((w) => ({ word: w, book: books.get(w.bookId) || null }));
  const bookCount = bookGroups.reduce((n, g) => n + g.hits.length, 0);
  return { words: res.words, match: { words: res.words, terms: new Set(res.terms) }, books: bookGroups, mine, saved: words, counts: { books: bookCount, mine: mine.length, words: words.length, all: bookCount + mine.length + words.length }, seconds: (performance.now() - t0) / 1000 };
}

export const resetIndex = async () => { if (!ready) ready = start(); await ready; await call('reset'); return syncIndex(); };
