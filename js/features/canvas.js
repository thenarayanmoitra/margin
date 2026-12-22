// Small helpers for drawing share images on a canvas.
import { downloadBlob } from '../util.js';

// Makes sure the web fonts a drawing needs are loaded before the first stroke.
export async function fontsFor(fonts) {
  if (!document.fonts) return;
  try { await Promise.all(fonts.map((f) => document.fonts.load(f))); await document.fonts.ready; } catch (err) { /* the fallback font will do */ }
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Breaks text into lines no wider than maxWidth. Words that are too long on their own are split.
export function wrapLines(ctx, text, maxWidth) {
  const lines = [];
  for (const para of String(text).split(/\n+/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width <= maxWidth) { line = test; continue; }
      if (line) lines.push(line);
      line = word;
      while (ctx.measureText(line).width > maxWidth && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > maxWidth) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

// Finds the largest size at which the text fits the box, then returns the lines. Nothing is ever cut off.
export function fitText(ctx, text, { font, size, minSize = 8, lineHeight = 1.2, maxWidth, maxHeight, spacing = 0 }) {
  let px = size;
  for (;;) {
    ctx.font = font(px);
    if ('letterSpacing' in ctx) ctx.letterSpacing = (spacing * px).toFixed(2) + 'px';
    const lines = wrapLines(ctx, text, maxWidth);
    if (lines.length * px * lineHeight <= maxHeight || px <= minSize) return { px, lines, height: lines.length * px * lineHeight };
    px = px > 40 ? Math.floor(px * 0.94) : px - 1;
  }
}

export const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));

// Opens the share sheet with the picture where the device can, otherwise saves it as a file.
// Returns "shared", "saved" or "cancelled". Pass a blob made ahead of time when you can: iPad Safari only
// opens the share sheet if it is asked straight after the tap, with no waiting in between.
export async function shareBlob(blob, name, { title = '', text = '' } = {}) {
  if (!blob) throw new Error('The picture could not be made');
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
    try {
      const data = { files: [file] };
      if (title) data.title = title;
      if (text) data.text = text;
      await navigator.share(data);
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }
  downloadBlob(blob, name);
  return 'saved';
}
export const sharePng = async (canvas, name, opts) => shareBlob(await toBlob(canvas), name, opts);
