// Year in reading.
import { html, raw, toast, openLayer } from '../ui.js';
import { yearData, drawYear, hoursLabel, wordLine, tagline } from '../features/year.js';
import { shareBlob, toBlob } from '../features/canvas.js';
import { nav } from '../nav.js';

export async function render(root, { query = {} } = {}) {
  const now = new Date();
  const year = Number(query.y) || now.getFullYear();
  const d = await yearData(year);
  const top = Math.max(...d.months, 1);
  const labels = 'JFMAMJJASOND'.split('');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const others = d.years.filter((y) => y !== year);
  const earlier = others.filter((y) => y < year).pop(), later = others.filter((y) => y > year)[0];

  root.innerHTML = html`<div class="yr"><div class="yr-in">
    <div class="yr-top"><p class="yr-kicker">Your year in reading</p><a class="yr-close" href="#/stats" data-close-year>Close</a></div>
    <h1 class="yr-year">${year}</h1>
    <p class="yr-tag">${tagline(d)}</p>
    <div class="yr-tiles">
      <div class="yr-tile"><p>${d.finished}</p><p>${d.finished === 1 ? 'book finished' : 'books finished'}</p></div>
      <div class="yr-tile"><p>${hoursLabel(d.seconds)}</p><p>spent reading</p></div>
      <div class="yr-tile ember"><p>${d.bestStreak}</p><p>day best streak</p></div>
      <div class="yr-tile"><p>${d.wordsSaved}</p><p>${d.wordsSaved === 1 ? 'word saved' : 'words saved'}</p></div>
    </div>
    <section class="yr-months" aria-label="Hours read each month">
      <div class="yr-months-head"><h2>Hours read each month</h2><span>${d.bestMonthName ? 'Best month, ' + d.bestMonthName : 'Nothing read yet'}</span></div>
      <div class="yr-bars" role="list">${d.months.map((secs, i) => raw(`<div role="listitem" aria-label="${months[i]}, ${hoursLabel(secs)}"><span class="${i === d.bestMonth ? 'best' : ''}" style="height:${secs > 0 ? Math.max(4, Math.round(secs / top * 100)) : 2}px"></span><i aria-hidden="true">${labels[i]}</i></div>`))}</div>
    </section>
    <div class="yr-pair">
      <section class="yr-hl"><p class="yr-label">Your most revisited highlight</p>
        ${d.highlight ? html`<p class="yr-quote">${d.highlight.text}</p><p class="yr-hl-meta">${d.highlight.book} · opened ${d.highlight.count === 1 ? 'once' : d.highlight.count + ' times'}</p>`
          : html`<p class="yr-quote yr-none">Open a highlight again and it will show here.</p>`}</section>
      <section class="yr-word"><p class="yr-label">Word of the year</p>
        ${d.word ? html`<p class="yr-word-big">${d.word.word}</p><p class="yr-word-text">${wordLine(d.word)}</p>` : html`<p class="yr-word-text">Look up a word while reading and it will show here.</p>`}</section>
    </div>
    <div class="yr-actions"><button type="button" class="yr-share" data-share>Share as image</button><button type="button" class="yr-books" data-books>See every book</button></div>
    ${earlier || later ? html`<p class="yr-other">${earlier ? html`<a href="#/year?y=${earlier}">See ${earlier}</a>` : ''}${later ? html`<a href="#/year?y=${later}">See ${later}</a>` : ''}</p>` : ''}
  </div></div>`;

  // The picture is drawn ahead of time so the share sheet can open the moment the button is tapped.
  const picture = drawYear(document.createElement('canvas'), d).then(toBlob).catch((err) => { console.error(err); return null; });

  root.querySelector('[data-close-year]').addEventListener('click', (e) => { if (nav.count > 1 && !query.y) { e.preventDefault(); history.back(); } });
  root.querySelector('[data-share]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const result = await shareBlob(await picture, `margin-year-in-reading-${year}.png`, { title: `My ${year} in reading` });
      if (result === 'saved') toast('Picture saved to your downloads');
    } catch (err) { console.error(err); toast('The picture could not be made. Please try again.'); }
    btn.disabled = false;
  });
  root.querySelector('[data-books]').addEventListener('click', () => {
    openLayer({
      kind: 'sheet', label: `Books of ${year}`,
      content: html`<div class="sheet-head"><h2 class="sheet-title">Books of ${year}</h2><button type="button" class="pill-btn" data-close>Done</button></div>
        ${d.read.length ? html`<ul class="yr-list">${d.read.map((r) => html`<li><a href="#/read/${r.book.id}"><span class="yr-list-title">${r.book.title}</span><span class="yr-list-meta">${[r.book.author, r.seconds ? hoursLabel(r.seconds) + ' read' : '', r.finished ? 'finished' : ''].filter(Boolean).join(' · ')}</span></a></li>`)}</ul>`
          : html`<p class="sheet-text">No reading is recorded for ${year} yet. Open a book and this list starts to fill.</p>`}`
    });
  });
  return () => {};
}
