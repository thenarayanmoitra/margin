// Reading sessions. One record for each visit to a book, with the active time, pages and words.
// The same tracker feeds your reading pace.
import { put, uid, nowIso, getMeta, setMeta } from '../db.js';
import { bus } from '../bus.js';
import { addPaceSample } from './pace.js';

const PAGE_CAP = 300;   // a page left open longer than 5 minutes stops counting
const MIN_SAVE = 5;     // sessions shorter than this are not kept

export class ReadingTracker {
  constructor(book) {
    this.book = book;
    this.rec = { id: uid(), bookId: book.id, startedAt: nowIso(), endedAt: null, activeSeconds: 0, wordsRead: 0, pagesTurned: 0, chapterCompleted: false };
    this.committed = 0;        // seconds from pages already left
    this.pageSince = null;     // when the page on screen became visible
    this.pageBanked = 0;       // seconds on this page before the app last went to the background
    this.pageWords = 0;
    this.pageChapter = 0;
    this.pageWasHidden = false;
    this.chapters = {};        // per chapter seconds and pages, for the chapter end card
    this.saved = false;
    this.timer = setInterval(() => this.flush(), 15000);
    this.onVis = () => { if (document.hidden) this.pause(); else this.resume(); };
    this.onHide = () => { this.flush(); };
    this.lastFlush = 0;
    document.addEventListener('visibilitychange', this.onVis);
    window.addEventListener('pagehide', this.onHide);
  }

  get pageSeconds() {
    return this.pageBanked + (this.pageSince ? (Date.now() - this.pageSince) / 1000 : 0);
  }
  get activeSeconds() {
    return Math.round(this.committed + Math.min(this.pageSeconds, PAGE_CAP));
  }

  // Call when a page comes into view. forward says whether the last page was read through.
  async pageShown({ words, chapterIndex, forward = true, countLast = true }) {
    if (this.pageSince !== null || this.pageBanked) await this.closePage(forward && countLast);
    this.pageWords = words;
    this.pageChapter = chapterIndex;
    this.pageBanked = 0;
    this.pageWasHidden = false;
    this.pageSince = document.hidden ? null : Date.now();
    if (Date.now() - this.lastFlush > 5000) this.flush();
  }

  async closePage(readThrough) {
    const secs = this.pageSeconds;
    const counted = Math.min(secs, PAGE_CAP);
    this.committed += counted;
    const ch = this.chapters[this.pageChapter] || (this.chapters[this.pageChapter] = { seconds: 0, pages: 0 });
    ch.seconds += counted;
    if (readThrough) {
      this.rec.pagesTurned += 1;
      ch.pages += 1;
      if (secs >= 3 && secs <= PAGE_CAP) {
        this.rec.wordsRead += this.pageWords;
        if (!this.pageWasHidden) await addPaceSample(this.pageWords, secs);
      }
    }
    this.pageSince = null;
    this.pageBanked = 0;
  }

  pause() {
    if (this.pageSince) { this.pageBanked += (Date.now() - this.pageSince) / 1000; this.pageSince = null; this.pageWasHidden = true; }
    this.flush();
  }
  resume() {
    if (!this.pageSince) this.pageSince = Date.now();
  }

  chapterStats(chapterIndex) {
    const ch = this.chapters[chapterIndex] || { seconds: 0, pages: 0 };
    const live = this.pageChapter === chapterIndex ? Math.min(this.pageSeconds, PAGE_CAP) : 0;
    return { seconds: ch.seconds + live, pages: ch.pages };
  }

  async flush() {
    const secs = this.activeSeconds;
    this.lastFlush = Date.now();
    if (secs < MIN_SAVE) return;
    this.rec.activeSeconds = secs;
    this.rec.endedAt = nowIso();
    this.rec = await put('sessions', this.rec, { quiet: true });
    this.saved = true;
  }

  async end() {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVis);
    window.removeEventListener('pagehide', this.onHide);
    if (this.pageSince !== null || this.pageBanked) await this.closePage(false);
    await this.flush();
    await this.saveChapterTotals();
    if (this.saved) bus.emit('change', { table: 'sessions', id: this.rec.id });
    if (this.saved) bus.emit('session-ended', this.rec);
  }

  // Minutes and pages by chapter are remembered on this device so the chapter end card can add up several sittings.
  async saveChapterTotals() {
    const key = 'chapterTime:' + this.book.id;
    const all = await getMeta(key, {});
    for (const [i, v] of Object.entries(this.chapters)) {
      const cur = all[i] || { seconds: 0, pages: 0 };
      all[i] = { seconds: cur.seconds + v.seconds, pages: cur.pages + v.pages };
    }
    this.chapters = {};
    await setMeta(key, all);
  }
}

export async function chapterTotals(bookId, chapterIndexes, tracker) {
  const all = await getMeta('chapterTime:' + bookId, {});
  let seconds = 0, pages = 0;
  for (const i of chapterIndexes) {
    const stored = all[i] || { seconds: 0, pages: 0 };
    const live = tracker ? tracker.chapterStats(i) : { seconds: 0, pages: 0 };
    seconds += stored.seconds + live.seconds;
    pages += stored.pages + live.pages;
  }
  return { seconds, pages };
}
