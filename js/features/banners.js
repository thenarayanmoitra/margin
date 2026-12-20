// Gentle banners on the library. The evening nudge, the weekly backup reminder and the year in reading.
import { getSettings, getMeta, setMeta } from '../db.js';
import { html } from '../ui.js';
import { dayKey, fmtClock } from '../util.js';
import { backupIsDue, snoozeBackup, exportBackup } from './backup.js';
import { toast } from '../ui.js';

export const nudgeParts = (t) => { const [h, m] = String(t || '').split(':').map(Number); return { h: h || 0, m: m || 0 }; };
export const nudgeLabel = (t) => { const { h, m } = nudgeParts(t); return fmtClock(h, m); };
export const inYearWindow = (d = new Date()) => d.getMonth() === 11 && d.getDate() >= 25;

// habit is the result of stats.habit(). resumeHref is where Read now goes.
export async function renderBanners(host, habit, resumeHref, redraw) {
  const s = getSettings();
  const now = new Date();
  const today = dayKey(now);
  const parts = [];
  if (s.nudgeTime && !habit.goalMet && (await getMeta('nudgeDismissed', '')) !== today) {
    const { h, m } = nudgeParts(s.nudgeTime);
    if (now.getHours() * 60 + now.getMinutes() >= h * 60 + m) {
      const left = Math.max(1, habit.goal - habit.minutes);
      parts.push(html`<div class="banner banner-ember" data-banner="nudge"><p><strong>Your ${nudgeLabel(s.nudgeTime)} nudge.</strong> ${left} more ${left === 1 ? 'minute' : 'minutes'} today reaches your goal${habit.streak.current ? ` and keeps your ${habit.streak.current} day streak safe` : ''}.</p>
        ${resumeHref ? html`<a class="btn btn-ink" href="${resumeHref}">Read now</a>` : ''}<button type="button" class="btn btn-ghost" data-dismiss="nudge">Not today</button></div>`);
    }
  }
  if (await backupIsDue()) {
    parts.push(html`<div class="banner" data-banner="backup"><p><strong>Time for a backup.</strong> ${s.lastBackupAt ? 'It has been more than a week since the last one.' : 'You have not made one yet.'} It keeps your books, notes and words safe.</p>
      <button type="button" class="btn btn-ink" data-do="backup">Export backup</button><button type="button" class="btn btn-ghost" data-dismiss="backup">Later</button></div>`);
  }
  if (inYearWindow(now) && habit.sessions.length && (await getMeta('yearBannerDismissed', 0)) !== now.getFullYear()) {
    parts.push(html`<div class="banner" data-banner="year"><p><strong>Your year in reading is ready.</strong> See what ${now.getFullYear()} looked like.</p>
      <a class="btn btn-ink" href="#/year">Open</a><button type="button" class="btn btn-ghost" data-dismiss="year">Hide</button></div>`);
  }
  host.innerHTML = html`${parts}`;
  host.querySelectorAll('[data-dismiss]').forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.dismiss === 'nudge') await setMeta('nudgeDismissed', today);
    if (b.dataset.dismiss === 'backup') await snoozeBackup();
    if (b.dataset.dismiss === 'year') await setMeta('yearBannerDismissed', now.getFullYear());
    b.closest('.banner').remove();
  }));
  const doBackup = host.querySelector('[data-do="backup"]');
  if (doBackup) doBackup.addEventListener('click', async () => {
    doBackup.disabled = true;
    try { const r = await exportBackup(); if (r.result !== 'cancelled') { toast('Backup made'); redraw && redraw(); } else doBackup.disabled = false; }
    catch (err) { console.error(err); toast('The backup could not be made. Nothing was changed.'); doBackup.disabled = false; }
  });
}
