// Margin's local database. Dexie over IndexedDB. Every read and write goes through here.
// Rule one: nothing the reader makes is ever lost. Deletes are soft, and are kept for 30 days.
import { LIBS } from './lib.js';
import { bus } from './bus.js';

const { default: Dexie } = await import(LIBS.dexie);

export const db = new Dexie('margin');

// Only add new versions below. Never change or remove an old one, so updates keep existing data.
db.version(1).stores({
  books: 'id, updatedAt, deletedAt, shelf',
  bookContent: 'id, bookId, [bookId+chapterIndex]',
  bookFiles: 'id, bookId',
  progress: 'id, bookId, updatedAt',
  highlights: 'id, bookId, [bookId+chapterIndex], updatedAt',
  inkStrokes: 'id, bookId, [bookId+chapterIndex], updatedAt',
  words: 'id, word, bookId, updatedAt',
  sessions: 'id, bookId, startedAt, updatedAt',
  dictionaryCache: 'id, &word',
  settings: 'id',
  meta: 'key',
  outbox: '[table+id], at',
  backups: 'id, createdAt'
});

// Tables that travel to the cloud as rows when sync is on.
export const SYNCED = ['books', 'progress', 'highlights', 'inkStrokes', 'words', 'sessions', 'settings'];
// Tables that hold what the reader made. Used by backup.
export const USER_TABLES = ['books', 'bookContent', 'progress', 'highlights', 'inkStrokes', 'words', 'sessions', 'settings'];

export const DEFAULT_SETTINGS = {
  id: 'main',
  name: 'Pratim',
  initials: 'PM',
  theme: 'paper',
  autoNight: false,          // no longer used. Kept so old backups and other devices still read well
  pageTurn: 'curl',          // curl, slide or still
  justify: false,
  font: 'literata',
  size: 21,
  lineSpacing: 1.65,
  dailyGoalMinutes: 30,
  nudgeTime: null,
  sessionDefaults: { minutes: 25, sound: 'rain', volume: 0.45, hideClock: true },
  lastBackupAt: null,
  latitude: 26.7,
  longitude: 88.4,
  shelves: [],
  marginNotes: false,
  ttsVoice: null,
  ttsRate: 1,
  naturalVoice: 'M5',
  voiceEngine: null,         // natural, device or not chosen yet
  keepPdfOriginals: false,
  widgetToken: null
};

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const nowIso = () => new Date().toISOString();

let settingsCache = null;

export async function initDb() {
  await db.open();
  const row = await db.settings.get('main');
  if (!row) {
    const t = nowIso();
    // A brand new settings row is stamped at the epoch, so a real one from another device wins the first sync.
    await db.settings.put({ ...DEFAULT_SETTINGS, createdAt: t, updatedAt: '1970-01-01T00:00:00.000Z', deletedAt: null });
  }
  settingsCache = { ...DEFAULT_SETTINGS, ...(await db.settings.get('main')) };
  if (navigator.storage && navigator.storage.persist) {
    // Asks the iPad to keep the library for good. Asked at every start until the answer is yes. No box is shown.
    try { if (!(navigator.storage.persisted && await navigator.storage.persisted())) await navigator.storage.persist(); } catch (err) { /* not fatal */ }
  }
  purgeOld().catch((err) => console.warn('Purge skipped', err));
}

// ---- generic records ----

export async function put(table, rec, opts = {}) {
  const t = nowIso();
  const out = { ...rec };
  if (!out.id) out.id = uid();
  if (!out.createdAt) out.createdAt = t;
  if (!opts.keepStamp || !out.updatedAt) out.updatedAt = t;
  if (out.deletedAt === undefined) out.deletedAt = null;
  const tables = SYNCED.includes(table) ? [db.table(table), db.outbox] : [db.table(table)];
  await db.transaction('rw', tables, async () => {
    await db.table(table).put(out);
    if (SYNCED.includes(table) && !opts.fromSync) await db.outbox.put({ table, id: out.id, at: t });
  });
  if (table === 'settings') settingsCache = { ...DEFAULT_SETTINGS, ...out };
  if (!opts.quiet) bus.emit('change', { table, id: out.id, rec: out, fromSync: !!opts.fromSync });
  return out;
}

export async function patch(table, id, changes, opts) {
  const cur = await db.table(table).get(id);
  if (!cur) return null;
  return put(table, { ...cur, ...changes }, opts);
}

export const get = (table, id) => db.table(table).get(id);

export async function list(table, filter) {
  const rows = await db.table(table).toArray();
  return rows.filter((r) => !r.deletedAt && (!filter || filter(r)));
}

export async function listWhere(table, index, value) {
  const rows = await db.table(table).where(index).equals(value).toArray();
  return rows.filter((r) => !r.deletedAt);
}

export const remove = (table, id) => patch(table, id, { deletedAt: nowIso() });
export const restore = (table, id) => patch(table, id, { deletedAt: null });

// ---- settings and local only values ----

export const getSettings = () => ({ ...settingsCache });
export async function saveSettings(changes) {
  const cur = await db.settings.get('main');
  return put('settings', { ...DEFAULT_SETTINGS, ...cur, ...changes, id: 'main' });
}

export async function getMeta(key, fallback = null) {
  const row = await db.meta.get(key);
  return row ? row.value : fallback;
}
export const setMeta = (key, value) => db.meta.put({ key, value });

// ---- books ----

export async function saveBook({ book, chapters, file }) {
  const t = nowIso();
  const id = book.id || uid();
  const rec = { finishedAt: null, ...book, id, createdAt: book.createdAt || t, updatedAt: t, deletedAt: null };
  await db.transaction('rw', [db.books, db.bookContent, db.bookFiles, db.outbox], async () => {
    await db.books.put(rec);
    await db.outbox.put({ table: 'books', id, at: t });
    await db.bookContent.where('bookId').equals(id).delete();
    await db.bookContent.bulkPut(chapters.map((html, chapterIndex) => ({
      id: `${id}:${chapterIndex}`, bookId: id, chapterIndex, html, createdAt: t, updatedAt: t, deletedAt: null
    })));
    if (file) {
      await db.bookFiles.put({ id, bookId: id, blob: file.blob, name: file.name || rec.sourceFileName || 'book', type: file.type || file.blob.type || '', createdAt: t, updatedAt: t, deletedAt: null });
    }
  });
  bus.emit('change', { table: 'books', id, rec });
  return rec;
}

export async function getChapterHtml(bookId, chapterIndex) {
  const row = await db.bookContent.get(`${bookId}:${chapterIndex}`);
  return row ? row.html : null;
}
export const getBookContent = (bookId) => db.bookContent.where('bookId').equals(bookId).sortBy('chapterIndex');
export const hasBookContent = async (bookId) => (await db.bookContent.where('bookId').equals(bookId).count()) > 0;
export const getBookFile = (bookId) => db.bookFiles.get(bookId);

// Deleting a book is soft. Its highlights, notes and ink go with it and come back with Undo.
// Saved words stay in the word vault.
export async function deleteBook(bookId) {
  const stamp = nowIso();
  const marks = await db.highlights.where('bookId').equals(bookId).toArray();
  const ink = await db.inkStrokes.where('bookId').equals(bookId).toArray();
  for (const h of marks) if (!h.deletedAt) await put('highlights', { ...h, deletedAt: stamp, deletedWithBook: true }, { quiet: true });
  for (const s of ink) if (!s.deletedAt) await put('inkStrokes', { ...s, deletedAt: stamp, deletedWithBook: true }, { quiet: true });
  await patch('books', bookId, { deletedAt: stamp });
}
export async function restoreBook(bookId) {
  const marks = await db.highlights.where('bookId').equals(bookId).toArray();
  const ink = await db.inkStrokes.where('bookId').equals(bookId).toArray();
  for (const h of marks) if (h.deletedWithBook) await put('highlights', { ...h, deletedAt: null, deletedWithBook: false }, { quiet: true });
  for (const s of ink) if (s.deletedWithBook) await put('inkStrokes', { ...s, deletedAt: null, deletedWithBook: false }, { quiet: true });
  await patch('books', bookId, { deletedAt: null });
}

// ---- progress ----

export const getProgress = (bookId) => db.progress.get(bookId);
export async function saveProgress(bookId, { chapterIndex, charOffset, percent }) {
  const cur = await db.progress.get(bookId);
  return put('progress', { ...(cur || {}), id: bookId, bookId, chapterIndex, charOffset, percent, lastReadAt: nowIso(), deletedAt: null }, { quiet: true });
}

// ---- purge ----
// Soft deleted records are removed for good after 30 days, and only once the cloud has seen the delete.
export async function purgeOld() {
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const syncOn = !!((await getMeta('cloud', null)) || {}).on;
  for (const table of ['books', 'progress', 'highlights', 'inkStrokes', 'words', 'sessions']) {
    const old = await db.table(table).filter((r) => r.deletedAt && r.deletedAt < cutoff).toArray();
    for (const rec of old) {
      const pending = await db.outbox.get([table, rec.id]);
      if (pending && syncOn) continue;
      if (pending) await db.outbox.delete([table, rec.id]);
      if (table === 'books') {
        await db.bookContent.where('bookId').equals(rec.id).delete();
        await db.bookFiles.where('bookId').equals(rec.id).delete();
      }
      await db.table(table).delete(rec.id);
    }
  }
  const stale = new Date(Date.now() - 180 * 86400000).toISOString();
  await db.dictionaryCache.filter((r) => r.fetchedAt && r.fetchedAt < stale).delete();
}

// ---- dictionary cache ----
export const getCachedWord = (word) => db.dictionaryCache.where('word').equals(word).first();
export async function cacheWord(word, payload) {
  const cur = await getCachedWord(word);
  const t = nowIso();
  await db.dictionaryCache.put({ id: cur ? cur.id : uid(), word, payload, fetchedAt: t, createdAt: cur ? cur.createdAt : t, updatedAt: t, deletedAt: null });
}
