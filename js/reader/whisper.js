// Quiet notices on the page. A new chapter, the goal for the day, where you are. They fade by themselves and never ask for a tap.
import { html, icon, raw } from '../ui.js';
import { getMeta, setMeta } from '../db.js';
import { goalNow } from './chapterend.js';
import * as pace from '../features/pace.js';

const plural = (n, one, many) => (n === 1 ? one : many);

export function attachWhispers(reader) {
  const el = document.createElement('div');
  el.className = 'rd-whisper';
  el.setAttribute('aria-hidden', 'true');       // the same words go to the screen reader through say()
  reader.els.rd.appendChild(el);
  const line = [];
  let timer = null;

  const next = () => {
    const w = line.shift();
    if (!w) return;
    el.innerHTML = w.content;
    el.classList.toggle('done', !!w.done);
    void el.offsetWidth;
    el.classList.add('on');
    reader.say(w.say);
    timer = setTimeout(() => { el.classList.remove('on'); timer = setTimeout(() => { timer = null; next(); }, 420); }, w.ms || 2600);
  };
  const whisper = reader.whisper = (kicker, title, { ms, tick = false, now = false } = {}) => {
    if (now) {                                    // a new chapter is news for this moment only, so it goes first
      clearTimeout(timer); timer = null;
      line.splice(0, line.length, ...line.filter((w) => w.done));
    }
    line[now ? 'unshift' : 'push']({ ms, done: tick, say: [kicker, title].filter(Boolean).join('. '), content: html`${tick ? html`<span class="wh-tick">${icon('check', 15, 2.6)}</span>` : ''}<span class="wh-text">${kicker ? html`<span class="wh-kicker">${kicker}</span>` : ''}${title ? html`<span class="wh-title">${title}</span>` : ''}</span>` });
    if (!timer) next();
  };

  // ---- a new chapter ----
  reader.on('crossed', ({ to, dir }) => {
    if (dir < 0) return;
    const { book } = reader;
    const { start } = pace.chapterRange(book, to);
    if (start !== to) return;                    // the next part of the same long chapter
    const title = book.chapters[to].title || '';
    const named = /^(chapter|book|part|section)\b/i.test(title) || /^\d+[.)\s]/.test(title);
    whisper(named || !title ? '' : `Chapter ${pace.chapterNumber(book, to)}`, title || `Chapter ${pace.chapterNumber(book, to)}`, { now: true });
  });

  // ---- the goal for the day, said once ----
  let looked = Date.now();
  reader.on('turned', async () => {
    if (Date.now() - looked < 20000) return;
    looked = Date.now();
    const g = await goalNow(reader);
    if (reader.destroyed || !g.justMet) return;
    whisper(`${g.minutes} minutes today`, g.streakDays > 1 ? `Goal done. ${g.streakDays} days in a row.` : 'Goal done for today', { tick: true, ms: 3600 });
  });

  // ---- coming back to a book ----
  reader.welcome = async (resumed) => {
    if (resumed) {
      const words = pace.wordsLeftInChapter(reader.book, reader.ci, reader.anchor);
      const min = pace.minutesFor(words, reader.wpm);
      whisper('Welcome back', words < 20 ? 'The next chapter is one page away' : `${min} ${plural(min, 'minute', 'minutes')} to the end of this chapter`);
    }
    // how to bring the controls back, said the first two times they hide
    const told = await getMeta('edgeHint', 0);
    if (told >= 2) return;
    let once = false;
    reader.on('hid', async () => { if (once) return; once = true; await setMeta('edgeHint', told + 1); whisper('', 'Tap the top or bottom edge for the controls', { ms: 3200 }); });
  };
  reader.on('destroy', () => clearTimeout(timer));
}
