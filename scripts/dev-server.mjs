// Tiny local server for Margin. Serves the folder on http://localhost:8888
// and runs the widget function at /api/widget the same way Netlify does.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname, normalize, resolve } from 'node:path';
import { securityHeaders } from './headers.mjs';

const project = join(dirname(fileURLToPath(import.meta.url)), '..');
// MARGIN_ROOT=dist serves the built folder instead, to check exactly what Netlify will publish.
const root = process.env.MARGIN_ROOT ? resolve(project, process.env.MARGIN_ROOT) : project;
const port = Number(process.env.PORT || 8888);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.epub': 'application/epub+zip', '.pdf': 'application/pdf'
};
const blocked = [/^\/\.env/, /^\/\.git/, /^\/node_modules/];
// The same headers the deployed site sends, so anything they would block shows up here first.
const security = securityHeaders({ local: true });

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname === '/api/widget') {
      const mod = await import(pathToFileURL(join(project, 'netlify/functions/widget.js')).href);
      const response = await mod.default(new Request(url.href, { method: req.method, headers: req.headers }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    // Tests set MARGIN_TEST_SUPABASE_URL so nothing they do can ever reach the real project.
    if (url.pathname === '/js/config.js' && process.env.MARGIN_TEST_SUPABASE_URL) {
      res.writeHead(200, { ...security, 'Content-Type': types['.js'], 'Cache-Control': 'no-cache' });
      res.end(`export const SUPABASE_URL = ${JSON.stringify(process.env.MARGIN_TEST_SUPABASE_URL)};\nexport const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";\n`);
      return;
    }
    let path = normalize(decodeURIComponent(url.pathname));
    if (blocked.some((b) => b.test(path))) { res.writeHead(404); res.end(); return; }
    if (path.endsWith('/')) path += 'index.html';
    const file = join(root, path);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    const body = await readFile(file);
    res.writeHead(200, { ...security, 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(err && err.stack || err));
  }
}).listen(port, () => console.log(`Margin is running at http://localhost:${port}`));
