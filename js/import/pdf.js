// PDF import with PDF.js. Text is pulled out and rebuilt into paragraphs so it reflows like a book.
// A scanned PDF has no text to pull out, so it falls back to a fixed page view.
import { getPdfjs } from '../lib.js';
import { median } from '../util.js';
import { paragraphsToHtml } from './clean.js';

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Groups the text items of one page into lines, top to bottom.
function pageLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5];
    const size = Math.abs(it.transform[3]) || it.height || 10;
    let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, size * 0.45));
    if (!row) { row = { y, parts: [], size }; rows.push(row); }
    row.parts.push({ x, w: it.width || 0, str: it.str });
    row.size = Math.max(row.size, size);
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let text = '', end = null;
    for (const p of r.parts) {
      if (end !== null && p.x - end > r.size * 0.2 && !text.endsWith(' ') && !p.str.startsWith(' ')) text += ' ';
      text += p.str;
      end = p.x + p.w;
    }
    return { y: r.y, x: r.parts[0].x, right: end, size: r.size, text: text.replace(/\s+/g, ' ').trim() };
  }).filter((l) => l.text);
}

// Turns the lines of a run of pages into blocks. Each block is a heading or a paragraph.
function linesToBlocks(pages) {
  const all = pages.flat();
  if (!all.length) return [];
  const bodySize = median(all.map((l) => l.size));
  const left = median(all.map((l) => l.x));
  const right = Math.max(...all.map((l) => l.right || 0));
  const gaps = [];
  for (const lines of pages) for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
  const lineGap = median(gaps.filter((g) => g > 0)) || bodySize * 1.2;
  const blocks = [];
  let cur = null;
  const push = () => { if (cur && cur.text.trim()) blocks.push(cur); cur = null; };
  for (const lines of pages) {
    lines.forEach((line, i) => {
      const edge = i === 0 || i === lines.length - 1;
      if (edge && /^(page\s+)?\d{1,4}(\s+of\s+\d+)?$/i.test(line.text)) return;
      const prev = i > 0 ? lines[i - 1] : null;
      const heading = line.size > bodySize * 1.22 && line.text.length < 140;
      if (heading) {
        push();
        const last = blocks[blocks.length - 1];
        // A heading that wraps over two lines is one heading.
        if (last && last.kind === 'h' && prev && last.lineY === prev.y && Math.abs(last.size - line.size) < 0.5) { last.text += ' ' + line.text; last.lineY = line.y; }
        else blocks.push({ kind: 'h', text: line.text, size: line.size, lineY: line.y });
        return;
      }
      const gap = prev ? prev.y - line.y : 0;
      const indented = line.x - left > bodySize * 0.9;
      const prevShort = prev && (prev.right || 0) < right - bodySize * 4;
      const prevEnds = cur && /[.!?:;"”’)\]]$/.test(cur.text);
      const newPara = !cur || gap > lineGap * 1.45 || (indented && (!prev || prev.x - left < bodySize * 0.9)) || (prevShort && prevEnds && i > 0);
      if (newPara) { push(); cur = { kind: 'p', text: line.text }; }
      else if (/[A-Za-z]-$/.test(cur.text) && /^[a-z]/.test(line.text)) cur.text = cur.text.slice(0, -1) + line.text;
      else cur.text += ' ' + line.text;
    });
    // A paragraph can run across a page break. It only ends there if it ends a sentence.
    if (cur && /[.!?"”’]$/.test(cur.text)) push();
  }
  push();
  return blocks;
}

const blocksToHtml = (blocks) => blocks.map((b) => b.kind === 'h' ? `<h3>${escapeHtml(b.text)}</h3>` : `<p>${escapeHtml(b.text)}</p>`).join('');

async function outlineStarts(pdf) {
  let outline;
  try { outline = await pdf.getOutline(); } catch (err) { outline = null; }
  if (!outline || !outline.length) return [];
  const starts = [];
  for (const item of outline) {
    try {
      let dest = item.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!dest || !dest[0]) continue;
      const page = typeof dest[0] === 'object' ? await pdf.getPageIndex(dest[0]) : Number(dest[0]);
      if (Number.isFinite(page)) starts.push({ page, title: String(item.title || '').trim() });
    } catch (err) { /* skip a broken entry */ }
  }
  starts.sort((a, b) => a.page - b.page);
  return starts.filter((s, i) => i === 0 || s.page !== starts[i - 1].page);
}

export async function parsePdf(file, onProgress) {
  const fileRef = { blob: file, name: file.name, type: 'application/pdf' };
  const baseTitle = file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
  let pdf;
  try {
    const pdfjs = await getPdfjs();
    pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  } catch (err) {
    if (err && err.name === 'PasswordException') throw new Error('pdf-password');
    throw new Error('pdf-unreadable');
  }
  const fixed = (why) => ({
    title, author, format: 'pdf', fixed: true, pageCount: pdf.numPages,
    chapters: [{ title: 'Pages', html: '' }], file: fileRef,
    notice: why
  });
  let title = baseTitle, author = '';
  try {
    const md = await pdf.getMetadata();
    if (md && md.info) {
      const t = md.info.Title ? String(md.info.Title).trim() : '';
      // Many PDFs carry a junk title such as a file name or a web address. Those are ignored.
      if (t.length > 2 && !/^(about:|https?:|file:|untitled|microsoft word|document\d*$)/i.test(t) && !/\.(pdf|docx?|indd|pages|tex)$/i.test(t)) title = t;
      if (md.info.Author) author = String(md.info.Author).trim();
    }
  } catch (err) { /* metadata is optional */ }

  const pages = [];
  let chars = 0;
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      const lines = pageLines(tc.items);
      chars += lines.reduce((sum, l) => sum + l.text.length, 0);
      pages.push(lines);
      page.cleanup();
      if (onProgress && n % 5 === 0) onProgress(n, pdf.numPages);
    }
  } catch (err) {
    return fixed('Margin could not pull the text out of this PDF, so it will show the pages as they are. Pinch to zoom.');
  }
  if (chars / pdf.numPages < 80) {
    return fixed('This PDF looks scanned, so there is no text to reflow. Margin will show the pages as they are. Pinch to zoom.');
  }

  const starts = await outlineStarts(pdf);
  const ranges = [];
  if (starts.length >= 2) {
    if (starts[0].page > 0) ranges.push({ from: 0, to: starts[0].page, title });
    starts.forEach((s, i) => ranges.push({ from: s.page, to: i + 1 < starts.length ? starts[i + 1].page : pdf.numPages, title: s.title || `Section ${i + 1}` }));
  } else {
    for (let from = 0; from < pdf.numPages; from += 10) {
      const to = Math.min(pdf.numPages, from + 10);
      ranges.push({ from, to, title: pdf.numPages <= 10 ? title : `Pages ${from + 1} to ${to}` });
    }
  }
  const chapters = [];
  for (const r of ranges) {
    const blocks = linesToBlocks(pages.slice(r.from, r.to));
    if (blocks.length) chapters.push({ title: r.title, html: blocksToHtml(blocks) });
  }
  if (!chapters.length) return fixed('This PDF has no text to reflow, so Margin will show the pages as they are. Pinch to zoom.');
  return { title, author, format: 'pdf', chapters, file: fileRef, pageCount: pdf.numPages };
}

export { paragraphsToHtml };
