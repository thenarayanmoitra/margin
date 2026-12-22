// A light stemmer for search, so that simplicity also finds simplify, simple and simplified.
// It is deliberately loose. The same function is used when indexing and when searching, so the two always agree.
const VOWEL = /[aeiouy]/;
const DERIVED = ['ifications', 'ification', 'ications', 'ication', 'icities', 'icity', 'ifying', 'ified', 'ifies', 'ify',
  'ically', 'ities', 'ations', 'ation', 'ments', 'ment', 'ness', 'ical', 'ally', 'less', 'able', 'ible', 'ity', 'ful', 'ous', 'ive', 'ize', 'ise', 'ly', 'ic', 'al'];

export function stem(word) {
  let w = String(word || '').toLowerCase().replace(/[’']s$/, '').replace(/[’']/g, '');
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  let cut = null;
  if (w.endsWith('ied') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('ed') && w.length > 4 && VOWEL.test(w.slice(0, -2))) cut = w.slice(0, -2);
  else if (w.endsWith('ing') && w.length > 5 && VOWEL.test(w.slice(0, -3))) cut = w.slice(0, -3);
  if (cut !== null) {
    // lived and living come back to live, not to liv
    if (cut.length === 3 && /^[^aeiouy][aeiouy][^aeiouy]$/.test(cut)) w = cut + 'e';
    else w = cut.length > 3 && /([bdfgklmnprt])\1$/.test(cut) ? cut.slice(0, -1) : cut;
  }
  for (const suf of DERIVED) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) { w = w.slice(0, -suf.length); break; }
  }
  if (w.length > 4 && w.endsWith('y')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('i')) w = w.slice(0, -1);
  return w;
}

const TOKEN = /[\p{L}\p{N}]+(?:[’'][\p{L}]+)*/gu;
export const tokenize = (text) => String(text || '').match(TOKEN) || [];

// Every word in a text with its position, for marking matches in snippets.
export function tokensWithPositions(text) {
  const out = [];
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(text))) out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  return out;
}
