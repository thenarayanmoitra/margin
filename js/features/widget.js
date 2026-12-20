// The small snapshot behind the Home Screen widgets. It is worked out with the same code the screens use,
// so the widget numbers always match the app. Only what is listed here ever leaves for the feed.
import { list, db } from '../db.js';
import { dayKey } from '../util.js';
import { habit, wordCounts } from './stats.js';
import { isDue, isLearned } from './srs.js';
import { pickResurfaced } from './resurface.js';
import { getWpm, minutesFor, wordsLeftInChapter, sortByRecent, pickCurrent } from './pace.js';

const clip = (text, max) => { const t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t; };

export async function buildSnapshot(now = new Date()) {
  const [h, wc, books, progressRows, wpm] = await Promise.all([habit(now), wordCounts(now), list('books'), db.progress.toArray(), getWpm()]);
  const byId = new Map(books.map((b) => [b.id, b]));
  const progress = new Map(progressRows.filter((p) => !p.deletedAt && byId.has(p.bookId)).map((p) => [p.bookId, p]));

  // Up to 30 words that are due or still being learned. The feed picks one of them by the date.
  let pool = wc.words.filter((w) => w.meaning && (isDue(w, now) || !isLearned(w)));
  if (!pool.length) pool = wc.words.filter((w) => w.meaning);
  pool.sort((a, b) => ((a.srs && a.srs.due) || '').localeCompare((b.srs && b.srs.due) || '') || a.word.localeCompare(b.word));
  const wordPool = pool.slice(0, 30).map((w) => ({
    word: w.word, phonetic: w.phonetic || null, meaning: clip(w.meaning, 220), sentence: w.sentence ? clip(w.sentence, 260) : null,
    book: w.bookId && byId.has(w.bookId) ? byId.get(w.bookId).title : null
  }));

  let currentBook = null;
  const cur = pickCurrent(sortByRecent([...books], progress), progress);
  if (cur) {
    const p = progress.get(cur.id);
    const ci = p ? p.chapterIndex || 0 : 0;
    const chapter = cur.chapters && cur.chapters[ci] ? cur.chapters[ci].title || null : null;
    currentBook = {
      title: cur.title, author: cur.author || null, chapter,
      percent: p ? p.percent || 0 : 0,
      minutesLeftInChapter: cur.fixed ? null : minutesFor(wordsLeftInChapter(cur, ci, p ? p.charOffset || 0 : 0), wpm)
    };
  }

  let resurfaced = null;
  const r = books.length ? await pickResurfaced(now) : null;
  if (r) resurfaced = { text: clip(r.highlight.text, 400), book: r.book.title, savedAt: r.highlight.createdAt };

  return {
    updatedAt: now.toISOString(),
    day: dayKey(now),
    tzOffsetMinutes: -now.getTimezoneOffset(),
    today: { minutes: h.minutes, goal: h.goal, goalMet: h.goalMet },
    streak: { current: h.streak.current, best: h.streak.best, last7: h.streak.last7.map((d) => d.done) },
    wordsDue: wc.due,
    dueTimes: wc.words.map((w) => w.srs && w.srs.due).filter(Boolean).sort().slice(0, 2000),
    wordPool,
    currentBook,
    resurfaced
  };
}

// A token for the widget address. 40 letters and numbers from the device's secure random source.
export function newToken(length = 40) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const out = [];
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < 248 && out.length < length) out.push(alphabet[b % 62]);   // 248 is 4 x 62, so every letter is equally likely
    }
  }
  return out.join('');
}
export const widgetAddress = (token) => `${location.origin}/api/widget?t=${token}`;
