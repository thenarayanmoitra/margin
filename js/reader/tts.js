// Listen. Reads aloud with a natural voice that runs inside Margin, or with the plain voice of the iPad.
// Both are free. The natural voices are fetched once and then work offline.
import { getSettings, saveSettings, getMeta, setMeta } from '../db.js';
import { html, icon, toast } from '../ui.js';
import { clamp } from '../util.js';
import * as natural from '../voice/natural.js';
import { planUnits } from '../voice/text.js';
import { openVoices } from '../voice/sheet.js';

import { RATES, canSpeak, listVoices, bestVoice, rateLabel } from '../voice/device.js';
export { RATES, canSpeak, listVoices, bestVoice };

// ---- the reader ----
export function attachListen(reader) {
  const btn = reader.root.querySelector('[data-listen]');
  if ((!canSpeak() && !natural.supported()) || !btn) { if (btn) btn.hidden = true; return; }
  btn.hidden = false;
  const row = btn.parentNode;
  const bar = document.createElement('div');
  bar.className = 'rd-listenbar'; bar.hidden = true;
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Listen');
  bar.innerHTML = html`<button type="button" class="lb-btn lb-main" data-toggle aria-label="Pause">${icon('pause', 18)}<span data-toggle-label>Pause</span></button>
    <button type="button" class="lb-btn" data-speed aria-label="Speed"><span data-speed-label>1.0×</span></button>
    <button type="button" class="lb-btn lb-icon" data-voices aria-label="Choose a voice">${icon('sliders', 18)}</button>
    <button type="button" class="lb-btn" data-stop aria-label="Stop listening">${icon('stop', 16)}<span>Stop</span></button>`;
  row.insertBefore(bar, btn.nextSibling);

  const L = { on: false, paused: false, queue: [], i: 0, token: 0, voice: null, rate: clamp(Number(reader.settings.ttsRate) || 1, 0.8, 1.6), watchdog: null, started: false, lock: null, ci: -1, engine: 'device', wait: false, src: null };
  const q = (s) => bar.querySelector(s);

  function paint() {
    btn.hidden = L.on;
    bar.hidden = !L.on;
    q('[data-toggle]').innerHTML = html`${icon(L.paused ? 'play' : 'pause', 18)}<span>${L.paused ? 'Play' : L.wait ? 'Getting ready' : 'Pause'}</span>`;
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
  const hush = () => { const s = L.src; L.src = null; if (s) { try { s.stop(); } catch (err) { /* already over */ } s.disconnect(); } };
  const quiet = () => { L.token++; clearTimeout(L.watchdog); hush(); natural.drop(); if (canSpeak()) { try { speechSynthesis.cancel(); } catch (err) { /* fine */ } } };

  async function fill(offset) {
    const pg = reader.pg, list = pg.sentencesFrom(offset);
    if (L.engine === 'natural') {
      list.forEach((s, i) => { s.para = i + 1 >= list.length || list[i + 1].start >= pg.blockBounds(s.start).end; });
      L.queue = planUnits(list, pg.text);
    } else L.queue = list;
    L.i = 0; L.ci = reader.ci;
  }
  // Goes straight into the next chapter, or closes the book. False at the very end.
  async function nextChapter() {
    if (reader.ci + 1 >= reader.book.chapters.length) { stop(); if (reader.hooks.bookEnd) reader.hooks.bookEnd(); return false; }
    await reader.nextChapter();
    await fill(0);
    return true;
  }
  // Turns pages until a place is on screen.
  async function bring(offset) {
    const pg = reader.pg;
    if (pg.screenForOffset(offset) === pg.screen + 1) await reader.next({ auto: true });
    if (pg.screenForOffset(offset) !== pg.screen) await reader.goTo(reader.ci, offset);
  }

  async function speakNext() {
    if (!L.on || L.paused || reader.destroyed) return;
    // the reader may have moved to another chapter by hand
    if (L.ci !== reader.ci) await fill(reader.pg.startOffset);
    while (L.i >= L.queue.length) {
      if (!await nextChapter()) return;
      if (!L.on || L.paused) return;
    }
    const s = L.queue[L.i];
    await bring(s.start);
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

  // ---- the natural voice ----

  function ask(unit) {
    if (!unit.clip) { unit.clip = natural.say(unit.text, { voice: getSettings().naturalVoice || 'M5', speed: L.rate }); unit.clip.catch(() => { unit.clip = null; }); }
    return unit.clip;
  }
  // Plays one piece and turns the page in the middle of it when the text runs over.
  function play({ audio, rate }, unit, alive) {
    const ctx = natural.ctx, pg = reader.pg;
    const buf = ctx.createBuffer(1, audio.length, rate);
    buf.copyToChannel(audio, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination);
    const flips = [];
    for (let c = pg.screenForOffset(unit.start) + 1; c * pg.cols < pg.starts.length; c++) {
      const at = pg.starts[c * pg.cols];
      if (at >= unit.end - 4) break;
      flips.push({ at: (at - unit.start) / (unit.end - unit.start) * buf.duration, offset: at });
    }
    const t0 = ctx.currentTime + 0.02;
    src.start(t0);
    L.src = src; L.started = true;
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        if (!alive()) { clearInterval(timer); if (L.src === src) hush(); resolve(); return; }
        const t = ctx.currentTime - t0;                 // stands still while paused
        if (flips.length && t >= flips[0].at) { const f = flips.shift(); if (L.ci === reader.ci && !L.paused) bring(f.offset); }
        if (t >= buf.duration + unit.gap / L.rate) { clearInterval(timer); if (L.src === src) L.src = null; resolve(); }
      }, 40);
    });
  }
  async function speakNatural() {
    const mine = ++L.token;
    const alive = () => L.on && mine === L.token && !reader.destroyed;
    while (alive()) {
      if (L.ci !== reader.ci) await fill(reader.pg.startOffset);     // moved to another chapter by hand
      while (alive() && L.i >= L.queue.length) if (!await nextChapter()) return;
      if (!alive()) return;
      const unit = L.queue[L.i];
      const clip = ask(unit);
      for (const u of L.queue.slice(L.i + 1, L.i + 4)) ask(u);
      const slow = setTimeout(() => { if (alive()) { L.wait = true; paint(); } }, 250);
      let made;
      try { made = await clip; } catch (err) {
        clearTimeout(slow); L.wait = false;
        if (!alive()) return;
        if (err.message === 'dropped') { while (alive() && L.paused) await new Promise((ok) => setTimeout(ok, 150)); continue; }
        console.warn('Voice', err);
        if (!canSpeak()) { stop(); toast('The natural voice could not start'); return; }
        L.engine = 'device'; natural.rest();
        L.voice = bestVoice(await listVoices(), getSettings().ttsVoice);
        await fill(unit.start); paint();
        toast('The natural voice could not start, so the iPad voice is reading');
        speakNext(); return;
      }
      clearTimeout(slow);
      if (!alive()) return;
      if (L.wait) { L.wait = false; paint(); }
      if (L.ci !== reader.ci) continue;
      await bring(unit.start);
      if (!alive()) return;
      reader.drawUnder('speak', unit.start, unit.end, 'rd-speaking');
      await play(made, unit, alive);
      unit.clip = null;
      if (alive()) L.i++;
    }
  }
  const go = () => (L.engine === 'natural' ? speakNatural() : speakNext());

  async function start(offset) {
    natural.wake();                                    // still inside the tap
    const s = getSettings();
    L.engine = 'device';
    if (natural.supported() && s.voiceEngine !== 'device') {
      if (await natural.installed()) {
        if (!natural.tooMuch()) L.engine = 'natural';
        else if (!await getMeta('voiceTooMuch', false)) { await setMeta('voiceTooMuch', true); toast('The natural voice asked too much of this iPad, so the iPad voice is reading', { ms: 6000 }); }
      } else if (!await getMeta('voiceOffer', false)) {
        await setMeta('voiceOffer', true);
        openVoices({ host: reader.els.rd, onListen: () => start(offset) });
        return;
      }
    }
    if (L.engine === 'device' && !canSpeak()) { openVoices({ host: reader.els.rd, onListen: () => start(offset) }); return; }
    if (reader.mode === 'margin' && reader.margin) await reader.margin.leave();
    const voices = L.engine === 'device' ? await listVoices() : [];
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
    reader.setChrome(true);
    go();
    if (L.engine === 'natural') {
      setTimeout(() => { if (L.on && !L.paused && natural.ctx && natural.ctx.state !== 'running') { pause(); toast('Tap Play to start listening'); } }, 1500);
      return;
    }
    // if the browser wants a tap first, say so instead of sitting silent
    setTimeout(() => { if (L.on && !L.paused && !L.started && !speechSynthesis.speaking && !speechSynthesis.pending) { pause(); toast('Tap Play to start listening'); } }, 2500);
  }
  function pause() {
    if (!L.on || L.paused) return;
    L.paused = true;
    if (L.engine === 'natural') { if (natural.ctx) natural.ctx.suspend().catch(() => {}); natural.restSoon(); } else quiet();
    paint(); keepAwake(false);
  }
  function resume() {
    if (!L.on || !L.paused) return;
    L.paused = false; paint(); keepAwake(true);
    if (L.engine === 'natural') { natural.wake(); natural.stay(); } else speakNext();
  }
  function stop() {
    if (!L.on) return;
    L.on = false; L.paused = false; L.wait = false; quiet();
    natural.restSoon(); if (natural.ctx) natural.ctx.suspend().catch(() => {});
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
    again();
  });
  // Says this sentence again, at a new speed or in a new voice.
  function again() {
    if (!L.on) return;
    quiet();
    for (const u of L.queue) u.clip = null;
    if (L.engine === 'natural' || !L.paused) go();
  }
  q('[data-voices]').addEventListener('click', () => {
    const was = L.on && !L.paused, from = L.queue[L.i] ? L.queue[L.i].start : reader.pg.startOffset;
    if (was) pause();
    const before = getSettings();
    openVoices({ host: reader.els.rd, onListen: () => start(from), onClose: () => {
      const now = getSettings();
      if (!L.on || reader.destroyed) return;
      if (now.naturalVoice !== before.naturalVoice || now.voiceEngine !== before.voiceEngine || now.ttsVoice !== before.ttsVoice || (L.engine === 'device') !== (now.voiceEngine === 'device')) { stop(); start(from); } else if (was) resume();
    } });
  });
  // Pause when the app goes to the background.
  const onVis = () => { if (document.hidden) { pause(); if (L.engine === 'natural') natural.rest(); } };
  document.addEventListener('visibilitychange', onVis);
  const onHide = () => { quiet(); natural.rest(); };
  window.addEventListener('pagehide', onHide);
  // the highlight has to be drawn again after the page is laid out afresh
  reader.on('layout', () => { if (L.on && L.queue[L.i]) reader.drawUnder('speak', L.queue[L.i].start, L.queue[L.i].end, 'rd-speaking'); });
  reader.on('destroy', () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', onHide); L.on = false; quiet(); keepAwake(false); natural.rest(); if (natural.ctx) natural.ctx.suspend().catch(() => {}); });
  reader.on('ready', () => { if (reader.query.listen) start(); });

  reader.hooks.listenFrom = (offset) => start(offset);
  reader.listen2 = { state: L, start, pause, resume, stop };
  paint();
}
