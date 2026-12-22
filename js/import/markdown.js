// Markdown and plain text. The first # line is the title and every ## heading starts a chapter.
import { getMarked } from '../lib.js';
import { cleanHtml } from './clean.js';
import { countWords } from '../util.js';

const stripMarks = (s) => s.replace(/[*_`~]+/g, '').replace(/\s+#+\s*$/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();

// Splits raw text into a title and chapter sections without turning it into HTML yet. Fast enough to run on every keystroke.
export function outline(text, fallbackTitle = '') {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  let fence = false;
  const sections = [];
  let cur = { title: null, lines: [] };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence) {
      const h1 = line.match(/^#\s+(.+)$/);
      if (h1 && !title) { title = stripMarks(h1[1]); continue; }
      const h2 = line.match(/^##\s+(.+)$/);
      if (h2) { sections.push(cur); cur = { title: stripMarks(h2[1]), lines: [] }; continue; }
    }
    cur.lines.push(line);
  }
  sections.push(cur);
  const isMarkdown = !!title || sections.length > 1 || /^(#{1,6}\s|[-*+]\s|\d+\.\s|>\s)/m.test(text) || /(\*\*|__|`)/.test(text);
  if (!title) {
    const firstLine = lines.find((l) => l.trim());
    title = fallbackTitle || (firstLine ? stripMarks(firstLine).replace(/^#+\s*/, '').slice(0, 70) : '');
  }
  const chapters = sections
    .map((s) => ({ title: s.title, body: s.lines.join('\n').trim() }))
    .filter((s) => s.body || s.title)
    .map((s) => ({ title: s.title || title || 'Untitled', body: s.body }));
  const words = countWords(String(text || '').replace(/^#{1,6}\s+/gm, ''));
  return { title, chapters, words, isMarkdown, headingCount: sections.length - 1 };
}

export async function parseMarkdown(text, { fallbackTitle = '', format = 'md' } = {}) {
  const marked = await getMarked();
  const o = outline(text, fallbackTitle);
  const chapters = [];
  for (const c of o.chapters) {
    const html = await cleanHtml(marked.parse(c.body || '', { gfm: true, breaks: false, async: false }));
    chapters.push({ title: c.title, html });
  }
  return { title: o.title, author: '', format, chapters, words: o.words };
}

export async function parseMarkdownFile(file) {
  const text = await file.text();
  const draft = await parseMarkdown(text, { fallbackTitle: file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[_-]+/g, ' ').trim() });
  draft.file = { blob: file, name: file.name, type: file.type || 'text/markdown' };
  return draft;
}
