// Typographic covers. Made from the title and author, never from an image.
import { hashString } from '../util.js';
import { html } from '../ui.js';

export const PALETTE = [
  { bg: '#23344F', ink: '#EEE7DA', shade: 'rgba(0,0,0,0.2)', rule: '#E9B872' },
  { bg: '#C2461C', ink: '#FBF3E6', shade: 'rgba(0,0,0,0.2)', rule: '#FFD9BF' },
  { bg: '#E8DDC6', ink: '#1A1814', shade: 'rgba(0,0,0,0.08)', rule: '#C2461C' },
  { bg: '#3B2A22', ink: '#EEDFC8', shade: 'rgba(0,0,0,0.25)', rule: '#E9B872' },
  { bg: '#121417', ink: '#E9E2D2', shade: 'rgba(255,255,255,0.06)', rule: '#E07A47' },
  { bg: '#2F4A38', ink: '#F3EEE3', shade: 'rgba(0,0,0,0.18)', rule: '#E9B872' }
];

export function makeCover(title, author, format) {
  const h = hashString(String(title || '').toLowerCase().trim());
  const own = format === 'paste' || format === 'md';
  return {
    style: !own && h % 2 === 0 ? 'italic' : 'plain',
    colors: PALETTE[h % PALETTE.length],
    label: own ? 'Made with Claude' : (author || (format === 'pdf' ? 'PDF' : 'Book'))
  };
}

// size is "", "big", "preview" or "mini".
export function coverHtml(book, size = '') {
  const c = book.cover || makeCover(book.title, book.author, book.format);
  const col = c.colors || PALETTE[0];
  const len = (book.title || '').length;
  const style = `--cv-bg:${col.bg};--cv-ink:${col.ink};--cv-shade:${col.shade};--cv-rule:${col.rule}`;
  if (size === 'mini') return html`<span class="cover cover-mini" style="${style}" aria-hidden="true"></span>`;
  return html`<span class="cover ${size ? 'cover-' + size : ''}" data-style="${c.style}" data-len="${len > 34 ? 'long' : len < 12 ? 'short' : 'mid'}" style="${style}" aria-hidden="true">
    <span class="cover-label">${c.label}</span><span class="cover-title">${book.title}</span>${size ? html`<span class="cover-rule"></span>` : ''}</span>`;
}

export const formatLabel = (f) => ({ md: 'MD', paste: 'MD', epub: 'EPUB', pdf: 'PDF' }[f] || 'BOOK');
