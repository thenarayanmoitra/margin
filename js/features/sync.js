// Sync. Keeps this device and the cloud the same, one record at a time.
//   Rule 1. The newer copy of a record wins (updatedAt). An older copy never replaces a newer one.
//   Rule 2. Deletes are soft and travel as records. Something missing on one side is never read as a delete.
//   Rule 3. Before the first sync on a device, a copy of everything is kept on that device.
import { db, put, getMeta, setMeta, getSettings, saveSettings, SYNCED, hasBookContent, nowIso } from '../db.js';
import { bus } from '../bus.js';
import { debounce } from '../util.js';
import { snapshot } from './backup.js';
import { cloud, getClient, getSession, setStatus } from './cloud.js';
import { buildSnapshot, newToken } from './widget.js';

export const REMOTE = { settings: 'margin_settings', books: 'margin_books', progress: 'margin_progress', highlights: 'margin_highlights', inkStrokes: 'margin_ink_strokes', words: 'margin_words', sessions: 'margin_sessions' };
const ORDER = ['settings', 'books', 'progress', 'highlights', 'inkStrokes', 'words', 'sessions'];
const BUCKET = 'margin_books';
const PAGE = 500;
const OVERLAP_MS = 60000;            // ask again for the last minute, in case two devices wrote at the same moment
const MAX_FILE = 50 * 1024 * 1024;   // the free plan's limit for one file

const stateKey = (userId) => 'sync:' + userId;
const loadState = async (userId) => ({ cursors: {}, firstDone: false, files: {}, tokenSent: null, lastSyncAt: null, ...((await getMeta(stateKey(userId), null)) || {}) });
const saveState = (userId, st) => setMeta(stateKey(userId), st);

class SetupError extends Error {}
function check(error, what) {
  if (!error) return;
  const text = `${error.code || ''} ${error.message || ''} ${error.error || ''} ${error.statusCode || error.status || ''}`;
  if (/PGRST205|PGRST202|42P01|42883|schema cache|does not exist|Bucket not found/i.test(text)) throw new SetupError(what);
  const err = new Error(error.message || what);
  err.status = Number(error.status || error.statusCode) || 0;
  err.code = error.code || '';
  throw err;
}

// ---- pull ----
async function pullTable(c, userId, st, table) {
  const since = st.cursors[table] ? new Date(new Date(st.cursors[table]).getTime() - OVERLAP_MS).toISOString() : null;
  let from = 0, newest = st.cursors[table] || null, changed = 0;
  const needText = [];
  for (;;) {
    let q = c.from(REMOTE[table]).select('id,data,updated_at,deleted_at,synced_at').eq('user_id', userId);
    if (since) q = q.gt('synced_at', since);
    const { data, error } = await q.order('synced_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1);
    check(error, table);
    for (const row of data || []) {
      if (!newest || Date.parse(row.synced_at) > Date.parse(newest)) newest = row.synced_at;
      const rec = row.data;
      if (!rec || typeof rec !== 'object') continue;
      rec.id = row.id;
      if (!rec.updatedAt) rec.updatedAt = new Date(row.updated_at).toISOString();
      if (rec.deletedAt === undefined) rec.deletedAt = row.deleted_at ? new Date(row.deleted_at).toISOString() : null;
      const local = await db.table(table).get(rec.id);
      if (local && (local.updatedAt || '') >= rec.updatedAt) continue;   // this device has the same or a newer copy
      await put(table, rec, { keepStamp: true, fromSync: true, quiet: true });
      changed++;
      if (table === 'books' && !rec.deletedAt) needText.push(rec.id);
    }
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  st.cursors[table] = newest;
  return { changed, needText };
}

// ---- push ----
async function push(c, userId) {
  const waiting = await db.outbox.toArray();
  let sent = 0;
  for (const table of ORDER) {
    const mine = waiting.filter((o) => o.table === table);
    let batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      const rows = batch.map((b) => b.row);
      const { error } = await c.from(REMOTE[table]).upsert(rows, { onConflict: 'user_id,id' });
      check(error, table);
      // Only clear what was sent. A record changed again in the meantime stays in the queue.
      await db.transaction('rw', db.outbox, async () => {
        for (const b of batch) { const now = await db.outbox.get([table, b.entry.id]); if (now && now.at === b.entry.at) await db.outbox.delete([table, b.entry.id]); }
      });
      sent += batch.length;
      batch = []; size = 0;
    };
    for (const entry of mine) {
      const rec = await db.table(table).get(entry.id);
      if (!rec) { await db.outbox.delete([table, entry.id]); continue; }
      // A record from an old backup may have no stamp. It is sent as the oldest possible copy.
      const row = { user_id: userId, id: rec.id, data: rec, updated_at: rec.updatedAt || rec.createdAt || '1970-01-01T00:00:00.000Z', deleted_at: rec.deletedAt || null };
      const bytes = JSON.stringify(rec).length;
      if (batch.length && (batch.length >= 100 || size + bytes > 900000)) await flush();
      batch.push({ entry, row }); size += bytes;
    }
    await flush();
  }
  return sent;
}

// Everything on this device is put in the queue once, the first time it syncs for an account.
async function queueEverything() {
  const at = nowIso();
  for (const table of SYNCED) {
    const rows = await db.table(table).toArray();
    await db.outbox.bulkPut(rows.filter((r) => !(table === 'settings' && String(r.updatedAt || '').startsWith('1970'))).map((r) => ({ table, id: r.id, at })));
  }
}

// ---- book text and original files ----
const textPath = (userId, bookId) => `${userId}/${bookId}/content.json`;
const filePath = (userId, bookId) => `${userId}/${bookId}/original`;
const missingFile = (error) => !!error && /not.?found|404|400/i.test(`${error.message || ''} ${error.statusCode || error.status || ''} ${error.error || ''}`) && !/bucket/i.test(error.message || '');

async function uploadFiles(c, userId, st) {
  const books = (await db.books.toArray()).filter((b) => !b.deletedAt);
  const keepPdf = !!getSettings().keepPdfOriginals;
  for (const book of books) {
    const done = st.files[book.id] || {};
    if (!done.text && !book.fixed) {
      const rows = await db.bookContent.where('bookId').equals(book.id).sortBy('chapterIndex');
      if (rows.length) {
        const body = new Blob([JSON.stringify({ app: 'margin', bookId: book.id, chapters: rows.map((r) => r.html) })], { type: 'application/json' });
        const { error } = await c.storage.from(BUCKET).upload(textPath(userId, book.id), body, { upsert: true, contentType: 'application/json' });
        check(error, 'book files');
        done.text = true;
      }
    }
    const isPdf = book.format === 'pdf';
    if (!done.file && (!isPdf || keepPdf)) {
      const f = await db.bookFiles.get(book.id);
      if (f && f.blob && f.blob.size <= MAX_FILE) {
        const { error } = await c.storage.from(BUCKET).upload(filePath(userId, book.id), f.blob, { upsert: true, contentType: f.type || f.blob.type || 'application/octet-stream' });
        check(error, 'book files');
        done.file = true;
      }
    }
    st.files[book.id] = done;
    await saveState(userId, st);
  }
}

// Brings down the text of books that arrived from another device. Returns how many came.
export async function fetchBookText(c, userId, st, bookIds) {
  let got = 0;
  for (const id of bookIds) {
    const book = await db.books.get(id);
    if (!book || book.deletedAt) continue;
    if (book.fixed) {
      // A scanned PDF is read from its original file, which is only in the cloud when Keep PDF originals is on.
      if (await db.bookFiles.get(id)) continue;
      const { data, error } = await c.storage.from(BUCKET).download(filePath(userId, id));
      if (error) { if (missingFile(error)) continue; check(error, 'book files'); continue; }
      const t = nowIso();
      await db.bookFiles.put({ id, bookId: id, blob: data, name: book.sourceFileName || book.title + '.pdf', type: 'application/pdf', createdAt: t, updatedAt: t, deletedAt: null });
      st.files[id] = { ...(st.files[id] || {}), file: true };
      got++;
      bus.emit('book-content', id);
      continue;
    }
    if (await hasBookContent(id)) continue;
    const { data, error } = await c.storage.from(BUCKET).download(textPath(userId, id));
    if (error) { if (missingFile(error)) continue; check(error, 'book files'); continue; }   // the other device has not sent it yet
    let parsed = null;
    try { parsed = JSON.parse(await data.text()); } catch (err) { parsed = null; }
    if (!parsed || !Array.isArray(parsed.chapters)) continue;
    const t = nowIso();
    await db.bookContent.bulkPut(parsed.chapters.map((html, chapterIndex) => ({ id: `${id}:${chapterIndex}`, bookId: id, chapterIndex, html: String(html || ''), createdAt: t, updatedAt: t, deletedAt: null })));
    st.files[id] = { ...(st.files[id] || {}), text: true };
    got++;
    bus.emit('book-added', id);      // the search index picks it up
    bus.emit('book-content', id);    // an open reader shows it
  }
  return got;
}

async function booksWithoutText() {
  const out = [];
  for (const b of await db.books.toArray()) {
    if (b.deletedAt) continue;
    if (b.fixed ? !(await db.bookFiles.get(b.id)) : !(await hasBookContent(b.id))) out.push(b.id);
  }
  return out;
}

// ---- widget ----
async function sendWidget(c, userId, st) {
  let token = getSettings().widgetToken;
  if (!token) { token = newToken(); await saveSettings({ widgetToken: token }); }
  if (st.tokenSent !== token) {
    const { error } = await c.rpc('margin_widget_set_token', { p_token: token });
    check(error, 'widget');
    st.tokenSent = token;
  }
  const data = await buildSnapshot();
  const { error } = await c.from('margin_widget').upsert({ user_id: userId, data, updated_at: data.updatedAt }, { onConflict: 'user_id' });
  check(error, 'widget');
}

// Makes a new widget address. The old one stops working as soon as the cloud has the new token.
export async function renewWidgetToken() {
  const token = newToken();
  await saveSettings({ widgetToken: token });
  await syncNow();
  return token;
}

// ---- the run ----
let running = null;
let again = false;

export function canSync() { return cloud.on && !!getSession() && !!cloud.userId; }

export function syncNow() {
  if (!canSync()) return Promise.resolve(false);
  if (navigator.onLine === false) { setStatus('offline'); return Promise.resolve(false); }
  if (running) { again = true; return running; }
  running = run().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

async function run() {
  const userId = cloud.userId;
  setStatus('syncing');
  try {
    const c = await getClient();
    const st = await loadState(userId);
    if (!st.firstDone) {
      await snapshot('before the first sync on this device');
      await queueEverything();
    }
    // 1. What is new in the cloud
    const changedTables = [];
    let needText = [];
    for (const table of ORDER) {
      const r = await pullTable(c, userId, st, table);
      if (r.changed) changedTables.push(table);
      needText = needText.concat(r.needText);
    }
    await saveState(userId, st);
    for (const table of changedTables) bus.emit('change', { table, fromSync: true });
    if (changedTables.some((t) => t === 'books' || t === 'highlights' || t === 'words')) bus.emit('reindex');
    // 2. What is new on this device
    await push(c, userId);
    st.firstDone = true;
    await saveState(userId, st);
    // 3. Book text and files, both ways
    await uploadFiles(c, userId, st);
    const missing = [...new Set([...needText, ...(await booksWithoutText())])];
    if (missing.length && (await fetchBookText(c, userId, st, missing))) bus.emit('change', { table: 'books', fromSync: true });
    // 4. The widget snapshot
    await sendWidget(c, userId, st);
    await push(c, userId);   // the widget token may have just been made
    st.lastSyncAt = nowIso();
    await saveState(userId, st);
    cloud.lastSyncAt = st.lastSyncAt;
    setStatus('idle');
    return true;
  } catch (err) {
    if (err instanceof SetupError) setStatus('setup');
    else if (err && (err.status === 401 || err.status === 403 || /JWT|token is expired|invalid claim/i.test(err.message || ''))) setStatus('signedout');
    else if (navigator.onLine === false || /Failed to fetch|NetworkError|Load failed|network/i.test(String(err && err.message))) setStatus('offline');
    else { console.error('Sync', err); setStatus('error', String((err && err.message) || err).slice(0, 160)); }
    return false;
  }
}

// ---- when to sync: on open, on every change, when the app is hidden or shown, when the connection returns ----
const soon = debounce(() => syncNow(), 3000);
let started = false;
export async function startSync() {
  if (started) return;
  started = true;
  if (cloud.userId) cloud.lastSyncAt = (await loadState(cloud.userId)).lastSyncAt;
  bus.on('change', (e) => { if (e && !e.fromSync && (e.table === '*' || SYNCED.includes(e.table))) soon(); });
  bus.on('signed-in', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (canSync()) syncNow(); });
  window.addEventListener('online', () => { if (canSync()) syncNow(); });
  window.addEventListener('offline', () => { if (canSync()) setStatus('offline'); });
  // Reading progress is saved quietly on every page turn, so look once a minute for anything still waiting.
  setInterval(async () => { if (canSync() && !document.hidden && (await db.outbox.count()) > 0) syncNow(); }, 60000);
  if (canSync()) syncNow();
}
