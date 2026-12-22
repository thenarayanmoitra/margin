// Year in reading. Every figure is worked out from what is stored on the device.
import { list, db } from '../db.js';
import { dayKey, monthName } from '../util.js';
import { STREAK_SECONDS } from './stats.js';
import { lookupsFor } from './dictionary.js';
import { fontsFor, roundRect, wrapLines, fitText } from './canvas.js';

export const hoursLabel = (seconds) => (seconds >= 3600 ? `${Math.round(seconds / 3600)} h` : `${Math.round(seconds / 60)} min`);

export async function yearData(year) {
  const [sessions, books, highlights, words, lookups] = await Promise.all([list('sessions'), list('books'), list('highlights'), list('words'), lookupsFor(year)]);
  const inYear = (iso) => !!iso && new Date(iso).getFullYear() === year;
  const mine = sessions.filter((s) => inYear(s.startedAt));
  const months = new Array(12).fill(0);
  const days = new Map();
  const perBook = new Map();
  let seconds = 0;
  for (const s of mine) {
    const d = new Date(s.startedAt);
    const secs = s.activeSeconds || 0;
    months[d.getMonth()] += secs;
    seconds += secs;
    const k = dayKey(d);
    days.set(k, (days.get(k) || 0) + secs);
    perBook.set(s.bookId, (perBook.get(s.bookId) || 0) + secs);
  }
  // longest run of days with 10 minutes or more, inside this year
  let best = 0, run = 0, prev = null;
  for (const k of [...days.keys()].sort()) {
    if (days.get(k) < STREAK_SECONDS) continue;
    const d = new Date(k + 'T00:00:00');
    run = prev && Math.round((d - prev) / 86400000) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const byId = new Map(books.map((b) => [b.id, b]));
  const finished = books.filter((b) => inYear(b.finishedAt));
  const top = Math.max(...months);
  const bestMonth = top > 0 ? months.indexOf(top) : -1;

  const revisited = highlights.filter((h) => h.kind !== 'bookmark' && h.text && byId.has(h.bookId) && (h.openCount || 0) > 0)
    .sort((a, b) => (b.openCount || 0) - (a.openCount || 0) || (a.createdAt || '').localeCompare(b.createdAt || ''))[0] || null;

  // the word looked up most this year, then the saved word looked up most
  let word = null;
  const ranked = Object.entries(lookups || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (ranked.length && ranked[0][1] > 0) {
    const [w, count] = ranked[0];
    const savedWord = words.find((x) => x.word === w);
    let meaning = savedWord ? savedWord.meaning : '';
    if (!meaning) { const c = await db.dictionaryCache.where('word').equals(w).first(); meaning = c && c.payload && c.payload.meaning ? c.payload.meaning : ''; }
    word = { word: w, count, meaning };
  } else {
    const w = words.filter((x) => inYear(x.createdAt)).sort((a, b) => (b.lookupCount || 0) - (a.lookupCount || 0) || (a.createdAt || '').localeCompare(b.createdAt || ''))[0];
    if (w) word = { word: w.word, count: w.lookupCount || 1, meaning: w.meaning || '' };
  }

  const read = [...perBook.entries()].filter(([id]) => byId.has(id)).map(([id, secs]) => ({ book: byId.get(id), seconds: secs, finished: inYear(byId.get(id).finishedAt) })).sort((a, b) => b.seconds - a.seconds);
  for (const b of finished) if (!read.some((r) => r.book.id === b.id)) read.push({ book: b, seconds: 0, finished: true });
  const years = [...new Set(sessions.map((s) => new Date(s.startedAt).getFullYear()).filter((y) => y > 2000))].sort();
  return {
    year, seconds, finished: finished.length, bestStreak: best, wordsSaved: words.filter((w) => inYear(w.createdAt)).length,
    months, bestMonth, bestMonthName: bestMonth >= 0 ? monthName(bestMonth) : '',
    highlight: revisited ? { text: revisited.text, book: byId.get(revisited.bookId).title, count: revisited.openCount, id: revisited.id } : null,
    word, read, years, empty: !mine.length && !finished.length
  };
}

export const wordLine = (w) => `${w.meaning ? w.meaning.replace(/\s+/g, ' ').replace(/[.;,\s]+$/, '') + '. ' : ''}You looked it up ${w.count === 1 ? 'once' : w.count + ' times'}.`;
export const tagline = (d) => (d.empty ? 'Your reading will be counted here.' : 'The year you read on purpose.');

// ---- the share picture, 1080 x 1920 ----
const BOOK = '"Literata", Georgia, serif';
const UI = '"Inter Tight", system-ui, sans-serif';
export async function drawYear(canvas, d) {
  await fontsFor([`500 300px ${BOOK}`, `italic 400 44px ${BOOK}`, `700 60px ${UI}`, `600 26px ${UI}`, `400 24px ${UI}`]);
  const W = 1080, H = 1920, M = 76;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#1A1814'; ctx.fillRect(0, 0, W, H);
  const spaced = (text, x, y, font, color, spacing) => { ctx.font = font; ctx.fillStyle = color; if ('letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px'; ctx.fillText(text, x, y); if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'; };

  spaced('YOUR YEAR IN READING', M, 150, `600 26px ${UI}`, '#E9B872', 3.6);
  spaced(String(d.year), M - 8, 420, `500 300px ${BOOK}`, '#F3EEE3', -9);
  spaced(tagline(d), M, 500, `italic 400 44px ${BOOK}`, '#D8CFBE', 0);

  // four tiles, two by two
  const tiles = [
    { big: String(d.finished), small: d.finished === 1 ? 'book finished' : 'books finished' },
    { big: hoursLabel(d.seconds), small: 'spent reading' },
    { big: String(d.bestStreak), small: 'day best streak', ember: true },
    { big: String(d.wordsSaved), small: d.wordsSaved === 1 ? 'word saved' : 'words saved' }
  ];
  const gap = 20, tw = (W - M * 2 - gap) / 2, th = 150;
  tiles.forEach((t, i) => {
    const x = M + (i % 2) * (tw + gap), y = 570 + Math.floor(i / 2) * (th + gap);
    ctx.fillStyle = t.ember ? '#C2461C' : '#24211C'; roundRect(ctx, x, y, tw, th, 30); ctx.fill();
    spaced(t.big, x + 32, y + 78, `700 60px ${UI}`, '#F3EEE3', 0);
    spaced(t.small, x + 32, y + 120, `400 26px ${UI}`, t.ember ? '#FFF7EE' : '#B7AE9E', 0);
  });

  // hours each month
  let y = 570 + th * 2 + gap + 24;
  const ch = 290;
  ctx.fillStyle = '#24211C'; roundRect(ctx, M, y, W - M * 2, ch, 36); ctx.fill();
  spaced('Hours read each month', M + 36, y + 58, `600 28px ${UI}`, '#F3EEE3', 0);
  if (d.bestMonthName) { ctx.font = `400 24px ${UI}`; const t = 'Best month, ' + d.bestMonthName; spaced(t, W - M - 36 - ctx.measureText(t).width, y + 58, `400 24px ${UI}`, '#B7AE9E', 0); }
  const top = Math.max(...d.months, 1), bw = (W - M * 2 - 72 - 11 * 16) / 12, base = y + ch - 56, maxH = 140;
  'JFMAMJJASOND'.split('').forEach((l, i) => {
    const x = M + 36 + i * (bw + 16), h = d.months[i] > 0 ? Math.max(8, Math.round(d.months[i] / top * maxH)) : 4;
    ctx.fillStyle = i === d.bestMonth ? '#E07A47' : '#4A443A'; roundRect(ctx, x, base - h, bw, h, 9); ctx.fill();
    ctx.font = `400 20px ${UI}`; ctx.fillStyle = '#A79F90'; ctx.fillText(l, x + bw / 2 - ctx.measureText(l).width / 2, base + 34);
  });
  y += ch + 24;

  // most revisited highlight
  const hh = 300;
  ctx.fillStyle = '#F3EEE3'; roundRect(ctx, M, y, W - M * 2, hh, 36); ctx.fill();
  spaced('YOUR MOST REVISITED HIGHLIGHT', M + 40, y + 58, `600 22px ${UI}`, '#6B6457', 2.2);
  if (d.highlight) {
    const fit = fitText(ctx, d.highlight.text.replace(/\s+/g, ' ').trim(), { font: (px) => `italic 400 ${px}px ${BOOK}`, size: 46, minSize: 18, lineHeight: 1.25, maxWidth: W - M * 2 - 80, maxHeight: hh - 58 - 96 });
    ctx.fillStyle = '#1A1814';
    let ty = y + 58 + 22 + fit.px;
    for (const line of fit.lines) { ctx.fillText(line, M + 40, ty); ty += fit.px * 1.25; }
    spaced(`${d.highlight.book} · opened ${d.highlight.count === 1 ? 'once' : d.highlight.count + ' times'}`, M + 40, y + hh - 36, `400 24px ${UI}`, '#6B6457', 0);
  } else {
    spaced('Open a highlight again and it will show here.', M + 40, y + 150, `italic 400 36px ${BOOK}`, '#1A1814', 0);
  }
  y += hh + 24;

  // word of the year
  const wh = 240;
  ctx.fillStyle = '#2F4A38'; roundRect(ctx, M, y, W - M * 2, wh, 36); ctx.fill();
  spaced('WORD OF THE YEAR', M + 40, y + 58, `600 22px ${UI}`, '#E9B872', 2.2);
  if (d.word) {
    spaced(d.word.word, M + 40, y + 130, `500 58px ${BOOK}`, '#F3EEE3', 0);
    ctx.font = `400 26px ${UI}`; ctx.fillStyle = '#D7DED6';
    const all = wrapLines(ctx, wordLine(d.word), W - M * 2 - 80);
    const lines = all.slice(0, 2);
    if (all.length > 2) lines[1] = lines[1].replace(/[\s.,;]+\S*$/, '') + '…';
    lines.forEach((line, i) => ctx.fillText(line, M + 40, y + 178 + i * 34));
  } else {
    spaced('Look up a word while reading and it will show here.', M + 40, y + 130, `400 28px ${UI}`, '#D7DED6', 0);
  }
  ctx.font = `400 30px ${BOOK}`; ctx.fillStyle = 'rgba(243,238,227,0.7)';
  ctx.fillText('margin', W - M - ctx.measureText('margin').width, H - 70);
  return canvas;
}
