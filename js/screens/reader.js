// The reading page. Pagination, page turns, the Aa panel, the footer scrubber, progress and pace.
// Words, highlights, margin notes, sessions and Listen plug into the Reader object from their own files.
import { get, getSettings, saveSettings, getProgress, saveProgress, getChapterHtml, patch, nowIso } from '../db.js';
import { html, icon, openLayer } from '../ui.js';
import { bus } from '../bus.js';
import { clamp, debounce, countWords } from '../util.js';
import { Paginator } from '../reader/paginate.js';
import { Turner, TURNS } from '../reader/turn.js';
import { currentTheme, applyLook, AwakeScreen } from '../features/light.js';
import { ReadingTracker } from '../features/sessions.js';
import * as pace from '../features/pace.js';
import { attachExtras } from '../reader/extras.js';

export const THEMES = [{ id: 'paper', label: 'Paper', color: '#FBF8F1' }, { id: 'sepia', label: 'Sepia', color: '#F2E5CC' }, { id: 'night', label: 'Night', color: '#141310' }];
export const FONTS = [
  { id: 'literata', label: 'Literata', stack: 'var(--font-book)', family: 'Literata' },
  { id: 'newsreader', label: 'Newsreader', stack: 'var(--font-news)', family: 'Newsreader' },
  { id: 'atkinson', label: 'Atkinson', stack: 'var(--font-atkinson)', family: 'Atkinson Hyperlegible' }
];
const SPACINGS = [{ label: 'Compact', v: 1.45 }, { label: 'Comfort', v: 1.65 }, { label: 'Airy', v: 1.9 }];
const EDGES = [{ label: 'Natural', v: false }, { label: 'Even', v: true }];
const EDGE = 96;            // a tap this close to the top or bottom always shows or hides the controls
const MIN_SIZE = 16, MAX_SIZE = 28;

export async function render(root, { parts, query }) {
  const book = await get('books', parts[0]);
  if (!book || book.deletedAt) {
    root.innerHTML = '<div class="rd-missing"><section class="empty"><p class="empty-title">This book is not in your library</p><p class="empty-text">It may have been removed. Books you remove stay in settings under Recently deleted for 30 days.</p><a class="btn btn-ink" href="#/library">Back to library</a></section></div>';
    return null;
  }
  if (book.fixed) {
    const { renderFixed } = await import('../reader/pdfview.js');
    return renderFixed(root, book, query);
  }
  const reader = new Reader(root, book, query);
  window.marginReader = reader;
  await reader.start();
  // if the iPad closes Margin in the middle of a book, it opens there again
  try { localStorage.setItem('margin-last', book.id); } catch (err) { /* fine */ }
  return async () => { if (window.marginReader === reader) window.marginReader = null; try { localStorage.removeItem('margin-last'); } catch (err) { /* fine */ } await reader.destroy(); };
}

export class Reader {
  constructor(root, book, query = {}) {
    this.root = root;
    this.book = book;
    this.query = query;
    this.settings = getSettings();
    this.ci = 0;
    this.anchor = 0;
    this.busy = false;
    this.mode = 'read';
    this.chrome = true;
    this.swallowUntil = 0;
    this.handlers = {};
    this.hooks = {};
    this.offs = [];
    this.measureToken = 0;
    this.destroyed = false;
  }

  on(name, fn) { (this.handlers[name] || (this.handlers[name] = [])).push(fn); }
  async emit(name, detail) { for (const fn of this.handlers[name] || []) { try { await fn(detail); } catch (err) { console.error(err); } } }
  listen(target, type, fn, opts) { target.addEventListener(type, fn, opts); this.offs.push(() => target.removeEventListener(type, fn, opts)); }

  async start() {
    const { book } = this;
    this.root.innerHTML = html`
      <div class="rd" data-theme="paper" data-mode="read">
        <header class="rd-head">
          <a class="rd-back" href="#/library" data-back>${icon('left', 20, 2)}<span data-back-label>Library</span></a>
          <div class="rd-title"><p class="rd-book" data-title>${book.title}</p><p class="rd-chap" data-chapter></p></div>
          <div class="rd-tools">
            <div class="rd-tools-read">
              <a class="rd-tool" href="#/search?book=${book.id}" aria-label="Search in this book">${icon('search', 21)}</a>
              <button type="button" class="rd-tool" data-session aria-label="Start a reading session">${icon('hourglass', 21)}</button>
              <button type="button" class="rd-tool" data-margin-on aria-label="Open margin notes">${icon('pencil', 20)}</button>
              <button type="button" class="rd-aa" data-aa aria-label="Text and theme settings" aria-expanded="false">Aa</button>
              <button type="button" class="rd-tool rd-bm" data-bookmark aria-label="Bookmark this page" aria-pressed="false">${icon('bookmark', 20)}</button>
            </div>
            <div class="rd-tools-margin" data-margin-tools hidden></div>
          </div>
        </header>
        <div class="rd-line" aria-hidden="true"><div data-line></div></div>
        <div class="rd-stage" data-stage tabindex="0" role="group" aria-label="Book text. The right side turns to the next page and the left side to the page before.">
          <div class="rd-paper" aria-hidden="true"></div>
          <article class="rd-view" data-view></article>
          <div class="rd-quiet" data-quiet aria-hidden="true"></div>
          <div class="rd-top" data-top></div>
        </div>
        <div class="rd-edges" data-edges aria-hidden="true"></div>
        <footer class="rd-foot">
          <div class="rd-scrub" data-scrub role="slider" tabindex="0" aria-label="Place in the book" aria-valuemin="1" aria-valuemax="1" aria-valuenow="1">
            <div class="rd-scrub-fill"></div><div data-ticks></div><span class="rd-knob"></span>
          </div>
          <div class="rd-foot-row">
            <span class="rd-foot-side" data-page></span>
            <button type="button" class="rd-listen" data-listen>${icon('play', 16)}Listen from here</button>
            <span class="rd-foot-side rd-foot-right" data-left></span>
          </div>
          <div class="rd-foot-margin" data-foot-margin hidden></div>
          <button type="button" class="sr-only" data-prev>Previous page</button>
          <button type="button" class="sr-only" data-next>Next page</button>
        </footer>
        <div class="sr-only" aria-live="polite" data-say></div>
      </div>`;
    const q = (s) => this.root.querySelector(s);
    this.els = {
      rd: q('.rd'), head: q('.rd-head'), stage: q('[data-stage]'), view: q('[data-view]'), top: q('[data-top]'), foot: q('.rd-foot'),
      chapter: q('[data-chapter]'), line: q('[data-line]'), scrub: q('[data-scrub]'), ticks: q('[data-ticks]'),
      page: q('[data-page]'), left: q('[data-left]'), aa: q('[data-aa]'), bookmark: q('[data-bookmark]'), say: q('[data-say]'),
      footRow: q('.rd-foot-row'), footMargin: q('[data-foot-margin]'), marginTools: q('[data-margin-tools]'), readTools: q('.rd-tools-read'),
      back: q('[data-back]'), quiet: q('[data-quiet]'), edges: q('[data-edges]'), backLabel: q('[data-back-label]'), title: q('[data-title]')
    };
    this.themeMeta = document.querySelector('meta[name="theme-color"]');
    this.awake = new AwakeScreen();
    this.layoutInfo = await pace.getLayout(book.id);
    this.wpm = await pace.getWpm();
    this.applyStyle();
    await this.fontsReady();
    this.pg = new Paginator(this.els.view);
    this.turner = new Turner(this);
    this.tracker = new ReadingTracker(book);
    await attachExtras(this);
    this.wire();

    let ci = 0, offset = 0, resumed = false;
    if (this.query.c !== undefined) { ci = Number(this.query.c) || 0; offset = Number(this.query.o) || 0; }
    else {
      const p = await getProgress(book.id);
      if (p && !p.deletedAt) { ci = p.chapterIndex || 0; offset = p.charOffset || 0; resumed = ci > 0 || offset > 0; }
    }
    ci = clamp(ci, 0, book.chapters.length - 1);
    await this.openChapter(ci, offset);
    this.els.rd.classList.add('ready');
    this.awake.poke();
    this.saveNow();
    this.measureRest();
    await this.emit('ready');
    if (this.welcome) this.welcome(resumed);
    if (this.query.f && Number(this.query.f) > 0) this.flash(this.anchor, this.anchor + Number(this.query.f));
  }

  // ---- look ----

  get theme() { return currentTheme(this.settings); }
  get fontPx() { return clamp(this.settings.size || 21, MIN_SIZE, MAX_SIZE) - (this.mode === 'margin' ? 2 : 0); }

  applyStyle() {
    const s = this.settings, rd = this.els.rd;
    const font = FONTS.find((f) => f.id === s.font) || FONTS[0];
    rd.dataset.theme = this.theme;
    rd.dataset.mode = this.mode;
    rd.classList.toggle('even', !!s.justify);
    rd.style.setProperty('--rd-font', font.stack);
    rd.style.setProperty('--rd-size', this.fontPx + 'px');
    rd.style.setProperty('--rd-lh', String(s.lineSpacing || 1.65));
    const t = THEMES.find((x) => x.id === this.theme);
    applyLook(s);
    if (this.themeMeta && t) this.themeMeta.content = t.color;
  }

  async fontsReady() {
    const font = FONTS.find((f) => f.id === this.settings.font) || FONTS[0];
    const px = this.fontPx;
    try {
      await Promise.race([
        Promise.all([document.fonts.load(`${px}px "${font.family}"`), document.fonts.load(`italic ${px}px "${font.family}"`), document.fonts.load(`600 ${px}px "${font.family}"`)]),
        new Promise((r) => setTimeout(r, 2500))
      ]);
    } catch (err) { /* the fallback font is fine */ }
    this.fitCapital(font);
  }
  // Measures the font, so the big first letter of a chapter stands exactly on its line.
  fitCapital(font) {
    const c = document.createElement('canvas').getContext('2d');
    c.font = `500 200px "${font.family}"`;
    const m = c.measureText('H'), st = this.els.rd.style;
    if (!(m.actualBoundingBoxAscent > 80) || !m.fontBoundingBoxAscent) return;
    st.setProperty('--cap', (m.actualBoundingBoxAscent / 200).toFixed(4));
    st.setProperty('--mid', ((m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 400).toFixed(4));
  }

  get spread() { return this.mode === 'read' && this.els.stage.clientWidth >= 1000; }
  layoutOpts() { return { spread: this.spread, gap: 64 }; }
  layoutKey() {
    const s = this.settings, v = this.els.view;
    return ['v2', v.clientWidth, v.clientHeight, s.font, this.fontPx, s.lineSpacing, this.spread ? 2 : 1, s.justify ? 'even' : 'natural'].join('|');
  }

  setChapterTitle(flow, i, chapterHtml) {
    const ch = this.book.chapters[i];
    const own = /^\s*<h[1-6][\s>]/i.test(chapterHtml || '');
    const show = !own && !ch.part && ch.title && (this.book.chapters.length > 1 || ch.title !== this.book.title);
    if (show) flow.dataset.title = ch.title; else delete flow.dataset.title;
    // the opening of a chapter gets room above and a large first letter
    flow.classList.toggle('opens', !ch.part);
    if (ch.part) return;
    const first = [...flow.children].slice(0, 6).find((el) => el.tagName === 'P' && el.textContent.trim() && !el.querySelector('img'));
    if (first && first.textContent.trim().length > 130 && /^\s*\p{Lu}/u.test(first.textContent)) first.classList.add('rd-first');
  }

  // ---- chapters and pages ----

  async openChapter(i, offset = 0, { enter, jump, count = true } = {}) {
    this.busy = true;
    try {
      const chapterHtml = await getChapterHtml(this.book.id, i);
      this.ci = i;
      this.missing = chapterHtml === null;
      await this.pg.setHtml(this.missing ? '<p>The text of this book is not on this device yet. Turn on Sync in settings while you are online and it will arrive.</p>' : chapterHtml);
      this.setChapterTitle(this.pg.flow, i, chapterHtml);
      await this.emit('chapter');
      this.pg.screen = 0;
      this.pg.layout(this.layoutOpts());
      if (offset === 'end') { this.pg.show(this.pg.screens - 1); this.anchor = this.pg.startOffset; }
      else { this.anchor = clamp(offset, 0, this.pg.length); this.pg.show(this.pg.screenForOffset(this.anchor)); }
      this.noteLayout();
      await this.emit('layout');
      if (enter) {
        const sl = this.pg.slider;
        sl.classList.remove('rd-enter-next', 'rd-enter-prev');
        void sl.offsetWidth;
        sl.classList.add(enter > 0 ? 'rd-enter-next' : 'rd-enter-prev');
      }
      await this.paint({ forward: enter !== -1, count: count && (jump ? 'jump' : 'turn') });
    } finally { this.busy = false; }
  }

  // Remembers the page count of this chapter for the layout in use.
  noteLayout() {
    const key = this.layoutKey();
    if (this.layoutInfo.key !== key) this.layoutInfo = { key, cpp: this.layoutInfo.cpp, exact: {} };
    if (this.missing) return;
    this.layoutInfo.exact[this.ci] = this.pg.screens;
    if (this.pg.screens >= 3) this.layoutInfo.cpp = Math.round(this.pg.length / (this.pg.screens - 0.4));
    this.saveLayoutSoon();
  }
  saveLayoutSoon = debounce(() => pace.saveLayout(this.book.id, this.layoutInfo), 800);

  // Counts the pages of the other chapters in quiet moments, so page numbers are exact.
  async measureRest() {
    const token = ++this.measureToken;
    const key = this.layoutInfo.key;
    const todo = this.book.chapters.map((c, i) => i).filter((i) => !this.layoutInfo.exact[i]);
    if (!todo.length) return;
    const box = document.createElement('div');
    box.className = 'rd-view rd-measure';
    box.setAttribute('aria-hidden', 'true');
    this.els.stage.appendChild(box);
    const probe = new Paginator(box);
    const idle = () => new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 60)));
    try {
      let n = 0;
      for (const i of todo) {
        await idle();
        if (this.destroyed || token !== this.measureToken || key !== this.layoutInfo.key) return;
        if (document.hidden) { await new Promise((r) => setTimeout(r, 1000)); }
        const chapterHtml = await getChapterHtml(this.book.id, i);
        if (chapterHtml === null) continue;
        await probe.setHtml(chapterHtml);
        this.setChapterTitle(probe.flow, i, chapterHtml);
        if (this.destroyed || token !== this.measureToken || key !== this.layoutInfo.key) return;
        this.layoutInfo.exact[i] = probe.count(this.layoutOpts());
        if (++n % 4 === 0) this.paintNumbers();
      }
      this.paintNumbers();
      this.saveLayoutSoon();
    } finally { probe.destroy(); box.remove(); }
  }

  async relayout() {
    if (!this.pg || this.busy) return;
    this.turner.abort();
    this.pg.layout(this.layoutOpts());
    this.pg.show(this.pg.screenForOffset(this.anchor));
    const before = this.layoutInfo.key;
    this.noteLayout();
    await this.emit('layout');
    await this.paint({ count: false });
    if (before !== this.layoutInfo.key) this.measureRest();
  }

  // auto is a turn made by Listen. keep leaves the controls where they are.
  async next({ auto = false, keep = false } = {}) {
    if (this.busy || !this.turner.clear()) return null;
    if (!auto && !keep) this.tuck();
    if (!this.pg.atLastScreen) return this.step(1);
    if (this.ci + 1 < this.book.chapters.length) return this.cross(1);
    if (this.hooks.bookEnd) await this.hooks.bookEnd();
    return null;
  }
  async prev({ keep = false } = {}) {
    if (this.busy || !this.turner.clear()) return null;
    if (!keep) this.tuck();
    if (this.pg.screen > 0) return this.step(-1);
    if (this.ci > 0) return this.cross(-1);
    return null;
  }
  // One page inside the chapter. The place changes at once and the paper follows.
  async step(dir) {
    const t = this.turner;
    if (t.style === 'curl' && t.within(dir)) { const sheet = t.now; t.settle(true); return sheet.commit(); }
    this.pg.show(this.pg.screen + dir, { animate: t.style === 'slide' });
    return this.turned(dir > 0);
  }
  // Straight into the chapter after or before this one. Nothing stands in between.
  async cross(dir) {
    const t = this.turner, from = this.ci;
    if (t.style === 'curl') {
      if (!await t.across(dir) || !t.now) return null;
      const sheet = t.now;
      t.settle(true);
      return sheet.commit();
    }
    await this.openChapter(from + dir, dir > 0 ? 0 : 'end', { enter: t.style === 'slide' ? dir : 0, count: false });
    await this.countTurn(dir > 0);
    return this.emit('crossed', { from, to: this.ci, dir });
  }
  // Used by Listen. Waits for a page in the air to land first.
  async nextChapter() {
    for (let n = 0; n < 40 && (this.busy || !this.turner.clear()); n++) await new Promise((ok) => setTimeout(ok, 50));
    this.turner.abort();
    return this.cross(1);
  }
  async finishBook() {
    if (!this.book.finishedAt) this.book = await patch('books', this.book.id, { finishedAt: nowIso() }) || this.book;
  }
  async turned(forward) {
    this.anchor = this.pg.startOffset;
    await this.paint({ forward, count: false });
    await this.countTurn(forward);
  }
  async countTurn(forward) {
    this.awake.poke();
    await this.track({ forward, countLast: true });
    this.emit('turned', { forward });
  }
  async track({ forward, countLast }) {
    if (this.tracker) await this.tracker.pageShown({ words: this.missing ? 0 : this.pageWords(), chapterIndex: this.ci, forward, countLast });
  }

  // Opens any place in the book. flash is a number of characters to light up for a moment.
  async goTo(chapterIndex, offset = 0, { flash = 0 } = {}) {
    const i = clamp(chapterIndex, 0, this.book.chapters.length - 1);
    this.turner.abort();
    if (i !== this.ci) await this.openChapter(i, offset, { jump: true });
    else {
      this.anchor = clamp(offset, 0, this.pg.length);
      this.pg.show(this.pg.screenForOffset(this.anchor));
      await this.paint({ count: 'jump' });
    }
    if (flash) this.flash(offset, offset + flash);
  }

  async goToPage(n) {
    const { book, layoutInfo } = this;
    this.turner.abort();
    let left = clamp(Math.round(n), 1, pace.totalPages(book, layoutInfo)) - 1;
    for (let i = 0; i < book.chapters.length; i++) {
      const pages = pace.chapterPages(book, layoutInfo, i);
      if (left < pages) {
        if (i !== this.ci) await this.openChapter(i, 0, { jump: true });
        this.pg.show(Math.min(left, this.pg.screens - 1));
        this.anchor = this.pg.startOffset;
        await this.paint({ count: 'jump' });
        return;
      }
      left -= pages;
    }
  }

  get page() { return pace.pagesBefore(this.book, this.layoutInfo, this.ci) + this.pg.screen + 1; }
  get pages() { return Math.max(this.page, pace.totalPages(this.book, this.layoutInfo)); }
  pageWords() { return countWords(this.pg.text.slice(this.pg.startOffset, this.pg.endOffset)); }

  // count is "turn" for a page turn, "jump" for a move to another place and false when the same text was only laid out again.
  async paint({ forward = true, count = 'turn' } = {}) {
    const { book, els } = this;
    const ch = book.chapters[this.ci];
    const sub = ch.title && ch.title !== book.title ? ch.title : (book.author || '');
    if (this.mode === 'read') els.chapter.textContent = sub;
    this.paintNumbers();
    this.clearUnder('flash');
    await this.emit('page');
    if (count) await this.track({ forward, countLast: count === 'turn' });
    this.saveSoon();
  }

  minutesLeft(offset) {
    const words = pace.wordsLeftInChapter(this.book, this.ci, offset);
    return words < this.wpm / 2 ? 0 : pace.minutesFor(words, this.wpm);
  }
  // The small line at the foot of the page while the controls are away. Chapter, page and time left.
  quietText(screen = this.pg.screen) {
    const ch = this.book.chapters[this.ci];
    const min = this.minutesLeft(this.pg.starts[screen * this.pg.cols] || 0);
    const page = pace.pagesBefore(this.book, this.layoutInfo, this.ci) + screen + 1;
    return [ch.title || this.book.title, String(page), min ? `${min} min left in chapter` : 'Chapter nearly done'];
  }

  paintNumbers() {
    if (this.destroyed || !this.pg) return;
    const { book, els, layoutInfo } = this;
    const page = this.page, total = this.pages;
    const p = clamp(page / total, 0, 1);
    els.line.style.width = (p * 100).toFixed(2) + '%';
    els.scrub.style.setProperty('--p', (p * 100).toFixed(2) + '%');
    els.scrub.setAttribute('aria-valuemax', String(total));
    els.scrub.setAttribute('aria-valuenow', String(page));
    els.scrub.setAttribute('aria-valuetext', `Page ${page} of ${total}`);
    els.page.textContent = `Page ${page} of ${total}`;
    const min = this.minutesLeft(this.pg.startOffset);
    els.left.textContent = min ? `${min} min left at your pace` : 'Under 1 min left at your pace';
    this.turner.fillLine(els.quiet, this.quietText());
    els.edges.style.setProperty('--read', p.toFixed(4));
    const starts = [];
    book.chapters.forEach((c, i) => { if (i > 0 && !c.part) starts.push(pace.pagesBefore(book, layoutInfo, i) / total); });
    const step = Math.ceil(starts.length / 40) || 1;
    const sig = starts.filter((x, i) => i % step === 0).map((x) => (x * 100).toFixed(1)).join(',');
    if (sig !== this.tickSig) {
      this.tickSig = sig;
      els.ticks.innerHTML = sig ? sig.split(',').map((x) => `<span class="rd-tick" style="left:${x}%"></span>`).join('') : '';
    }
    if (this.hooks.numbers) this.hooks.numbers(page, total);
  }

  // ---- saving ----

  position() { return { chapterIndex: this.ci, charOffset: this.anchor }; }
  saveNow() {
    if (this.missing || !this.pg) return Promise.resolve();
    this.saveSoon.cancel();
    return saveProgress(this.book.id, { chapterIndex: this.ci, charOffset: this.anchor, percent: pace.bookPercent(this.book, this.ci, this.anchor) })
      .catch((err) => console.error(err));
  }
  saveSoon = debounce(() => this.saveNow(), 250);

  // ---- rectangles drawn behind the text ----

  drawUnder(name, start, end, cls) {
    this.clearUnder(name);
    const host = this.pg.under;
    for (const r of this.pg.localRects(start, end)) {
      const d = document.createElement('div');
      d.className = 'rd-rect ' + cls;
      d.dataset.name = name;
      d.style.cssText = `left:${r.left.toFixed(1)}px;top:${r.top.toFixed(1)}px;width:${r.width.toFixed(1)}px;height:${r.height.toFixed(1)}px`;
      host.appendChild(d);
    }
  }
  clearUnder(name) {
    if (!this.pg) return;
    for (const d of [...this.pg.under.children]) if (d.dataset.name === name) d.remove();
  }
  flash(start, end) {
    this.drawUnder('flash', start, end, 'rd-flash');
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.clearUnder('flash'), 2600);
  }

  say(text) { this.els.say.textContent = text; }

  // ---- chrome ----

  setChrome(on) {
    this.chrome = on;
    this.els.rd.classList.toggle('chrome-off', !on);
    for (const el of [this.els.head, this.els.foot]) { if (on) el.removeAttribute('inert'); else el.setAttribute('inert', ''); }
  }
  toggleChrome() { this.setChrome(!this.chrome); }
  // Reading on puts the controls away by itself.
  tuck() {
    if (!this.chrome || this.mode !== 'read' || this.aa || this.els.rd.classList.contains('listening')) return;
    this.setChrome(false);
    this.emit('hid');
  }

  // ---- the Aa panel ----

  openAa() {
    if (this.aa) { this.aa.close(); return; }
    const s = this.settings;
    const content = html`
      <p class="aa-label">Theme</p>
      <div class="aa-grid aa-grid-10">
        ${THEMES.map((t) => html`<button type="button" class="aa-theme" data-theme="${t.id}" data-pick-theme="${t.id}"><span class="aa-theme-aa">Aa</span><span class="aa-theme-name">${t.label}</span></button>`)}
      </div>
      <p class="aa-label aa-gap">Text size</p>
      <div class="aa-size">
        <button type="button" class="aa-a aa-a-small" data-size="-1" aria-label="Smaller text">A</button>
        <div class="aa-bar" aria-hidden="true"><div data-size-bar></div></div>
        <span class="aa-size-val" data-size-val></span>
        <button type="button" class="aa-a aa-a-big" data-size="1" aria-label="Bigger text">A</button>
      </div>
      <p class="aa-label aa-gap">Font</p>
      <div class="aa-grid">
        ${FONTS.map((f) => html`<button type="button" class="aa-opt" data-pick-font="${f.id}" style="font-family:${f.stack}">${f.label}</button>`)}
      </div>
      <p class="aa-label aa-gap">Line spacing</p>
      <div class="aa-grid">
        ${SPACINGS.map((sp) => html`<button type="button" class="aa-opt aa-opt-ui" data-pick-lh="${sp.v}">${sp.label}</button>`)}
      </div>
      <p class="aa-label aa-gap">Line ends</p>
      <div class="aa-grid aa-grid-two">
        ${EDGES.map((x) => html`<button type="button" class="aa-opt aa-opt-ui" data-pick-edge="${x.v}">${x.label}</button>`)}
      </div>
      <p class="aa-label aa-gap">Page turn</p>
      <div class="aa-grid">
        ${TURNS.map((t) => html`<button type="button" class="aa-opt aa-opt-ui" data-pick-turn="${t.id}">${t.label}</button>`)}
      </div>`;
    this.aa = openLayer({
      kind: 'popover', label: 'Text and theme', content, className: 'aa-panel', scrim: false, host: this.els.rd,
      onClose: () => { this.aa = null; this.els.aa.setAttribute('aria-expanded', 'false'); this.swallowUntil = performance.now() + 350; }
    });
    this.els.aa.setAttribute('aria-expanded', 'true');
    const el = this.aa.el;
    const sync = () => {
      const st = this.settings;
      el.querySelectorAll('[data-pick-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickTheme === this.theme)));
      el.querySelectorAll('[data-pick-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickFont === st.font)));
      el.querySelectorAll('[data-pick-lh]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.pickLh) === st.lineSpacing)));
      el.querySelectorAll('[data-pick-edge]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickEdge === String(!!st.justify))));
      el.querySelectorAll('[data-pick-turn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pickTurn === (st.pageTurn || 'curl'))));
      el.querySelector('[data-size-val]').textContent = st.size;
      el.querySelector('[data-size-bar]').style.width = Math.round((st.size - MIN_SIZE) / (MAX_SIZE - MIN_SIZE) * 100) + '%';
      el.querySelector('[data-size="-1"]').disabled = st.size <= MIN_SIZE;
      el.querySelector('[data-size="1"]').disabled = st.size >= MAX_SIZE;
    };
    sync();
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.pickTheme) await this.change({ theme: b.dataset.pickTheme }, false);
      else if (b.dataset.pickEdge) await this.change({ justify: b.dataset.pickEdge === 'true' }, true);
      else if (b.dataset.pickTurn) { await this.change({ pageTurn: b.dataset.pickTurn }, false); this.turner.prepare(); }
      else if (b.dataset.size) await this.change({ size: clamp((this.settings.size || 21) + Number(b.dataset.size), MIN_SIZE, MAX_SIZE) }, true);
      else if (b.dataset.pickFont) await this.change({ font: b.dataset.pickFont }, true);
      else if (b.dataset.pickLh) await this.change({ lineSpacing: Number(b.dataset.pickLh) }, true);
      sync();
    });
  }

  // Saves a look setting and applies it at once, keeping the reader's place.
  async change(changes, reflow) {
    this.settings = { ...this.settings, ...changes };
    this.applyStyle();
    if (reflow) { await this.fontsReady(); await this.relayout(); }
    await saveSettings(changes);
    this.settings = getSettings();
  }

  // ---- input ----

  wire() {
    const { els } = this;
    const st = els.stage;
    let g = null;
    const endGesture = () => { if (g) { clearTimeout(g.timer); g = null; } };

    this.listen(st, 'pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('[data-live]')) return;
      if (this.hooks.pointerDown && this.hooks.pointerDown(e)) { endGesture(); return; }
      if (g) { g.multi = true; return; }
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, path: [[e.timeStamp, e.clientX]], type: e.pointerType, moved: false, long: false, drag: false, multi: false };
      try { st.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      const mine = g;
      g.timer = setTimeout(() => {
        if (g !== mine || g.moved || g.multi) return;
        if (this.hooks.longPress && this.hooks.longPress(g.x, g.y)) g.long = true;
      }, 450);
    });
    this.listen(st, 'pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) > 10) {
        g.moved = true;
        if (!g.long) {
          clearTimeout(g.timer);
          if (g.type === 'mouse') { if (this.hooks.dragStart && this.hooks.dragStart(g.x, g.y)) g.drag = true; }
          else if (!g.multi && Math.abs(dx) > Math.abs(dy)) {
            g.sheet = this.turner.grab(dx < 0 ? 1 : -1, g.x, g.y - st.getBoundingClientRect().top);
            if (g.sheet) this.tuck();
          }
        }
      }
      if (g.sheet) {
        g.path.push([e.timeStamp, e.clientX]);
        while (g.path.length > 2 && e.timeStamp - g.path[0][0] > 90) g.path.shift();
        g.sheet.move(e.clientX);
        return;
      }
      if ((g.long || g.drag) && this.hooks.dragMove) this.hooks.dragMove(e.clientX, e.clientY);
    });
    this.listen(st, 'pointerup', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const done = g;
      endGesture();
      if (done.sheet) {
        const [t0, x0] = done.path[0];
        done.sheet.move(e.clientX);
        done.sheet.drop(e.timeStamp - t0 > 4 ? (e.clientX - x0) / (e.timeStamp - t0) : 0);
        return;
      }
      if (done.multi) return;
      if (done.long || done.drag) { if (this.hooks.dragEnd) this.hooks.dragEnd(e.clientX, e.clientY); return; }
      const dx = e.clientX - done.x, dy = e.clientY - done.y;
      if (done.moved) {
        if (done.type !== 'mouse' && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) { if (dx < 0) this.next(); else this.prev(); }
        return;
      }
      this.tap(e.clientX, e.clientY);
    });
    this.listen(st, 'pointercancel', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const done = g;
      endGesture();
      if (done.sheet) { done.sheet.drop(0); return; }
      if ((done.long || done.drag) && this.hooks.dragCancel) this.hooks.dragCancel();
    });
    this.listen(st, 'contextmenu', (e) => e.preventDefault());

    let wheel = 0, wheelAt = 0;
    this.listen(st, 'wheel', (e) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
      const now = performance.now();
      if (now - wheelAt < 500) return;
      wheel += e.deltaX;
      if (Math.abs(wheel) > 60) { wheelAt = now; if (wheel > 0) this.next(); else this.prev(); wheel = 0; }
    }, { passive: true });

    this.listen(document, 'keydown', (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector('#layer .layer') || this.els.rd.querySelector('.layer')) return;
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, select, [contenteditable]')) return;
      if (this.hooks.key && this.hooks.key(e)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && (t === document.body || t === st))) { e.preventDefault(); this.next(); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); this.prev(); }
    });

    this.listen(this.root.querySelector('[data-prev]'), 'click', () => this.prev({ keep: true }));
    this.listen(this.root.querySelector('[data-next]'), 'click', () => this.next({ keep: true }));
    this.listen(els.aa, 'click', () => { if (performance.now() < this.swallowUntil) return; this.openAa(); });

    // the scrubber
    const sc = els.scrub;
    let drag = null, bubble = null;
    const pageAt = (x) => { const r = sc.getBoundingClientRect(); return clamp(Math.round(clamp((x - r.left) / r.width, 0, 1) * this.pages), 1, this.pages); };
    const showBubble = (x, page) => {
      if (!bubble) { bubble = document.createElement('div'); bubble.className = 'rd-bubble'; sc.appendChild(bubble); }
      const r = sc.getBoundingClientRect();
      let i = 0, left = page - 1;
      for (; i < this.book.chapters.length - 1; i++) { const n = pace.chapterPages(this.book, this.layoutInfo, i); if (left < n) break; left -= n; }
      bubble.textContent = `Page ${page} · ${this.book.chapters[i].title}`;
      const half = bubble.offsetWidth / 2;
      bubble.style.left = clamp(x - r.left, half - 20, r.width - half + 20) + 'px';
      sc.style.setProperty('--p', (page / this.pages * 100).toFixed(2) + '%');
    };
    this.listen(sc, 'pointerdown', (e) => { drag = { id: e.pointerId, page: pageAt(e.clientX) }; try { sc.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } showBubble(e.clientX, drag.page); e.preventDefault(); });
    this.listen(sc, 'pointermove', (e) => { if (!drag || e.pointerId !== drag.id) return; drag.page = pageAt(e.clientX); showBubble(e.clientX, drag.page); });
    const drop = async (e, jump) => {
      if (!drag || e.pointerId !== drag.id) return;
      const page = drag.page; drag = null;
      if (bubble) { bubble.remove(); bubble = null; }
      if (jump && page !== this.page) await this.goToPage(page); else this.paintNumbers();
    };
    this.listen(sc, 'pointerup', (e) => drop(e, true));
    this.listen(sc, 'pointercancel', (e) => drop(e, false));
    this.listen(sc, 'keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); this.next({ keep: true }); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); this.prev({ keep: true }); }
      else if (e.key === 'Home') { e.preventDefault(); this.goToPage(1); }
      else if (e.key === 'End') { e.preventDefault(); this.goToPage(this.pages); }
    });

    this.listen(window, 'resize', debounce(() => this.relayout(), 160));
    this.listen(document, 'visibilitychange', () => { if (document.hidden) this.saveNow(); else this.awake.back(); });
    this.listen(window, 'pagehide', () => this.saveNow());
    const fontsDone = debounce(() => { if (!this.busy && this.layoutKey) this.relayout(); }, 300);
    if (document.fonts && document.fonts.addEventListener) this.listen(document.fonts, 'loadingdone', fontsDone);
    this.offs.push(bus.on('change', ({ table, fromSync }) => {
      if (table === 'settings' && fromSync) { this.settings = getSettings(); this.applyStyle(); this.relayout(); }
    }));
    // The text of a book that came from another device has just arrived.
    this.offs.push(bus.on('book-content', (id) => { if (id === this.book.id && this.missing && !this.busy) this.openChapter(this.ci, this.anchor || 0); }));
  }

  async tap(x, y) {
    if (performance.now() < this.swallowUntil) return;
    if (this.hooks.tapFirst && this.hooks.tapFirst(x, y)) return;
    this.awake.poke();
    const w = this.els.stage.clientWidth, h = this.els.stage.clientHeight;
    const { left, top } = this.els.stage.getBoundingClientRect();
    if (this.mode === 'read' && (y - top < EDGE || y - top > h - EDGE)) { this.toggleChrome(); return; }
    const zone = (x - left) < w / 3 ? -1 : (x - left) > w * 2 / 3 ? 1 : 0;
    if (zone === 1) { this.next(); return; }
    if (zone === -1) { this.prev(); return; }
    if (this.hooks.textTap && await this.hooks.textTap(x, y)) return;
    this.toggleChrome();
  }

  async destroy() {
    this.destroyed = true;
    this.measureToken++;
    this.awake.rest();
    if (this.turner) this.turner.destroy();
    clearTimeout(this.flashTimer);
    for (const off of this.offs) { try { off(); } catch (err) { /* keep going */ } }
    await this.emit('destroy');
    this.saveLayoutSoon.flush();
    await this.saveNow();
    if (this.tracker) await this.tracker.end();
    applyLook(this.settings, true);
    if (this.pg) this.pg.destroy();
    bus.emit('change', { table: 'progress', id: this.book.id });
  }
}
