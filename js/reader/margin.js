// Margin notes view. The text column narrows and notes sit in the right margin beside their line.
import { html, icon } from '../ui.js';
import { saveSettings } from '../db.js';
import { fmtDayShort } from '../util.js';
import { COLORS } from './highlights.js';

const BARS = { yellow: '#E9C24A', mint: '#6FBF8B', rose: '#E08A80', sky: '#6FA3DD' };
export const marginFits = () => window.innerWidth >= 700 && window.innerHeight >= 560;

export function attachMargin(reader, { onMark }) {
  const { els, book } = reader;
  const G = reader.margin = { on: false, show: true };
  const cards = document.createElement('div');
  cards.className = 'rd-cards';
  els.top.appendChild(cards);
  const enterBtn = reader.root.querySelector('[data-margin-on]');

  els.marginTools.innerHTML = html`<button type="button" class="mg-pill" data-notes-toggle aria-pressed="true">${icon('pencil', 16, 2)}Margin notes</button>`;
  els.footMargin.innerHTML = '<span data-count></span><span class="mg-hint">Write with Apple Pencil anywhere in the margin</span>';
  const pill = els.marginTools.querySelector('[data-notes-toggle]');
  const count = els.footMargin.querySelector('[data-count]');

  const swap = (on) => {
    els.readTools.hidden = on; els.marginTools.hidden = !on;
    els.footRow.hidden = on; els.scrub.hidden = on; els.footMargin.hidden = !on;
    els.backLabel.textContent = on ? book.title : 'Library';
    els.back.setAttribute('aria-label', on ? 'Back to the reading page' : 'Library');
    els.title.textContent = on ? `Page ${reader.page}` : book.title;
    els.chapter.hidden = on;
  };

  G.enter = async ({ save = true } = {}) => {
    if (G.on || !marginFits()) return;
    G.on = true;
    reader.mode = 'margin';
    reader.setChrome(true);
    if (reader.aa) reader.aa.close();
    swap(true);
    reader.applyStyle();
    if (reader.pencil) reader.pencil.openBar();
    await reader.fontsReady();
    await reader.relayout();
    if (save) saveSettings({ marginNotes: true });
  };
  G.leave = async () => {
    if (!G.on) return;
    G.on = false;
    reader.mode = 'read';
    swap(false);
    reader.applyStyle();
    if (reader.pencil) reader.pencil.closeBar();
    cards.innerHTML = '';
    await reader.fontsReady();
    await reader.relayout();
    saveSettings({ marginNotes: false });
  };

  G.paint = () => {
    cards.innerHTML = '';
    if (!G.on) return;
    els.title.textContent = `Page ${reader.page}`;
    const pg = reader.pg;
    const top0 = els.view.offsetTop;
    const left = els.view.offsetLeft + els.view.offsetWidth + 30;
    const width = Math.max(120, els.stage.clientWidth - 36 - left);
    let floor = 0, typed = 0;
    for (const h of reader.marks.list) {
      if (!h.note) continue;
      const rects = pg.screenRects(h.start, h.end);
      if (!rects.length) continue;
      typed++;
      if (!G.show) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'mg-card';
      card.dataset.live = '';
      card.style.setProperty('--bar', BARS[h.color] || BARS.yellow);
      card.style.left = left + 'px';
      card.style.width = width + 'px';
      card.innerHTML = html`<span class="mg-card-text">${h.note}</span><span class="mg-card-meta">Typed note · ${fmtDayShort(h.noteAt || h.updatedAt)}</span>`;
      card.setAttribute('aria-label', `Your note. ${h.note}`);
      cards.appendChild(card);
      const top = Math.max(top0 + rects[0].top - 6, floor);
      card.style.top = top + 'px';
      floor = top + card.offsetHeight + 8;
      card.addEventListener('click', () => onMark(h));
    }
    const n = typed + (reader.pencil ? reader.pencil.notesOnPage() : 0);
    count.textContent = n === 0 ? 'No notes on this page' : n === 1 ? '1 note on this page' : `${n} notes on this page`;
  };

  reader.listen(enterBtn, 'click', () => G.enter());
  reader.listen(els.back, 'click', (e) => { if (G.on) { e.preventDefault(); G.leave(); } });
  reader.listen(pill, 'click', () => {
    G.show = !G.show;
    pill.setAttribute('aria-pressed', String(G.show));
    if (reader.pencil) reader.pencil.render();
    G.paint();
  });
  reader.listen(window, 'resize', () => { enterBtn.hidden = !marginFits(); if (G.on && !marginFits()) G.leave(); });
  enterBtn.hidden = !marginFits();
  reader.on('page', () => G.paint());
  // keeps the colour list in one place for anything that wants the note bar colours
  G.bars = COLORS.map((c) => ({ ...c, bar: BARS[c.id] }));
}
