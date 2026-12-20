// Search everything. Book text, highlights, notes and saved words in one place.
import { list, get, getMeta, setMeta } from '../db.js';
import { html, raw, icon, esc } from '../ui.js';
import { bus } from '../bus.js';
import { searchAll, fillHit, markAll, syncIndex, state as indexState } from '../features/search.js';
import { getLayout, pageOf } from '../features/pace.js';
import { readHash } from '../nav.js';
import { fmtDayShort, debounce } from '../util.js';
import { colorHex } from '../reader/highlights.js';

const FILTERS = [
  { id: 'all', label: 'Everything' },
  { id: 'books', label: 'Books' },
  { id: 'mine', label: 'Highlights and notes' },
  { id: 'words', label: 'Saved words' }
];
const FIRST = 2;      // matches shown per book before Show more
const STEP = 30;

// what the screen remembers while the app stays open
const mem = { q: '', filter: 'all', bookId: null };

const resultLine = (n, seconds) => `${n === 1 ? '1 result' : n.toLocaleString('en-GB') + ' results'} in ${seconds < 0.005 ? '0.01' : seconds.toFixed(2)} s`;
const matchLine = (n) => (n === 1 ? '1 match' : `${n.toLocaleString('en-GB')} matches`);

export async function render(root, { query = {} } = {}) {
  let alive = true;
  let run = 0;
  let res = null;
  const open = new Map();     // book id to how many rows are shown
  let mineShown = 6, wordsShown = 8;

  if (query.q !== undefined) mem.q = query.q;
  if (query.book !== undefined) mem.bookId = query.book || null;
  else if (query.q !== undefined) mem.bookId = null;
  if (query.q !== undefined || query.book !== undefined) mem.filter = 'all';
  let scope = mem.bookId ? await get('books', mem.bookId) : null;
  if (!scope || scope.deletedAt) { scope = null; mem.bookId = null; }
  const bookCount = (await list('books')).length;
  const recent = (await getMeta('recentSearches', [])) || [];

  root.innerHTML = html`<div class="screen search">
    <div class="sr-top">
      <label class="sr-field" for="q">
        ${icon('search', 21, 2)}
        <input id="q" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="${scope ? 'Search in ' + scope.title : 'Search your library'}" placeholder="${scope ? 'Search in this book' : 'Search books, highlights, notes and words'}" value="${mem.q}">
        <button type="button" class="sr-clear" data-clear aria-label="Clear search" hidden>${icon('close', 16, 2)}</button>
        <span class="sr-time" data-time></span>
      </label>
      <a class="sr-cancel" href="${scope ? readHash(scope.id) : '#/library'}">Cancel</a>
    </div>
    <p class="sr-only" role="status" aria-live="polite" data-status></p>
    ${scope ? html`<div class="sr-scope"><span>Searching in <strong>${scope.title}</strong></span><button type="button" class="sr-scope-all" data-all>Search every book</button></div>` : ''}
    <div class="chips sr-chips" role="group" aria-label="Show" data-chips hidden></div>
    <div class="results" data-results></div>
  </div>`;

  const input = root.querySelector('#q');
  const els = { time: root.querySelector('[data-time]'), status: root.querySelector('[data-status]'), chips: root.querySelector('[data-chips]'), results: root.querySelector('[data-results]'), clear: root.querySelector('[data-clear]') };

  const remember = debounce(async (q) => {
    if (q.length < 3) return;
    const now = ((await getMeta('recentSearches', [])) || []).filter((x) => x.toLowerCase() !== q.toLowerCase());
    now.unshift(q);
    await setMeta('recentSearches', now.slice(0, 6));
  }, 2500);

  function keepAddress() {
    const parts = [];
    if (mem.bookId) parts.push('book=' + encodeURIComponent(mem.bookId));
    if (mem.q) parts.push('q=' + encodeURIComponent(mem.q));
    history.replaceState(null, '', '#/search' + (parts.length ? '?' + parts.join('&') : ''));
  }

  function intro() {
    els.chips.hidden = true;
    els.time.textContent = '';
    if (!bookCount) {
      els.results.innerHTML = html`<section class="empty"><p class="empty-title">Nothing to search yet</p><p class="empty-text">Add a book or paste some text. Every word of it can be found here.</p><a class="btn btn-ink" href="#/library">Go to library</a></section>`;
      return;
    }
    els.results.innerHTML = html`<section class="empty sr-intro">
      <p class="empty-title">${scope ? 'Find any line in this book' : 'Find any line you have read'}</p>
      <p class="empty-text">Close forms are found too, so simplicity also finds simplify.</p>
      ${recent.length && !scope ? html`<div class="sr-recent"><p class="label">Recent</p><div class="chips">${recent.map((r) => html`<button type="button" class="chip" data-recent="${r}">${r}</button>`)}</div></div>` : ''}
    </section>`;
    els.results.querySelectorAll('[data-recent]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.recent; search(); }));
  }

  const emptyFor = (q) => {
    const f = mem.filter;
    if (f === 'words') return ['No saved word matches ' + q, 'Tap any word while reading to save it with its sentence.'];
    if (f === 'mine') return ['No highlight or note matches ' + q, 'Press and hold a line while reading to highlight it.'];
    if (f === 'books') return ['No book matches ' + q, 'Try a shorter word or check the spelling.'];
    return ['Nothing matches ' + q, 'Try a shorter word or check the spelling.'];
  };

  async function bookSection(g, layouts) {
    const { book, hits } = g;
    const showing = Math.min(hits.length, open.get(book.id) || FIRST);
    for (const h of hits) await fillHit(h, book, res.match);
    const asked = res.words;
    const close = [...new Set(hits.flatMap((h) => h.forms || []))].filter((f) => !asked.some((w) => f.startsWith(w)));
    const mineDoc = book.shelf === 'My documents' ? 'Your document · ' : '';
    const sub = mineDoc + matchLine(hits.length) + (close.length ? ', including close forms like ' + close[0] : '');
    const rest = hits.length - showing;
    return html`<section class="res-card" aria-label="${book.title}">
      <div class="res-head"><span class="res-spine" aria-hidden="true" style="background:${(book.cover && book.cover.colors && book.cover.colors.bg) || '#2F4A38'}"></span>
        <div class="res-head-main"><h2 class="res-title">${book.title}</h2><p class="res-sub">${sub}</p></div></div>
      <ul class="res-list">${hits.slice(0, showing).map((h) => html`<li class="res-row"><a class="res-link" href="${readHash(book.id, h.ci, h.at, h.flash ? 'f=' + h.flash : '')}">
        <span class="res-where">Page ${h.page}</span><span class="res-snippet">${raw(h.html)}</span></a></li>`)}</ul>
      ${rest > 0 ? html`<button type="button" class="res-show" data-more-book="${book.id}">Show ${Math.min(rest, showing < STEP ? rest : STEP).toLocaleString('en-GB')} more in ${book.title}</button>` : ''}
    </section>`;
  }

  function mineSection(layouts) {
    const items = res.mine.slice(0, mineShown);
    const rest = res.mine.length - items.length;
    return html`<section class="res-dark" aria-label="In your highlights and notes">
      <p class="res-dark-label">In your highlights and notes</p>
      <ul class="res-dark-list">${items.map(({ highlight: h, book }) => html`<li><a class="res-dark-item" href="${readHash(book.id, h.chapterIndex, h.start, 'hl=' + h.id)}">
        <span class="res-dark-bar" aria-hidden="true" style="background:${colorHex(h.color)}"></span>
        <span class="res-dark-body">
          <span class="res-dark-quote"><span class="res-dark-tint">${raw(markAll(h.text, res.match))}</span></span>
          ${h.note ? html`<span class="res-dark-note">Your note · <span>${raw(markAll(h.note, res.match))}</span></span>` : ''}
          <span class="res-dark-meta">${book.title}, page ${pageOf(book, layouts.get(book.id), h.chapterIndex, h.start)} · saved ${fmtDayShort(h.createdAt)}</span>
        </span></a></li>`)}</ul>
      ${rest > 0 ? html`<button type="button" class="res-show res-show-dark" data-more-mine>Show ${rest.toLocaleString('en-GB')} more</button>` : ''}
    </section>`;
  }

  function wordsSection() {
    const items = res.saved.slice(0, wordsShown);
    const rest = res.saved.length - items.length;
    return html`<section class="res-card" aria-label="Saved words">
      <div class="res-head"><div class="res-head-main"><h2 class="res-title">Saved words</h2><p class="res-sub">${matchLine(res.saved.length)} in your word vault</p></div></div>
      <ul class="res-list">${items.map(({ word: w, book }) => html`<li class="res-row"><a class="res-link" href="${book && w.chapterIndex !== undefined && w.chapterIndex !== null ? readHash(book.id, w.chapterIndex, w.offset, 'f=' + (w.word || '').length) : '#/words'}">
        <span class="res-where res-word">${raw(markAll(w.word, res.match))}</span>
        <span class="res-body"><span class="res-meaning">${w.meaning ? raw(markAll(w.meaning, res.match)) : 'No meaning saved'}</span>
        <span class="res-meta">${book ? book.title + ' · ' : ''}saved ${fmtDayShort(w.createdAt)}</span></span></a></li>`)}</ul>
      ${rest > 0 ? html`<button type="button" class="res-show" data-more-words>Show ${rest.toLocaleString('en-GB')} more</button>` : ''}
    </section>`;
  }

  async function draw() {
    if (!res) return intro();
    const mine = run;
    const f = mem.filter;
    const c = res.counts;
    els.chips.hidden = false;
    els.chips.innerHTML = html`${FILTERS.map((x) => html`<button type="button" class="chip" data-filter="${x.id}" aria-pressed="${x.id === f}">${x.label} <span class="count">${(x.id === 'all' ? c.all : c[x.id]).toLocaleString('en-GB')}</span></button>`)}`;
    els.chips.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { mem.filter = b.dataset.filter; draw(); }));
    els.time.textContent = resultLine(c.all, res.seconds);
    els.status.textContent = resultLine(c.all, res.seconds);

    const layouts = new Map();
    for (const b of new Set([...res.mine.map((m) => m.book), ...res.books.map((g) => g.book)])) layouts.set(b.id, await getLayout(b.id));
    const parts = [];
    if (f === 'all' || f === 'books') for (const g of res.books) parts.push(await bookSection(g, layouts));
    if ((f === 'all' || f === 'mine') && res.mine.length) parts.push(mineSection(layouts));
    if ((f === 'all' || f === 'words') && res.saved.length) parts.push(wordsSection());
    if (!alive || mine !== run) return;
    if (!parts.length) {
      const [title, text] = emptyFor(mem.q);
      const waiting = indexState.indexing && (f === 'all' || f === 'books');
      els.results.innerHTML = waiting
        ? html`<section class="empty"><p class="empty-title">Getting your library ready to search</p><p class="empty-text">${indexState.done} of ${indexState.total} books are ready. Results will appear here as soon as the rest are.</p></section>`
        : html`<section class="empty"><p class="empty-title">${title}</p><p class="empty-text">${text}</p></section>`;
      return;
    }
    els.results.innerHTML = html`${parts}${indexState.indexing ? html`<p class="sr-note">Still reading ${indexState.total - indexState.done === 1 ? '1 book' : (indexState.total - indexState.done) + ' books'} into the index. More results may appear.</p>` : ''}`;
    els.results.querySelectorAll('[data-more-book]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.moreBook;
      const now = open.get(id) || FIRST;
      open.set(id, now < STEP ? STEP : now + STEP);
      draw();
    }));
    const mm = els.results.querySelector('[data-more-mine]');
    if (mm) mm.addEventListener('click', () => { mineShown += 30; draw(); });
    const mw = els.results.querySelector('[data-more-words]');
    if (mw) mw.addEventListener('click', () => { wordsShown += 30; draw(); });
  }

  async function search() {
    const q = input.value.trim();
    const mine = ++run;
    mem.q = q;
    els.clear.hidden = !input.value;
    keepAddress();
    if (!q) { res = null; open.clear(); return draw(); }
    try {
      const out = await searchAll(q, { bookId: mem.bookId });
      if (!alive || mine !== run) return;
      if (!res || res.q !== q) { open.clear(); mineShown = 6; wordsShown = 8; }
      res = out; res.q = q;
      remember(q);
      await draw();
    } catch (err) {
      console.error(err);
      if (!alive || mine !== run) return;
      els.results.innerHTML = html`<section class="empty"><p class="empty-title">Search could not start</p><p class="empty-text">Your books are safe. Close Margin and open it again, then try once more.</p></section>`;
    }
  }

  const typed = debounce(search, 110);
  input.addEventListener('input', () => { els.clear.hidden = !input.value; typed(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { typed.cancel(); search(); input.blur(); } });
  els.clear.addEventListener('click', () => { input.value = ''; search(); input.focus(); });
  const all = root.querySelector('[data-all]');
  if (all) all.addEventListener('click', () => { mem.bookId = null; keepAddress(); bus.emit('navigate', location.hash); });

  const offIndex = bus.on('search-index', () => { if (alive && mem.q && !indexState.indexing) search(); });
  const again = debounce(() => { if (alive && mem.q) search(); }, 1900);
  const offChange = bus.on('change', ({ table }) => { if (table === 'highlights' || table === 'words' || table === 'books') again(); });

  els.clear.hidden = !mem.q;
  syncIndex();
  if (mem.q) await search(); else { intro(); if (matchMedia('(hover: hover)').matches || query.focus) input.focus(); }
  return () => { alive = false; offIndex(); offChange(); typed.cancel(); again.cancel(); };
}
