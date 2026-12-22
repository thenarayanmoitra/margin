// The card at the end of a book, and the pieces the reading session summary shares with it.
import { list, getMeta, setMeta } from '../db.js';
import { html, icon, openLayer } from '../ui.js';
import { habit as loadHabit, STREAK_SECONDS } from '../features/stats.js';
import { colorBar } from './highlights.js';
import { dayKey, minutesLabel } from '../util.js';
import { go } from '../nav.js';

const short = (s, n = 90) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s);
const plural = (n, one, many) => (n === 1 ? one : many);

// A full page card over the reading page. Used here and for the session summary.
export function openCard(reader, { label, content, onClose }) {
  return openLayer({ kind: 'fullcard', className: 'ce', label, content, scrim: false, host: reader.root.querySelector('.rd') || reader.root, onClose });
}

// Today's minutes and streak with the open session counted, and whether the goal was only just met.
export async function goalNow(reader, { mark = true } = {}) {
  if (reader.tracker) await reader.tracker.flush();
  const hb = await loadHabit();
  const today = dayKey();
  const justMet = hb.goalMet && (await getMeta('goalCelebrated', '')) !== today;
  if (justMet && mark) await setMeta('goalCelebrated', today);
  return { ...hb, justMet, streakDays: hb.streak.current + (!hb.streak.todayDone && hb.seconds >= STREAK_SECONDS ? 1 : 0) };
}
export const goalBanner = (g) => html`<div class="ce-goal">
  <span class="ce-goal-tick">${icon('check', 20, 2.4)}</span>
  <p><strong>Daily goal done.</strong> ${g.minutes} of ${g.goal} minutes today, and your streak moves to ${g.streak.current} ${plural(g.streak.current, 'day', 'days')}.</p></div>`;

// Turning past a chapter goes straight on. Only the very last page of a book opens a card.
export function attachChapterEnd(reader) {
  let card = null;

  reader.hooks.bookEnd = async () => {
    if (card) return;
    const book = reader.book;
    if (reader.tracker) await reader.tracker.flush();
    const mine = (x) => x.bookId === book.id;
    const [sessions, marks, words] = await Promise.all([list('sessions', mine), list('highlights', (h) => mine(h) && h.kind !== 'bookmark' && h.text), list('words', mine)]);
    if (reader.destroyed) return;
    const minutes = Math.max(1, Math.round(sessions.reduce((s, x) => s + (x.activeSeconds || 0), 0) / 60));
    const days = Math.max(1, new Set(sessions.map((x) => dayKey(new Date(x.startedAt)))).size);
    const picks = marks.sort((a, b) => (b.openCount || 0) - (a.openCount || 0) || a.chapterIndex - b.chapterIndex || a.start - b.start).slice(0, 3);
    card = openCard(reader, {
      label: 'The end',
      onClose: () => { card = null; },
      content: html`<div class="ce-in">
        <div class="ce-kicker rise"><span aria-hidden="true"></span><span>The end</span><span aria-hidden="true"></span></div>
        <h1 class="ce-title rise r2">${book.title}</h1>
        <p class="ce-sub">${book.author ? book.author + ' · ' : ''}you have reached the end of the book</p>
        <div class="ce-tiles rise r3">
          <div class="ce-tile"><p class="${minutes >= 60 ? 'ce-long' : ''}">${minutesLabel(minutes)}</p><p>of reading</p></div>
          <div class="ce-tile"><p>${days}</p><p>${plural(days, 'day', 'days')}</p></div>
          <div class="ce-tile"><p>${marks.length}</p><p>${plural(marks.length, 'highlight', 'highlights')}</p></div>
          <div class="ce-tile"><p>${words.length}</p><p>${plural(words.length, 'saved word', 'saved words')}</p></div>
        </div>
        ${picks.length ? html`<div class="ce-from"><p class="ce-label">Lines you kept</p>
          <ul class="ce-marks">${picks.map((h) => html`<li><span class="ce-bar" aria-hidden="true" style="background:${colorBar(h.color)}"></span><p>${short(h.text, 110)}</p><a class="ce-quote" href="#/quote/${h.id}">Make quote card</a></li>`)}</ul></div>` : ''}
        <div class="ce-actions"><button type="button" class="ce-next" data-finish autofocus><span>Back to library</span><span class="ce-next-sub">${book.finishedAt ? 'You have finished this book' : 'This marks the book as finished'}</span></button>
          <button type="button" class="ce-later" data-close>Stay on this page</button></div>
      </div>`
    });
    reader.say('The end');
    card.el.querySelector('[data-finish]').addEventListener('click', async () => { card.close(); await reader.finishBook(); go('#/library'); });
  };
  reader.on('destroy', () => { if (card) card.close(); });
}
