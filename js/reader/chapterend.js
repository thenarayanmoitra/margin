// The card shown when the reader turns past the last page of a chapter.
import { list, getSettings, getMeta, setMeta } from '../db.js';
import { html, raw, icon, openLayer } from '../ui.js';
import { chapterTotals } from '../features/sessions.js';
import { habit as loadHabit, STREAK_SECONDS } from '../features/stats.js';
import * as pace from '../features/pace.js';
import { colorBar } from './highlights.js';
import { dayKey } from '../util.js';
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

export function attachChapterEnd(reader) {
  let card = null;

  reader.hooks.chapterEnd = async () => {
    if (card) return true;
    const book = reader.book;
    const { start, end } = pace.chapterRange(book, reader.ci);
    const indexes = [];
    for (let i = start; i <= end; i++) indexes.push(i);
    const last = end + 1 >= book.chapters.length;
    const many = pace.chapterCount(book) > 1;
    const [totals, allMarks, allWords, goal] = await Promise.all([
      chapterTotals(book.id, indexes, reader.tracker), list('highlights'), list('words'), goalNow(reader)
    ]);
    const inChapter = (i) => i >= start && i <= end;
    const marks = allMarks.filter((h) => h.bookId === book.id && h.kind !== 'bookmark' && h.text && inChapter(h.chapterIndex)).sort((a, b) => a.chapterIndex - b.chapterIndex || a.start - b.start);
    const words = allWords.filter((w) => w.bookId === book.id && inChapter(w.chapterIndex));
    const minutes = Math.max(1, Math.round(totals.seconds / 60));
    const pages = Math.max(1, totals.pages + 1);   // the page on screen has been read too
    const percent = last ? 100 : pace.bookPercent(book, end + 1, 0);
    const title = book.chapters[start].title || book.title;
    const kicker = many ? `Chapter ${pace.chapterNumber(book, start)} complete` : 'Finished';
    let nextHtml;
    if (last) {
      nextHtml = html`<button type="button" class="ce-next" data-finish autofocus><span>Back to library</span><span class="ce-next-sub">${book.finishedAt ? 'You have finished this book' : 'This marks the book as finished'}</span></button>
        <button type="button" class="ce-later" data-close>Stay on this page</button>`;
    } else {
      const nextRange = pace.chapterRange(book, end + 1);
      let nextWords = 0;
      for (let i = nextRange.start; i <= nextRange.end; i++) nextWords += book.chapters[i].wordCount || 0;
      const nextTitle = book.chapters[end + 1].title || '';
      const numbered = /^(chapter|book|part|section)\b/i.test(nextTitle);
      const startLabel = numbered || !nextTitle ? `Start ${nextTitle || 'the next chapter'}` : `Start chapter ${pace.chapterNumber(book, end + 1)}, ${nextTitle}`;
      nextHtml = html`<button type="button" class="ce-next" data-start autofocus><span>${short(startLabel, 60)}</span><span class="ce-next-sub">About ${pace.minutesFor(nextWords, reader.wpm)} min at your pace</span></button>
        <button type="button" class="ce-later" data-later>Done for today</button>`;
    }

    card = openCard(reader, {
      label: kicker,
      onClose: () => { card = null; },
      content: html`<div class="ce-in">
        <div class="ce-kicker rise"><span aria-hidden="true"></span><span>${kicker}</span><span aria-hidden="true"></span></div>
        <h1 class="ce-title rise r2">${title}</h1>
        <p class="ce-sub">${book.title !== title ? book.title + ' · ' : ''}${last ? 'you have reached the end of the book' : `you are now ${percent}% through the book`}</p>
        <div class="ce-tiles rise r3">
          <div class="ce-tile"><p>${minutes}</p><p>${plural(minutes, 'minute', 'minutes')}</p></div>
          <div class="ce-tile"><p>${pages}</p><p>${plural(pages, 'page', 'pages')}</p></div>
          <div class="ce-tile"><p>${marks.length}</p><p>${plural(marks.length, 'highlight', 'highlights')}</p></div>
          <div class="ce-tile"><p>${words.length}</p><p>${plural(words.length, 'new word', 'new words')}</p></div>
        </div>
        ${goal.justMet ? goalBanner(goal) : ''}
        ${marks.length || words.length ? html`<div class="ce-from"><p class="ce-label">From this chapter</p>
          ${marks.length ? html`<ul class="ce-marks">${marks.slice(0, 3).map((h) => html`<li><span class="ce-bar" aria-hidden="true" style="background:${colorBar(h.color)}"></span>
            <p>${short(h.text, 110)}</p><a class="ce-quote" href="#/quote/${h.id}">Make quote card</a></li>`)}</ul>` : ''}
          ${words.length ? html`<div class="ce-words">${words.slice(0, 4).map((w) => html`<span class="ce-word">${w.word}</span>`)}${words.length > 4 ? html`<span class="ce-more">and ${words.length - 4} more</span>` : ''}
            <span class="ce-space"></span><a class="ce-review" href="#/words">${words.length === 1 ? 'Review this word' : `Review these ${words.length} words`}</a></div>` : ''}
        </div>` : ''}
        <div class="ce-actions">${nextHtml}</div>
      </div>`
    });
    reader.say(kicker);
    const q = (s) => card.el.querySelector(s);
    if (q('[data-start]')) q('[data-start]').addEventListener('click', async () => { card.close(); await reader.nextChapter(); });
    if (q('[data-later]')) q('[data-later]').addEventListener('click', async () => {
      card.close();
      await reader.nextChapter();     // so that the book opens at the new chapter next time
      go('#/library');
    });
    if (q('[data-finish]')) q('[data-finish]').addEventListener('click', async () => { card.close(); await reader.nextChapter(); go('#/library'); });
    return true;
  };
  reader.on('destroy', () => { if (card) card.close(); });
}
