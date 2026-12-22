// Your reading pace, and the page numbers shown around the app.
// Position is always stored as chapter plus character offset. Pages are worked out for display only.
import { getMeta, setMeta } from '../db.js';
import { median, clamp } from '../util.js';

export const START_WPM = 230;
const MIN_PAGES = 20;
const KEEP = 200;
const DEFAULT_CPP = 1500;

export async function getWpm() {
  const list = await getMeta('pace', []);
  return list.length >= MIN_PAGES ? clamp(Math.round(median(list)), 60, 900) : START_WPM;
}

// A page counts only if it stayed in view for 3 seconds to 5 minutes while the app was in front.
export async function addPaceSample(words, seconds) {
  if (seconds < 3 || seconds > 300 || words < 8) return false;
  const wpm = words / (seconds / 60);
  const list = await getMeta('pace', []);
  list.push(Math.round(wpm));
  await setMeta('pace', list.slice(-KEEP));
  return true;
}

export const minutesFor = (words, wpm) => Math.max(1, Math.round(words / Math.max(1, wpm)));

// ---- pages ----
// layout is { key, cpp, exact }. cpp is characters per page measured in the reader, exact holds measured page counts by chapter.
export async function getLayout(bookId) {
  const own = await getMeta('layout:' + bookId, null);
  if (own) return own;
  return { key: '', cpp: await getMeta('cpp', DEFAULT_CPP), exact: {} };
}
export async function saveLayout(bookId, layout) {
  await setMeta('layout:' + bookId, layout);
  if (layout.cpp) await setMeta('cpp', layout.cpp);
}

export function chapterPages(book, layout, i) {
  if (book.fixed) return book.pageCount || 1;
  if (layout.exact && layout.exact[i]) return layout.exact[i];
  return Math.max(1, Math.ceil((book.chapters[i].charCount || 0) / (layout.cpp || DEFAULT_CPP)));
}
export function pagesBefore(book, layout, i) {
  let n = 0;
  for (let k = 0; k < i; k++) n += chapterPages(book, layout, k);
  return n;
}
export function totalPages(book, layout) {
  if (book.fixed) return book.pageCount || 1;
  return pagesBefore(book, layout, book.chapters.length);
}
export function pageOf(book, layout, chapterIndex, charOffset) {
  if (book.fixed) return clamp((charOffset || 0) + 1, 1, book.pageCount || 1);
  const i = clamp(chapterIndex || 0, 0, book.chapters.length - 1);
  const pages = chapterPages(book, layout, i);
  const chars = book.chapters[i].charCount || 1;
  return pagesBefore(book, layout, i) + Math.min(pages - 1, Math.floor(((charOffset || 0) / chars) * pages)) + 1;
}

// ---- chapters ----
// Long chapters are stored in parts. These helpers treat the parts as one chapter.
export function chapterNumber(book, i) {
  let n = 0;
  for (let k = 0; k <= i; k++) if (!book.chapters[k].part) n++;
  return Math.max(1, n);
}
export const chapterCount = (book) => book.chapters.filter((c) => !c.part).length;
export function chapterLabel(book, i) {
  const title = book.chapters[i] ? book.chapters[i].title : '';
  if (chapterCount(book) <= 1) return title;
  if (/^(chapter|book|part|section|pages)\b/i.test(title) || /^\d+[.)\s]/.test(title) || /^[IVXLC]+[.)\s]/.test(title)) return title;
  return `Chapter ${chapterNumber(book, i)}, ${title}`;
}
export function chapterRange(book, i) {
  let start = i;
  while (start > 0 && book.chapters[start].part) start--;
  let end = start;
  while (end + 1 < book.chapters.length && book.chapters[end + 1].part) end++;
  return { start, end };
}
export function wordsLeftInChapter(book, chapterIndex, charOffset) {
  const { end } = chapterRange(book, chapterIndex);
  const c = book.chapters[chapterIndex];
  let words = c.wordCount * (1 - clamp((charOffset || 0) / (c.charCount || 1), 0, 1));
  for (let k = chapterIndex + 1; k <= end; k++) words += book.chapters[k].wordCount;
  return words;
}
export function bookPercent(book, chapterIndex, charOffset) {
  if (book.fixed) return Math.round(((charOffset || 0) + 1) / (book.pageCount || 1) * 100);
  const total = book.totalChars || book.chapters.reduce((s, c) => s + c.charCount, 0) || 1;
  let done = 0;
  for (let k = 0; k < chapterIndex; k++) done += book.chapters[k].charCount;
  return clamp(Math.round((done + (charOffset || 0)) / total * 100), 0, 100);
}

// The book the library offers to continue: the one read most recently that is not finished.
// progress is a Map of book id to its progress row. The widget feed uses the same pick.
export function sortByRecent(books, progress) {
  return books.sort((a, b) => ((progress.get(b.id) || {}).lastReadAt || b.createdAt).localeCompare((progress.get(a.id) || {}).lastReadAt || a.createdAt));
}
export function pickCurrent(sortedBooks, progress) {
  const read = sortedBooks.filter((b) => progress.has(b.id));
  return read.find((b) => !b.finishedAt) || read[0] || sortedBooks[0] || null;
}
