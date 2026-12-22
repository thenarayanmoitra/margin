// Makes the folder Netlify publishes. There is no bundling. It copies the app as it is into dist/,
// so the kit, the design files, the tests and the SQL file are not put on the public site.
import { cp, rm, mkdir, writeFile, readFile, readdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { securityHeaders } from './headers.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist');
const parts = ['index.html', 'manifest.webmanifest', 'sw.js', 'precache.json', 'css', 'js', 'assets'];

await access(join(root, 'js/config.js')).catch(() => { throw new Error('js/config.js is missing. Run node scripts/make-config.mjs first.'); });
// The offline list is made again first, so a new file can never be left out of it.
const listed = spawnSync(process.execPath, [join(root, 'scripts/make-precache.mjs')], { stdio: 'inherit' });
if (listed.status !== 0) throw new Error('precache.json could not be made.');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const part of parts) await cp(join(root, part), join(out, part), { recursive: true, filter: (from) => !/(^|\/)\._[^/]*$/.test(from) });

// Stamp the service worker with a fingerprint of everything published. See the note in sw.js.
const hash = createHash('sha256');
const walk = async (dir) => {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else { hash.update(full.slice(out.length)); hash.update(await readFile(full)); }
  }
};
await walk(out);
const stamp = hash.digest('hex').slice(0, 12);
const worker = await readFile(join(out, 'sw.js'), 'utf8');
if (!worker.includes("const BUILD = 'dev';")) throw new Error('sw.js has lost its BUILD line.');
await writeFile(join(out, 'sw.js'), worker.replace("const BUILD = 'dev';", `const BUILD = '${stamp}';`));

const headers = securityHeaders();
const lines = ['/*', ...Object.entries(headers).map(([k, v]) => `  ${k}: ${v}`), '', '/sw.js', '  Cache-Control: no-cache', '', '/precache.json', '  Cache-Control: no-cache', ''];
await writeFile(join(out, '_headers'), lines.join('\n'));
console.log(`Built dist/ with ${parts.length} parts, the security headers and worker stamp ${stamp}.`);
