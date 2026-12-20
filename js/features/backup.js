// Export backup and Import backup. One JSON file plus the original book files, in a zip.
// Import only ever adds or updates. It can never remove anything.
import { db, USER_TABLES, put, nowIso, uid, getMeta, setMeta, saveSettings, getSettings } from '../db.js';
import { bus } from '../bus.js';
import { getJSZip } from '../lib.js';
import { dayKey, downloadBlob } from '../util.js';

export async function buildData(tables = USER_TABLES) {
  const out = {};
  for (const t of tables) out[t] = await db.table(t).toArray();
  return { app: 'margin', version: 1, exportedAt: nowIso(), tables: out, pace: await getMeta('pace', []) };
}

const safeName = (s) => String(s || 'book').replace(/[^\w.\- ]+/g, '_').slice(0, 80);

export async function saveFile(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'shared'; }
    catch (err) { if (err && err.name === 'AbortError') return 'cancelled'; }
  }
  downloadBlob(blob, name);
  return 'downloaded';
}

export async function exportBackup() {
  const JSZip = await getJSZip();
  const zip = new JSZip();
  const data = await buildData();
  zip.file('backup.json', JSON.stringify(data));
  const files = await db.bookFiles.toArray();
  for (const f of files) {
    if (f.blob) zip.file(`files/${f.bookId}/${safeName(f.name)}`, f.blob);
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const result = await saveFile(blob, `margin-backup-${dayKey()}.zip`);
  if (result !== 'cancelled') await saveSettings({ lastBackupAt: nowIso() });
  return { result, books: data.tables.books.filter((b) => !b.deletedAt).length, bytes: blob.size };
}

async function readBackupFile(file) {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const files = [];
  let json;
  if (isZip) {
    const JSZip = await getJSZip();
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const entry = zip.file('backup.json');
    if (!entry) throw new Error('not-margin');
    json = await entry.async('string');
    for (const path of Object.keys(zip.files)) {
      const m = path.match(/^files\/([^/]+)\/(.+)$/);
      if (m && !zip.files[path].dir) files.push({ bookId: m[1], name: m[2], blob: await zip.files[path].async('blob') });
    }
  } else {
    json = await file.text();
  }
  let data;
  try { data = JSON.parse(json); } catch (err) { throw new Error('not-margin'); }
  if (!data || data.app !== 'margin' || !data.tables || typeof data.tables !== 'object') throw new Error('not-margin');
  return { data, files };
}

// Merge rules. A record that is missing here is added. A newer record replaces an older one.
// A record deleted here comes back. Deletes inside the backup are ignored.
export async function mergeData(data, files = []) {
  const counts = { added: 0, updated: 0, restored: 0, kept: 0 };
  const tables = USER_TABLES.map((t) => db.table(t));
  await db.transaction('rw', [...tables, db.outbox, db.bookFiles], async () => {
    for (const table of USER_TABLES) {
      const rows = Array.isArray(data.tables[table]) ? data.tables[table] : [];
      for (const rec of rows) {
        if (!rec || typeof rec !== 'object' || !rec.id || rec.deletedAt) continue;
        const local = await db.table(table).get(rec.id);
        if (!local) { await put(table, rec, { keepStamp: true, quiet: true }); counts.added++; }
        else if (local.deletedAt) { await put(table, { ...rec, deletedAt: null, deletedWithBook: false }, { quiet: true }); counts.restored++; }
        else if ((rec.updatedAt || '') > (local.updatedAt || '')) { await put(table, rec, { keepStamp: true, quiet: true }); counts.updated++; }
        else counts.kept++;
      }
    }
    for (const f of files) {
      if (!(await db.bookFiles.get(f.bookId))) {
        const t = nowIso();
        await db.bookFiles.put({ id: f.bookId, bookId: f.bookId, blob: f.blob, name: f.name, type: f.blob.type || '', createdAt: t, updatedAt: t, deletedAt: null });
      }
    }
  });
  if (Array.isArray(data.pace) && data.pace.length) {
    const mine = await getMeta('pace', []);
    if (data.pace.length > mine.length) await setMeta('pace', data.pace.slice(-200));
  }
  getSettings();
  bus.emit('change', { table: '*' });
  bus.emit('reindex');
  return counts;
}

export async function importBackup(file) {
  const { data, files } = await readBackupFile(file);
  return mergeData(data, files);
}

// A copy of every synced table, kept on this device, taken before the first sync.
export async function snapshot(reason) {
  const data = await buildData(USER_TABLES.filter((t) => t !== 'bookContent'));
  const rec = { id: uid(), createdAt: nowIso(), reason, json: JSON.stringify(data) };
  await db.backups.put(rec);
  const all = await db.backups.orderBy('createdAt').toArray();
  for (const old of all.slice(0, Math.max(0, all.length - 3))) await db.backups.delete(old.id);
  return rec;
}
export const listSnapshots = () => db.backups.orderBy('createdAt').reverse().toArray();
export async function downloadSnapshot(id) {
  const rec = await db.backups.get(id);
  if (!rec) return;
  return saveFile(new Blob([rec.json], { type: 'application/json' }), `margin-snapshot-${dayKey(new Date(rec.createdAt))}.json`);
}

export async function backupIsDue() {
  const s = getSettings();
  const books = await db.books.filter((b) => !b.deletedAt).toArray();
  if (!books.length) return false;
  // With no backup yet, the week is counted from the first book that was added.
  const first = books.reduce((min, b) => (b.createdAt < min ? b.createdAt : min), books[0].createdAt);
  const last = new Date(s.lastBackupAt || first).getTime();
  const snoozed = await getMeta('backupSnoozedAt', 0);
  const week = 7 * 86400000;
  return Date.now() - last > week && Date.now() - snoozed > week;
}
export const snoozeBackup = () => setMeta('backupSnoozedAt', Date.now());
