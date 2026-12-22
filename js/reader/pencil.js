// Apple Pencil ink. A pen draws in the margin or on the text. A finger never draws, so fingers still turn pages.
// Strokes are simplified and stored as SVG paths tied to the nearest character, so they follow the text when it reflows.
import { listWhere, put, remove, restore, getMeta, setMeta } from '../db.js';
import { html, toast } from '../ui.js';
import { plural } from '../util.js';

export const INKS = [{ id: 'graphite', name: 'Graphite', hex: '#4A4740' }, { id: 'blue', name: 'Blue', hex: '#3B5A8C' }, { id: 'ember', name: 'Ember', hex: '#E07A47' }];
const TOOLS = [{ id: 'pencil', label: 'Pencil' }, { id: 'highlighter', label: 'Highlighter' }, { id: 'eraser', label: 'Eraser' }];
const NS = 'http://www.w3.org/2000/svg';

// Ramer Douglas Peucker. Drops points that sit on a nearly straight run.
function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > eps && at !== -1) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((p, i) => keep[i]);
}
const toPath = (pts) => 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');
const parsePath = (d) => String(d || '').replace(/^M/, '').split('L').map((s) => s.trim().split(/[ ,]+/).map(Number)).filter((p) => p.length === 2 && !Number.isNaN(p[0]) && !Number.isNaN(p[1]));

export function attachPencil(reader) {
  const { book, els } = reader;
  const P = reader.pencil = { strokes: [], drawn: [], tool: 'pencil', ink: 'blue', bar: null, active: null };
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'rd-ink');
  svg.setAttribute('aria-hidden', 'true');
  els.stage.insertBefore(svg, els.top);

  getMeta('pen', null).then((v) => { if (v) { P.tool = v.tool === 'eraser' ? 'pencil' : (v.tool || 'pencil'); P.ink = v.ink || 'blue'; } });

  P.load = async () => {
    const rows = await listWhere('inkStrokes', '[bookId+chapterIndex]', [book.id, reader.ci]);
    P.strokes = rows.map((s) => ({ ...s, pts: parsePath(s.path) }));
  };

  const box = () => ({ left: els.view.offsetLeft, top: els.view.offsetTop, right: els.view.offsetLeft + els.view.offsetWidth, bottom: els.view.offsetTop + els.view.offsetHeight });
  const anchorPoint = (s) => {
    const r = reader.pg.screenRects(s.anchorOffset, s.anchorOffset + 1)[0];
    if (!r) return null;
    const b = box();
    if (s.side === 'right') return { x: b.right, y: b.top + r.top };
    if (s.side === 'left') return { x: b.left, y: b.top + r.top };
    return { x: b.left + r.left, y: b.top + r.top };
  };
  const scaleOf = (s) => (s.side ? 1 : reader.fontPx / (s.em || reader.fontPx));

  P.render = () => {
    svg.textContent = '';
    P.drawn = [];
    if (reader.margin && reader.margin.on && !reader.margin.show) return;
    for (const s of P.strokes) {
      if (s.side && (s.madeIn || 'margin') !== reader.mode) continue;
      const a = anchorPoint(s);
      if (!a) continue;
      const k = scaleOf(s);
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', s.path);
      path.setAttribute('transform', `translate(${a.x.toFixed(1)} ${a.y.toFixed(1)}) scale(${k.toFixed(3)})`);
      path.setAttribute('class', `ink ink-${s.color} ink-${s.tool}`);
      svg.appendChild(path);
      P.drawn.push({ s, a, k, el: path });
    }
  };

  // How many pencil notes sit on this page. Strokes beside the same paragraph count as one note.
  P.notesOnPage = () => new Set(P.drawn.filter((d) => d.s.tool !== 'highlighter').map((d) => reader.pg.blockBounds(d.s.anchorOffset).start + '|' + (d.s.side || ''))).size;

  // ---- toolbar ----
  const paintBar = () => {
    if (!P.bar) return;
    P.bar.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === P.tool)));
    P.bar.querySelectorAll('[data-ink]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ink === P.ink)));
  };
  P.openBar = () => {
    if (P.bar) return;
    if (P.tool === 'eraser') P.tool = 'pencil';
    const bar = document.createElement('div');
    bar.className = 'pen-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Pencil tools');
    bar.innerHTML = html`
      ${TOOLS.map((t) => html`<button type="button" class="pen-tool" data-tool="${t.id}">${t.label}</button>`)}
      <span class="pen-sep" aria-hidden="true"></span>
      ${INKS.map((c) => html`<button type="button" class="pen-ink" data-ink="${c.id}" aria-label="${c.name}" style="background:${c.hex}"></button>`)}
      <span class="pen-sep" aria-hidden="true"></span>
      <button type="button" class="pen-done" data-done>Done</button>`;
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tool) P.tool = b.dataset.tool;
      else if (b.dataset.ink) { P.ink = b.dataset.ink; if (P.tool === 'eraser') P.tool = 'pencil'; }
      else if (b.dataset.done !== undefined) { if (reader.margin && reader.margin.on) reader.margin.leave(); else P.closeBar(); return; }
      setMeta('pen', { tool: P.tool, ink: P.ink });
      paintBar();
    });
    els.rd.appendChild(bar);
    P.bar = bar;
    els.rd.classList.add('pen-on');
    paintBar();
  };
  P.closeBar = () => { if (P.bar) { P.bar.remove(); P.bar = null; els.rd.classList.remove('pen-on'); } };

  // ---- drawing ----
  const local = (e) => { const r = els.stage.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const textNear = (x, y) => {
    for (const [dx, dy] of [[0, 0], [0, -7], [0, 7], [-7, 0], [7, 0], [-14, 0], [14, 0]]) {
      const o = reader.pg.offsetAt(x + dx, y + dy);
      if (o !== null) return o;
    }
    return null;
  };

  const erase = (pt) => {
    const A = P.active;
    for (let i = P.drawn.length - 1; i >= 0; i--) {
      const d = P.drawn[i];
      const reach = d.s.tool === 'highlighter' ? 14 : 10;
      const hit = d.s.pts.some((p, j) => {
        const x = d.a.x + p[0] * d.k, y = d.a.y + p[1] * d.k;
        if (Math.hypot(x - pt[0], y - pt[1]) <= reach) return true;
        const n = d.s.pts[j + 1];
        if (!n) return false;
        const mx = d.a.x + (p[0] + n[0]) / 2 * d.k, my = d.a.y + (p[1] + n[1]) / 2 * d.k;
        return Math.hypot(mx - pt[0], my - pt[1]) <= reach;
      });
      if (!hit) continue;
      d.el.remove();
      A.erased.push(d.s.id);
      P.strokes = P.strokes.filter((s) => s.id !== d.s.id);
      P.drawn.splice(i, 1);
    }
  };

  const start = (e) => {
    P.openBar();
    const pt = local(e);
    const A = P.active = { id: e.pointerId, type: e.pointerType, tool: P.tool, pts: [pt], erased: [], t: performance.now(), cx: e.clientX, cy: e.clientY, far: 0, el: null, d: '' };
    try { els.stage.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    if (A.tool === 'eraser') { erase(pt); return; }
    A.el = document.createElementNS(NS, 'path');
    A.el.setAttribute('class', `ink ink-${P.ink} ink-${A.tool}`);
    A.d = `M${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`;
    A.el.setAttribute('d', A.d);
    svg.appendChild(A.el);
  };

  reader.hooks.pointerDown = (e) => {
    if (e.pointerType === 'pen') { if (!P.active) start(e); return true; }
    if (P.active) return true;
    if (e.pointerType === 'mouse' && P.bar) { start(e); return true; }
    return false;
  };

  reader.listen(els.stage, 'pointermove', (e) => {
    const A = P.active;
    if (!A || e.pointerId !== A.id) return;
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of (events.length ? events : [e])) {
      const pt = local(ev);
      const last = A.pts[A.pts.length - 1];
      if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.6) continue;
      A.pts.push(pt);
      A.far = Math.max(A.far, Math.hypot(ev.clientX - A.cx, ev.clientY - A.cy));
      if (A.tool === 'eraser') erase(pt); else A.d += `L${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`;
    }
    if (A.el) A.el.setAttribute('d', A.d);
  });

  const finish = async (e, cancelled) => {
    const A = P.active;
    if (!A || e.pointerId !== A.id) return;
    P.active = null;
    if (A.el) A.el.remove();
    if (cancelled) { if (A.erased.length) { await P.load(); P.render(); } return; }
    // a tap with the pen or the mouse is still a tap
    if (A.far < 5 && performance.now() - A.t < 350 && !A.erased.length) { reader.tap(e.clientX, e.clientY); return; }
    if (A.tool === 'eraser') {
      const ids = A.erased;
      if (!ids.length) return;
      for (const id of ids) await remove('inkStrokes', id);
      if (reader.margin) reader.margin.paint();
      toast(`${plural(ids.length, 'stroke')} erased`, { action: 'Undo', onAction: async () => { for (const id of ids) await restore('inkStrokes', id); await P.load(); P.render(); if (reader.margin) reader.margin.paint(); } });
      return;
    }
    const sr = els.stage.getBoundingClientRect();
    const pg = reader.pg;
    if (A.tool === 'highlighter' && A.pts.length > 1) {
      const first = A.pts[0], last = A.pts[A.pts.length - 1];
      const ys = A.pts.map((p) => p[1]);
      const flat = Math.max(...ys) - Math.min(...ys) < reader.fontPx * 1.6 || Math.abs(last[1] - first[1]) > reader.fontPx * 1.2;
      const a = textNear(first[0] + sr.left, first[1] + sr.top), b = textNear(last[0] + sr.left, last[1] + sr.top);
      if (flat && a !== null && b !== null) {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        const s = (pg.wordAround(lo) || { start: lo }).start, en = (pg.wordAround(hi) || { end: hi + 1 }).end;
        if (en > s) { await reader.marks.add({ start: s, end: en }); return; }
      }
    }
    const pts = simplify(A.pts, A.tool === 'highlighter' ? 1.4 : 0.7);
    const b = box();
    const xs = A.pts.map((p) => p[0]);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    const side = mid > b.right + 2 ? 'right' : mid < b.left - 2 ? 'left' : null;
    const ax = Math.min(Math.max(A.pts[0][0], b.left + 3), b.right - 3), ay = Math.min(Math.max(A.pts[0][1], b.top + 3), b.bottom - 3);
    const anchorOffset = pg.nearestOffset(ax + sr.left, ay + sr.top);
    const draft = { anchorOffset, side };
    const at = anchorPoint(draft) || { x: b.left, y: b.top };
    const rel = pts.map((p) => [p[0] - at.x, p[1] - at.y]);
    const rec = await put('inkStrokes', {
      bookId: book.id, chapterIndex: reader.ci, anchorOffset, path: toPath(rel), color: P.ink, tool: A.tool,
      side, madeIn: reader.mode, em: reader.fontPx
    }, { quiet: true });
    P.strokes.push({ ...rec, pts: rel });
    P.render();
    if (reader.margin) reader.margin.paint();
  };
  reader.listen(els.stage, 'pointerup', (e) => finish(e, false));
  reader.listen(els.stage, 'pointercancel', (e) => finish(e, true));

  reader.on('chapter', () => P.load());
  reader.on('page', () => P.render());
  reader.on('destroy', () => P.closeBar());
}
