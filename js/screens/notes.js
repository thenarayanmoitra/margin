// Notes. Every highlight, note and bookmark across the library, grouped by book.
import { list, patch, remove, restore } from '../db.js';
import { html, icon, emptyState, toast, openLayer, promptDialog } from '../ui.js';
import { bus } from '../bus.js';
import { getLayout, pageOf } from '../features/pace.js';
import { readHash } from '../nav.js';
import { fmtDayShort, debounce } from '../util.js';

let filter = 'all';
const FILTERS = [
  { id: 'all', label: 'Everything', test: () => true },
  { id: 'highlights', label: 'Highlights', test: (h) => h.kind !== 'bookmark' },
  { id: 'notes', label: 'Notes', test: (h) => h.kind !== 'bookmark' && !!h.note },
  { id: 'bookmarks', label: 'Bookmarks', test: (h) => h.kind === 'bookmark' }
];
const countLine = (items) => {
  const hl = items.filter((h) => h.kind !== 'bookmark').length, notes = items.filter((h) => h.kind !== 'bookmark' && h.note).length, bm = items.length - hl;
  const parts = [];
  if (hl) parts.push(hl === 1 ? '1 highlight' : `${hl} highlights`);
  if (notes) parts.push(notes === 1 ? '1 note' : `${notes} notes`);
  if (bm) parts.push(bm === 1 ? '1 bookmark' : `${bm} bookmarks`);
  return parts.join(' · ');
};

export async function render(root) {
  let alive = true;

  async function draw() {
    const [books, all] = await Promise.all([list('books'), list('highlights')]);
    if (!alive) return;
    const byId = new Map(books.map((b) => [b.id, b]));
    const mine = all.filter((h) => byId.has(h.bookId) && (h.kind === 'bookmark' || h.text));
    const test = (FILTERS.find((f) => f.id === filter) || FILTERS[0]).test;
    const shown = mine.filter(test);
    const groups = new Map();
    for (const h of shown) { if (!groups.has(h.bookId)) groups.set(h.bookId, []); groups.get(h.bookId).push(h); }
    const order = [...groups.entries()].map(([id, items]) => ({ book: byId.get(id), items, latest: items.reduce((m, h) => (h.updatedAt > m ? h.updatedAt : m), '') }))
      .sort((a, b) => b.latest.localeCompare(a.latest));
    const layouts = new Map();
    for (const g of order) layouts.set(g.book.id, await getLayout(g.book.id));
    if (!alive) return;

    const sections = order.map(({ book, items }) => {
      items.sort((a, b) => a.chapterIndex - b.chapterIndex || a.start - b.start);
      const layout = layouts.get(book.id);
      return html`<section class="res-card" aria-label="${book.title}">
        <div class="res-head"><span class="res-spine" aria-hidden="true" style="background:${(book.cover && book.cover.colors && book.cover.colors.bg) || '#2F4A38'}"></span>
          <div class="res-head-main"><h2 class="res-title">${book.title}</h2><p class="res-sub">${countLine(items)}</p></div></div>
        <ul class="res-list">${items.map((h) => {
          const where = book.fixed ? `Page ${h.start + 1}` : `Page ${pageOf(book, layout, h.chapterIndex, h.start)}`;
          const chapter = book.chapters[h.chapterIndex] && book.chapters[h.chapterIndex].title !== book.title ? book.chapters[h.chapterIndex].title + ' · ' : '';
          const href = readHash(book.id, h.chapterIndex, h.start, h.kind === 'bookmark' ? '' : 'hl=' + h.id);
          return html`<li class="res-row">
            <a class="res-link" href="${href}">
              <span class="res-where">${where}</span>
              <span class="res-body">
                ${h.kind === 'bookmark'
                  ? html`<span class="note-bookmark">${icon('bookmark', 15)}Bookmark</span><span class="note-snippet">${h.text}</span>`
                  : html`<span class="note-quote"><mark class="tint tint-${h.color || 'yellow'}">${h.text}</mark></span>`}
                ${h.note ? html`<span class="note-own"><span class="note-own-label">Your note · </span>${h.note}</span>` : ''}
                <span class="res-meta">${chapter}saved ${fmtDayShort(h.createdAt)}</span>
              </span>
            </a>
            <button type="button" class="res-more" data-more="${h.id}" aria-label="More for this ${h.kind === 'bookmark' ? 'bookmark' : 'highlight'}">${icon('more', 20)}</button>
          </li>`;
        })}</ul>
      </section>`;
    });

    root.innerHTML = html`<div class="screen notes">
      <header class="lib-head"><div><h1 class="h1">Notes</h1><p class="sub">Your highlights, notes and bookmarks, book by book</p></div></header>
      ${mine.length ? html`<div class="chips" style="margin-top:18px" role="group" aria-label="Show">${FILTERS.map((f) => html`<button type="button" class="chip" data-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label} <span class="count">${mine.filter(f.test).length}</span></button>`)}</div>` : ''}
      <div class="results">
        ${!mine.length ? emptyState('Nothing saved yet', 'Press and hold a word while you read, or drag across a line, then pick a colour. It will be kept here.', html`<a class="btn btn-ink" href="#/library">Go to library</a>`)
          : sections.length ? sections : emptyState(filter === 'notes' ? 'No notes yet' : filter === 'bookmarks' ? 'No bookmarks yet' : 'No highlights yet', filter === 'notes' ? 'Open a highlight while reading and choose Add note.' : filter === 'bookmarks' ? 'Tap the bookmark in the top corner of the reading page.' : 'Press and hold a word while you read, or drag across a line.')}
      </div>
    </div>`;
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.filter; draw(); }));
    root.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => {
      const h = mine.find((x) => x.id === b.dataset.more);
      if (h) openMenu(h, byId.get(h.bookId));
    }));
  }

  function openMenu(h, book) {
    const isMark = h.kind !== 'bookmark';
    const sheet = openLayer({
      kind: 'sheet', label: isMark ? 'Highlight' : 'Bookmark',
      content: html`<div class="sheet-head"><p class="label">${book.title}</p><button type="button" class="pill-btn" data-close>Done</button></div>
        <p class="menu-quote">${h.text}</p>
        <div class="menu-actions">
          <a class="btn btn-ink" href="${readHash(book.id, h.chapterIndex, h.start, isMark ? 'hl=' + h.id : '')}">Open in book</a>
          ${isMark ? html`<a class="btn btn-ghost" href="#/quote/${h.id}">${icon('quote', 18)}Make quote card</a>
          <button type="button" class="btn btn-ghost" data-note>${h.note ? 'Edit note' : 'Add note'}</button>` : ''}
          <button type="button" class="btn btn-ghost" data-remove style="color:var(--ember-text)">${isMark ? 'Remove highlight' : 'Remove bookmark'}</button>
        </div>`
    });
    const noteBtn = sheet.el.querySelector('[data-note]');
    if (noteBtn) noteBtn.addEventListener('click', async () => {
      const text = await promptDialog({ title: h.note ? 'Edit your note' : 'Add a note', value: h.note || '', multiline: true, confirm: 'Save note', placeholder: 'What do you want to remember about this line', inputLabel: 'Your note' });
      if (text === null) return;
      await patch('highlights', h.id, { note: text, noteAt: text ? new Date().toISOString() : null });
      sheet.close();
    });
    sheet.el.querySelector('[data-remove]').addEventListener('click', async () => {
      await remove('highlights', h.id);
      sheet.close();
      toast(isMark ? 'Highlight removed' : 'Bookmark removed', { action: 'Undo', onAction: () => restore('highlights', h.id) });
    });
  }

  const redraw = debounce(() => { if (alive) draw(); }, 120);
  const off = bus.on('change', ({ table }) => { if (table === 'highlights' || table === 'books') redraw(); });
  await draw();
  return () => { alive = false; off(); redraw.cancel(); };
}
