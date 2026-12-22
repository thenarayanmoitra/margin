// Turns the text of a page into pieces that are good to say aloud. No browser parts in here, so it can be tested on its own.

// Tidies one piece of text for the voice.
export function speakable(text) {
  let t = String(text).normalize('NFC')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/\u00AD/g, '')
    .replace(/[‘’‚‛´`]/g, "'").replace(/[“”„‟«»]/g, '"')
    .replace(/[‐‑]/g, '-').replace(/\s*(?:[–—―]|--+)\s*/g, ', ')
    .replace(/…|\.{3,}/g, '...').replace(/[_*#|~^\\\[\]{}<>©®™•·†‡§¶]/g, ' ')
    .replace(/\be\.g\.,?/gi, 'for example,').replace(/\bi\.e\.,?/gi, 'that is,').replace(/\s&\s/g, ' and ').replace(/@/g, ' at ')
    .replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/([,;:])[,;:]+/g, '$1').replace(/([.!?]),/g, '$1').replace(/^[,;:.\s]+/, '').trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return '';
  if (!/[.!?;:,'"')]$/.test(t)) t += '.';
  return t.replace(/[,;:]$/, ',');
}

const LONG = 230, SHORT = 42, JOINED = 170, FIRST = 110;

// Where to break a long sentence, at a comma or the like near the middle, or at a space if there is none.
function cut(raw, max) {
  const mid = raw.length > max * 2 ? max * 0.85 : raw.length / 2;
  let best = -1, far = Infinity;
  for (const m of raw.matchAll(/[,;:—–)]["”’]?\s/g)) { const at = m.index + m[0].length; if (at < 30 || raw.length - at < 20 || at > max) continue; const d = Math.abs(at - mid); if (d < far) { far = d; best = at; } }
  if (best === -1 && raw.length > max) { best = raw.lastIndexOf(' ', max) + 1; if (best < 30) best = -1; }
  return best;
}

// sentences are { start, end, para } where para marks the last one of its paragraph, and text is the whole chapter.
// Gives back { start, end, text, gap }. gap is the silence after it in seconds.
export function planUnits(sentences, text) {
  const out = [];
  const add = (start, end, gap) => { const t = speakable(text.slice(start, end)); if (t) out.push({ start, end, text: t, gap }); };
  for (let i = 0; i < sentences.length; i++) {
    let { start, end, para } = sentences[i];
    // very short sentences sound clipped on their own, so they are said together with the next one
    while (!para && i + 1 < sentences.length) {
      const n = sentences[i + 1], now = end - start, next = n.end - n.start;
      if (!((now < SHORT || next < 24) && n.end - start < JOINED)) break;
      end = n.end; para = n.para; i++;
    }
    const last = para ? 0.62 : 0.3;
    let limit = out.length ? LONG : FIRST;       // the first piece is kept short, so the voice starts sooner
    while (end - start > limit) {
      const at = cut(text.slice(start, end), limit);
      if (at === -1) break;
      add(start, start + at, 0.09);
      start += at; limit = LONG;
    }
    add(start, end, last);
  }
  return out;
}
