// How many screens have been shown since the app opened. More than one means Back has somewhere to go.
export const nav = { count: 0 };

// Navigation helper. Routes are hashes such as #/library or #/read/<book id>.
export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
export const readHash = (bookId, chapterIndex, charOffset, extra = '') => {
  let h = `#/read/${bookId}`;
  const q = [];
  if (chapterIndex !== undefined && chapterIndex !== null) q.push(`c=${chapterIndex}`, `o=${Math.max(0, Math.round(charOffset || 0))}`);
  if (extra) q.push(extra);
  return q.length ? `${h}?${q.join('&')}` : h;
};
