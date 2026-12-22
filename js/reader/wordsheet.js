// The sheet that opens when a word is tapped, and the smaller one for a passage or a highlight.
import { html, icon, toast, openLayer, promptDialog } from '../ui.js';
import { db, put, patch, remove, restore } from '../db.js';
import { lookup, cleanWord, bumpLookup } from '../features/dictionary.js';
import { newSrs } from '../features/srs.js';
import { COLORS } from './highlights.js';
import { go } from '../nav.js';

// Keeps a long sentence short around the word and returns it in three parts.
export function clipSentence(sentence, word) {
  const s = String(sentence || '').replace(/\s+/g, ' ').trim();
  const low = s.toLowerCase(), w = String(word || '').toLowerCase();
  let i = -1, from = 0;
  while (w && (i = low.indexOf(w, from)) !== -1) {
    const a = low[i - 1] || ' ', b = low[i + w.length] || ' ';
    if (!/[\p{L}\p{N}]/u.test(a) && !/[\p{L}\p{N}]/u.test(b)) break;
    from = i + 1;
  }
  if (i === -1) return { before: s.length > 180 ? s.slice(0, 178).replace(/\s+\S*$/, '') + '…' : s, word: '', after: '' };
  let start = 0, end = s.length;
  if (s.length > 180) {
    if (i > 95) { start = s.indexOf(' ', i - 95); start = start === -1 || start > i ? i : start + 1; }
    if (s.length - (i + w.length) > 70) { end = s.lastIndexOf(' ', i + w.length + 70); if (end < i + w.length) end = i + w.length; }
  }
  return {
    before: (start > 0 ? '…' : '') + s.slice(start, i),
    word: s.slice(i, i + w.length),
    after: s.slice(i + w.length, end).replace(/[,;:\s]+$/, '') + (end < s.length ? '…' : '')
  };
}

export function speakWord(text) {
  if (!('speechSynthesis' in window) || !window.SpeechSynthesisUtterance) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB';
    u.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return true;
  } catch (err) { return false; }
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (err) { /* older way below */ }
  const t = document.createElement('textarea');
  t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-999px;top:0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
  t.remove();
  return ok;
}

// Hides the reading chrome, shows where you are, and lifts the page so the chosen text is not under the sheet.
function present(reader, handle, range) {
  const { rd, stage, view } = reader.els;
  let where = rd.querySelector('.rd-where');
  if (!where) { where = document.createElement('p'); where.className = 'rd-where'; where.setAttribute('aria-hidden', 'true'); rd.appendChild(where); }
  where.textContent = `${reader.book.title} · page ${reader.page}`;
  rd.classList.add('sheet-open');
  reader.sel.open = true;
  const lift = () => {
    const rects = reader.pg.screenRects(range.start, range.end);
    if (!rects.length) return;
    stage.style.transform = '';
    const top = view.getBoundingClientRect().top;
    const first = rects[0], last = rects[rects.length - 1];
    const sheetTop = rd.clientHeight - handle.el.offsetHeight;
    let shift = Math.max(0, Math.round(top + last.top + last.height + 34 - sheetTop));
    shift = Math.min(shift, Math.max(0, Math.round(top + first.top - 64)));
    stage.style.transform = shift ? `translateY(${-shift}px)` : '';
  };
  requestAnimationFrame(lift);
  return {
    lift,
    done() {
      rd.classList.remove('sheet-open');
      stage.style.transform = '';
      reader.sel.open = false;
      reader.sel.clear();
      reader.swallowUntil = performance.now() + 350;
    }
  };
}

const swatchRow = (current) => html`<span class="ws-hl-label">Highlight</span>${COLORS.map((c) => html`<button type="button" class="ws-swatch" data-color="${c.id}" aria-label="${c.name}" aria-pressed="${current === c.id ? 'true' : 'false'}" style="background:${c.hex}"></button>`)}`;
const paintSwatches = (el, current) => el.querySelectorAll('[data-color]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === current)));

async function editNote(reader, getMark, ensureMark) {
  const cur = getMark();
  const text = await promptDialog({
    title: cur && cur.note ? 'Edit your note' : 'Add a note',
    value: cur && cur.note ? cur.note : '', multiline: true, confirm: 'Save note',
    placeholder: 'What do you want to remember about this line', inputLabel: 'Your note'
  });
  if (text === null) return null;
  const mark = cur || await ensureMark();
  if (!mark) return null;
  await reader.marks.update(mark.id, { note: text });
  reader.say(text ? 'Note saved' : 'Note removed');
  return text;
}

// ---- a single word ----
export async function openWordSheet(reader, sel) {
  const { pg, book } = reader;
  const shown = pg.text.slice(sel.start, sel.end);
  const asked = cleanWord(shown);
  if (!asked) { reader.sel.clear(); return; }
  const sentence = pg.sentenceAround(sel.start, sel.end);
  const clip = clipSentence(sentence.text, shown);
  const sentenceText = clip.before + clip.word + clip.after;
  const getMark = () => reader.marks.exact(sel.start, sel.end);
  let saved = (await db.words.where('word').equals(asked).toArray()).find((w) => !w.deletedAt) || null;
  let entry = null;

  const handle = openLayer({
    kind: 'sheet', label: 'Word details', className: 'word-sheet', host: reader.els.rd,
    content: html`
      <div class="ws-head">
        <div class="ws-head-main">
          <h1 class="ws-word" data-word>${asked}</h1>
          <div class="ws-meta">
            <span data-phon></span><span aria-hidden="true" data-dot hidden>·</span><span class="ws-pos" data-pos></span>
            <button type="button" class="ws-speak" data-speak aria-label="Hear it spoken">${icon('speaker', 17)}</button>
          </div>
        </div>
        <button type="button" class="ws-done" data-close>Done</button>
      </div>
      <div class="ws-meaning" data-meaning aria-live="polite"><p class="ws-wait">Looking it up</p></div>
      <div class="ws-sentence">
        <p class="ws-sentence-label">Your sentence, saved with the word</p>
        <p class="ws-sentence-text">${clip.before}<strong>${clip.word}</strong>${clip.after}</p>
      </div>
      <div class="ws-actions">
        <button type="button" class="ws-save" data-save aria-pressed="false"></button>
        <a class="ws-find" href="#/search?q=${encodeURIComponent(asked)}">${icon('search', 18)}Find in my library</a>
      </div>
      <div class="ws-row" data-row>
        ${swatchRow(getMark() ? getMark().color : null)}
        <span class="ws-space"></span>
        <button type="button" class="ws-chip" data-note>${icon('pencil', 17)}<span data-note-label>Add note</span></button>
        <button type="button" class="ws-chip" data-read>${icon('play', 17)}Read from here</button>
      </div>`,
    onClose: () => stageCtl.done()
  });
  handle.wrap.classList.add('layer-soft');
  const el = handle.el;
  const stageCtl = present(reader, handle, sel);
  const q = (s) => el.querySelector(s);
  if (!('speechSynthesis' in window)) q('[data-speak]').hidden = true;
  if (!reader.hooks.listenFrom) q('[data-read]').hidden = true;

  const paintSave = () => {
    const b = q('[data-save]');
    b.setAttribute('aria-pressed', String(!!saved));
    b.innerHTML = html`${icon(saved ? 'check' : 'plus', 19, 2.2)}${saved ? 'Saved to word vault' : 'Save to word vault'}`;
  };
  const paintNote = () => { const m = getMark(); q('[data-note-label]').textContent = m && m.note ? 'Edit note' : 'Add note'; };
  paintSave(); paintNote();

  const ownMeaning = () => { const t = q('[data-own]'); return t ? t.value.trim() : ''; };
  const paintMeaning = () => {
    const box = q('[data-meaning]');
    const e = entry || {};
    const have = saved && saved.meaning ? saved : (e.status === 'ok' ? e : null);
    if (have) {
      q('[data-word]').textContent = have.word || asked;
      q('[data-phon]').textContent = have.phonetic || '';
      q('[data-pos]').textContent = have.partOfSpeech || '';
      q('[data-dot]').hidden = !(have.phonetic && have.partOfSpeech);
      const more = e.status === 'ok' && e.more ? e.more.filter((m) => m.meaning !== have.meaning) : [];
      box.innerHTML = html`<p class="ws-def">${have.meaning}</p>${have.origin ? html`<p class="ws-origin">${have.origin}</p>` : ''}
        ${more.length ? html`<button type="button" class="link-btn ws-more-btn" data-more aria-expanded="false">${more.length === 1 ? '1 more meaning' : more.length + ' more meanings'}</button>
        <ol class="ws-more" data-more-list hidden>${more.map((m) => html`<li><em>${m.partOfSpeech}</em> ${m.meaning}</li>`)}</ol>` : ''}`;
      const mb = box.querySelector('[data-more]');
      if (mb) mb.addEventListener('click', () => { const l = box.querySelector('[data-more-list]'); l.hidden = !l.hidden; mb.setAttribute('aria-expanded', String(!l.hidden)); stageCtl.lift(); });
    } else if (e.status) {
      box.innerHTML = html`<p class="ws-def ws-def-soft">${e.status === 'offline' ? 'The dictionary needs a connection' : 'No meaning found for this word'}</p>
        <p class="ws-origin">You can still save it with its sentence. Type a meaning of your own if you like.</p>
        <textarea class="field ws-own" rows="2" data-own placeholder="Type a meaning" aria-label="Your own meaning"></textarea>`;
      box.querySelector('[data-own]').addEventListener('change', async () => { if (saved) saved = await patch('words', saved.id, { meaning: ownMeaning() }); });
    }
    stageCtl.lift();
  };
  if (saved && saved.meaning) paintMeaning();

  lookup(asked).then(async (res) => {
    entry = res;
    if (!document.contains(el)) return;
    paintMeaning();
    await bumpLookup(asked);
    if (saved) {
      const fill = res.status === 'ok' && !saved.meaning ? { meaning: res.meaning, phonetic: res.phonetic, partOfSpeech: res.partOfSpeech, origin: res.origin } : {};
      saved = await patch('words', saved.id, { lookupCount: (saved.lookupCount || 0) + 1, ...fill }, { quiet: true });
      paintMeaning();
    }
  });

  q('[data-speak]').addEventListener('click', () => speakWord(q('[data-word]').textContent));
  q('[data-save]').addEventListener('click', async () => {
    if (saved) {
      const id = saved.id;
      await remove('words', id);
      saved = null;
      toast('Removed from your word vault', { action: 'Undo', onAction: async () => { await restore('words', id); await reader.marks.refresh(); } });
    } else {
      const e = entry && entry.status === 'ok' ? entry : {};
      const old = (await db.words.where('word').equals(asked).toArray())[0];
      const fields = {
        word: asked, phonetic: e.phonetic || '', partOfSpeech: e.partOfSpeech || '', meaning: e.meaning || ownMeaning(), origin: e.origin || '',
        sentence: sentenceText, bookId: book.id, chapterIndex: reader.ci, offset: sel.start, length: sel.end - sel.start
      };
      saved = old
        ? await put('words', { ...old, ...fields, meaning: fields.meaning || old.meaning || '', deletedAt: null })
        : await put('words', { ...fields, srs: newSrs(), lookupCount: 1 });
    }
    paintSave();
    await reader.marks.refresh();
  });
  q('[data-row]').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.color) {
      const cur = getMark();
      if (cur && cur.color === b.dataset.color) await reader.marks.remove(cur.id);
      else if (cur) await reader.marks.update(cur.id, { color: b.dataset.color });
      else await reader.marks.add({ start: sel.start, end: sel.end, color: b.dataset.color });
      paintSwatches(el, getMark() ? getMark().color : null);
      paintNote();
    } else if (b.dataset.note !== undefined) {
      await editNote(reader, getMark, () => reader.marks.add({ start: sel.start, end: sel.end }));
      paintSwatches(el, getMark() ? getMark().color : null);
      paintNote();
    } else if (b.dataset.read !== undefined) {
      handle.close();
      reader.hooks.listenFrom(sentence.start);
    }
  });
  return handle;
}

// ---- a passage or an existing highlight ----
export async function openMarkSheet(reader, { start, end, highlight = null }) {
  const { pg } = reader;
  let range = { start, end };
  let mark = highlight;
  const getMark = () => (mark ? reader.marks.byId(mark.id) : reader.marks.exact(range.start, range.end));
  const quote = () => pg.slice(range.start, range.end);
  if (mark) patch('highlights', mark.id, { openCount: (mark.openCount || 0) + 1 }, { quiet: true }).catch(() => {});

  const handle = openLayer({
    kind: 'sheet', label: mark ? 'Your highlight' : 'Selected passage', className: 'word-sheet mark-sheet', host: reader.els.rd,
    content: html`
      <div class="ws-head">
        <p class="ws-sentence-label" data-kind></p>
        <button type="button" class="ws-done" data-close>Done</button>
      </div>
      <blockquote class="ms-quote" data-quote></blockquote>
      <div class="ms-note" data-note-box hidden><p class="ws-sentence-label">Your note</p><p class="ms-note-text" data-note-text></p></div>
      <div class="ms-actions">
        <button type="button" class="ws-chip" data-card>${icon('quote', 17)}Make quote card</button>
        <button type="button" class="ws-chip" data-copy>${icon('copy', 17)}Copy</button>
        <button type="button" class="ws-chip" data-whole>Whole sentence</button>
        <button type="button" class="ws-chip ws-chip-danger" data-remove hidden>${icon('trash', 17)}Remove highlight</button>
      </div>
      <div class="ws-row" data-row>
        ${swatchRow(null)}
        <span class="ws-space"></span>
        <button type="button" class="ws-chip" data-note>${icon('pencil', 17)}<span data-note-label>Add note</span></button>
        <button type="button" class="ws-chip" data-read>${icon('play', 17)}Read from here</button>
      </div>`,
    onClose: () => stageCtl.done()
  });
  handle.wrap.classList.add('layer-soft');
  const el = handle.el;
  const q = (s) => el.querySelector(s);
  reader.sel.set(range.start, range.end);
  const stageCtl = present(reader, handle, range);
  if (!reader.hooks.listenFrom) q('[data-read]').hidden = true;

  const paint = () => {
    const m = getMark();
    if (m) mark = m;
    q('[data-kind]').textContent = m ? 'Your highlight' : 'Selected passage';
    q('[data-quote]').textContent = quote();
    q('[data-note-box]').hidden = !(m && m.note);
    q('[data-note-text]').textContent = m && m.note ? m.note : '';
    q('[data-note-label]').textContent = m && m.note ? 'Edit note' : 'Add note';
    q('[data-remove]').hidden = !m;
    q('[data-whole]').hidden = !!m;
    paintSwatches(el, m ? m.color : null);
    stageCtl.lift();
  };
  paint();
  const ensure = async (color) => {
    const m = getMark();
    if (m) return m;
    mark = await reader.marks.add({ start: range.start, end: range.end, color });
    return mark;
  };

  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b || b.dataset.close !== undefined) return;
    if (b.dataset.color) {
      const m = getMark();
      if (m) await reader.marks.update(m.id, { color: b.dataset.color }); else await ensure(b.dataset.color);
      paint();
    } else if (b.dataset.note !== undefined) {
      await editNote(reader, getMark, () => ensure());
      paint();
    } else if (b.dataset.copy !== undefined) {
      toast(await copyText(quote()) ? 'Copied' : 'Could not copy on this device');
    } else if (b.dataset.whole !== undefined) {
      const s = pg.sentenceAround(range.start, range.end);
      range = { start: s.start, end: s.end };
      reader.sel.set(range.start, range.end);
      paint();
    } else if (b.dataset.card !== undefined) {
      const m = await ensure();
      if (m) { handle.close(); go('#/quote/' + m.id); }
    } else if (b.dataset.remove !== undefined) {
      const m = getMark();
      handle.close();
      if (m) await reader.marks.remove(m.id);
    } else if (b.dataset.read !== undefined) {
      handle.close();
      reader.hooks.listenFrom(range.start);
    }
  });
  return handle;
}
