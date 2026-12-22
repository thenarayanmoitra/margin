// Reads .env and writes js/config.js. Run with: node scripts/make-config.mjs
// Only the project URL and the publishable key are ever read. A secret key is refused.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = {};
for (const line of readFileSync(join(root, '.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const url = env.SUPABASE_URL || '';
const key = env.SUPABASE_PUBLISHABLE_KEY || '';
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) throw new Error('SUPABASE_URL in .env does not look like a Supabase project URL');
if (!key.startsWith('sb_publishable_')) throw new Error('SUPABASE_PUBLISHABLE_KEY must start with sb_publishable_. Never put a secret key here.');

const out = `// Made from .env by scripts/make-config.mjs. Do not edit by hand.
// The publishable key is public by design. A secret key must never appear in this project.
export const SUPABASE_URL = ${JSON.stringify(url)};
export const SUPABASE_PUBLISHABLE_KEY = ${JSON.stringify(key)};
`;
writeFileSync(join(root, 'js/config.js'), out);
console.log('Wrote js/config.js');
