// EPUB import with epub.js. Each spine item becomes a chapter. Images are kept inside the book.
import { getEpub } from '../lib.js';
import { cleanHtml } from './clean.js';

const MAX_IMAGE = 1400;

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Shrinks large pictures so a book stays small in storage.
async function imageToDataUrl(blob, type) {
  try {
    if (blob.size < 150000 && /png|jpe?g|gif|webp/i.test(type)) return await blobToDataUrl(new Blob([blob], { type }));
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_IMAGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch (err) {
    return null;
  }
}

const mimeFor = (path) => {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[ext] || '';
};

function flattenToc(items, out = []) {
  for (const it of items || []) {
    out.push({ href: (it.href || '').split('#')[0], label: (it.label || '').trim() });
    if (it.subitems && it.subitems.length) flattenToc(it.subitems, out);
  }
  return out;
}

export async function parseEpub(file) {
  const ePub = await getEpub();
  const data = await file.arrayBuffer();
  const book = ePub(data);
  await book.ready;
  const meta = await book.loaded.metadata;
  const nav = await book.loaded.navigation;
  const toc = flattenToc(nav && nav.toc);
  const titleFor = (href) => {
    const clean = (href || '').split('#')[0];
    const hit = toc.find((t) => t.href && (clean.endsWith(t.href) || t.href.endsWith(clean)));
    return hit ? hit.label : '';
  };

  const chapters = [];
  const items = [];
  book.spine.each((section) => items.push(section));
  for (const section of items) {
    let doc;
    try {
      const markup = await section.render(book.load.bind(book));
      doc = new DOMParser().parseFromString(markup, 'application/xhtml+xml');
      if (doc.querySelector('parsererror')) doc = new DOMParser().parseFromString(markup, 'text/html');
    } catch (err) {
      continue;
    }
    const body = doc.querySelector('body');
    if (!body) continue;
    for (const img of [...body.querySelectorAll('img, image')]) {
      const src = img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttribute('href');
      let dataUrl = null;
      if (src && /^blob:/i.test(src)) {
        // epub.js has already swapped the picture for a blob address.
        try {
          const blob = await (await fetch(src)).blob();
          if (blob && blob.type !== 'image/svg+xml') dataUrl = await imageToDataUrl(blob, blob.type || mimeFor(src));
        } catch (err) { dataUrl = null; }
      } else if (src && !/^data:/i.test(src)) {
        try {
          const path = decodeURIComponent(new URL(src, 'http://epub' + (section.url || '/' + section.href)).pathname);
          const type = mimeFor(path);
          if (type && type !== 'image/svg+xml') {
            const blob = await book.archive.getBlob(path, type);
            if (blob) dataUrl = await imageToDataUrl(blob, type);
          }
        } catch (err) { dataUrl = null; }
      } else if (src) dataUrl = src;
      if (dataUrl && img.tagName.toLowerCase() === 'img') img.setAttribute('src', dataUrl);
      else if (dataUrl) {
        const el = doc.createElement('img');
        el.setAttribute('src', dataUrl);
        const svg = img.closest('svg') || img;
        svg.replaceWith(el);
      } else img.remove();
    }
    body.querySelectorAll('svg, script, style, link, nav').forEach((el) => el.remove());
    const firstHeading = body.querySelector('h1, h2, h3');
    const html = await cleanHtml(new XMLSerializer().serializeToString(body).replace(/^<body[^>]*>|<\/body>$/g, ''));
    const text = html.replace(/<[^>]+>/g, ' ').trim();
    if (!text && !html.includes('<img')) continue;
    const title = titleFor(section.href) || (firstHeading ? firstHeading.textContent.trim().slice(0, 120) : '');
    chapters.push({ title, html, short: text.length < 400 && !titleFor(section.href) });
  }
  try { book.destroy(); } catch (err) { /* nothing to clean */ }

  // Untitled front matter joins the next chapter instead of becoming a chapter of its own.
  const merged = [];
  let carry = '';
  for (const c of chapters) {
    if (c.short && !c.title) { carry += c.html; continue; }
    merged.push({ title: c.title, html: carry + c.html });
    carry = '';
  }
  if (carry) { if (merged.length) merged[merged.length - 1].html += carry; else merged.push({ title: '', html: carry }); }
  let n = 0;
  for (const c of merged) { n++; if (!c.title) c.title = `Section ${n}`; }

  return {
    title: (meta && meta.title ? String(meta.title) : file.name.replace(/\.epub$/i, '')).trim(),
    author: meta && meta.creator ? String(meta.creator).trim() : '',
    format: 'epub',
    chapters: merged,
    file: { blob: file, name: file.name, type: 'application/epub+zip' }
  };
}
