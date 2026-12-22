// The light of the page. It is only ever what the reader picked. Nothing here looks at the clock or the sun.
export const LOOKS = ['paper', 'sepia', 'night'];
export const currentTheme = (settings) => (LOOKS.includes(settings.theme) ? settings.theme : 'paper');

// The rest of the app goes dark with the Night page, so leaving a book at night is not a flash of white.
export function applyLook(settings, leaving = false) {
  const theme = currentTheme(settings);
  const look = theme === 'night' ? 'night' : 'day';
  document.documentElement.dataset.look = look;
  try { localStorage.setItem('margin-look', look); } catch (err) { /* only used to start in the right light */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && (leaving || !document.querySelector('#full .rd'))) meta.content = theme === 'night' ? '#141310' : '#F3EEE3';
}

// Keeps the screen from dimming and locking while a page is being read. It lets go after a while without a
// page turn, so an iPad put down on the sofa still goes to sleep.
export class AwakeScreen {
  constructor(minutes = 10) { this.minutes = minutes; this.lock = null; this.until = 0; this.timer = null; this.asking = false; }
  async ask() {
    if (this.lock || this.asking || document.hidden || !navigator.wakeLock) return;
    this.asking = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (Date.now() > this.until) await lock.release();
      else { this.lock = lock; lock.addEventListener('release', () => { if (this.lock === lock) this.lock = null; }); }
    } catch (err) { /* not offered here, or the battery is low */ }
    this.asking = false;
  }
  poke() {
    this.until = Date.now() + this.minutes * 60000;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.rest(), this.minutes * 60000);
    this.ask();
  }
  back() { if (Date.now() < this.until) this.ask(); }
  rest() { this.until = 0; clearTimeout(this.timer); const l = this.lock; this.lock = null; if (l) l.release().catch(() => {}); }
}
