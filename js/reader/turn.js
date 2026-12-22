// The page turn. A sheet of paper that follows the finger, folds over and shows the next page beneath it.
// Everything that moves is moved with transforms only, so the graphics chip of an older iPad can keep up.
//
// How it is built. The real page always sits at the bottom. Over it lies a sheet with a copy of a page.
// "low" is the earlier page and "high" the later one. p runs from 0, only low is seen, to 1, only high is seen.
// Going forward p rises, going back it falls, so both directions are the same movement.
// In landscape two pages lie side by side, the sheet folds at the middle and its back carries the next left page.
import { clamp, reduceMotion } from '../util.js';

export const TURNS = [{ id: 'curl', label: 'Paper' }, { id: 'slide', label: 'Slide' }, { id: 'still', label: 'Still' }];
const TILT = 0.13;          // how far the fold may lean, in radians
const TAP_MS = 470;

// 2D matrices as [a, b, c, d, e, f], in the order CSS uses.
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const css = (m) => `matrix(${m.map((v) => (Math.abs(v) < 1e-6 ? 0 : +v.toFixed(5))).join(',')})`;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

export class Turner {
  constructor(reader) {
    this.reader = reader;
    this.now = null;          // the turn under way
    this.copy = null;         // a ready made copy of the chapter on screen
    this.copy2 = null;        // a second one, for the back of the sheet in landscape
    this.stale = true;
    const el = this.el = document.createElement('div');
    el.className = 'rd-turn';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="tn-under tn-paper"></div><div class="tn-cast"></div><div class="tn-clip"><div class="tn-front tn-paper"></div><div class="tn-back"><div class="tn-edge"></div><div class="tn-leaf tn-paper"></div><div class="tn-sheen"></div></div><div class="tn-fold"></div></div>';
    const q = (s) => el.querySelector(s);
    this.parts = { under: q('.tn-under'), cast: q('.tn-cast'), clip: q('.tn-clip'), front: q('.tn-front'), back: q('.tn-back'), leaf: q('.tn-leaf'), fold: q('.tn-fold'), edge: q('.tn-edge'), sheen: q('.tn-sheen') };
    reader.els.stage.appendChild(el);
    reader.on('layout', () => { this.stale = true; this.prepareSoon(); });
  }

  get style() {
    const r = this.reader;
    if (reduceMotion()) return 'still';
    const s = r.settings.pageTurn || 'curl';
    return s === 'curl' && r.mode !== 'read' ? 'slide' : s;
  }

  // ---- copies of the page ----

  makeCopy() {
    const { pg } = this.reader;
    const box = document.createElement('div');
    box.className = 'rd-view tn-view';
    const slider = document.createElement('div');
    slider.className = 'tn-slider';
    const flow = pg.flow.cloneNode(true);
    for (const n of flow.querySelectorAll('[id]')) n.removeAttribute('id');
    slider.appendChild(flow);
    box.appendChild(slider);
    const line = document.createElement('div');
    line.className = 'rd-quiet';
    return { box, slider, line, pitch: pg.cols * pg.pitch };
  }
  static place(copy, screen) { copy.slider.style.transform = `translate3d(${-screen * copy.pitch}px,0,0)`; }

  prepareSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const go = () => { if (!this.now && this.stale && !this.reader.destroyed) this.prepare(); };
      if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 500 }); else go();
    }, 90);
  }
  // Builds the copies while nothing is happening, so a turn starts without a pause.
  prepare() {
    this.stale = false;
    const { front, leaf, under } = this.parts;
    front.replaceChildren(); leaf.replaceChildren(); under.replaceChildren();
    this.copy = this.copy2 = null;
    if (this.style !== 'curl' || !this.reader.pg) return;
    this.copy = this.makeCopy();
    front.append(this.copy.box, this.copy.line);
    if (this.reader.spread) { this.copy2 = this.makeCopy(); leaf.append(this.copy2.box, this.copy2.line); }
  }
  ready() { if (this.stale || !this.copy) this.prepare(); }

  // ---- geometry ----

  draw(p) {
    const t = this.now;
    if (!t) return;
    t.p = p;
    const { w, h, spine, L, H } = t;
    const { clip, front, back, cast, fold, edge, sheen } = this.parts;
    const x = w - (w - spine) * p;                                   // where the fold is
    const lean = TILT * t.lean * Math.min(1, p * 5) * Math.pow(1 - p, 0.8);
    const c = Math.cos(lean), s = Math.sin(lean), cy = h / 2;
    const place = [c, s, -s, c, x + (-c * L + s * H / 2), cy + (-s * L - c * H / 2)];   // the clip box, its right side on the fold
    const inv = [c, -s, s, c, -(c * place[4] + s * place[5]), s * place[4] - c * place[5]];
    clip.style.transform = css(place);
    front.style.transform = css(inv);
    // the turned part is the page mirrored in the spine and then in the fold, which reads the right way round
    const k = 2 * (x * c + cy * s);
    const mirrorFold = [1 - 2 * c * c, -2 * c * s, -2 * c * s, 1 - 2 * s * s, k * c, k * s];
    back.style.transform = css(mul(mul(inv, mirrorFold), [-1, 0, 0, 1, w, 0]));
    const lift = Math.sin(Math.PI * clamp(p, 0, 1));
    cast.style.transform = css([c, s, -s, c, x + s * H / 2, cy - c * H / 2]);
    cast.style.opacity = (0.25 + 0.75 * lift) * Math.min(1, p * 12) * (spine ? Math.min(1, (1 - p) * 6) : 1);
    const soft = Math.min(1, p * 10) * (spine ? Math.min(1, (1 - p) * 5) : 1);
    fold.style.opacity = soft;
    edge.style.opacity = soft;
    sheen.style.opacity = soft;
  }

  // ---- a turn ----

  open(dir, lean, p) {
    const { stage } = this.reader.els;
    const w = stage.clientWidth, h = stage.clientHeight;
    const L = Math.ceil(w * 1.35), H = Math.ceil(h * 1.6);
    const { clip, cast, under, front, back } = this.parts;
    clip.style.width = L + 'px'; clip.style.height = H + 'px'; cast.style.height = H + 'px';
    for (const part of [front, back]) { part.style.width = w + 'px'; part.style.height = h + 'px'; }
    under.style.visibility = 'hidden';
    this.now = { dir, lean, w, h, L, H, spine: this.reader.spread ? w / 2 : 0, p, raf: 0, done: null, finish: [] };
    this.el.classList.toggle('two', this.reader.spread);
    this.draw(p);
    this.el.classList.add('on');
    this.reader.els.rd.classList.add('turning');
  }

  // A turn inside the chapter. With drag the reader's place only changes when the page is let go.
  within(dir, { drag = false, lean = 0.55 } = {}) {
    const r = this.reader, pg = r.pg;
    const from = pg.screen, to = from + dir;
    if (to < 0 || to >= pg.screens) return false;
    this.ready();
    const oldLine = r.quietText();
    this.fillLine(this.copy.line, dir > 0 ? oldLine : r.quietText(to));
    const low = Math.min(from, to), high = Math.max(from, to);
    Turner.place(this.copy, low);
    if (this.copy2) { Turner.place(this.copy2, high); this.fillLine(this.copy2.line, r.quietText(high)); }
    this.open(dir, lean, dir > 0 ? 0 : 1);
    const t = this.now;
    t.commit = async () => {
      if (t.committed) return; t.committed = true;
      pg.show(to);
      if (dir < 0) pg.peek(from);             // the later page stays beneath until the sheet lies over it
      if (dir < 0) this.hideInk();
      await r.turned(dir > 0);
      if (dir < 0 && this.now === t) this.ink(this.parts.front);
    };
    if (dir > 0) this.ink(this.parts.front);
    t.cancel = () => pg.show(pg.screen);
    t.finish.push(() => pg.show(pg.screen));
    if (drag && dir > 0) { pg.peek(to); this.hideInk(); }
    return true;
  }

  // A turn into the chapter after or before this one.
  async across(dir, { drag = false, lean = 0.55 } = {}) {
    const r = this.reader, pg = r.pg;
    const from = r.ci, to = from + dir;
    if (to < 0 || to >= r.book.chapters.length) return false;
    this.ready();
    const { front, leaf, under } = this.parts;
    const old = this.copy, old2 = this.copy2, at = pg.screen;
    Turner.place(old, at);
    this.fillLine(old.line, r.quietText());
    this.copy = this.copy2 = null;
    this.stale = true;                       // these copies belong to the chapter being left
    if (dir > 0) this.open(dir, lean, 0);
    else {
      // the page being left waits beneath while the chapter before is laid over it
      under.replaceChildren(old.box, old.line);
      front.replaceChildren();
      this.open(dir, lean, 1);
      under.style.visibility = 'inherit';
    }
    const t = this.now;
    t.across = true;
    this.ink(dir > 0 ? front : under);
    t.opening = r.openChapter(to, dir > 0 ? 0 : 'end', { count: false }).then(() => {
      if (this.now !== t) return;
      if (dir > 0) {
        if (old2) { const c = this.makeCopy(); Turner.place(c, 0); this.fillLine(c.line, r.quietText()); leaf.replaceChildren(c.box, c.line); }
      } else {
        const c = this.makeCopy(); Turner.place(c, pg.screen); this.fillLine(c.line, r.quietText()); front.replaceChildren(c.box, c.line);
        if (old2) { Turner.place(old2, at); this.fillLine(old2.line, old.line.innerHTML, true); }
      }
      this.draw(t.p);
    });
    t.commit = async () => {
      if (t.committed) return; t.committed = true;
      await t.opening;
      await r.countTurn(dir > 0);
      r.emit('crossed', { from, to, dir });
    };
    t.cancel = async () => { await t.opening; await r.openChapter(from, dir > 0 ? 'end' : 0, { count: false }); };
    if (!drag) await t.opening;
    return true;
  }

  fillLine(line, text, asHtml = false) { if (asHtml) line.innerHTML = text; else line.replaceChildren(...text.map((x) => { const s = document.createElement('span'); s.textContent = x; return s; })); }

  // Runs the sheet to its end. ok false lets it fall back.
  settle(ok = true, { ms, ease: curve = ease } = {}) {
    const t = this.now;
    if (!t) return Promise.resolve();
    if (t.done) return t.done;
    const target = (t.dir > 0) === ok ? 1 : 0;
    const from = t.p, gap = Math.abs(target - from);
    const span = ms || Math.max(120, TAP_MS * gap);
    t.target = target; t.ok = ok;
    t.done = new Promise((resolve) => {
      t.resolve = resolve;
      let began = 0;
      const step = (now) => {
        if (this.now !== t) return;
        if (!began) began = now - 8;
        const k = clamp((now - began) / span, 0, 1);
        this.draw(from + (target - from) * curve(k));
        if (k < 1) t.raf = requestAnimationFrame(step); else this.close(t);
      };
      t.raf = requestAnimationFrame(step);
    });
    return t.done;
  }

  close(t) {
    if (this.now !== t) return;
    cancelAnimationFrame(t.raf);
    this.now = null;
    for (const fn of t.finish) fn();
    this.el.classList.remove('on');
    this.reader.els.rd.classList.remove('turning');
    this.parts.under.style.visibility = 'hidden';
    if (t.resolve) t.resolve();
    if (this.stale) this.prepareSoon();
  }
  // Ends a turn at once, for when the next one is asked for before this one has landed.
  // False means a finger still holds a page, so nothing else may turn.
  clear() { const t = this.now; if (t && t.done && t.ok) this.close(t); return !this.now; }
  // Drops a turn because the page is about to be laid out again or left.
  abort() { const t = this.now; if (t && (!t.across || t.done)) this.close(t); }

  // Pencil lines go with the paper they were drawn on.
  ink(host) {
    const svg = this.reader.els.stage.querySelector('.rd-ink');
    if (!svg || !svg.childElementCount) return;
    const copy = svg.cloneNode(true);
    copy.style.visibility = 'inherit';
    host.appendChild(copy);
    this.now.finish.push(() => copy.remove());
  }
  hideInk() {
    const svg = this.reader.els.stage.querySelector('.rd-ink');
    if (!svg) return;
    svg.style.visibility = 'hidden';
    this.now.finish.push(() => { svg.style.visibility = ''; });
  }

  // ---- following a finger ----

  // Returns something to move and let go of, or null when there is nowhere to turn to.
  grab(dir, x0, y0) {
    if (this.style !== 'curl') return null;
    const r = this.reader, pg = r.pg;
    if (r.busy) return null;
    if (!this.clear()) return null;
    const h = r.els.stage.clientHeight, w = r.els.stage.clientWidth;
    const lean = clamp((y0 / h - 0.5) * 2.4, -1, 1) || 0.4;       // held low, the lower corner comes first
    const inside = dir > 0 ? !pg.atLastScreen : pg.screen > 0;
    if (inside) this.within(dir, { drag: true, lean });
    else {
      if (dir > 0 ? r.ci + 1 >= r.book.chapters.length : r.ci === 0) return null;
      this.across(dir, { drag: true, lean });
    }
    const t = this.now;
    if (!t) return null;
    const reach = dir > 0 ? Math.max(x0, w * 0.45) : Math.max(w - x0, w * 0.45);
    let want = t.p, shown = t.p, live = true;
    const follow = () => {
      if (!live || this.now !== t) return;
      shown += (want - shown) * 0.45;                              // a touch of weight, so the paper does not jitter
      this.draw(shown);
      t.raf = requestAnimationFrame(follow);
    };
    t.raf = requestAnimationFrame(follow);
    return {
      move: (x) => { const k = clamp((dir > 0 ? x0 - x : x - x0) / reach, 0, 1); want = dir > 0 ? k : 1 - k; },
      drop: async (speed) => {
        live = false;
        cancelAnimationFrame(t.raf);
        const along = dir > 0 ? -speed : speed;                    // pixels a millisecond, in the direction of the turn
        const gone = dir > 0 ? want : 1 - want;
        const ok = along > 0.25 || (gone > 0.32 && along > -0.25);
        if (t.opening) await t.opening;
        if (this.now !== t) return ok;
        const left = dir > 0 === ok ? 1 - t.p : t.p;
        const landing = this.settle(ok, { ms: clamp(TAP_MS * left / (1 + Math.max(0, along) * 0.5), 130, 420), ease: easeOut });
        if (ok) await t.commit();
        else { await landing; await t.cancel(); }
        return ok;
      }
    };
  }

  destroy() { clearTimeout(this.timer); if (this.now) { cancelAnimationFrame(this.now.raf); this.now = null; } this.el.remove(); }
}
