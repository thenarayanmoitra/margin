// Shared interface pieces. Safe HTML templates, icons, sheets, dialogs and toasts.
import { reduceMotion } from './util.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const raw = (s) => ({ __raw: String(s ?? '') });

// html`...` escapes every value unless it is wrapped in raw() or is itself the result of html``.
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) out += render(vals[i]);
  });
  return { __raw: out, toString() { return out; } };
}
function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  if (typeof v === 'object' && '__raw' in v) return v.__raw;
  return esc(v);
}

const ICONS = {
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  flame: '<path d="M12 21c4 0 7-2.7 7-6.5 0-3.4-2.4-5.3-3.6-8-1 2-2.4 3-3.4 3 0-2.5-1-5-3-6.5 0 4-5 6.5-5 11.5C4 18.3 8 21 12 21z"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  book: '<path d="M3 5.5C5.5 4 8.5 4 12 6c3.5-2 6.5-2 9-.5V19c-2.5-1.5-5.5-1.5-9 .5-3.5-2-6.5-2-9-.5z"/><path d="M12 6v13.5"/>',
  words: '<rect x="3" y="7" width="14" height="13" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v11"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  stats: '<path d="M5 20V11"/><path d="M12 20V5"/><path d="M19 20v-6"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>',
  bookmark: '<path d="M6 4h12v16l-6-4-6 4z"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  speaker: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
  volume: '<path d="M4 10v4h4l5 4V6L8 10z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  rain: '<path d="M7 17l-1 3M12 17l-1 3M17 17l-1 3M6 14a4 4 0 0 1 .5-8 5.5 5.5 0 0 1 10.6 1.5A3.5 3.5 0 0 1 17 14z"/>',
  wave: '<path d="M2 9c2.5 0 2.5-2.5 5-2.5S9.5 9 12 9s2.5-2.5 5-2.5S19.5 9 22 9M2 14c2.5 0 2.5-2.5 5-2.5S9.5 14 12 14s2.5-2.5 5-2.5 2.5 2.5 5 2.5M2 19c2.5 0 2.5-2.5 5-2.5S9.5 19 12 19s2.5-2.5 5-2.5 2.5 2.5 5 2.5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  wind: '<path d="M3 9h11a2.8 2.8 0 1 0-2.8-2.8M3 14h15a2.8 2.8 0 1 1-2.8 2.8M3 19h7"/>',
  mute: '<path d="M4 10v4h4l5 4V6L8 10zM17 9l5 6M22 9l-5 6"/>',
  upload: '<path d="M12 15V4M7 9l5-5 5 5M5 20h14"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 10.5 3.75 3.75 0 0 1 17.5 18z"/>',
  quote: '<path d="M5 17V12c0-3 1.5-5 4.5-5.5M14 17V12c0-3 1.5-5 4.5-5.5M5 12h4.5v5H5zM14 12h4.5v5H14z"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/>'
};

export function icon(name, size = 20, strokeWidth = 1.8) {
  return raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`);
}

// ---- toasts ----

export function toast(message, opts = {}) {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = html`<span>${message}</span>${opts.action ? html`<button type="button" class="toast-action">${opts.action}</button>` : ''}`;
  host.appendChild(el);
  let done = false;
  const close = () => { if (done) return; done = true; el.remove(); };
  if (opts.action) el.querySelector('button').addEventListener('click', () => { close(); opts.onAction && opts.onAction(); });
  setTimeout(close, opts.ms || (opts.action ? 8000 : 3200));
  return close;
}

// ---- sheets and dialogs ----

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const open = [];

function trap(el, e) {
  if (e.key !== 'Tab') return;
  const items = [...el.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// kind is "sheet" (slides up from the bottom), "dialog" (centred card) or "popover" (placed by the caller).
export function openLayer({ kind = 'sheet', label, content, className = '', dismissible = true, onClose, scrim = true, host }) {
  const layer = host || document.getElementById('layer');
  const wrap = document.createElement('div');
  wrap.className = `layer layer-${kind} ${scrim ? '' : 'layer-clear'}`;
  wrap.innerHTML = html`${scrim ? raw('<div class="scrim" data-scrim></div>') : ''}<section class="${kind} ${className}" role="dialog" aria-modal="true" aria-label="${label}" tabindex="-1">${kind === 'sheet' ? raw('<div class="grabber" aria-hidden="true"></div>') : ''}${content}</section>`;
  const el = wrap.querySelector('section');
  const opener = document.activeElement;
  layer.appendChild(wrap);
  let closed = false;
  const handle = {
    el, wrap,
    close(result) {
      if (closed) return;
      closed = true;
      open.splice(open.indexOf(handle), 1);
      document.removeEventListener('keydown', onKey, true);
      const finish = () => { wrap.remove(); if (opener && opener.focus && document.contains(opener)) opener.focus({ preventScroll: true }); };
      if (reduceMotion()) finish();
      else { wrap.classList.add('closing'); setTimeout(finish, 200); }
      onClose && onClose(result);
    }
  };
  const onKey = (e) => {
    if (open[open.length - 1] !== handle) return;
    if (e.key === 'Escape' && dismissible) { e.preventDefault(); e.stopPropagation(); handle.close(); }
    else trap(el, e);
  };
  document.addEventListener('keydown', onKey, true);
  if (dismissible) {
    const s = wrap.querySelector('[data-scrim]');
    if (s) s.addEventListener('click', () => handle.close());
    else if (!scrim) {
      const outside = (e) => { if (closed) return document.removeEventListener('pointerdown', outside, true); if (!el.contains(e.target) && open[open.length - 1] === handle) handle.close(); };
      setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);
    }
  }
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => handle.close()));
  open.push(handle);
  requestAnimationFrame(() => {
    wrap.classList.add('open');
    const auto = el.querySelector('[autofocus]');
    (auto || el).focus({ preventScroll: true });
  });
  return handle;
}

export const closeAllLayers = () => [...open].forEach((h) => h.close());
export const hasOpenLayer = () => open.length > 0;

export function confirmDialog({ title, body, confirm = 'Yes', cancel = 'Cancel', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const h = openLayer({
      kind: 'dialog', label: title, className: 'confirm',
      content: html`<h2 class="dialog-title">${title}</h2>${body ? html`<p class="dialog-body">${body}</p>` : ''}
        <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-no>${cancel}</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-ink'}" data-yes autofocus>${confirm}</button></div>`,
      onClose: () => resolve(answer)
    });
    h.el.querySelector('[data-no]').addEventListener('click', () => h.close());
    h.el.querySelector('[data-yes]').addEventListener('click', () => { answer = true; h.close(); });
  });
}

export function promptDialog({ title, body, value = '', placeholder = '', confirm = 'Save', multiline = false, inputLabel }) {
  return new Promise((resolve) => {
    let answer = null;
    const field = multiline
      ? html`<textarea class="field" rows="4" placeholder="${placeholder}" aria-label="${inputLabel || title}" autofocus>${value}</textarea>`
      : html`<input class="field" type="text" value="${value}" placeholder="${placeholder}" aria-label="${inputLabel || title}" autofocus>`;
    const h = openLayer({
      kind: 'dialog', label: title, className: 'confirm',
      content: html`<form><h2 class="dialog-title">${title}</h2>${body ? html`<p class="dialog-body">${body}</p>` : ''}${field}
        <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-no>Cancel</button><button type="submit" class="btn btn-ink">${confirm}</button></div></form>`,
      onClose: () => resolve(answer)
    });
    h.el.querySelector('[data-no]').addEventListener('click', () => h.close());
    h.el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); answer = h.el.querySelector('.field').value.trim(); h.close(); });
  });
}

// A switch button. The caller listens for clicks and flips aria-checked.
export const switchHtml = (label, on, attrs = '') => raw(`<button type="button" role="switch" class="switch" aria-checked="${on ? 'true' : 'false'}" aria-label="${esc(label)}" ${attrs}><span></span></button>`);

export function emptyState(title, text, actionHtml = '') {
  return html`<section class="empty"><p class="empty-title">${title}</p><p class="empty-text">${text}</p>${actionHtml}</section>`;
}
