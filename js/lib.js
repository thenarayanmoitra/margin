// Every outside library, pinned to an exact version on jsDelivr.
// The service worker caches these on install so the app opens offline.
const CDN = 'https://cdn.jsdelivr.net/npm/';

export const LIBS = {
  dexie: CDN + 'dexie@4.4.7/dist/modern/dexie.min.mjs',
  marked: CDN + 'marked@18.4.2/lib/marked.esm.js',
  dompurify: CDN + 'dompurify@3.5.1/dist/purify.es.mjs',
  jszip: CDN + 'jszip@3.10.2/dist/jszip.min.js',
  epubjs: CDN + 'epubjs@0.3.93/dist/epub.min.js',
  pdfjs: CDN + 'pdfjs-dist@6.5.438/legacy/build/pdf.min.mjs',
  pdfjsWorker: CDN + 'pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs',
  minisearch: CDN + 'minisearch@7.2.0/dist/es/index.js',
  supabase: CDN + '@supabase/supabase-js@2.120.1/dist/umd/supabase.js'
};

const scripts = new Map();
function loadScript(url) {
  if (!scripts.has(url)) {
    scripts.set(url, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.crossOrigin = 'anonymous';
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(url); reject(new Error('Could not load ' + url)); };
      document.head.appendChild(s);
    }));
  }
  return scripts.get(url);
}

export async function getMarked() { return (await import(LIBS.marked)).marked; }
export async function getDOMPurify() { return (await import(LIBS.dompurify)).default; }
export async function getJSZip() { await loadScript(LIBS.jszip); return window.JSZip; }
export async function getEpub() { await getJSZip(); await loadScript(LIBS.epubjs); return window.ePub; }
export async function getPdfjs() {
  const pdfjs = await import(LIBS.pdfjs);
  pdfjs.GlobalWorkerOptions.workerSrc = LIBS.pdfjsWorker;
  return pdfjs;
}
export async function getSupabaseLib() { await loadScript(LIBS.supabase); return window.supabase; }
