// Writes the list of files the app needs offline into sw.js, each with a hash of
// what is in it. Run it after changing anything the app loads:
//   node tools/offline.mjs
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname, sw = join(root, 'sw.js');
const list = dir => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(f => f.isDirectory() ? list(dir + f.name + '/') : dir + f.name);

/** Every file the app loads, with the hash of its contents. */
export function files() {
  const all = ['index.html', 'app.css', 'manifest.webmanifest', ...['fonts/', 'icons/', 'js/', 'rvt/'].flatMap(list)].filter(p => !/\.txt$/.test(p)).sort();
  return Object.fromEntries(all.map(p => [p, createHash('sha256').update(readFileSync(join(root, p))).digest('hex').slice(0, 10)]));
}
const LIST = /const FILES = \{\n[^}]*\};/;
/** What sw.js has now, and what it should have. */
export function check() {
  const was = readFileSync(sw, 'utf8'), now = was.replace(LIST, `const FILES = {\n${Object.entries(files()).map(([p, v]) => `  '${p}': '${v}',\n`).join('')}};`);
  return { was, now };
}
if (process.argv[1] === new URL(import.meta.url).pathname) { const { was, now } = check(); if (was !== now) writeFileSync(sw, now); console.log(was === now ? 'Nothing has changed.' : 'sw.js is up to date.'); }
