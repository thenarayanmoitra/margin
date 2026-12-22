// Quote cards. A highlight drawn as a picture, at full size on a canvas.
import { fontsFor, fitText } from './canvas.js';

export const STYLES = [
  { id: 'ink', label: 'Ink', bg: '#1A1814', ink: '#F3EEE3', mark: '#E07A47' },
  { id: 'paper', label: 'Paper', bg: '#FBF8F1', ink: '#1F1B16', mark: '#C2461C' },
  { id: 'ember', label: 'Ember', bg: '#C2461C', ink: '#FFF7EE', mark: '#FFD9BF' },
  { id: 'forest', label: 'Forest', bg: '#2F4A38', ink: '#F1EDE2', mark: '#E9B872' }
];
// w and h are the real picture. view, pad and quote are the on screen preview sizes from the design.
export const FORMATS = [
  { id: 'square', label: 'Square', sub: 'Instagram post', w: 1080, h: 1080, view: 500, pad: 44, quote: 50 },
  { id: 'story', label: 'Story', sub: 'Stories and reels', w: 1080, h: 1920, view: 320, pad: 34, quote: 40 },
  { id: 'wide', label: 'Wide', sub: 'LinkedIn and X', w: 1200, h: 630, view: 600, pad: 34, quote: 42 }
];
const BOOK = '"Literata", Georgia, serif';
const UI = '"Inter Tight", system-ui, sans-serif';

export const cleanQuote = (text) => String(text || '').replace(/\s+/g, ' ').trim().replace(/^[“"']+|[”"']+$/g, '');
export const sourceLine = (book) => [book && book.title, book && book.year].filter(Boolean).join(', ');

// Draws the card and returns the size the quote ended up at, in picture pixels.
export async function drawQuote(canvas, { text, author = '', source = '', style = 'ink', format = 'square' }) {
  const st = STYLES.find((s) => s.id === style) || STYLES[0];
  const fm = FORMATS.find((f) => f.id === format) || FORMATS[0];
  await fontsFor([`italic 500 50px ${BOOK}`, `400 50px ${BOOK}`, `600 15px ${UI}`, `400 13px ${UI}`]);
  const k = fm.w / fm.view;
  canvas.width = fm.w; canvas.height = fm.h;
  const ctx = canvas.getContext('2d');
  const pad = fm.pad * k, inner = fm.w - pad * 2;
  ctx.fillStyle = st.bg;
  ctx.fillRect(0, 0, fm.w, fm.h);
  ctx.textBaseline = 'alphabetic';

  // the opening mark
  const markSize = 72 * k, markBox = markSize * 0.6;
  ctx.fillStyle = st.mark;
  ctx.font = `400 ${markSize}px ${BOOK}`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.fillText('“', pad - markSize * 0.04, pad + markSize * 0.74);

  // who said it, where, and the wordmark
  const nameSize = 15 * k, subSize = 13 * k, wordSize = 14 * k;
  const hasName = !!author, hasSource = !!source;
  const capHeight = (hasName ? nameSize * 1.25 : 0) + (hasSource ? subSize * 1.25 + (hasName ? 2 * k : 0) : 0) || wordSize * 1.3;
  const capBottom = fm.h - pad;
  ctx.fillStyle = st.ink;
  ctx.font = `400 ${wordSize}px ${BOOK}`;
  ctx.globalAlpha = 0.7;
  const wordW = ctx.measureText('margin').width;
  ctx.fillText('margin', fm.w - pad - wordW, capBottom - wordSize * 0.28);
  ctx.globalAlpha = 1;
  const capWidth = inner - wordW - 12 * k;
  const clip = (s, font) => { ctx.font = font; let t = s; while (t.length > 4 && ctx.measureText(t).width > capWidth) t = t.slice(0, -2).trimEnd() + '…'; return t; };
  let y = capBottom;
  if (hasSource) {
    const t = clip(source, `400 ${subSize}px ${UI}`);
    ctx.globalAlpha = 0.75; ctx.fillText(t, pad, y - subSize * 0.28); ctx.globalAlpha = 1;
    y -= subSize * 1.25 + 2 * k;
  }
  if (hasName) { const t = clip(author, `600 ${nameSize}px ${UI}`); ctx.fillText(t, pad, y - nameSize * 0.28); }

  // the quote, centred in the room that is left, shrinking until all of it fits
  const top = pad + markBox + 14 * k, bottom = capBottom - capHeight - 18 * k;
  const fit = fitText(ctx, cleanQuote(text), { font: (px) => `italic 500 ${px}px ${BOOK}`, size: fm.quote * k, minSize: 8, lineHeight: 1.15, maxWidth: inner, maxHeight: bottom - top, spacing: -0.01 });
  ctx.fillStyle = st.ink;
  let ty = top + Math.max(0, (bottom - top - fit.height) / 2) + fit.px * 0.92;
  for (const line of fit.lines) { ctx.fillText(line, pad, ty); ty += fit.px * 1.15; }
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  return { px: fit.px, lines: fit.lines.length, fits: fit.height <= bottom - top + 1 };
}
