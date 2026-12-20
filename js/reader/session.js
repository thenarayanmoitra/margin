// Reading session mode. A set time with the page and nothing else, an ambient sound if wanted,
// a thin line for the time, a chime at the end and a short summary.
import { getSettings, saveSettings } from '../db.js';
import { html, raw, icon, openLayer, switchHtml } from '../ui.js';
import { SoundPlayer, SOUNDS, volumeWord } from '../features/sound.js';
import { openCard, goalNow, goalBanner } from './chapterend.js';
import { go } from '../nav.js';

const LENGTHS = [15, 25, 45, 60];
const plural = (n, one, many) => (n === 1 ? one : many);

export function attachSession(reader) {
  const rd = reader.root.querySelector('.rd');
  const btn = reader.root.querySelector('[data-session]');
  const player = new SoundPlayer();
  let run = null;      // { startedAt, endsAt, minutes, hide, timer, base }
  let line = null, clock = null;

  const defaults = () => ({ minutes: 25, sound: 'rain', volume: 0.45, hideClock: true, ...(getSettings().sessionDefaults || {}) });

  function openStart() {
    const d = defaults();
    if (!SOUNDS.some((s) => s.id === d.sound)) d.sound = 'silence';
    if (!LENGTHS.includes(d.minutes)) d.minutes = 25;
    let previewing = false;
    const sheet = openLayer({
      kind: 'dialog', className: 'ses', label: 'Start a reading session', host: rd,
      onClose: () => { if (!run) player.stop({ fade: 0.4 }); },
      content: html`<p class="label label-gold">Reading session</p>
        <h1 class="ses-title">Just you and the page</h1>
        <p class="ses-text">Everything else hides until the time is up. A soft chime tells you when you are done.</p>
        <p class="ses-label" id="ses-len">How long</p>
        <div class="ses-lengths" role="group" aria-labelledby="ses-len">${LENGTHS.map((n) => html`<button type="button" class="ses-opt" data-len="${n}" aria-pressed="${n === d.minutes}">${n} min</button>`)}</div>
        <p class="ses-label" id="ses-snd">Sound</p>
        <div class="ses-sounds" role="group" aria-labelledby="ses-snd">${SOUNDS.map((s) => html`<button type="button" class="ses-opt ses-sound" data-sound="${s.id}" aria-pressed="${s.id === d.sound}">${icon(s.icon, 22, 1.7)}<span>${s.label}</span></button>`)}</div>
        <div class="ses-vol">${icon('volume', 18)}<input type="range" min="0" max="1" step="0.05" value="${d.volume}" data-vol aria-label="Sound volume"><span data-vol-word>${volumeWord(d.volume)}</span></div>
        <div class="ses-hide"><div><p>Hide the clock and page numbers</p><p>Only a thin line shows the time passing</p></div>${switchHtml('Hide the clock and page numbers', d.hideClock, 'data-hide')}</div>
        <button type="button" class="ses-begin" data-begin>Begin ${d.minutes} minutes</button>
        <p class="ses-tip">Tip. Turn on the Reading Focus on your iPad to keep notifications away.</p>
        <button type="button" class="ses-cancel" data-close>Not now</button>`
    });
    const el = sheet.el;
    const press = (sel, attr, val) => el.querySelectorAll(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === String(val))));
    const vol = el.querySelector('[data-vol]');
    const paintVol = () => { vol.style.setProperty('--v', (d.volume * 100) + '%'); el.querySelector('[data-vol-word]').textContent = volumeWord(d.volume); vol.setAttribute('aria-valuetext', volumeWord(d.volume)); };
    paintVol();
    el.querySelectorAll('[data-len]').forEach((b) => b.addEventListener('click', () => { d.minutes = Number(b.dataset.len); press('[data-len]', 'len', d.minutes); el.querySelector('[data-begin]').textContent = `Begin ${d.minutes} minutes`; }));
    el.querySelectorAll('[data-sound]').forEach((b) => b.addEventListener('click', async () => {
      d.sound = b.dataset.sound; press('[data-sound]', 'sound', d.sound);
      // a short taste of the sound, so the choice is not blind
      previewing = true;
      const ok = await player.play(d.sound, d.volume);
      if (!ok) { d.sound = 'silence'; press('[data-sound]', 'sound', d.sound); reader.say('That sound could not play. Silence is chosen.'); }
    }));
    vol.addEventListener('input', () => { d.volume = Number(vol.value); paintVol(); player.setVolume(d.volume); });
    el.querySelector('[data-hide]').addEventListener('click', (e) => { d.hideClock = !d.hideClock; e.currentTarget.setAttribute('aria-checked', String(d.hideClock)); });
    el.querySelector('[data-begin]').addEventListener('click', async () => {
      player.wake();
      await saveSettings({ sessionDefaults: { minutes: d.minutes, sound: d.sound, volume: d.volume, hideClock: d.hideClock } });
      begin(d, previewing && player.id === d.sound && !!player.src);
      sheet.close();
    });
  }

  function begin(d, alreadyPlaying) {
    const now = Date.now();
    const t = reader.tracker;
    run = { startedAt: now, endsAt: now + d.minutes * 60000, minutes: d.minutes, hide: d.hideClock, sound: d.sound, base: { seconds: t ? t.activeSeconds : 0, pages: t ? t.rec.pagesTurned : 0, words: t ? t.rec.wordsRead : 0 } };
    if (!alreadyPlaying) player.play(d.sound, d.volume).then((ok) => { if (!ok) reader.say('The sound could not play. The session goes on in silence.'); });
    line = document.createElement('div'); line.className = 'ses-line'; line.innerHTML = '<span></span>';
    line.setAttribute('role', 'progressbar'); line.setAttribute('aria-label', 'Session time'); line.setAttribute('aria-valuemin', '0'); line.setAttribute('aria-valuemax', String(d.minutes));
    rd.appendChild(line);
    if (!d.hideClock) { clock = document.createElement('p'); clock.className = 'ses-clock'; rd.appendChild(clock); }
    rd.classList.add('in-session');
    rd.classList.toggle('ses-hide-numbers', d.hideClock);
    btn.setAttribute('aria-pressed', 'true');
    btn.setAttribute('aria-label', 'Reading session is running');
    reader.setChrome(false);
    reader.say(`Session started. ${d.minutes} minutes.`);
    tick();
    run.timer = setInterval(tick, 1000);
  }

  function tick() {
    if (!run) return;
    const now = Date.now();
    const p = Math.min(1, (now - run.startedAt) / (run.endsAt - run.startedAt));
    line.firstChild.style.width = (p * 100).toFixed(2) + '%';
    const left = Math.max(0, Math.ceil((run.endsAt - now) / 60000));
    line.setAttribute('aria-valuenow', String(run.minutes - left));
    if (clock) clock.textContent = left <= 1 ? 'Under a minute left' : `${left} min left`;
    if (now >= run.endsAt) finish(true);
  }

  async function finish(timeUp) {
    if (!run) return;
    const done = run; run = null;
    clearInterval(done.timer);
    if (line) { line.remove(); line = null; }
    if (clock) { clock.remove(); clock = null; }
    rd.classList.remove('in-session', 'ses-hide-numbers');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', 'Start a reading session');
    player.stop();
    if (reader.destroyed) return;
    if (timeUp) player.chime();
    const t = reader.tracker;
    const seconds = Math.max(0, (t ? t.activeSeconds : 0) - done.base.seconds);
    const pages = Math.max(0, (t ? t.rec.pagesTurned : 0) - done.base.pages);
    const words = Math.max(0, (t ? t.rec.wordsRead : 0) - done.base.words);
    const minutes = Math.round(seconds / 60);
    const sat = Math.max(1, Math.round((Date.now() - done.startedAt) / 60000));
    const goal = await goalNow(reader);
    if (reader.destroyed) return;
    const card = openCard(reader, {
      label: 'Session complete',
      content: html`<div class="ce-in">
        <div class="ce-kicker rise"><span aria-hidden="true"></span><span>${timeUp ? 'Session complete' : 'Session ended'}</span><span aria-hidden="true"></span></div>
        <h1 class="ce-title rise r2">${timeUp ? `${done.minutes} minutes, done` : `${sat} ${plural(sat, 'minute', 'minutes')} with the page`}</h1>
        <p class="ce-sub">${reader.book.title} · ${goal.minutes} of ${goal.goal} minutes read today</p>
        <div class="ce-tiles ce-tiles-3 rise r3">
          <div class="ce-tile"><p>${minutes}</p><p>active ${plural(minutes, 'minute', 'minutes')}</p></div>
          <div class="ce-tile"><p>${pages}</p><p>${plural(pages, 'page', 'pages')}</p></div>
          <div class="ce-tile"><p>${words.toLocaleString('en-GB')}</p><p>${plural(words, 'word', 'words')}</p></div>
        </div>
        ${goal.justMet ? goalBanner(goal) : ''}
        <div class="ce-actions"><button type="button" class="ce-next ce-next-one" data-close autofocus><span>Keep reading</span></button>
          <button type="button" class="ce-later" data-later>Done for today</button></div>
      </div>`
    });
    card.el.querySelector('[data-later]').addEventListener('click', () => { card.close(); go('#/library'); });
    reader.say(timeUp ? 'Session complete' : 'Session ended');
  }

  function openRunning() {
    const left = Math.max(0, Math.ceil((run.endsAt - Date.now()) / 60000));
    const sheet = openLayer({
      kind: 'dialog', className: 'ses ses-small', label: 'Reading session', host: rd,
      content: html`<p class="label label-gold">Reading session</p>
        <h1 class="ses-title">${run.hide ? 'Your session is running' : left <= 1 ? 'Under a minute left' : `${left} minutes left`}</h1>
        <p class="ses-text">${run.hide ? 'The clock is hidden, as you asked. The thin line at the top shows the time passing.' : 'The thin line at the top shows the time passing.'}</p>
        <button type="button" class="ses-begin" data-close autofocus>Keep reading</button>
        <button type="button" class="ses-cancel" data-end>End session now</button>`
    });
    sheet.el.querySelector('[data-end]').addEventListener('click', () => { sheet.close(); finish(false); });
  }

  btn.hidden = false;
  btn.addEventListener('click', () => (run ? openRunning() : openStart()));
  const onVis = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', onVis);
  reader.on('destroy', async () => {
    document.removeEventListener('visibilitychange', onVis);
    if (run) { clearInterval(run.timer); run = null; }
    await player.destroy();
  });
  reader.session = { get running() { return !!run; }, player, finish, start: openStart, get run() { return run; } };
}
