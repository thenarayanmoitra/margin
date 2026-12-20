// Fixed page view. Used when a PDF is scanned or its text cannot be read, so the pages are shown as they are.
// One page fills the screen. Pinch to zoom, drag to move around, double tap to zoom in and out.
import { getSettings, getProgress, saveProgress, getBookFile } from '../db.js';
import { html, icon } from '../ui.js';
import { clamp, debounce } from '../util.js';
import { getPdfjs } from '../lib.js';
import { currentTheme } from '../features/autonight.js';
import { ReadingTracker } from '../features/sessions.js';

export async function renderFixed(root, book) {
  const settings = getSettings();
  const total = book.pageCount || 1;
  root.innerHTML = html`
    <div class="rd" data-theme="${currentTheme(settings)}" data-mode="fixed">
      <header class="rd-head">
        <a class="rd-back" href="#/library">${icon('left', 20, 2)}<span>Library</span></a>
        <div class="rd-title"><p class="rd-book">${book.title}</p><p class="rd-chap">Pages shown as they are</p></div>
        <div class="rd-tools"><span style="width:44px"></span></div>
      </header>
      <div class="rd-line" aria-hidden="true"><div data-line></div></div>
      <div class="pdf-stage" data-stage tabindex="0" role="group" aria-label="Book page. The right side turns to the next page and the left side to the page before.">
        <div class="pdf-wrap" data-wrap><canvas data-canvas role="img" aria-label="Page"></canvas></div>
        <p class="pdf-note" data-note hidden></p>
      </div>
      <footer class="rd-foot pdf-foot">
        <div class="rd-scrub" data-scrub role="slider" tabindex="0" aria-label="Place in the book" aria-valuemin="1" aria-valuemax="${total}" aria-valuenow="1"><div class="rd-scrub-fill"></div><span class="rd-knob"></span></div>
        <div class="rd-foot-row"><span class="rd-foot-side" data-page></span><span class="rd-foot-side rd-foot-right">Pinch to zoom</span></div>
        <button type="button" class="sr-only" data-prev>Previous page</button>
        <button type="button" class="sr-only" data-next>Next page</button>
      </footer>
    </div>`;
  const q = (s) => root.querySelector(s);
  const rd = q('.rd'), stage = q('[data-stage]'), wrap = q('[data-wrap]'), canvas = q('[data-canvas]'), note = q('[data-note]'), scrub = q('[data-scrub]');
  const offs = [];
  const listen = (t, type, fn, opts) => { t.addEventListener(type, fn, opts); offs.push(() => t.removeEventListener(type, fn, opts)); };
  const tracker = new ReadingTracker(book);
  let pdf = null, pageNo = 1, task = null, dead = false, chrome = true;
  let scale = 1, tx = 0, ty = 0;

  const saved = await getProgress(book.id);
  if (saved && !saved.deletedAt) pageNo = clamp((saved.charOffset || 0) + 1, 1, total);

  const setTransform = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    tx = clamp(tx, w - w * scale, 0); ty = clamp(ty, h - h * scale, 0);
    wrap.style.transform = `translate3d(${tx}px,${ty}px,0) scale(${scale})`;
  };
  const save = () => saveProgress(book.id, { chapterIndex: 0, charOffset: pageNo - 1, percent: Math.round(pageNo / total * 100) }).catch((err) => console.error(err));
  const paintNumbers = () => {
    if (!rd.isConnected) return;   // the reader left this book while the file was still opening
    const p = (pageNo / total * 100).toFixed(2) + '%';
    q('[data-line]').style.width = p;
    scrub.style.setProperty('--p', p);
    scrub.setAttribute('aria-valuenow', String(pageNo));
    scrub.setAttribute('aria-valuetext', `Page ${pageNo} of ${total}`);
    q('[data-page]').textContent = `Page ${pageNo} of ${total}`;
    canvas.setAttribute('aria-label', `Page ${pageNo} of ${total}`);
  };

  async function show(n, forward = true) {
    if (dead || !rd.isConnected) return;
    pageNo = clamp(n, 1, total);
    scale = 1; tx = 0; ty = 0; setTransform();
    paintNumbers();
    if (!pdf) return;
    try {
      if (task) { task.cancel(); task = null; }
      const page = await pdf.getPage(pageNo);
      if (dead) return;
      const base = page.getViewport({ scale: 1 });
      const fit = Math.min((stage.clientWidth - 24) / base.width, (stage.clientHeight - 24) / base.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2) * 1.5;
      const max = Math.sqrt(9000000 / (base.width * base.height));
      const vp = page.getViewport({ scale: Math.min(fit * dpr, max) });
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      canvas.style.width = Math.floor(base.width * fit) + 'px'; canvas.style.height = Math.floor(base.height * fit) + 'px';
      task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, canvas });
      await task.promise;
      task = null;
    } catch (err) {
      if (err && err.name === 'RenderingCancelledException') return;
      console.error(err);
    }
    await tracker.pageShown({ words: 0, chapterIndex: 0, forward });
    save();
  }
  const next = () => { if (pageNo < total) show(pageNo + 1, true); };
  const prev = () => { if (pageNo > 1) show(pageNo - 1, false); };
  const setChrome = (on) => { chrome = on; rd.classList.toggle('chrome-off', !on); };

  // one finger turns pages or moves a zoomed page, two fingers zoom
  const pts = new Map();
  let g = null, lastTap = 0;
  const zoomAt = (x, y, s) => {
    const r = stage.getBoundingClientRect();
    const px = (x - r.left - tx) / scale, py = (y - r.top - ty) / scale;
    scale = clamp(s, 1, 4);
    tx = x - r.left - px * scale; ty = y - r.top - py * scale;
    setTransform();
  };
  listen(stage, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    if (pts.size === 1) g = { x: e.clientX, y: e.clientY, tx, ty, moved: false, pinch: false };
    else if (pts.size === 2 && g) {
      const [a, b] = [...pts.values()];
      g.pinch = true; g.dist = Math.hypot(a.x - b.x, a.y - b.y) || 1; g.scale = scale;
    }
  });
  listen(stage, 'pointermove', (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, g.scale * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist));
      return;
    }
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (Math.hypot(dx, dy) > 10) g.moved = true;
    if (scale > 1 && !g.pinch) { tx = g.tx + dx; ty = g.ty + dy; setTransform(); }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size || !g) return;
    const done = g; g = null;
    if (done.pinch || e.type === 'pointercancel') return;
    const dx = e.clientX - done.x, dy = e.clientY - done.y;
    if (done.moved) {
      if (scale === 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) { if (dx < 0) next(); else prev(); }
      return;
    }
    const now = performance.now();
    if (now - lastTap < 320) { lastTap = 0; clearTimeout(tapTimer); zoomAt(e.clientX, e.clientY, scale > 1 ? 1 : 2.2); return; }
    lastTap = now;
    const x = e.clientX, w = stage.clientWidth;
    tapTimer = setTimeout(() => {
      if (scale > 1) return;
      if (x < w / 3) prev(); else if (x > w * 2 / 3) next(); else setChrome(!chrome);
    }, 330);
  };
  let tapTimer = null;
  listen(stage, 'pointerup', up);
  listen(stage, 'pointercancel', up);
  listen(stage, 'contextmenu', (e) => e.preventDefault());
  listen(document, 'keydown', (e) => {
    if (e.defaultPrevented || document.querySelector('#layer .layer')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); prev(); }
  });
  listen(q('[data-prev]'), 'click', prev);
  listen(q('[data-next]'), 'click', next);
  let drag = null;
  const pageAt = (x) => { const r = scrub.getBoundingClientRect(); return clamp(Math.round(clamp((x - r.left) / r.width, 0, 1) * total), 1, total); };
  listen(scrub, 'pointerdown', (e) => { drag = e.pointerId; try { scrub.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } pageNo = pageAt(e.clientX); paintNumbers(); e.preventDefault(); });
  listen(scrub, 'pointermove', (e) => { if (drag !== e.pointerId) return; pageNo = pageAt(e.clientX); paintNumbers(); });
  listen(scrub, 'pointerup', (e) => { if (drag !== e.pointerId) return; drag = null; show(pageNo); });
  listen(scrub, 'pointercancel', () => { drag = null; });
  listen(window, 'resize', debounce(() => show(pageNo), 200));
  listen(document, 'visibilitychange', () => { if (document.hidden) save(); });

  paintNumbers();
  try {
    const file = await getBookFile(book.id);
    if (!file || !file.blob) throw new Error('no-file');
    const pdfjs = await getPdfjs();
    pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.blob.arrayBuffer()) }).promise;
    await show(pageNo);
  } catch (err) {
    if (err.message !== 'no-file') console.error(err);
    canvas.hidden = true;
    note.hidden = false;
    note.textContent = err.message === 'no-file'
      ? 'The file for this book is not on this device. Add the PDF again here, or turn on Keep PDF originals in settings on the device that has it and let both sync.'
      : 'This PDF could not be opened. Your library is safe. Try adding the file again.';
  }

  return async () => {
    dead = true;
    clearTimeout(tapTimer);
    for (const off of offs) off();
    if (task) { try { task.cancel(); } catch (err) { /* fine */ } }
    await save();
    await tracker.end();
    if (pdf) { try { await pdf.destroy(); } catch (err) { /* fine */ } }
  };
}
