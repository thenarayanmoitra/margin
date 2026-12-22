// Margin boot and router.
import { initDb, getSettings } from './db.js';
import { applyLook } from './features/light.js';
import { bus } from './bus.js';
import { closeAllLayers, hasOpenLayer, toast } from './ui.js';
import * as library from './screens/library.js';
import * as search from './screens/search.js';
import * as words from './screens/words.js';
import * as notes from './screens/notes.js';
import * as stats from './screens/stats.js';
import * as reader from './screens/reader.js';
import * as quotecard from './screens/quotecard.js';
import * as year from './screens/year.js';
import { startBackground } from './features/background.js';
import { go, nav } from './nav.js';
import { catchAuthReturn } from './features/cloud.js';

const TABS = { library, search, words, notes, stats };
const FULL = { read: reader, quote: quotecard, year };

const app = document.getElementById('app');
const main = document.getElementById('main');
const full = document.getElementById('full');
const tabbar = document.getElementById('tabbar');

let cleanup = null;
let turn = 0;
let updated = false;      // a newer Margin is on the device and waits for a quiet moment

export function parseHash(hash = location.hash) {
  const [path, qs] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  return { name: parts[0] || 'library', parts: parts.slice(1), query };
}

async function route() {
  const mine = ++turn;
  nav.count++;
  const { name, parts, query } = parseHash();
  closeAllLayers();
  if (cleanup) {
    const fn = cleanup; cleanup = null;
    try { await fn(); } catch (err) { console.error(err); }
  }
  if (updated && name === 'library') { location.reload(); return; }
  if (mine !== turn) return;
  const isFull = name in FULL;
  const mod = isFull ? FULL[name] : (TABS[name] || TABS.library);
  const tab = isFull ? null : (name in TABS ? name : 'library');
  app.hidden = isFull;
  full.hidden = !isFull;
  full.innerHTML = '';
  if (!isFull) main.innerHTML = '';
  for (const a of tabbar.querySelectorAll('a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.title = 'Margin';
  try {
    const result = await mod.render(isFull ? full : main, { parts, query });
    if (mine !== turn) { if (typeof result === 'function') result(); return; }
    cleanup = typeof result === 'function' ? result : null;
  } catch (err) {
    console.error(err);
    (isFull ? full : main).innerHTML = '<div class="screen"><section class="empty"><p class="empty-title">Something went wrong on this screen</p><p class="empty-text">Your books and notes are safe. Go back to the library and try again.</p><a class="btn btn-ink" href="#/library">Back to library</a></section></div>';
  }
  if (!isFull) main.scrollTop = 0;
}

// The library, or the open book when the iPad closed Margin in the middle of one.
function startAt() {
  let last = null;
  try { last = localStorage.getItem('margin-last'); } catch (err) { /* fine */ }
  return last && /^[\w-]+$/.test(last) ? '#/read/' + last : '#/library';
}

// Keeps Margin up to date without ever interrupting a page. A new version is only switched to in the library.
function offline() {
  const sw = navigator.serviceWorker;
  let had = !!sw.controller, asked = Date.now();
  sw.addEventListener('controllerchange', () => {
    if (!had) { had = true; return; }                       // the very first install changes nothing on screen
    updated = true;
    if (parseHash().name === 'library' && !hasOpenLayer()) location.reload();
  });
  sw.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - asked > 3600000) { asked = Date.now(); reg.update().catch(() => {}); } });
  }).catch((err) => console.warn('Offline mode is not ready yet', err));
}

async function boot() {
  try {
    await initDb();
  } catch (err) {
    console.error(err);
    main.innerHTML = '<div class="screen"><section class="empty"><p class="empty-title">Margin could not open its storage</p><p class="empty-text">Nothing has been deleted. Close other Margin tabs, then open Margin again. Private browsing does not keep a library.</p></section></div>';
    return;
  }
  catchAuthReturn();   // a sign in link that landed here is taken out of the address before anything reads it
  document.addEventListener('touchstart', () => {}, { passive: true });   // lets buttons show they are pressed on iPad
  window.addEventListener('hashchange', route);
  bus.on('navigate', (hash) => go(hash));
  applyLook(getSettings());
  if (!location.hash || location.hash === '#') history.replaceState(null, '', startAt());
  await route();
  startBackground();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !new URLSearchParams(location.search).has('nosw')) {
    offline();
  }
}

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (e.reason && /QuotaExceeded/i.test(String(e.reason.name || e.reason))) toast('This device is out of space. Free some space so Margin can keep saving.');
});

boot();
