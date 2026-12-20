// Word vault. Saved words, today's review with spaced repetition, and export.
import { list, patch, remove, restore } from '../db.js';
import { html, raw, icon, esc, toast, openLayer, promptDialog, emptyState } from '../ui.js';
import { bus } from '../bus.js';
import { grade, nextIntervals, intervalLabel, isDue, isLearned, mastery, isNew } from '../features/srs.js';
import { getLayout, pageOf } from '../features/pace.js';
import { lookup } from '../features/dictionary.js';
import { clipSentence, speakWord } from '../reader/wordsheet.js';
import { readHash } from '../nav.js';
import { ago, dayKey, debounce, downloadBlob, fmtDayShort, daysBetween } from '../util.js';

const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'due', label: 'Due today', test: (w) => isDue(w) },
  { id: 'learning', label: 'Learning', test: (w) => { const m = mastery(w); return m > 0 && m < 4; } },
  { id: 'learned', label: 'Learned', test: (w) => isLearned(w) }
];
const GRADES = [
  { id: 'again', label: 'Again', cls: 'wv-again' },
  { id: 'hard', label: 'Hard', cls: '' },
  { id: 'good', label: 'Good', cls: '' },
  { id: 'easy', label: 'Easy', cls: 'wv-easy' }
];
const mem = { filter: 'all', byBook: false };

const masteryLabel = (m) => (m === 0 ? 'Not learned yet' : m === 4 ? 'Learned' : `Learning, ${m} of 4`);
const barsHtml = (w) => {
  const m = mastery(w);
  return html`<div class="wv-bars" role="img" aria-label="${masteryLabel(m)}">${[0, 1, 2, 3].map((k) => raw(`<span class="${k < m ? (m === 4 ? 'done' : 'on') : ''}"></span>`))}</div>`;
};

// When the next word comes up, in plain words.
export function nextReviewLabel(words, now = new Date()) {
  const dues = words.map((w) => (w.srs && w.srs.due ? new Date(w.srs.due).getTime() : 0)).filter((t) => t > now.getTime());
  if (!dues.length) return '';
  const next = new Date(Math.min(...dues));
  const days = daysBetween(now, next);
  if (days <= 0) {
    const mins = Math.max(1, Math.round((next - now) / 60000));
    return mins < 60 ? `in ${mins} ${mins === 1 ? 'minute' : 'minutes'}` : 'later today';
  }
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

const csvCell = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const mdCell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const statusOf = (w) => (isLearned(w) ? 'Learned' : mastery(w) === 0 ? 'New' : 'Learning');
export function wordsMarkdown(words, books) {
  const rows = words.map((w) => `| ${mdCell(w.word)} | ${mdCell(w.meaning)} | ${mdCell(w.sentence)} | ${mdCell((books.get(w.bookId) || {}).title)} | ${dayKey(new Date(w.createdAt))} | ${statusOf(w)} |`);
  return ['| Word | Meaning | Sentence | Book | Saved | Status |', '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n');
}
export function wordsCsv(words, books) {
  const rows = words.map((w) => [w.word, w.meaning, w.sentence, (books.get(w.bookId) || {}).title, dayKey(new Date(w.createdAt)), statusOf(w)].map(csvCell).join(','));
  return '\ufeff' + ['Word,Meaning,Sentence,Book,Saved,Status', ...rows].join('\r\n');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (err) { /* older way below */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-999px;top:0';
  document.body.appendChild(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
  ta.remove();
  return ok;
}

export async function render(root, { query = {} } = {}) {
  let alive = true;
  let words = [], books = new Map(), layouts = new Map();
  // the review run
  let queue = [], at = 0, revealed = false, practice = false, started = false, reviewed = 0;

  async function load() {
    const [w, b] = await Promise.all([list('words'), list('books')]);
    words = w.sort((x, y) => (y.createdAt || '').localeCompare(x.createdAt || ''));
    books = new Map(b.map((x) => [x.id, x]));
    for (const id of new Set(words.map((x) => x.bookId))) if (books.has(id) && !layouts.has(id)) layouts.set(id, await getLayout(id));
  }
  const where = (w) => {
    const book = books.get(w.bookId);
    if (!book) return '';
    if (w.chapterIndex === undefined || w.chapterIndex === null) return book.title;
    return `${book.title}, page ${pageOf(book, layouts.get(book.id), w.chapterIndex, w.offset || 0)}`;
  };
  const current = () => words.find((w) => w.id === queue[at]);

  function startRun({ again = false } = {}) {
    practice = again;
    const pool = again ? words.filter((w) => queue.includes(w.id)) : words.filter((w) => isDue(w));
    pool.sort((a, b) => ((a.srs && a.srs.due) || '').localeCompare((b.srs && b.srs.due) || ''));
    queue = [...new Set(pool.map((w) => w.id))];
    at = 0; revealed = false; reviewed = 0; started = true;
  }

  function reviewHtml() {
    const total = queue.length;
    const done = at >= total;
    const w = done ? null : current();
    const dots = total > 0 && total <= 12 ? html`<div class="wv-dots" aria-hidden="true">${queue.map((id, k) => raw(`<span class="${k < at ? 'past' : k === at && !done ? 'now' : ''}"></span>`))}</div>` : '';
    const head = html`<div class="wv-head"><p class="label label-gold">${practice ? 'Practice round' : 'Today\u2019s review'}</p>
      ${total ? html`<div class="wv-progress">${dots}<span>${Math.min(at + 1, total)} of ${total}</span></div>` : ''}</div>`;
    if (!words.length) {
      return html`${head}<div class="wv-done"><p class="wv-done-title">No words yet</p><p class="wv-done-text">Tap any word while reading to save it with its sentence.</p></div>`;
    }
    if (!total) {
      const next = nextReviewLabel(words);
      return html`${head}<div class="wv-done"><p class="wv-done-title">Nothing due today</p><p class="wv-done-text">${next ? `Next review ${next}.` : 'Every word is up to date.'}</p>
        <button type="button" class="wv-ghost" data-practise>Practise anyway</button></div>`;
    }
    if (done || !w) {
      const next = nextReviewLabel(words);
      return html`${head}<div class="wv-done"><p class="wv-done-title">All ${reviewed} reviewed</p>
        <p class="wv-done-text">${practice ? 'A practice round leaves your schedule as it is.' : next ? `Next review ${next}.` : 'Every word is up to date.'}</p>
        <button type="button" class="wv-ghost" data-restart>Review again</button></div>`;
    }
    const s = clipSentence(w.sentence, w.word);
    const line = w.sentence ? html`<p class="wv-line">“${s.before}${s.word ? raw(`<span>${esc(s.word)}</span>`) : ''}${s.after}”</p>` : '';
    const next = nextIntervals(w.srs);
    return html`${head}
      <div class="wv-card">
        <p class="wv-word">${w.word}</p>${line}
        ${revealed ? html`<div class="wv-answer"><p class="wv-meaning" data-meaning>${w.meaning || 'No meaning saved for this word yet.'}</p>
          <p class="wv-source">${[where(w), 'saved ' + ago(w.createdAt)].filter(Boolean).join(' · ')}</p></div>` : ''}
        <div class="wv-foot">
          ${revealed
            ? html`<div class="wv-grades" role="group" aria-label="How well did you know it">${GRADES.map((g, k) => html`<button type="button" class="wv-grade ${g.cls}" data-grade="${g.id}" aria-keyshortcuts="${k + 1}"><span>${g.label}</span><span class="wv-when">${practice ? 'practice' : intervalLabel(next[g.id])}</span></button>`)}</div>`
            : html`<p class="wv-hint">Say the meaning to yourself first, then check.</p><button type="button" class="wv-show" data-show>Show meaning</button>`}
        </div>
      </div>`;
  }

  function rowHtml(w) {
    const meta = [w.meaning, where(w)].filter(Boolean).join(' · ') || 'No meaning saved';
    return html`<li><button type="button" class="wv-row" data-word="${w.id}">
      <span class="wv-row-main"><span class="wv-row-word">${w.word}${isNew(w) ? raw(' <span class="wv-new">NEW</span>') : ''}</span><span class="wv-row-meta">${meta}</span></span>
      ${barsHtml(w)}</button></li>`;
  }

  function listHtml() {
    const test = (FILTERS.find((f) => f.id === mem.filter) || FILTERS[0]).test;
    const shown = words.filter(test);
    if (!shown.length) {
      const empty = { due: ['Nothing due today', 'Words come back here when it is time to see them again.'], learning: ['No words in learning', 'Review a new word once and it moves here.'], learned: ['No learned words yet', 'A word counts as learned once it can wait 21 days or more.'] }[mem.filter] || ['No words yet', 'Tap any word while reading to save it with its sentence.'];
      return emptyState(empty[0], empty[1]);
    }
    if (!mem.byBook) return html`<ul class="wv-list">${shown.map(rowHtml)}</ul>`;
    const groups = new Map();
    for (const w of shown) { const k = books.has(w.bookId) ? w.bookId : ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(w); }
    return html`${[...groups.entries()].map(([id, items]) => html`<section class="wv-group" aria-label="${id ? books.get(id).title : 'Other words'}">
      <h2 class="wv-group-title">${id ? books.get(id).title : 'Other words'} <span>${items.length}</span></h2><ul class="wv-list">${items.map(rowHtml)}</ul></section>`)}`;
  }

  function draw() {
    if (!alive) return;
    const due = words.filter((w) => isDue(w)).length, learned = words.filter(isLearned).length;
    if (!started) startRun();
    root.innerHTML = html`<div class="screen words">
      <header class="lib-head"><div><h1 class="h1">Word vault</h1>
        <p class="sub">${words.length === 1 ? '1 word saved' : words.length.toLocaleString('en-GB') + ' words saved'} · ${due} due today · ${learned} learned</p></div>
        ${words.length ? html`<button type="button" class="wv-export" data-export>Export to Notion</button>` : ''}</header>
      <section class="wv-review" aria-label="Today's review" data-review>${reviewHtml()}</section>
      ${words.length ? html`<div class="chips wv-chips" role="group" aria-label="Show">
        ${FILTERS.map((f) => html`<button type="button" class="chip" data-filter="${f.id}" aria-pressed="${f.id === mem.filter}">${f.label} <span class="count">${words.filter(f.test).length}</span></button>`)}
        <span class="wv-space"></span><button type="button" class="chip" data-bybook aria-pressed="${mem.byBook}">By book</button></div>
      <div class="wv-lists" data-lists>${listHtml()}</div>` : ''}
    </div>`;
    wireReview();
    root.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { mem.filter = b.dataset.filter; draw(); }));
    const bb = root.querySelector('[data-bybook]');
    if (bb) bb.addEventListener('click', () => { mem.byBook = !mem.byBook; draw(); });
    root.querySelectorAll('[data-word]').forEach((b) => b.addEventListener('click', () => openWord(b.dataset.word)));
    const ex = root.querySelector('[data-export]');
    if (ex) ex.addEventListener('click', openExport);
  }

  function drawReview(focus) {
    const host = root.querySelector('[data-review]');
    if (!host) return;
    host.innerHTML = reviewHtml();
    wireReview();
    const el = focus && host.querySelector(focus);
    if (el) el.focus({ preventScroll: true });
  }

  async function reveal() {
    revealed = true;
    drawReview('[data-grade="good"]');
    const w = current();
    if (w && !w.meaning && navigator.onLine !== false) {
      const found = await lookup(w.word).catch(() => null);
      if (found && found.status === 'ok' && found.meaning && alive && current() && current().id === w.id) {
        w.meaning = found.meaning;
        await patch('words', w.id, { meaning: found.meaning, phonetic: w.phonetic || found.phonetic || '', partOfSpeech: w.partOfSpeech || found.partOfSpeech || '' });
        const el = root.querySelector('[data-meaning]');
        if (el) el.textContent = found.meaning;
      }
    }
  }

  async function answer(id) {
    const w = current();
    if (!w) return;
    reviewed++;
    if (!practice) {
      w.srs = grade(w.srs, id);
      await patch('words', w.id, { srs: w.srs });
      // Again comes back once more at the end of this run
      if (id === 'again' && queue.filter((x) => x === w.id).length < 2) queue.push(w.id);
    }
    at++; revealed = false;
    if (at >= queue.length) { draw(); const b = root.querySelector('[data-restart]'); if (b) b.focus({ preventScroll: true }); }
    else drawReview('[data-show]');
  }

  function wireReview() {
    const show = root.querySelector('[data-show]');
    if (show) show.addEventListener('click', reveal);
    root.querySelectorAll('[data-grade]').forEach((b) => b.addEventListener('click', () => answer(b.dataset.grade)));
    const again = root.querySelector('[data-restart]');
    if (again) again.addEventListener('click', () => { startRun({ again: true }); drawReview('[data-show]'); });
    const pr = root.querySelector('[data-practise]');
    if (pr) pr.addEventListener('click', () => {
      const pick = words.filter((w) => !isLearned(w)).slice(0, 10);
      queue = (pick.length ? pick : words.slice(0, 10)).map((w) => w.id);
      practice = true; at = 0; revealed = false; reviewed = 0;
      drawReview('[data-show]');
    });
  }

  function openWord(id) {
    const w = words.find((x) => x.id === id);
    if (!w) return;
    const book = books.get(w.bookId);
    const s = clipSentence(w.sentence, w.word);
    const due = w.srs && w.srs.due ? new Date(w.srs.due) : null;
    const when = isLearned(w) ? 'Learned' : !due || due <= new Date() ? 'Due for review now' : 'Next review ' + nextReviewLabel([w]);
    const sheet = openLayer({
      kind: 'sheet', label: w.word,
      content: html`<div class="sheet-head"><p class="label">${[w.partOfSpeech, when].filter(Boolean).join(' · ')}</p><button type="button" class="pill-btn" data-close>Done</button></div>
        <div class="wd-top"><p class="wd-word">${w.word}</p>${w.phonetic ? html`<span class="wd-phon">${w.phonetic}</span>` : ''}
          ${'speechSynthesis' in window ? html`<button type="button" class="wd-speak" data-speak aria-label="Hear ${w.word}">${icon('speaker', 18)}</button>` : ''}</div>
        <p class="wd-meaning" data-meaning>${w.meaning || 'No meaning saved for this word yet.'}</p>
        ${w.sentence ? html`<div class="wd-sentence"><p class="label">Your sentence</p><p>${s.before}${s.word ? raw(`<strong>${esc(s.word)}</strong>`) : ''}${s.after}</p></div>` : ''}
        <p class="wd-meta">${[where(w), 'saved ' + fmtDayShort(w.createdAt)].filter(Boolean).join(' · ')}</p>
        <div class="menu-actions">
          ${book && w.chapterIndex !== undefined && w.chapterIndex !== null ? html`<a class="btn btn-ink" href="${readHash(book.id, w.chapterIndex, w.offset || 0, 'f=' + (w.length || w.word.length))}">Open in book</a>` : ''}
          <button type="button" class="btn btn-ghost" data-edit>${w.meaning ? 'Edit meaning' : 'Add a meaning'}</button>
          <button type="button" class="btn btn-ghost" data-remove style="color:var(--ember-text)">Remove from vault</button>
        </div>`
    });
    const sp = sheet.el.querySelector('[data-speak]');
    if (sp) sp.addEventListener('click', () => speakWord(w.word));
    sheet.el.querySelector('[data-edit]').addEventListener('click', async () => {
      const text = await promptDialog({ title: 'Meaning of ' + w.word, value: w.meaning || '', multiline: true, confirm: 'Save meaning', placeholder: 'Type a meaning in your own words', inputLabel: 'Meaning' });
      if (text === null) return;
      await patch('words', w.id, { meaning: text.trim() });
      sheet.close();
    });
    sheet.el.querySelector('[data-remove]').addEventListener('click', async () => {
      await remove('words', w.id);
      sheet.close();
      toast('Removed from your word vault', { action: 'Undo', onAction: () => restore('words', w.id) });
    });
  }

  function openExport() {
    const sheet = openLayer({
      kind: 'sheet', label: 'Export to Notion',
      content: html`<div class="sheet-head"><h2 class="sheet-title">Export to Notion</h2><button type="button" class="pill-btn" data-close>Done</button></div>
        <p class="sheet-text">Margin does not connect to Notion. Copy your ${words.length === 1 ? 'word' : words.length.toLocaleString('en-GB') + ' words'} as a table and paste it into any Notion page, or download a CSV file and use Import in Notion.</p>
        <div class="menu-actions"><button type="button" class="btn btn-ink" data-copy>${icon('copy', 18)}Copy as Markdown table</button>
          <button type="button" class="btn btn-ghost" data-csv>Download CSV</button></div>`
    });
    sheet.el.querySelector('[data-copy]').addEventListener('click', async () => {
      const ok = await copyText(wordsMarkdown(words, books));
      toast(ok ? 'Table copied. Paste it into Notion.' : 'Copying is blocked here. Use Download CSV instead.');
    });
    sheet.el.querySelector('[data-csv]').addEventListener('click', () => {
      downloadBlob(new Blob([wordsCsv(words, books)], { type: 'text/csv;charset=utf-8' }), `margin-words-${dayKey()}.csv`);
      toast('CSV file saved');
    });
  }

  const onKey = (e) => {
    if (e.target.closest('input, textarea, [contenteditable]') || document.querySelector('.layer.open') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!revealed && (e.key === ' ' || e.key === 'Enter') && root.querySelector('[data-show]') && (document.activeElement === document.body || document.activeElement === root.querySelector('[data-show]'))) { e.preventDefault(); reveal(); return; }
    const k = Number(e.key);
    if (revealed && k >= 1 && k <= 4 && root.querySelector('[data-grade]')) { e.preventDefault(); answer(GRADES[k - 1].id); }
  };
  document.addEventListener('keydown', onKey);

  const reload = debounce(async () => { if (!alive) return; await load(); if (!alive) return; const y = root.closest('#main') ? root.closest('#main').scrollTop : 0; draw(); if (root.closest('#main')) root.closest('#main').scrollTop = y; }, 150);
  const off = bus.on('change', ({ table, rec }) => {
    if (table !== 'words' && table !== 'books') return;
    // a grade just given is already on screen
    if (table === 'words' && rec && !rec.deletedAt && started && at < queue.length && queue.includes(rec.id) && document.activeElement && document.activeElement.closest('[data-review]')) return;
    reload();
  });
  await load();
  draw();
  if (query.w) openWord(query.w);
  return () => { alive = false; off(); reload.cancel(); document.removeEventListener('keydown', onKey); };
}
