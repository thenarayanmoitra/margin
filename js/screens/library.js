// Library. The home screen.
import { list, get, patch, getSettings, saveSettings, deleteBook, restoreBook, nowIso, db } from '../db.js';
import { bus } from '../bus.js';
import { html, raw, icon, openLayer, toast, confirmDialog, promptDialog, emptyState } from '../ui.js';
import { minutesLabel, fmtDayLong, initials, ago, debounce, num } from '../util.js';
import { coverHtml, formatLabel } from '../features/cover.js';
import { getWpm, minutesFor, getLayout, pageOf, totalPages, chapterLabel, wordsLeftInChapter, sortByRecent, pickCurrent } from '../features/pace.js';
import { habit as loadHabit, wordCounts } from '../features/stats.js';
import { pickResurfaced } from '../features/resurface.js';
import { renderBanners } from '../features/banners.js';
import { openAdd } from './add.js';
import { openSettings } from './settings.js';
import { readHash } from '../nav.js';

let shelfFilter = 'All';

function greeting(d = new Date()) {
  const h = d.getHours();
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}

function ring(minutes, goal) {
  const c = 2 * Math.PI * 22;
  const filled = Math.min(1, goal ? minutes / goal : 0) * c;
  return raw(`<svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="22" fill="none" class="ring-rest" stroke-width="6"></circle>${filled > 0.5 ? `<circle cx="28" cy="28" r="22" fill="none" class="${minutes >= goal ? 'ring-done' : 'ring-part'}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${filled.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 28 28)"></circle>` : ''}</svg>`);
}

export async function render(root, { query }) {
  let alive = true;

  async function draw() {
    const s = getSettings();
    const [books, progressRows, hb, wc, wpm] = await Promise.all([list('books'), db.progress.toArray(), loadHabit(), wordCounts(), getWpm()]);
    if (!alive) return;
    const progress = new Map(progressRows.filter((p) => !p.deletedAt).map((p) => [p.bookId, p]));
    sortByRecent(books, progress);
    const hero = pickCurrent(books, progress);
    const heroProgress = hero ? progress.get(hero.id) : null;
    const shelfNames = ['My documents', 'Classics', ...(s.shelves || [])].filter((n, i, all) => all.indexOf(n) === i);
    for (const b of books) if (b.shelf && !shelfNames.includes(b.shelf)) shelfNames.push(b.shelf);
    if (shelfFilter !== 'All' && !shelfNames.includes(shelfFilter)) shelfFilter = 'All';
    const shown = shelfFilter === 'All' ? books : books.filter((b) => b.shelf === shelfFilter);
    const resurfaced = books.length ? await pickResurfaced() : null;
    if (!alive) return;

    let heroHtml = '';
    if (hero) {
      const layout = await getLayout(hero.id);
      const ci = heroProgress ? heroProgress.chapterIndex : 0;
      const off = heroProgress ? heroProgress.charOffset : 0;
      const pct = heroProgress ? heroProgress.percent || 0 : 0;
      // a day to look forward to, from what is left and how much is read in a day
      const rest = hero.fixed || hero.finishedAt || !heroProgress ? 0 : minutesFor((hero.totalWords || 0) * (1 - pct / 100), wpm);
      const daily = Math.max(10, hb.goal), days = Math.ceil(rest / daily);
      const end = new Date(); end.setDate(end.getDate() + Math.max(0, days - 1));
      const finish = !rest ? '' : days <= 1 ? `${minutesLabel(rest)} left in the book. You could finish it today.` : days > 120 ? '' : `${minutesLabel(rest)} left in the book. At ${daily} minutes a day you finish on ${fmtDayLong(end)}.`;
      const by = [hero.author, hero.fixed ? '' : chapterLabel(hero, ci)].filter(Boolean).join(' · ');
      const left = hero.fixed ? '' : `${minutesFor(wordsLeftInChapter(hero, ci, off), wpm)} min left in chapter`;
      heroHtml = html`<section class="dark-card continue on-dark" aria-label="${heroProgress ? 'Continue reading' : 'Up next'}">
        <a href="${readHash(hero.id)}" aria-label="Open ${hero.title}" style="border-radius:6px 12px 12px 6px">${coverHtml(hero, 'big')}</a>
        <div class="continue-body">
          <p class="label label-gold">${heroProgress ? (hero.finishedAt ? 'Finished' : 'Continue reading') : 'Up next'}</p>
          <h2 class="continue-title">${hero.title}</h2>
          <p class="continue-by">${by}</p>
          <div class="bar" role="progressbar" aria-label="Progress through ${hero.title}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><div style="width:${pct}%"></div></div>
          <div class="continue-meta"><span>Page ${num(pageOf(hero, layout, ci, off))} of ${num(totalPages(hero, layout))}</span><span>${left}</span></div>
          ${finish ? html`<p class="continue-finish">${finish}</p>` : ''}
          <div class="continue-actions">
            <a class="btn btn-ember" href="${readHash(hero.id)}">${heroProgress ? 'Resume reading' : 'Start reading'}</a>
            ${hero.fixed ? '' : html`<a class="btn btn-outline-dark" href="${readHash(hero.id, null, null, 'listen=1')}">${icon('headphones', 18)}Listen</a>`}
          </div>
        </div>
      </section>`;
    }

    const streak = hb.streak;
    const tiles = html`<div class="tiles">
      <a class="tile" href="#/stats">${ring(hb.minutes, hb.goal)}<div><p class="tile-num">${hb.minutes}<span> of ${hb.goal} min</span></p><p class="tile-sub">${hb.goalMet ? 'Goal done today' : 'Today\u2019s goal'}</p></div></a>
      <a class="tile tile-col" href="#/stats" aria-label="${streak.current} day streak"><div class="streak-row">${icon('flame', 20)}<span class="tile-num">${streak.current}</span><span class="tile-unit">day streak</span></div>
        <div class="dots" aria-hidden="true">${streak.last7.map((d) => html`<span class="${d.done ? '' : d.today ? 'pending' : 'off'}"></span>`)}</div></a>
      <a class="tile tile-between" href="#/words"><div><p class="tile-num">${wc.due} <span>${wc.due === 1 ? 'word due' : 'words due'}</span></p><p class="tile-sub">From your word vault</p></div><span class="tile-go">${icon('right', 18, 2)}</span></a>
    </div>`;

    const shelfHtml = books.length ? html`
      <div class="shelf-head"><h2 class="h2">Your shelf</h2>
        <div class="chips" role="group" aria-label="Shelves">
          <button type="button" class="chip" data-filter="All" aria-pressed="${shelfFilter === 'All'}">All <span class="count">${books.length}</span></button>
          ${shelfNames.map((n) => html`<button type="button" class="chip" data-filter="${n}" aria-pressed="${shelfFilter === n}">${n}</button>`)}
        </div></div>
      ${shown.length ? html`<ul class="shelf-grid">${shown.map((b) => {
        const p = progress.get(b.id);
        const state = b.finishedAt ? 'Finished' : !p ? 'New' : `${p.percent || 0}% read`;
        return html`<li class="shelf-item"><a href="${readHash(b.id)}" aria-label="Open ${b.title}">${coverHtml(b)}</a>
          <div class="shelf-row"><div><p class="shelf-name">${b.title}</p><p class="shelf-meta">${formatLabel(b.format)} · ${state}</p></div>
          <button type="button" class="shelf-more" data-more="${b.id}" aria-label="More for ${b.title}">${icon('more', 20)}</button></div></li>`;
      })}</ul>` : html`<div style="margin-top:16px">${emptyState(`Nothing on ${shelfFilter} yet`, 'Move a book here from its menu, or add a new one to this shelf.')}</div>`}`
      : html`<div style="margin-top:28px">${emptyState('Your library is empty', 'Add a book or paste something you want to read. It stays on this device and works offline.', html`<button type="button" class="btn btn-ink" data-add>${icon('plus', 18, 2)}Add your first book</button>`)}</div>`;

    const resurfaceHtml = resurfaced ? html`<section class="resurface" aria-label="From your highlights">
        <span class="resurface-bar" aria-hidden="true"></span>
        <a class="resurface-text" href="${readHash(resurfaced.book.id, resurfaced.highlight.chapterIndex, resurfaced.highlight.start, 'hl=' + resurfaced.highlight.id)}">
          <p class="label">From your highlights, ${ago(resurfaced.highlight.createdAt)}</p>
          <p class="resurface-quote">${resurfaced.highlight.text} <span>${resurfaced.book.title}</span></p></a>
        <a class="btn-small" href="#/quote/${resurfaced.highlight.id}">Quote card</a>
      </section>` : '';

    root.innerHTML = html`<div class="screen">
      <header class="lib-head">
        <div><p class="lib-date">${fmtDayLong()}</p><h1 class="h1">${greeting()}, ${s.name}</h1></div>
        <div class="lib-head-actions"><button type="button" class="round-btn" data-settings aria-label="Settings">${icon('sliders', 20)}</button><div class="avatar" aria-hidden="true">${s.initials || initials(s.name)}</div></div>
      </header>
      <div class="lib-search">
        <a class="searchbar" href="#/search">${icon('search', 20)}<span>Search every book, highlight and saved word</span></a>
        <button type="button" class="btn-add" data-add>${icon('plus', 18, 2)}<span>Add book</span></button>
      </div>
      <div data-banners></div>
      ${heroHtml}${tiles}${shelfHtml}${resurfaceHtml}
    </div>`;

    root.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => openAdd()));
    root.querySelector('[data-settings]').addEventListener('click', () => openSettings());
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { shelfFilter = b.dataset.filter; draw(); }));
    root.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => openBookSheet(b.dataset.more, draw)));
    renderBanners(root.querySelector('[data-banners]'), hb, hero ? readHash(hero.id) : null, draw);
  }

  await draw();
  const redraw = debounce(() => { if (alive) draw(); }, 150);
  const off = bus.on('change', (e) => { if (['books', 'progress', 'sessions', 'words', 'settings', 'highlights', '*'].includes(e.table)) redraw(); });
  if (query.add) openAdd();
  if (query.settings) openSettings(query.settings);
  return () => { alive = false; off(); redraw.cancel(); };
}

// The menu for one book. Shelf, details, finished and delete.
export async function openBookSheet(bookId, after) {
  const book = await get('books', bookId);
  if (!book) return;
  const s = getSettings();
  const shelves = ['My documents', ...(s.shelves || []), 'Classics'];
  if (book.shelf && !shelves.includes(book.shelf)) shelves.push(book.shelf);
  const chapters = book.chapters.filter((c) => !c.part).length;
  const facts = [book.author, formatLabel(book.format), book.fixed ? `${book.pageCount} pages` : `${chapters} ${chapters === 1 ? 'chapter' : 'chapters'}`, book.fixed ? '' : `${num(book.totalWords)} words`].filter(Boolean).join(' · ');
  const h = openLayer({
    kind: 'sheet', label: book.title,
    content: html`<div class="sheet-head"><h1 class="sheet-title" style="font-size:26px">${book.title}</h1><button type="button" class="pill-btn" data-close>Done</button></div>
      <p class="sub">${facts}</p>
      <span class="label" style="margin-top:22px;display:block" id="bk-shelf">Shelf</span>
      <div class="chips" style="margin-top:8px" role="group" aria-labelledby="bk-shelf">${shelves.map((n) => html`<button type="button" class="chip" data-shelf="${n}" aria-pressed="${n === book.shelf}">${n}</button>`)}<button type="button" class="chip chip-dashed" data-new-shelf>New shelf</button></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:24px">
        <a class="btn btn-ink" href="${readHash(book.id)}">Open</a>
        <button type="button" class="btn btn-ghost" data-rename>Edit title and author</button>
        <button type="button" class="btn btn-ghost" data-finish>${book.finishedAt ? 'Mark as not finished' : 'Mark as finished'}</button>
        <button type="button" class="btn btn-ghost" data-delete style="color:var(--ember-text)">Delete book</button>
      </div>`
  });
  const done = () => { h.close(); after && after(); };
  h.el.querySelectorAll('[data-shelf]').forEach((b) => b.addEventListener('click', async () => { await patch('books', book.id, { shelf: b.dataset.shelf }); done(); }));
  h.el.querySelector('[data-new-shelf]').addEventListener('click', async () => {
    const name = await promptDialog({ title: 'New shelf', placeholder: 'Shelf name', confirm: 'Add shelf', inputLabel: 'Shelf name' });
    if (!name) return;
    const cur = getSettings();
    if (![...(cur.shelves || []), 'My documents', 'Classics'].some((x) => x.toLowerCase() === name.toLowerCase())) await saveSettings({ shelves: [...(cur.shelves || []), name.slice(0, 30)] });
    await patch('books', book.id, { shelf: name.slice(0, 30) });
    done();
  });
  h.el.querySelector('[data-rename]').addEventListener('click', async () => {
    const title = await promptDialog({ title: 'Title', value: book.title, confirm: 'Next', inputLabel: 'Book title' });
    if (title === null) return;
    const author = await promptDialog({ title: 'Author', value: book.author || '', confirm: 'Save', inputLabel: 'Author', placeholder: 'Leave empty for your own documents' });
    if (author === null) return;
    const cover = { ...book.cover };
    if (book.format === 'epub' || book.format === 'pdf') cover.label = author || cover.label;
    await patch('books', book.id, { title: title || book.title, author, cover });
    done();
  });
  h.el.querySelector('[data-finish]').addEventListener('click', async () => { await patch('books', book.id, { finishedAt: book.finishedAt ? null : nowIso() }); done(); });
  h.el.querySelector('[data-delete]').addEventListener('click', async () => {
    const yes = await confirmDialog({ title: `Delete ${book.title}?`, body: 'Its highlights, notes and progress go with it. Saved words stay in your word vault. You can undo this for 30 days.', confirm: 'Delete book', danger: true });
    if (!yes) return;
    await deleteBook(book.id);
    done();
    toast(`${book.title} was deleted`, { action: 'Undo', onAction: async () => { await restoreBook(book.id); after && after(); } });
  });
}
