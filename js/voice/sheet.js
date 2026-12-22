// The sheet where a reading voice is heard, chosen and fetched, and its rows in settings.
import { getSettings, saveSettings } from '../db.js';
import { bus } from '../bus.js';
import { html, icon, openLayer, confirmDialog } from '../ui.js';
import * as natural from './natural.js';
import { RATES, canSpeak, listVoices, scoreVoice, rateLabel } from './device.js';

const MB = (n) => Math.round(n / 1048576);

// The samples go through Web Audio. Safari will not play a saved file through an audio element.
let clip = null, asked = 0;
const stopClip = () => { asked++; const c = clip; clip = null; if (c) { c.onended = null; try { c.stop(); } catch (err) { /* already over */ } c.disconnect(); } };
async function playClip(id, over) {
  const ctx = natural.wake();                          // still inside the tap
  stopClip();
  const mine = asked;
  try {
    const res = await fetch(`assets/voices/${id}.m4a`);
    if (!res.ok || !ctx) throw new Error('no sample');
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    if (mine !== asked) return;
    clip = ctx.createBufferSource();
    clip.buffer = buf; clip.connect(ctx.destination);
    clip.onended = () => { clip = null; over(); };
    clip.start();
  } catch (err) { if (mine === asked) over(); }
}

export function openVoices({ host, onListen, onClose } = {}) {
  let have = false, playing = null;
  const sheet = openLayer({
    kind: 'sheet', className: 'sheet-tall voices', label: 'Reading voice', host,
    content: html`<div class="sheet-head"><h1 class="sheet-title">Reading voice</h1><button type="button" class="pill-btn" data-close>Done</button></div><div data-body></div>`,
    onClose: () => { off(); stopClip(); if (onClose) onClose(); }
  });
  const body = sheet.el.querySelector('[data-body]');
  const chosen = () => { const s = getSettings(); return s.voiceEngine === 'device' ? 'device' : (s.naturalVoice || 'M5'); };

  const status = () => {
    const f = natural.fetching;
    if (!natural.supported()) return html`<p class="vo-note">This browser cannot run the natural voices. The voice of the device is used instead.</p>`;
    if (have) return html`<div class="vo-act"><button type="button" class="btn btn-ink" data-listen-now>${onListen ? 'Start listening' : 'Done'}</button></div>`;
    if (f.on) {
      const p = Math.round(f.done / f.total * 100);
      return html`<div class="vo-get"><div class="vo-get-row"><p>Getting the voices</p><p>${MB(f.done)} of ${MB(f.total)} MB</p></div>
        <div class="vo-bar" role="progressbar" aria-label="Download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}"><span style="width:${p}%"></span></div>
        <div class="vo-get-row"><p class="vo-note">Keep Margin open until it is done. You can stop and carry on later.</p><button type="button" class="btn btn-ghost" data-stop-get>Stop</button></div></div>`;
    }
    return html`<div class="vo-get">${f.error ? html`<p class="vo-error" role="alert">${f.error}</p>` : ''}
      <button type="button" class="btn btn-ink vo-get-btn" data-get>${f.done > 0 ? 'Carry on with the download' : 'Get the natural voices'}</button>
      <p class="vo-note">${MB(natural.TOTAL)} MB, once, best over Wi Fi. All ten voices are included, nothing is sent anywhere while you listen, and they work offline.</p></div>`;
  };
  const row = (v) => html`<li class="vo-row ${chosen() === v.id ? 'on' : ''}">
    <button type="button" class="vo-play" data-play="${v.id}" aria-label="${playing === v.id ? 'Stop the sample' : `Hear ${v.name}`}">${icon(playing === v.id ? 'stop' : 'play', 18)}</button>
    <button type="button" class="vo-pick" data-pick="${v.id}" aria-pressed="${String(chosen() === v.id)}"><span><span class="vo-name">${v.name}</span><span class="vo-about">${v.about}</span></span>${chosen() === v.id ? icon('check', 20, 2.2) : ''}</button></li>`;
  const draw = () => {
    const top = sheet.el.scrollTop;
    body.innerHTML = html`<p class="vo-lead">Tap play to hear each one read a line of Walden, then pick the one you want in your ear.</p>
      <ul class="vo-list">${natural.VOICES.map(row)}</ul>
      <div data-status aria-live="polite">${status()}</div>
      ${canSpeak() ? html`<ul class="vo-list vo-plain"><li class="vo-row ${chosen() === 'device' ? 'on' : ''}"><button type="button" class="vo-pick" data-pick="device" aria-pressed="${String(chosen() === 'device')}"><span><span class="vo-name">The iPad voice</span><span class="vo-about">Plain and robotic, but needs no download</span></span>${chosen() === 'device' ? icon('check', 20, 2.2) : ''}</button></li></ul>` : ''}
      ${have ? html`<button type="button" class="vo-remove" data-remove>Remove the voices and free ${MB(natural.TOTAL)} MB</button>` : ''}`;
    sheet.el.scrollTop = top;
  };
  const refresh = async () => { have = await natural.installed(); draw(); };
  // only the progress part is drawn again while the files arrive
  let wasOn = natural.fetching.on;
  const off = bus.on('voice', () => {
    const on = natural.fetching.on;
    if (on !== wasOn) { wasOn = on; refresh(); return; }
    const el = body.querySelector('[data-status]');
    if (el && on) el.innerHTML = status();
  });

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.play) {
      const id = b.dataset.play;
      if (playing === id) { stopClip(); playing = null; } else {
        playing = id;
        playClip(id, () => { playing = null; draw(); });
      }
      draw();
    } else if (b.dataset.pick) {
      const id = b.dataset.pick;
      await saveSettings(id === 'device' ? { voiceEngine: 'device' } : { voiceEngine: 'natural', naturalVoice: id });
      if (id !== 'device') natural.tryAgain();
      draw();
      if (id === 'device' && onListen && !have) { onClose = null; sheet.close(); onListen(); }
    } else if (b.dataset.get !== undefined) {
      if (chosen() === 'device') await saveSettings({ voiceEngine: 'natural' });
      natural.download();
    } else if (b.dataset.stopGet !== undefined) { if (natural.fetching.stop) natural.fetching.stop(); }
    else if (b.dataset.listenNow !== undefined) { natural.wake(); stopClip(); if (onListen) onClose = null; sheet.close(); if (onListen) onListen(); }
    else if (b.dataset.remove !== undefined) {
      if (await confirmDialog({ title: 'Remove the natural voices?', body: 'Your books and notes are not touched. You can fetch the voices again at any time.', confirm: 'Remove' })) { await natural.removeVoices(); refresh(); }
    }
  });
  refresh();
  return sheet;
}

// ---- settings ----

const current = (s) => (s.voiceEngine === 'device' || !natural.supported() ? 'The iPad voice' : `${natural.voiceById(s.naturalVoice).name}. ${natural.voiceById(s.naturalVoice).about}`);
export const voiceRow = (s) => html`<div class="set-row"><div class="set-row-main"><p class="set-row-title">Reading voice</p><p class="set-row-sub" data-voice-now>${current(s)}</p></div>
    <div class="set-row-actions"><button type="button" class="btn btn-ghost" data-voices>Hear and choose</button></div></div>
  <div class="set-row"><div class="set-row-main"><p class="set-row-title">Listen speed</p><p class="set-row-sub">From 0.8 to 1.6. You can also change it while listening.</p></div>
    <select class="field field-small" data-rate aria-label="Listen speed">${RATES.map((r) => html`<option value="${r}" ${Number(s.ttsRate || 1) === r ? 'selected' : ''}>${rateLabel(r)}</option>`)}</select></div>
  ${canSpeak() ? html`<div class="set-row" data-device-row ${s.voiceEngine === 'device' ? '' : 'hidden'}><div class="set-row-main"><p class="set-row-title">Which iPad voice</p><p class="set-row-sub">iPadOS only lets web apps use its plain voices. The natural voices sound far better.</p></div>
    <select class="field field-select" data-voice aria-label="Which iPad voice"><option value="">Best English voice</option></select></div>` : ''}`;

export async function wireVoice(body) {
  body.querySelector('[data-voices]').addEventListener('click', () => openVoices({ onClose: () => {
    const s = getSettings(), now = body.querySelector('[data-voice-now]'), dev = body.querySelector('[data-device-row]');
    if (now) now.textContent = current(s);
    if (dev) dev.hidden = s.voiceEngine !== 'device';
  } }));
  const rate = body.querySelector('[data-rate]');
  rate.addEventListener('change', () => saveSettings({ ttsRate: Number(rate.value) || 1 }));
  const select = body.querySelector('[data-voice]');
  if (!select) return;
  const s = getSettings();
  const english = (await listVoices()).filter((v) => scoreVoice(v) >= 0).sort((a, b) => scoreVoice(b) - scoreVoice(a) || a.name.localeCompare(b.name));
  for (const v of english) {
    const o = document.createElement('option');
    o.value = v.voiceURI; o.textContent = `${v.name} (${v.lang})`;
    if (v.voiceURI === s.ttsVoice) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener('change', () => saveSettings({ ttsVoice: select.value || null }));
}
