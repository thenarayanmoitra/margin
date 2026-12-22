// Quote card. Turn a highlight into a picture to keep or share.
import { get, patch, getMeta, setMeta } from '../db.js';
import { html, icon, toast, openLayer } from '../ui.js';
import { STYLES, FORMATS, drawQuote, sourceLine, cleanQuote } from '../features/quotecard.js';
import { shareBlob, toBlob } from '../features/canvas.js';
import { readHash, nav } from '../nav.js';

export async function render(root, { parts }) {
  let alive = true;
  const h = parts[0] ? await get('highlights', parts[0]) : null;
  let book = h && !h.deletedAt ? await get('books', h.bookId) : null;
  if (!h || h.deletedAt || !h.text || !book || book.deletedAt) {
    root.innerHTML = '<div class="qc"><div class="rd-missing"><section class="empty"><p class="empty-title">This highlight is not here any more</p><p class="empty-text">It may have been removed. Pick another line from your notes.</p><a class="btn btn-ink" href="#/notes">Go to notes</a></section></div></div>';
    return () => {};
  }
  const saved = (await getMeta('quoteCard', null)) || {};
  const state = { style: STYLES.some((s) => s.id === saved.style) ? saved.style : 'ink', format: FORMATS.some((f) => f.id === saved.format) ? saved.format : 'square' };
  const backHref = readHash(book.id, h.chapterIndex, h.start, 'hl=' + h.id);

  root.innerHTML = html`<div class="qc">
    <header class="qc-head">
      <a class="qc-back" href="${backHref}" data-back>${icon('left', 20, 2)}Back</a>
      <h1 class="qc-title">Quote card</h1>
      <span class="qc-head-space"></span>
    </header>
    <div class="qc-stage"><figure class="qc-figure" data-figure aria-label="Quote card preview"><canvas data-canvas role="img" aria-label="${cleanQuote(h.text).slice(0, 180)}"></canvas></figure></div>
    <div class="qc-controls">
      <p class="label" id="qc-style">Style</p>
      <div class="qc-styles" role="group" aria-labelledby="qc-style">${STYLES.map((s) => html`<button type="button" class="qc-style" data-style="${s.id}" aria-pressed="${s.id === state.style}" style="background:${s.bg};color:${s.ink}">${s.label}</button>`)}</div>
      <p class="label" id="qc-size">Size</p>
      <div class="qc-sizes" role="group" aria-labelledby="qc-size">${FORMATS.map((f) => html`<button type="button" class="qc-size" data-format="${f.id}" aria-pressed="${f.id === state.format}"><span>${f.label}</span><span>${f.sub}</span></button>`)}</div>
      <div class="qc-actions"><button type="button" class="qc-save" data-save>Save to Photos</button><button type="button" class="qc-share" data-share>Share</button></div>
      <button type="button" class="qc-edit" data-edit>Change author or year</button>
    </div>
  </div>`;

  const canvas = root.querySelector('[data-canvas]');
  const figure = root.querySelector('[data-figure]');
  const stage = root.querySelector('.qc-stage');
  let drawing = Promise.resolve();
  let ready = null, drawn = 0, encoding = null;

  function place() {
    const fm = FORMATS.find((f) => f.id === state.format);
    const room = { w: stage.clientWidth - 24, h: stage.clientHeight - 30 };
    const viewH = fm.view * fm.h / fm.w;
    const k = Math.min(1, room.w / fm.view, room.h / viewH);
    figure.style.width = Math.round(fm.view * k) + 'px';
    figure.style.height = Math.round(viewH * k) + 'px';
  }
  function draw() {
    place();
    drawing = drawing.then(async () => {
      if (!alive) return;
      ready = null;
      const mine = ++drawn;
      await drawQuote(canvas, { text: h.text, author: book.author || '', source: sourceLine(book), style: state.style, format: state.format });
      // The file is made now, off to the side, so the share sheet can open the moment a button is tapped.
      encoding = toBlob(canvas).then((b) => { if (mine === drawn) ready = b; return b; });
    }).catch((err) => console.error(err));
    return drawing;
  }
  const press = (sel, key, val) => root.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[key] === val)));
  root.querySelectorAll('[data-style]').forEach((b) => b.addEventListener('click', () => { state.style = b.dataset.style; press('[data-style]', 'style', state.style); setMeta('quoteCard', state); draw(); }));
  root.querySelectorAll('[data-format]').forEach((b) => b.addEventListener('click', () => { state.format = b.dataset.format; press('[data-format]', 'format', state.format); setMeta('quoteCard', state); draw(); }));

  const fileName = () => `margin-quote-${(book.title || 'book').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'book'}-${state.format}.png`;
  async function send(btn, withText) {
    btn.disabled = true;
    try {
      if (!ready) { await drawing; await encoding; }
      const by = [book.author, sourceLine(book)].filter(Boolean).join(', ');
      const result = await shareBlob(ready, fileName(), withText ? { title: book.title, text: `“${cleanQuote(h.text)}”${by ? ' ' + by : ''}` } : {});
      if (result === 'saved') toast('Picture saved to your downloads');
    } catch (err) {
      console.error(err);
      toast('The picture could not be made. Try another size.');
    }
    btn.disabled = false;
  }
  root.querySelector('[data-save]').addEventListener('click', (e) => send(e.currentTarget, false));
  root.querySelector('[data-share]').addEventListener('click', (e) => send(e.currentTarget, true));
  // Back returns to wherever the card was opened from. Opened cold, it goes to the line in the book.
  root.querySelector('[data-back]').addEventListener('click', (e) => { if (nav.count > 1) { e.preventDefault(); history.back(); } });

  root.querySelector('[data-edit]').addEventListener('click', () => {
    const sheet = openLayer({
      kind: 'dialog', label: 'Author and year',
      content: html`<h2 class="dialog-title">Author and year</h2><p class="dialog-body">These show under the quote and are kept with the book.</p>
        <form data-form><label class="qc-field"><span>Author</span><input class="field" name="author" type="text" value="${book.author || ''}" maxlength="80" autocomplete="off"></label>
        <label class="qc-field"><span>Year first published</span><input class="field" name="year" type="text" inputmode="numeric" value="${book.year || ''}" maxlength="12" placeholder="1854" autocomplete="off"></label>
        <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button type="submit" class="btn btn-ink">Save</button></div></form>`
    });
    sheet.el.querySelector('[data-form]').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      book = (await patch('books', book.id, { author: String(f.get('author') || '').trim(), year: String(f.get('year') || '').trim() })) || book;
      sheet.close();
      draw();
    });
  });

  const onResize = () => place();
  window.addEventListener('resize', onResize);
  await draw();
  return () => { alive = false; window.removeEventListener('resize', onResize); };
}
