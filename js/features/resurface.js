// Highlight resurfacing. Once a day the library shows one highlight that is more than 14 days old
// and has not been shown in the last 30 days.
import { list, get, patch, getMeta, setMeta, nowIso } from '../db.js';
import { dayKey, hashString } from '../util.js';

export async function pickResurfaced(now = new Date()) {
  const today = dayKey(now);
  const stored = await getMeta('resurface', null);
  const books = new Map((await list('books')).map((b) => [b.id, b]));
  // Today's pick is kept for the day. A day that started with nothing to show is looked at again,
  // because highlights can arrive later from another device.
  if (stored && stored.day === today && stored.id) {
    const h = await get('highlights', stored.id);
    if (h && !h.deletedAt && books.has(h.bookId)) return { highlight: h, book: books.get(h.bookId) };
  }
  const old = now.getTime() - 14 * 86400000;
  const rested = now.getTime() - 30 * 86400000;
  const pool = (await list('highlights', (h) => h.kind !== 'bookmark' && h.text && books.has(h.bookId)))
    .filter((h) => new Date(h.createdAt).getTime() < old && (!h.lastResurfacedAt || new Date(h.lastResurfacedAt).getTime() < rested));
  if (!pool.length) { await setMeta('resurface', { day: today, id: null }); return null; }
  pool.sort((a, b) => (a.lastResurfacedAt || '').localeCompare(b.lastResurfacedAt || '') || a.id.localeCompare(b.id));
  const never = pool.filter((h) => !h.lastResurfacedAt);
  const from = never.length ? never : pool.slice(0, 1);
  const pick = from[hashString(today) % from.length];
  await patch('highlights', pick.id, { lastResurfacedAt: nowIso() }, { quiet: true });
  await setMeta('resurface', { day: today, id: pick.id });
  return { highlight: pick, book: books.get(pick.bookId) };
}
