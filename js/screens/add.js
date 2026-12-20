// Add to your library. Paste text or drop a file.
import { html, icon, openLayer, promptDialog } from '../ui.js';
import { getSettings, saveSettings } from '../db.js';
import { pasteStats, parsePaste } from '../import/paste.js';
import { parseMarkdownFile } from '../import/markdown.js';
import { parseEpub } from '../import/epub.js';
import { parsePdf } from '../import/pdf.js';
import { addBook, chapterText } from '../import/clean.js';
import { coverHtml, makeCover } from '../features/cover.js';
import { getWpm, minutesFor } from '../features/pace.js';
import { countWords, debounce, num } from '../util.js';
import { go, readHash } from '../nav.js';

const ERRORS = {
  'empty': 'There is nothing to read in that yet.',
  'pdf-password': 'This PDF is locked with a password, so Margin cannot open it.',
  'pdf-unreadable': 'Margin could not open this PDF. The file may be damaged.',
  'epub': 'Margin could not open this EPUB. The file may be damaged or protected.',
  'type': 'Margin reads EPUB, Markdown, plain text and PDF files.'
};

let current = null;

export async function openAdd() {
  if (current) return current;
  const wpm = await getWpm();
  const state = { mode: 'paste', text: '', draft: null, title: '', titleEdited: false, shelf: 'My documents', shelfPicked: false, format: 'paste', words: 0, chapters: 0, busy: false, note: '', fileName: '' };

  const handle = openLayer({
    kind: 'sheet', label: 'Add to your library', className: 'sheet-tall',
    content: html`
      <div class="sheet-head"><h1 class="sheet-title">Add to your library</h1><button type="button" class="pill-btn" data-close>Cancel</button></div>
      <div class="seg seg-wide" style="margin-top:18px" role="group" aria-label="How to add">
        <button type="button" data-mode="paste" aria-pressed="true">Paste text</button>
        <button type="button" data-mode="file" aria-pressed="false">Drop a file</button>
      </div>
      <div data-pane="paste">
        <textarea class="paste-box" data-text aria-label="Paste your text here" spellcheck="false" placeholder="Paste Markdown or plain text here.&#10;&#10;# The title&#10;&#10;## A heading starts a chapter&#10;Then the words you want to read."></textarea>
        <p class="paste-info" data-info>Paste something you want to read. It stays on this device.</p>
      </div>
      <div data-pane="file" hidden>
        <div class="drop" data-drop>
          ${icon('upload', 40, 1.6)}
          <p class="drop-title" data-drop-title>Drop a file here</p>
          <p data-drop-text>EPUB, Markdown or PDF. Free classics from Project Gutenberg work best as EPUB.</p>
          <button type="button" class="btn" data-choose>Choose from Files</button>
          <input type="file" data-file hidden accept=".epub,.pdf,.md,.markdown,.txt,application/epub+zip,application/pdf,text/markdown,text/plain">
        </div>
      </div>
      <div class="add-meta">
        <div data-cover></div>
        <div class="add-fields">
          <label class="label" for="add-title">Title</label>
          <input class="field" id="add-title" data-title type="text" autocomplete="off" maxlength="200">
          <p class="add-found" data-found></p>
          <span class="label add-shelf-label" id="add-shelf-label">Shelf</span>
          <div class="chips" data-shelves role="group" aria-labelledby="add-shelf-label"></div>
        </div>
      </div>
      <p class="add-note" data-note role="status"></p>
      <div class="add-cta"><button type="button" class="btn btn-ink btn-big" data-add disabled>Add and start reading</button></div>`,
    onClose: () => { current = null; }
  });
  current = handle;
  const el = handle.el;
  const q = (s) => el.querySelector(s);
  const textBox = q('[data-text]');

  const shelves = () => { const s = getSettings(); return ['My documents', ...(s.shelves || []), 'Classics']; };

  function paint() {
    el.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)));
    q('[data-pane="paste"]').hidden = state.mode !== 'paste';
    q('[data-pane="file"]').hidden = state.mode !== 'file';
    const titleField = q('[data-title]');
    if (!state.titleEdited && titleField.value !== state.title) titleField.value = state.title;
    const shownTitle = titleField.value.trim() || 'Untitled';
    const draftBook = { title: shownTitle, author: state.draft ? state.draft.author : '', format: state.format };
    draftBook.cover = makeCover(shownTitle, draftBook.author, state.format);
    q('[data-cover]').innerHTML = coverHtml(draftBook, 'preview');
    const ready = state.mode === 'paste' ? state.words > 0 : !!state.draft;
    if (!ready) q('[data-found]').textContent = '';
    else if (state.draft && state.draft.fixed) q('[data-found]').textContent = `${state.draft.pageCount} pages, shown as they are`;
    else q('[data-found]').textContent = `${state.chapters} ${state.chapters === 1 ? 'chapter' : 'chapters'} found · about ${minutesFor(state.words, wpm)} min at your pace`;
    q('[data-shelves]').innerHTML = html`${shelves().map((name) => html`<button type="button" class="chip" data-shelf="${name}" aria-pressed="${name === state.shelf}">${name}</button>`)}<button type="button" class="chip chip-dashed" data-new-shelf>New shelf</button>`;
    q('[data-note]').textContent = state.note;
    const add = q('[data-add]');
    add.disabled = !ready || state.busy;
    add.textContent = state.busy ? 'Adding to your library' : 'Add and start reading';
    if (state.mode === 'file') {
      q('[data-drop-title]').textContent = state.busy && !state.draft ? `Reading ${state.fileName}` : state.draft ? `${state.fileName} is ready` : 'Drop a file here';
      q('[data-drop-text]').textContent = state.draft ? 'Check the title and shelf below, then add it.' : 'EPUB, Markdown or PDF. Free classics from Project Gutenberg work best as EPUB.';
      q('[data-choose]').textContent = state.draft ? 'Choose another file' : 'Choose from Files';
    }
  }

  const onText = debounce(() => {
    state.text = textBox.value;
    const s = pasteStats(state.text);
    state.words = s.words; state.chapters = s.chapters; state.title = s.title; state.format = 'paste';
    q('[data-info]').textContent = !s.words ? 'Paste something you want to read. It stays on this device.'
      : s.isMarkdown ? `Pasted ${num(s.words)} words of Markdown. ${s.hasHeadings ? 'Headings become chapters on their own.' : 'Start a line with ## to make a chapter.'}`
      : `Pasted ${num(s.words)} words of plain text. Start a line with ## to make a chapter.`;
    state.note = '';
    paint();
  }, 200);
  textBox.addEventListener('input', onText);
  textBox.addEventListener('paste', () => setTimeout(() => onText.flush(), 0));

  el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    state.mode = b.dataset.mode; state.note = '';
    if (state.mode === 'paste') { state.draft = null; onText.flush(); if (!state.shelfPicked) state.shelf = 'My documents'; }
    else { state.words = 0; state.chapters = 0; state.title = ''; state.draft = null; state.fileName = ''; }
    state.titleEdited = false;
    paint();
  }));

  q('[data-title]').addEventListener('input', () => { state.titleEdited = true; paint(); });

  q('[data-shelves]').addEventListener('click', async (e) => {
    const chip = e.target.closest('[data-shelf]');
    if (chip) { state.shelf = chip.dataset.shelf; state.shelfPicked = true; paint(); return; }
    if (e.target.closest('[data-new-shelf]')) {
      const name = await promptDialog({ title: 'New shelf', placeholder: 'Shelf name', confirm: 'Add shelf', inputLabel: 'Shelf name' });
      if (!name) return;
      const s = getSettings();
      const all = ['My documents', 'Classics', ...(s.shelves || [])];
      const match = all.find((x) => x.toLowerCase() === name.toLowerCase());
      if (!match) await saveSettings({ shelves: [...(s.shelves || []), name.slice(0, 30)] });
      state.shelf = match || name.slice(0, 30); state.shelfPicked = true;
      paint();
    }
  });

  async function takeFile(file) {
    if (!file || state.busy) return;
    state.mode = 'file'; state.busy = true; state.draft = null; state.note = ''; state.fileName = file.name; state.titleEdited = false;
    paint();
    try {
      const name = file.name.toLowerCase();
      let draft;
      if (name.endsWith('.epub') || file.type === 'application/epub+zip') {
        try { draft = await parseEpub(file); } catch (err) { console.error(err); throw new Error('epub'); }
      } else if (name.endsWith('.pdf') || file.type === 'application/pdf') {
        draft = await parsePdf(file);
      } else if (/\.(md|markdown|txt)$/.test(name) || file.type.startsWith('text/')) {
        draft = await parseMarkdownFile(file);
      } else throw new Error('type');
      if (!draft.fixed && !draft.chapters.length) throw new Error('empty');
      state.draft = draft;
      state.format = draft.format;
      state.title = draft.title;
      state.chapters = draft.chapters.length;
      state.words = draft.fixed ? 0 : draft.chapters.reduce((sum, c) => sum + countWords(chapterText(c.html)), 0);
      state.note = draft.notice || '';
      if (!state.shelfPicked) state.shelf = draft.format === 'epub' ? 'Classics' : 'My documents';
    } catch (err) {
      console.error(err);
      state.note = ERRORS[err.message] || 'Margin could not read that file. Nothing was added.';
      state.fileName = '';
    }
    state.busy = false;
    paint();
  }

  const fileInput = q('[data-file]');
  q('[data-choose]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { const f = fileInput.files[0]; fileInput.value = ''; takeFile(f); });
  const drop = q('[data-drop]');
  const over = (e) => { e.preventDefault(); drop.classList.add('over'); };
  el.addEventListener('dragover', over);
  el.addEventListener('dragleave', () => drop.classList.remove('over'));
  el.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) takeFile(f);
  });

  q('[data-add]').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true; state.note = ''; paint();
    try {
      const draft = state.mode === 'paste' ? await parsePaste(textBox.value) : state.draft;
      const title = q('[data-title]').value.trim() || draft.title || 'Untitled';
      const book = await addBook(draft, { title, shelf: state.shelf });
      handle.close();
      go(readHash(book.id));
    } catch (err) {
      console.error(err);
      state.busy = false;
      state.note = ERRORS[err.message] || 'That could not be added. Nothing was changed.';
      paint();
    }
  });

  paint();
  setTimeout(() => textBox.focus({ preventScroll: true }), 320);
  return handle;
}
