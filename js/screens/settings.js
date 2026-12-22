// The settings sheet. Reading goal, voices, sync, widget address and backups.
import { getSettings, saveSettings, DEFAULT_SETTINGS, db, restoreBook } from '../db.js';
import { bus } from '../bus.js';
import { html, openLayer, toast } from '../ui.js';
import { exportBackup, importBackup, listSnapshots, downloadSnapshot } from '../features/backup.js';
import { fmtDayShort, clamp, initials } from '../util.js';
import { cloudSection, wireCloud, repaintCloud } from '../features/cloud-ui.js';
import { voiceRow, wireVoice } from '../voice/sheet.js';
import { currentTheme, applyLook } from '../features/light.js';

const THEMES = [{ id: 'paper', label: 'Paper' }, { id: 'sepia', label: 'Sepia' }, { id: 'night', label: 'Night' }];

let current = null;

export async function openSettings(focus) {
  if (current) return current;
  const handle = openLayer({
    kind: 'sheet', label: 'Settings', className: 'sheet-tall settings',
    content: html`<div class="sheet-head"><h1 class="sheet-title">Settings</h1><button type="button" class="pill-btn" data-close>Done</button></div><div data-body></div>`,
    onClose: () => { current = null; off(); }
  });
  current = handle;
  const body = handle.el.querySelector('[data-body]');
  const draw = async () => {
    const top = handle.el.scrollTop;
    await paint(body, draw);
    if (top) handle.el.scrollTop = top;
  };
  // Sync state changes often. Only the Sync part is drawn again, so typing elsewhere is never interrupted.
  const off = bus.on('cloud', () => { if (current) repaintCloud(body, draw); });
  await draw();
  if (focus) {
    const target = body.querySelector(`[data-section="${focus}"]`);
    if (target) target.scrollIntoView({ block: 'start' });
  }
  return handle;
}

async function paint(body, redraw) {
  const s = getSettings();
  const snaps = await listSnapshots();
  const gone = (await db.books.toArray()).filter((b) => b.deletedAt).sort((x, y) => y.deletedAt.localeCompare(x.deletedAt));
  let persisted = null;
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch (err) { persisted = null; }
  body.innerHTML = html`
    <section class="set-section" data-section="you">
      <span class="label">You</span>
      <div class="set-group">
        <label class="set-row"><span class="set-row-main"><span class="set-row-title">Your name</span><span class="set-row-sub" style="display:block">Used for the greeting on the library</span></span>
          <input class="field" data-name type="text" value="${s.name}" autocomplete="given-name" maxlength="40"></label>
        <label class="set-row"><span class="set-row-main"><span class="set-row-title">Daily reading goal</span><span class="set-row-sub" style="display:block">Minutes a day. A day counts for your streak at 10 minutes.</span></span>
          <input class="field field-small" data-goal type="number" inputmode="numeric" min="5" max="240" step="5" value="${s.dailyGoalMinutes}"></label>
      </div>
    </section>

    <section class="set-section" data-section="reading">
      <span class="label">Reading</span>
      <div class="set-group">
        <div class="set-row"><div class="set-row-main"><p class="set-row-title">Page colour</p><p class="set-row-sub">Stays on what you pick until you change it. If the screen itself still shifts, that is the iPad. Look in its settings under Display and Brightness for True Tone and Night Shift.</p></div>
          <div class="seg" role="group" aria-label="Page colour">${THEMES.map((t) => html`<button type="button" data-theme-pick="${t.id}" aria-pressed="${String(currentTheme(s) === t.id)}">${t.label}</button>`)}</div></div>
        ${voiceRow(s)}
      </div>
    </section>

    ${cloudSection(s)}

    <section class="set-section" data-section="backup">
      <span class="label">Backup</span>
      <div class="set-group">
        <div class="set-row"><div class="set-row-main"><p class="set-row-title">Export backup</p><p class="set-row-sub">One zip with your books, highlights, notes, words, progress and sessions. ${s.lastBackupAt ? `Last backup ${fmtDayShort(s.lastBackupAt)}.` : 'No backup yet.'}</p></div>
          <div class="set-row-actions"><button type="button" class="btn btn-ink" data-export>Export backup</button></div></div>
        <div class="set-row"><div class="set-row-main"><p class="set-row-title">Import backup</p><p class="set-row-sub">Adds what is in a backup to this device. It never removes or replaces newer things.</p></div>
          <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-import>Import backup</button><input type="file" data-import-file accept=".zip,.json,application/zip,application/json" hidden></div></div>
        ${snaps.map((b) => html`<div class="set-row"><div class="set-row-main"><p class="set-row-title">Copy kept on this device</p><p class="set-row-sub">Taken ${fmtDayShort(b.createdAt)}, ${b.reason}</p></div>
          <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-snap="${b.id}">Download</button></div></div>`)}
      </div>
      <p class="set-foot">${persisted === true ? 'This device has promised to keep Margin\u2019s storage.' : 'Safari can clear a web app\u2019s storage when the iPad runs low on space, so export a backup now and then. Margin reminds you once a week.'}</p>
    </section>

    ${gone.length ? html`<section class="set-section" data-section="deleted">
      <span class="label">Recently deleted</span>
      <div class="set-group">${gone.map((b) => html`<div class="set-row"><div class="set-row-main"><p class="set-row-title">${b.title}</p><p class="set-row-sub">Deleted ${fmtDayShort(b.deletedAt)}. Kept for 30 days, with its highlights and notes.</p></div>
        <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-restore="${b.id}">Bring back</button></div></div>`)}</div>
    </section>` : ''}

    <section class="set-section" data-section="about">
      <span class="label">About</span>
      <div class="set-group">
        <div class="set-row"><div class="set-row-main"><p class="set-row-title">Margin</p><p class="set-row-sub">Version 2.0. Your library lives on this device and works offline. Dictionary lookups and sync need a connection.</p></div></div>
      </div>
    </section>`;

  const q = (sel) => body.querySelector(sel);
  q('[data-name]').addEventListener('change', async (e) => {
    const name = e.target.value.trim() || DEFAULT_SETTINGS.name;
    // The round badge on the library keeps PM for Pratim and follows any other name.
    await saveSettings({ name, initials: name === DEFAULT_SETTINGS.name ? DEFAULT_SETTINGS.initials : initials(name) });
  });
  q('[data-goal]').addEventListener('change', async (e) => {
    const v = clamp(Math.round(Number(e.target.value) || 30), 5, 240);
    e.target.value = v;
    await saveSettings({ dailyGoalMinutes: v });
  });
  body.querySelectorAll('[data-theme-pick]').forEach((b) => b.addEventListener('click', async () => {
    await saveSettings({ theme: b.dataset.themePick });
    body.querySelectorAll('[data-theme-pick]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    applyLook(getSettings());
  }));

  q('[data-export]').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Making backup';
    try {
      const r = await exportBackup();
      if (r.result !== 'cancelled') toast(`Backup made with ${r.books} ${r.books === 1 ? 'book' : 'books'}`);
    } catch (err) {
      console.error(err);
      toast('The backup could not be made. Nothing was changed.');
    }
    redraw();
  });
  const fileInput = q('[data-import-file]');
  q('[data-import]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const c = await importBackup(file);
      const got = c.added + c.updated + c.restored;
      toast(got ? `Backup imported. ${c.added} added, ${c.updated} updated, ${c.restored} brought back.` : 'Everything in that backup is already here');
    } catch (err) {
      if (err.message !== 'not-margin') console.error(err);
      toast(err.message === 'not-margin' ? 'That file is not a Margin backup. Nothing was changed.' : 'The backup could not be read. Nothing was changed.');
    }
    redraw();
  });
  body.querySelectorAll('[data-snap]').forEach((b) => b.addEventListener('click', () => downloadSnapshot(b.dataset.snap)));
  body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => { await restoreBook(b.dataset.restore); toast('The book is back on your shelf'); redraw(); }));
  wireVoice(body);
  wireCloud(body, redraw);
}
