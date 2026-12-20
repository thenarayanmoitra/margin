// Cleans every piece of imported HTML and turns a parsed draft into a saved book.
import { getDOMPurify } from '../lib.js';
import { saveBook, uid } from '../db.js';
import { bus } from '../bus.js';
import { countWords } from '../util.js';
import { makeCover } from '../features/cover.js';

const ALLOWED_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup', 'blockquote', 'ul', 'ol', 'li', 'img', 'figure', 'figcaption', 'code', 'pre', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'cite', 'q', 'small', 'dl', 'dt', 'dd', 'div', 'span', 'section', 'article', 'a'];
const UNWRAP = 'div, span, section, article, a, font, center';
const BLOCKS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'PRE', 'TABLE', 'FIGURE', 'HR', 'DL', 'IMG']);

// Strips scripts, styles and anything odd. Keeps headings, paragraphs, emphasis, lists, quotes and images.
export async function cleanHtml(dirty) {
  const DOMPurify = await getDOMPurify();
  const safe = DOMPurify.sanitize(String(dirty || ''), {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ['src', 'alt', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^data:image\/(?:png|jpe?g|gif|webp);base64,/i
  });
  const doc = new DOMParser().parseFromString('<body>' + safe + '</body>', 'text/html');
  const body = doc.body;
  // Images must live inside the book. Anything that points at the web is dropped.
  body.querySelectorAll('img').forEach((img) => { if (!/^data:image\//i.test(img.getAttribute('src') || '')) img.remove(); });
  let guard = 0;
  while (guard++ < 12) {
    const wraps = body.querySelectorAll(UNWRAP);
    if (!wraps.length) break;
    wraps.forEach((el) => {
      const isBlock = el.tagName === 'DIV' || el.tagName === 'SECTION' || el.tagName === 'ARTICLE';
      const hasBlockChild = [...el.children].some((c) => BLOCKS.has(c.tagName) || c.matches(UNWRAP));
      if (isBlock && !hasBlockChild && el.textContent.trim()) {
        const p = doc.createElement('p');
        while (el.firstChild) p.appendChild(el.firstChild);
        el.replaceWith(p);
      } else {
        el.replaceWith(...el.childNodes);
      }
    });
  }
  // Loose text at the top level becomes a paragraph.
  let run = null;
  for (const node of [...body.childNodes]) {
    const loose = node.nodeType === 3 ? node.textContent.trim() !== '' : (node.nodeType === 1 && !BLOCKS.has(node.tagName) && node.tagName !== 'BR');
    if (loose) {
      if (!run) { run = doc.createElement('p'); body.insertBefore(run, node); }
      run.appendChild(node);
    } else {
      run = null;
      if (node.nodeType === 3 || (node.nodeType === 1 && node.tagName === 'BR')) node.remove();
    }
  }
  body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote').forEach((el) => {
    if (!el.textContent.trim() && !el.querySelector('img')) el.remove();
  });
  body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li').forEach((el) => {
    if (el.firstChild && el.firstChild.nodeType === 3) el.firstChild.textContent = el.firstChild.textContent.replace(/^\s+/, '');
    if (el.lastChild && el.lastChild.nodeType === 3) el.lastChild.textContent = el.lastChild.textContent.replace(/\s+$/, '');
  });
  return body.innerHTML.trim();
}

// The exact text the reader lays out. Character offsets everywhere are positions in this string.
export function chapterText(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  return t.content.textContent || '';
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const paragraphsToHtml = (paras) => paras.map((p) => `<p>${escapeHtml(p)}</p>`).join('');

// Very long chapters are cut into parts so each one lays out quickly. Parts read as one chapter.
const PART_WORDS = 5000;
function splitLong(chapters) {
  const out = [];
  for (const ch of chapters) {
    const words = countWords(chapterText(ch.html));
    if (words <= PART_WORDS * 1.4) { out.push(ch); continue; }
    const t = document.createElement('template');
    t.innerHTML = ch.html;
    let buf = '', count = 0, first = true;
    const flush = () => {
      if (!buf) return;
      out.push({ title: ch.title, html: buf, part: !first });
      first = false; buf = ''; count = 0;
    };
    for (const node of [...t.content.childNodes]) {
      const html = node.nodeType === 1 ? node.outerHTML : escapeHtml(node.textContent);
      buf += html;
      count += countWords(node.textContent);
      if (count >= PART_WORDS) flush();
    }
    flush();
  }
  return out;
}

// draft is { title, author, format, chapters: [{ title, html }], file, fixed, pageCount }.
export async function addBook(draft, { title, shelf }) {
  const chapters = draft.fixed ? draft.chapters : splitLong(draft.chapters.filter((c) => c.html && (chapterText(c.html).trim() || c.html.includes('<img'))));
  if (!chapters.length) throw new Error('empty');
  let totalWords = 0, totalChars = 0;
  const meta = chapters.map((c) => {
    const text = draft.fixed ? '' : chapterText(c.html);
    const wordCount = countWords(text);
    totalWords += wordCount; totalChars += text.length;
    return { title: c.title || 'Untitled', wordCount, charCount: text.length, part: !!c.part };
  });
  const finalTitle = (title || draft.title || 'Untitled').trim().slice(0, 200);
  const book = {
    id: uid(),
    title: finalTitle,
    author: (draft.author || '').trim().slice(0, 120),
    format: draft.format,
    shelf: shelf || 'My documents',
    cover: makeCover(finalTitle, draft.author, draft.format),
    chapters: meta,
    totalWords, totalChars,
    sourceFileName: draft.file ? draft.file.name : null,
    finishedAt: null,
    fixed: !!draft.fixed,
    pageCount: draft.pageCount || null
  };
  const saved = await saveBook({ book, chapters: chapters.map((c) => c.html || ''), file: draft.file });
  bus.emit('book-added', saved.id);
  return saved;
}
