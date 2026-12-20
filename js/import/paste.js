// Paste to read. Pasted Markdown or plain text becomes a book.
import { outline, parseMarkdown } from './markdown.js';

// Quick figures for the sheet while the reader is still typing or pasting.
export function pasteStats(text) {
  const o = outline(text);
  return { title: o.title, words: o.words, chapters: Math.max(1, o.chapters.length), isMarkdown: o.isMarkdown, hasHeadings: o.headingCount > 0 };
}

export async function parsePaste(text) {
  const draft = await parseMarkdown(text, { format: 'paste' });
  draft.file = { blob: new Blob([text], { type: 'text/markdown' }), name: 'pasted.md', type: 'text/markdown' };
  return draft;
}
