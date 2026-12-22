// Joins the reader to the features that live in their own files.
import { attachHighlights, attachSelection } from './highlights.js';
import { openWordSheet, openMarkSheet } from './wordsheet.js';
import { attachPencil } from './pencil.js';
import { attachMargin, marginFits } from './margin.js';
import { attachChapterEnd } from './chapterend.js';
import { attachWhispers } from './whisper.js';
import { attachSession } from './session.js';
import { attachListen } from './tts.js';

export async function attachExtras(reader) {
  const q = (s) => reader.root.querySelector(s);

  const onMark = (h) => openMarkSheet(reader, { start: h.start, end: h.end, highlight: h });
  attachHighlights(reader);
  attachSelection(reader, {
    onWord: (w) => openWordSheet(reader, w),
    onPassage: (r) => openMarkSheet(reader, r),
    onMark
  });
  attachPencil(reader);
  attachMargin(reader, { onMark });
  attachChapterEnd(reader);
  attachWhispers(reader);
  attachSession(reader);
  attachListen(reader);

  reader.on('ready', async () => {
    const id = reader.query.hl;
    if (id) { const h = reader.marks.byId(id); if (h) reader.flash(h.start, h.end); }
    if (reader.settings.marginNotes && marginFits() && reader.query.c === undefined) await reader.margin.enter({ save: false });
  });
}
