// Highlights, notes, saved word underlines and bookmarks on the reading page.
// A highlight is stored as a start and end character offset in its chapter, never as a page.
import { listWhere, list, put, patch, remove, restore, getMeta, setMeta } from '../db.js';
import { toast } from '../ui.js';
import { bus } from '../bus.js';

export const COLORS = [
  { id: 'yellow', name: 'Yellow', hex: '#F5D66C', bar: '#E9C24A' },
  { id: 'mint', name: 'Mint', hex: '#A9DDB9', bar: '#5FA97A' },
  { id: 'rose', name: 'Rose', hex: '#F2B4AE', bar: '#D9756B' },
  { id: 'sky', name: 'Sky', hex: '#A9CBEF', bar: '#3B5A8C' }
];
export const colorHex = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;
// a stronger shade of each colour, for the thin bar beside a quote
export const colorBar = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).bar;
const SKIP_PARENTS = new Set(['UL', 'OL', 'TABLE', 'THEAD', 'TBODY', 'TR', 'DL', 'FIGURE']);

function wrapRange(pg, start, end, make) {
  const targets = [];
  for (let i = pg.nodeIndex(start); i < pg.nodes.length && pg.nodes[i].start < end; i++) {
    const { node, start: ns } = pg.nodes[i];
    const a = Math.max(0, start - ns), b = Math.min(node.data.length, end - ns);
    if (b <= a) continue;
    const parent = node.parentNode;
    if (!node.data.slice(a, b).trim() && (parent === pg.flow || SKIP_PARENTS.has(parent.tagName))) continue;
    targets.push({ node, a, b });
  }
  const pieces = [];
  for (const t of targets) {
    let n = t.node;
    if (t.b < n.data.length) n.splitText(t.b);
    if (t.a > 0) n = n.splitText(t.a);
    const el = make();
    n.parentNode.insertBefore(el, n);
    el.appendChild(n);
    pieces.push(el);
  }
  return pieces;
}

export function attachHighlights(reader) {
  const { book } = reader;
  const M = reader.marks = { list: [], bookmarks: [], words: [] };

  M.load = async () => {
    const rows = await listWhere('highlights', '[bookId+chapterIndex]', [book.id, reader.ci]);
    M.list = rows.filter((h) => h.kind !== 'bookmark').sort((a, b) => a.start - b.start || b.end - a.end);
    M.bookmarks = rows.filter((h) => h.kind === 'bookmark');
    M.words = await list('words', (w) => w.bookId === book.id && w.chapterIndex === reader.ci);
  };

  // Rebuilds every mark in the chapter. Offsets stay the same because marks add no text.
  M.render = () => {
    const pg = reader.pg, flow = pg.flow;
    flow.querySelectorAll('.hl-badge').forEach((el) => el.remove());
    flow.querySelectorAll('mark.hl, span.rd-word').forEach((el) => el.replaceWith(...el.childNodes));
    flow.normalize();
    pg.indexText();
    if (reader.missing) return;
    for (const w of M.words) {
      const len = w.length || (w.word || '').length;
      if (typeof w.offset !== 'number' || !len || w.offset + len > pg.length) continue;
      wrapRange(pg, w.offset, w.offset + len, () => { const s = document.createElement('span'); s.className = 'rd-word'; return s; });
      pg.indexText();
    }
    for (const h of M.list) {
      if (!(h.end > h.start) || h.start >= pg.length) continue;
      const pieces = wrapRange(pg, h.start, Math.min(h.end, pg.length), () => {
        const m = document.createElement('mark');
        m.className = 'hl hl-' + (h.color || 'yellow');
        m.dataset.hl = h.id;
        return m;
      });
      if (h.note && pieces.length) {
        const badge = document.createElement('span');
        badge.className = 'hl-badge';
        badge.dataset.hl = h.id;
        badge.setAttribute('role', 'img');
        badge.setAttribute('aria-label', '1 note');
        pieces[pieces.length - 1].after(badge);
      }
      pg.indexText();
    }
  };

  M.refresh = async () => { await M.load(); M.render(); await reader.relayout(); };
  M.byId = (id) => M.list.find((h) => h.id === id) || null;
  M.exact = (start, end) => M.list.find((h) => h.start === start && h.end === end) || null;
  M.lastColor = () => getMeta('lastColor', 'yellow');

  M.add = async ({ start, end, color, note = '' }) => {
    const pg = reader.pg;
    const same = M.exact(start, end);
    if (same) return M.update(same.id, { color: color || same.color, ...(note ? { note } : {}) });
    const text = pg.slice(start, end);
    if (!text) return null;
    const c = color || await M.lastColor();
    const rec = await put('highlights', {
      bookId: book.id, chapterIndex: reader.ci, start, end, text, color: c,
      note, noteAt: note ? new Date().toISOString() : null, lastResurfacedAt: null, openCount: 0
    });
    await setMeta('lastColor', c);
    await M.refresh();
    return rec;
  };
  M.update = async (id, changes) => {
    if (changes.color) await setMeta('lastColor', changes.color);
    if ('note' in changes) changes.noteAt = changes.note ? new Date().toISOString() : null;
    const rec = await patch('highlights', id, changes);
    await M.refresh();
    return rec;
  };
  M.remove = async (id, label = 'Highlight removed') => {
    await remove('highlights', id);
    await M.refresh();
    toast(label, { action: 'Undo', onAction: async () => { await restore('highlights', id); await M.refresh(); } });
  };

  // ---- bookmarks ----
  M.bookmarkHere = () => {
    const pg = reader.pg;
    return M.bookmarks.find((b) => b.start >= pg.startOffset && (b.start < pg.endOffset || (pg.atLastScreen && b.start <= pg.length))) || null;
  };
  M.paintBookmark = () => {
    const on = !!M.bookmarkHere();
    reader.els.bookmark.setAttribute('aria-pressed', String(on));
    reader.els.bookmark.setAttribute('aria-label', on ? 'Remove the bookmark from this page' : 'Bookmark this page');
  };
  M.toggleBookmark = async () => {
    const pg = reader.pg;
    const cur = M.bookmarkHere();
    if (cur) { await remove('highlights', cur.id); reader.say('Bookmark removed'); }
    else {
      const text = pg.slice(pg.startOffset, pg.startOffset + 140);
      await put('highlights', { kind: 'bookmark', bookId: book.id, chapterIndex: reader.ci, start: pg.startOffset, end: pg.startOffset, text, color: null, note: '', lastResurfacedAt: null, openCount: 0 });
      reader.say('Page bookmarked');
    }
    await M.load();
    M.paintBookmark();
  };

  reader.on('chapter', async () => { await M.load(); M.render(); });
  reader.on('page', () => M.paintBookmark());
  reader.listen(reader.els.bookmark, 'click', () => M.toggleBookmark());
  reader.offs.push(bus.on('change', async ({ table, fromSync }) => {
    if (fromSync && (table === 'highlights' || table === 'words') && !reader.busy) await M.refresh();
  }));
}

// ---- selecting text with a long press and drag ----
export function attachSelection(reader, { onWord, onPassage, onMark }) {
  const S = reader.sel = { range: null, anchor: null, open: false };

  S.set = (start, end) => { S.range = { start, end }; reader.drawUnder('sel', start, end, 'rd-sel'); };
  S.clear = () => { S.range = null; S.anchor = null; reader.clearUnder('sel'); };
  S.text = () => (S.range ? reader.pg.text.slice(S.range.start, S.range.end) : '');

  const begin = (x, y) => {
    const w = reader.pg.wordAt(x, y);
    if (!w) return false;
    S.anchor = w;
    S.set(w.start, w.end);
    return true;
  };
  reader.hooks.longPress = begin;
  reader.hooks.dragStart = begin;
  reader.hooks.dragMove = (x, y) => {
    if (!S.anchor) return;
    const pg = reader.pg;
    let o = pg.offsetAt(x, y);
    if (o === null) o = pg.nearestOffset(x, y);
    o = Math.min(Math.max(o, pg.startOffset), Math.max(pg.startOffset, pg.endOffset - 1));
    const w = pg.wordAround(o) || { start: o, end: o + 1 };
    if (w.start < S.anchor.start) S.set(w.start, S.anchor.end); else S.set(S.anchor.start, Math.max(w.end, S.anchor.end));
  };
  reader.hooks.dragEnd = () => {
    if (!S.range || !S.anchor) return;
    const single = S.range.start === S.anchor.start && S.range.end === S.anchor.end;
    if (single) onWord({ ...S.anchor }); else onPassage({ ...S.range });
  };
  reader.hooks.dragCancel = () => S.clear();
  reader.hooks.tapFirst = () => { if (S.range && !S.open) { S.clear(); return true; } return false; };
  reader.hooks.textTap = async (x, y) => {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el.dataset && el.dataset.hl && reader.pg.flow.contains(el)) { const h = reader.marks.byId(el.dataset.hl); if (h) { onMark(h); return true; } }
    }
    const w = reader.pg.wordAt(x, y);
    if (!w) return false;
    S.anchor = w;
    S.set(w.start, w.end);
    onWord(w);
    return true;
  };
  reader.on('page', () => { if (!S.open) S.clear(); else if (S.range) S.set(S.range.start, S.range.end); });
}
