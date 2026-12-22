// Real pagination with CSS columns in a fixed viewport.
// A chapter is laid out as a row of columns. One column is one page. Turning a page slides the row.
// Position is a character offset into the chapter text, so it survives any change of font or size.
import { clamp, reduceMotion } from '../util.js';

const WORD = /[\p{L}\p{N}]/u;
const INNER = /['’\-]/;
// A full stop after these does not end a sentence.
const SHORT = /(?:^|[\s("“‘'])(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr|Rev|Gen|Col|Capt|Lt|Sgt|Hon|No|Vol|Ch|pp?|vs|etc|e\.g|i\.e|cf|Fig|[A-Z])\.$/;
const BLOCK = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'TD', 'TH', 'FIGCAPTION', 'DT', 'DD', 'DIV']);

function blockOf(node, stop) {
  let el = node.parentNode;
  while (el && el !== stop && !BLOCK.has(el.tagName)) el = el.parentNode;
  return el || stop;
}

// Joins the pieces of one line into a single rectangle.
function mergeLines(rects) {
  const out = [];
  for (const r of rects) {
    const p = out[out.length - 1];
    if (p && Math.abs(p.top - r.top) < 4 && Math.abs(p.height - r.height) < 6 && r.left <= p.left + p.width + 8 && r.left >= p.left - 2) {
      const right = Math.max(p.left + p.width, r.left + r.width);
      p.width = right - p.left;
    } else out.push({ ...r });
  }
  return out;
}

export class Paginator {
  constructor(viewport) {
    this.viewport = viewport;
    this.slider = document.createElement('div');
    this.slider.className = 'rd-slider';
    this.under = document.createElement('div');
    this.under.className = 'rd-under';
    this.under.setAttribute('aria-hidden', 'true');
    this.flow = document.createElement('div');
    this.flow.className = 'rd-flow';
    this.slider.append(this.under, this.flow);
    viewport.appendChild(this.slider);
    this.cols = 1; this.colW = 0; this.gap = 0; this.pitch = 1;
    this.colCount = 1; this.screens = 1; this.starts = [0]; this.screen = 0;
    this.nodes = []; this.startOf = new Map(); this.breaks = [0]; this.text = ''; this.length = 0;
  }

  async setHtml(html) {
    this.flow.innerHTML = html;
    const imgs = [...this.flow.querySelectorAll('img')];
    if (imgs.length) await Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => {}) : null)));
    this.indexText();
  }

  // Lists every text node with its starting offset. Call again after wrapping or unwrapping marks.
  indexText() {
    const walker = document.createTreeWalker(this.flow, NodeFilter.SHOW_TEXT);
    const nodes = [], startOf = new Map(), breaks = [];
    const parts = [];
    let pos = 0, lastBlock = null, n;
    while ((n = walker.nextNode())) {
      const block = blockOf(n, this.flow);
      if (block !== lastBlock) { breaks.push(pos); lastBlock = block; }
      nodes.push({ node: n, start: pos });
      startOf.set(n, pos);
      parts.push(n.data);
      pos += n.data.length;
    }
    this.nodes = nodes; this.startOf = startOf; this.breaks = breaks.length ? breaks : [0];
    this.text = parts.join(''); this.length = pos;
  }

  setBox({ spread = false, gap = 64 } = {}) {
    const w = this.viewport.clientWidth, h = this.viewport.clientHeight;
    this.cols = spread ? 2 : 1;
    this.gap = gap;
    this.colW = Math.max(120, Math.floor((w - gap * (this.cols - 1)) / this.cols));
    this.pitch = this.colW + gap;
    this.height = h;
    const f = this.flow.style;
    f.height = h + 'px';
    f.width = (this.colW * this.cols + gap * (this.cols - 1)) + 'px';
    f.columnWidth = this.colW + 'px';
    f.columnGap = gap + 'px';
    this.flow.style.setProperty('--col-h', h + 'px');
    this.slider.style.transition = 'none';
  }

  layout(opts) {
    this.setBox(opts);
    this.measure();
  }

  // A quick page count without working out where each page starts. Used to number pages across the book.
  count(opts) {
    this.setBox(opts);
    const colCount = Math.max(1, Math.round((this.flow.scrollWidth + this.gap) / this.pitch));
    return Math.ceil(colCount / this.cols);
  }

  // Works out the character offset at which every column starts.
  measure() {
    const flowLeft = this.flow.getBoundingClientRect().left;
    const colCount = Math.max(1, Math.round((this.flow.scrollWidth + this.gap) / this.pitch));
    const starts = new Array(colCount).fill(-1);
    const used = new Array(colCount).fill(false);
    const colOf = (rect) => clamp(Math.floor((rect.left - flowLeft + 2) / this.pitch), 0, colCount - 1);
    const range = document.createRange();
    for (const { node, start } of this.nodes) {
      const len = node.data.length;
      if (!len) continue;
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      if (!rects.length) continue;
      const a = colOf(rects[0]), b = colOf(rects[rects.length - 1]);
      if (starts[a] === -1) starts[a] = start;
      used[a] = true;
      for (let c = a + 1; c <= b; c++) {
        used[c] = true;
        if (starts[c] !== -1) continue;
        let lo = 0, hi = len - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          range.setStart(node, mid); range.setEnd(node, len);
          const r = range.getClientRects();
          if ((r.length ? colOf(r[0]) : colCount) >= c) hi = mid; else lo = mid + 1;
        }
        starts[c] = start + lo;
      }
    }
    for (const img of this.flow.querySelectorAll('img')) used[colOf(img.getBoundingClientRect())] = true;
    let count = colCount;
    while (count > 1 && !used[count - 1]) count--;
    starts.length = count;
    starts[0] = 0;
    for (let i = count - 1; i > 0; i--) if (starts[i] === -1) starts[i] = i + 1 < count ? starts[i + 1] : this.length;
    this.colCount = count;
    this.starts = starts;
    this.screens = Math.ceil(count / this.cols);
    this.show(this.screen);
  }

  get shift() { return this.screen * this.cols * this.pitch; }

  show(screen, { animate = false } = {}) {
    this.screen = clamp(screen, 0, this.screens - 1);
    const s = this.slider.style;
    s.transition = animate && !reduceMotion() ? 'transform 300ms cubic-bezier(0.22, 0.7, 0.2, 1)' : 'none';
    s.transform = `translate3d(${-this.shift}px,0,0)`;
  }

  // Shows another page for a moment without moving the reader's place there.
  peek(screen) {
    this.slider.style.transition = 'none';
    this.slider.style.transform = `translate3d(${-clamp(screen, 0, this.screens - 1) * this.cols * this.pitch}px,0,0)`;
  }

  colForOffset(offset) {
    let lo = 0, hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  screenForOffset(offset) { return Math.floor(this.colForOffset(offset) / this.cols); }
  get firstCol() { return this.screen * this.cols; }
  get startOffset() { return this.starts[this.firstCol] || 0; }
  get endOffset() { const next = (this.screen + 1) * this.cols; return next < this.colCount ? this.starts[next] : this.length; }
  get atLastScreen() { return this.screen >= this.screens - 1; }

  nodeIndex(offset) {
    const nodes = this.nodes;
    let lo = 0, hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (nodes[mid].start <= offset) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  locate(offset) {
    if (!this.nodes.length) return null;
    const n = this.nodes[this.nodeIndex(offset)];
    return { node: n.node, offset: clamp(offset - n.start, 0, n.node.data.length) };
  }

  // Rectangles of a stretch of text, one for each line, measured from the top left corner of the whole row of pages.
  // They stay right while a page turn is sliding.
  localRects(start, end) {
    const out = [];
    start = clamp(start, 0, this.length); end = clamp(end, 0, this.length);
    if (end <= start || !this.nodes.length) return out;
    const fr = this.flow.getBoundingClientRect();
    const range = document.createRange();
    for (let i = this.nodeIndex(start); i < this.nodes.length && this.nodes[i].start < end; i++) {
      const { node, start: ns } = this.nodes[i];
      const a = Math.max(0, start - ns), b = Math.min(node.data.length, end - ns);
      if (b <= a) continue;
      range.setStart(node, a); range.setEnd(node, b);
      for (const r of range.getClientRects()) {
        if (r.width > 0.5 && r.height > 0.5) out.push({ left: r.left - fr.left, top: r.top - fr.top, width: r.width, height: r.height });
      }
    }
    return mergeLines(out);
  }

  // The same rectangles, kept to the pages on screen and measured from the corner of the viewport.
  screenRects(start, end) {
    const shift = this.shift, width = this.viewport.clientWidth;
    return this.localRects(start, end)
      .map((r) => ({ ...r, left: r.left - shift }))
      .filter((r) => r.left + r.width > -1 && r.left < width + 1);
  }

  // The character under a point on screen, found from the text geometry. Null when the point is not on text.
  offsetAt(x, y) {
    let el = null;
    for (const hit of document.elementsFromPoint(x, y)) { if (this.flow.contains(hit)) { el = hit; break; } }
    if (!el || el === this.flow) return null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const covers = (rs) => { for (const r of rs) if (y >= r.top - 1 && y <= r.bottom + 1 && x >= r.left - 1 && x <= r.right + 1) return true; return false; };
    let n;
    while ((n = walker.nextNode())) {
      range.selectNodeContents(n);
      if (!covers(range.getClientRects())) continue;
      let lo = 0, hi = n.data.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        range.setStart(n, 0); range.setEnd(n, mid + 1);
        if (covers(range.getClientRects())) hi = mid; else lo = mid + 1;
      }
      return this.startOf.get(n) + lo;
    }
    return null;
  }

  // The nearest character to a point, for anchoring ink and for drags that wander off the text.
  nearestOffset(x, y) {
    const direct = this.offsetAt(x, y);
    if (direct !== null) return direct;
    const box = this.viewport.getBoundingClientRect();
    const cy = clamp(y, box.top + 4, box.bottom - 4);
    const steps = [0, -8, 8, -18, 18, -30, 30];
    for (const dy of steps) {
      for (let dx = 0; dx <= box.width; dx += 14) {
        for (const sx of dx ? [x - dx, x + dx] : [x]) {
          if (sx < box.left + 1 || sx > box.right - 1) continue;
          const o = this.offsetAt(sx, clamp(cy + dy, box.top + 2, box.bottom - 2));
          if (o !== null) return o;
        }
      }
    }
    return clamp(this.startOffset, 0, Math.max(0, this.length - 1));
  }

  // Plain text of a stretch, with a space where one paragraph ends and the next begins.
  slice(start, end) {
    start = clamp(start, 0, this.length); end = clamp(end, start, this.length);
    let out = '', from = start;
    for (const b of this.breaks) {
      if (b <= start) continue;
      if (b >= end) break;
      out += this.text.slice(from, b) + ' ';
      from = b;
    }
    return (out + this.text.slice(from, end)).replace(/\s+/g, ' ').trim();
  }

  blockBounds(offset) {
    const b = this.breaks;
    let lo = 0, hi = b.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (b[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return { start: b[lo], end: lo + 1 < b.length ? b[lo + 1] : this.length };
  }

  wordAround(offset) {
    const t = this.text;
    if (offset === null || offset === undefined || !WORD.test(t[offset] || '')) return null;
    const { start: bs, end: be } = this.blockBounds(offset);
    const ok = (i) => WORD.test(t[i]) || (INNER.test(t[i]) && WORD.test(t[i - 1] || '') && WORD.test(t[i + 1] || ''));
    let s = offset, e = offset + 1;
    while (s > bs && ok(s - 1)) s--;
    while (e < be && ok(e)) e++;
    return { start: s, end: e, text: t.slice(s, e) };
  }
  wordAt(x, y) { return this.wordAround(this.offsetAt(x, y)); }

  // The sentence that holds a stretch of text, kept inside its own paragraph.
  sentenceAround(start, end = start) {
    const t = this.text;
    const { start: bs, end: be } = this.blockBounds(start);
    let s = start, e = Math.max(end, start);
    while (s > bs && !(/[.!?]/.test(t[s - 1]) && /\s/.test(t[s] || ''))) s--;
    while (s < start && /\s/.test(t[s])) s++;
    while (e < be && !/[.!?]/.test(t[e - 1] || '')) e++;
    while (e < be && /[.!?"”’)]/.test(t[e])) e++;
    return { start: s, end: e, text: t.slice(s, e).replace(/\s+/g, ' ').trim() };
  }

  // Every sentence from an offset to the end of the chapter. Used by Listen.
  sentencesFrom(offset) {
    const out = [];
    const t = this.text;
    let pos = offset;
    while (pos < this.length) {
      const { end: be } = this.blockBounds(pos);
      while (pos < be && /\s/.test(t[pos])) pos++;
      if (pos >= be) { if (be >= this.length) break; pos = be; continue; }
      let e = pos + 1;
      while (e < be && !(/[.!?…]/.test(t[e - 1]) && (/\s/.test(t[e]) || /["”’)]/.test(t[e])) && !(t[e - 1] === '.' && SHORT.test(t.slice(Math.max(pos, e - 8), e))))) e++;
      while (e < be && /["”’)]/.test(t[e])) e++;
      const text = t.slice(pos, e).replace(/\s+/g, ' ').trim();
      if (text) out.push({ start: pos, end: e, text });
      pos = e;
    }
    return out;
  }

  destroy() { this.slider.remove(); this.nodes = []; this.startOf = new Map(); }
}
