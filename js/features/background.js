// Work that starts after the first screen is up.
import { syncIndex, watchLibrary } from './search.js';
import { initCloud } from './cloud.js';
import { startSync } from './sync.js';
import { toast } from '../ui.js';

export function startBackground() {
  watchLibrary();
  const later = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 3000 }) : (fn) => setTimeout(fn, 1200);
  later(() => syncIndex());
  // Sync is optional. When it is off this does nothing and loads nothing.
  initCloud().then((message) => { if (message) toast(message); return startSync(); }).catch((err) => console.warn('Cloud', err));
}
