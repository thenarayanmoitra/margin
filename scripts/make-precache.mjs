// Writes precache.json, the list of files the service worker saves for offline use.
// Run it after adding or removing a file: node scripts/make-precache.mjs
import { readdirSync, statSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { LIBS } from '../js/lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['index.html', 'manifest.webmanifest'];
const walk = (dir, test) => {
  for (const name of readdirSync(join(root, dir)).sort()) {
    if (name.startsWith('.')) continue;      // the hidden files a Mac leaves on some drives
    const rel = join(dir, name);
    if (statSync(join(root, rel)).isDirectory()) walk(rel, test);
    else if (test(name)) files.push(relative(root, join(root, rel)).split('\\').join('/'));
  }
};
walk('css', (n) => n.endsWith('.css'));
walk('js', (n) => n.endsWith('.js'));
walk('assets/fonts', (n) => n.endsWith('.woff2'));
walk('assets/icons', (n) => n.endsWith('.png') || n.endsWith('.svg'));
walk('assets/sounds', (n) => n.endsWith('.m4a'));
walk('assets/voices', (n) => n.endsWith('.m4a'));
walk('assets/paper', (n) => n.endsWith('.png'));

const target = join(root, 'precache.json');
const libs = Object.values(LIBS);
// Leave the file alone when the list is the same, so a build does not change it for nothing.
const old = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {};
const same = JSON.stringify([old.files, old.libs]) === JSON.stringify([files, libs]);
if (!same) writeFileSync(target, JSON.stringify({ made: new Date().toISOString(), files, libs }, null, 2) + '\n');
console.log(`${same ? 'precache.json is up to date' : 'Wrote precache.json'} with ${files.length} files and ${libs.length} libraries`);
