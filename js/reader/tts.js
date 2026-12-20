// Listen, read aloud with the voices on the device. Uses the Web Speech API only, so it costs nothing.
import { getSettings, saveSettings } from '../db.js';
import { html, icon, toast } from '../ui.js';
import { clamp } from '../util.js';

export const RATES = [0.8, 1, 1.2, 1.4, 1.6];
export const canSpeak = () => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const rateLabel = (r) => `${Number(r).toFixed(1)}×`;

// The list arrives late on some browsers, so wait a moment for it.
export function listVoices() {
  if (!canSpeak()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; speechSynthesis.removeEventListener('voiceschanged', finish); resolve(speechSynthesis.getVoices()); };
    speechSynthesis.addEventListener('voiceschanged', finish);
    setTimeout(finish, 1200);
  });
}

// Higher is better. English first, then the fuller voices, then British, Indian and American English.
function score(v) {
  const lang = (v.lang || '').replace('_', '-').toLowerCase();
  if (!lang.startsWith('en')) return -1;
  let s = 10;
  if (/premium/i.test(v.name)) s += 40; else if (/enhanced/i.test(v.name)) s += 30; else if (/siri|natural|neural/i.test(v.name)) s += 20;
  if (/compact|eloquence/i.test(v.name) || /eloquence/i.test(v.voiceURI || '')) s -= 6;
  if (v.localService) s += 4;
  s += lang === 'en-gb' ? 3 : lang === 'en-in' ? 2 : lang === 'en-us' ? 1 : 0;
  if (v.default) s += 1;
  return s;
}
export function bestVoice(voices, savedUri) {
  if (savedUri) { const v = voices.find((x) => x.voiceURI === savedUri); if (v) return v; }
  const english = voices.filter((v) => score(v) >= 0).sort((a, b) => score(b) - score(a));
  return english[0] || voices.find((v) => v.default) || voices[0] || null;
}

// ---- settings ----
export const voiceRow = (s) => (canSpeak()
  ? html`<div class="set-row"><div class="set-row-main"><p class="set-row-title">Listen voice</p><p class="set-row-sub">Better voices can be downloaded in the iPad settings under Accessibility, Spoken Content, Voices.</p></div>
      <select class="field field-select" data-voice aria-label="Listen voice"><option value="">Best English voice</option></select></div>
    <div class="set-row"><div class="set-row-main"><p class="set-row-title">Listen speed</p><p class="set-row-sub">From 0.8 to 1.6. You can also change it while listening.</p></div>
      <div class="set-row-actions"><select class="field field-small" data-rate aria-label="Listen speed">${RATES.map((r) => html`<option value="${r}" ${Number(s.ttsRate || 1) === r ? 'selected' : ''}>${rateLabel(r)}</option>`)}</select>
      <button type="button" class="btn btn-ghost" data-voice-test>Hear it</button></div></div>`
  : html`<div class="set-row"><div class="set-row-main"><p class="set-row-title">Listen</p><p class="set-row-sub">This browser cannot read aloud. Listen works in Safari on iPad, iPhone and Mac, and in Chrome.</p></div></div>`);

export async function wireVoice(body) {
  const select = body.querySelector('[data-voice]');
  if (!select) return;
  const voices = await listVoices();
  const s = getSettings();
  const english = voices.filter((v) => score(v) >= 0).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  const others = voices.filter((v) => score(v) < 0).sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
  for (const v of [...english, ...others]) {
    const o = document.createElement('option');
    o.value = v.voiceURI; o.textContent = `${v.name} (${v.lang})`;
    if (v.voiceURI === s.ttsVoice) o.selected = true;
    select.appendChild(o);
  }
  select.addEventListener('change', () => saveSettings({ ttsVoice: select.value || null }));
  const rate = body.querySelector('[data-rate]');
  rate.addEventListener('change', () => saveSettings({ ttsRate: Number(rate.value) || 1 }));
  body.querySelector('[data-voice-test]').addEventListener('click', () => {
    const u = new SpeechSynthesisUtterance('I went to the woods because I wished to live deliberately.');
    const v = bestVoice(voices, select.value || null);
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = Number(rate.value) || 1;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

// ---- the reader ----
export function attachListen(reader) {
  const btn = reader.root.querySelector('[data-listen]');
  if (!canSpeak() || !btn) { if (btn) btn.hidden = true; return; }
  btn.hidden = false;
  const row = btn.parentNode;
  const bar = document.createElement('div');
  bar.className = 'rd-listenbar'; bar.hidden = true;
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Listen');
  bar.innerHTML = html`<button type="button" class="lb-btn lb-main" data-toggle aria-label="Pause">${icon('pause', 18)}<span data-toggle-label>Pause</span></button>
    <button type="button" class="lb-btn" data-speed aria-label="Speed"><span data-speed-label>1.0×</span></button>
    <button type="button" class="lb-btn" data-stop aria-label="Stop listening">${icon('stop', 16)}<span>Stop</span></button>`;
  row.insertBefore(bar, btn.nextSibling);

  const L = { on: false, paused: false, queue: [], i: 0, token: 0, voice: null, rate: clamp(Number(reader.settings.ttsRate) || 1, 0.8, 1.6), watchdog: null, started: false, lock: null, ci: -1 };
  const q = (s) => bar.querySelector(s);

  function paint() {
    btn.hidden = L.on;
    bar.hidden = !L.on;
    q('[data-toggle]').innerHTML = html`${icon(L.paused ? 'play' : 'pause', 18)}<span>${L.paused ? 'Play' : 'Pause'}</span>`;
    q('[data-toggle]').setAttribute('aria-label', L.paused ? 'Play' : 'Pause');
    q('[data-speed-label]').textContent = rateLabel(L.rate);
    q('[data-speed]').setAttribute('aria-label', `Speed ${rateLabel(L.rate)}. Tap to change`);
    reader.els.rd.classList.toggle('listening', L.on);
  }
  async function keepAwake(on) {
    try {
      if (on && !L.lock && navigator.wakeLock) { L.lock = await navigator.wakeLock.request('screen'); L.lock.addEventListener('release', () => { L.lock = null; }); }
      if (!on && L.lock) { const l = L.lock; L.lock = null; await l.release(); }
    } catch (err) { L.lock = null; }
  }
  const quiet = () => { L.token++; clearTimeout(L.watchdog); try { speechSynthesis.cancel(); } catch (err) { /* fine */ } };

  async function fill(offset) {
    L.queue = reader.pg.sentencesFrom(offset);
    L.i = 0; L.ci = reader.ci;
  }

  async function speakNext() {
    if (!L.on || L.paused || reader.destroyed) return;
    // the reader may have moved to another chapter by hand
    if (L.ci !== reader.ci) await fill(reader.pg.startOffset);
    while (L.i >= L.queue.length) {
      const last = reader.ci + 1 >= reader.book.chapters.length;
      if (last) { stop(); toast('You reached the end of this book'); return; }
      await reader.openChapter(reader.ci + 1, 0, { enter: 1 });
      await fill(0);
      if (!L.on || L.paused) return;
    }
    const s = L.queue[L.i];
    // turn pages until the sentence is on screen
    let guard = 0;
    while (reader.pg.screenForOffset(s.start) > reader.pg.screen && guard++ < 6) await reader.next();
    if (reader.pg.screenForOffset(s.start) !== reader.pg.screen) await reader.goTo(reader.ci, s.start);
    if (!L.on || L.paused) return;
    reader.drawUnder('speak', s.start, s.end, 'rd-speaking');
    const mine = ++L.token;
    const u = new SpeechSynthesisUtterance(s.text);
    if (L.voice) { u.voice = L.voice; u.lang = L.voice.lang; } else u.lang = 'en-GB';
    u.rate = L.rate;
    const next = () => { if (mine !== L.token) return; clearTimeout(L.watchdog); L.i++; speakNext(); };
    u.onstart = () => { if (mine === L.token) L.started = true; };
    u.onend = next;
    u.onerror = (e) => { if (mine !== L.token) return; if (e.error === 'interrupted' || e.error === 'canceled') return; if (e.error === 'not-allowed') { pause(); toast('Tap Play to start listening'); return; } next(); };
    L.current = u;   // kept so the browser does not drop it mid sentence
    clearTimeout(L.watchdog);
    // some browsers never say a sentence has ended, so move on after a generous wait
    L.watchdog = setTimeout(() => { if (mine === L.token && L.on && !L.paused && !speechSynthesis.speaking) next(); }, 4000 + s.text.length * 110 / L.rate);
    try { speechSynthesis.speak(u); } catch (err) { next(); }
  }

  async function start(offset) {
    if (reader.mode === 'margin' && reader.margin) await reader.margin.leave();
    const voices = await listVoices();
    L.voice = bestVoice(voices, getSettings().ttsVoice);
    L.rate = clamp(Number(getSettings().ttsRate) || 1, 0.8, 1.6);
    quiet();
    L.on = true; L.paused = false; L.started = false;
    const from = offset === undefined || offset === null ? reader.pg.startOffset : offset;
    if (reader.pg.screenForOffset(from) !== reader.pg.screen) await reader.goTo(reader.ci, from);
    await fill(from);
    paint();
    keepAwake(true);
    reader.say('Listening');
    speakNext();
    // if the browser wants a tap first, say so instead of sitting silent
    setTimeout(() => { if (L.on && !L.paused && !L.started && !speechSynthesis.speaking && !speechSynthesis.pending) { pause(); toast('Tap Play to start listening'); } }, 2500);
  }
  function pause() {
    if (!L.on || L.paused) return;
    L.paused = true; quiet(); paint(); keepAwake(false);
  }
  function resume() {
    if (!L.on || !L.paused) return;
    L.paused = false; paint(); keepAwake(true); speakNext();
  }
  function stop() {
    if (!L.on) return;
    L.on = false; L.paused = false; quiet();
    reader.clearUnder('speak');
    paint(); keepAwake(false);
    reader.say('Listening stopped');
  }

  btn.addEventListener('click', () => start());
  q('[data-toggle]').addEventListener('click', () => (L.paused ? resume() : pause()));
  q('[data-stop]').addEventListener('click', () => { stop(); btn.focus({ preventScroll: true }); });
  q('[data-speed]').addEventListener('click', async () => {
    const k = RATES.findIndex((r) => Math.abs(r - L.rate) < 0.01);
    L.rate = RATES[(k + 1) % RATES.length];
    await saveSettings({ ttsRate: L.rate });
    reader.settings = getSettings();
    paint();
    if (L.on && !L.paused) { quiet(); speakNext(); }   // say this sentence again at the new speed
  });
  // Pause when the app goes to the background.
  const onVis = () => { if (document.hidden) pause(); };
  document.addEventListener('visibilitychange', onVis);
  const onHide = () => quiet();
  window.addEventListener('pagehide', onHide);
  // the highlight has to be drawn again after the page is laid out afresh
  reader.on('layout', () => { if (L.on && L.queue[L.i]) reader.drawUnder('speak', L.queue[L.i].start, L.queue[L.i].end, 'rd-speaking'); });
  reader.on('destroy', () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onHide); L.on = false; quiet(); keepAwake(false); });
  reader.on('ready', () => { if (reader.query.listen) start(); });

  reader.hooks.listenFrom = (offset) => start(offset);
  reader.listen2 = { state: L, start, pause, resume, stop };
  paint();
}
