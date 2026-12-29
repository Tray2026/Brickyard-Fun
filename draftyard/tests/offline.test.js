// The offline worker knows every file the app loads, as it is now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check, files } from '../tools/offline.mjs';

const root = new URL('..', import.meta.url), read = p => readFileSync(new URL(p, root), 'utf8');

test('sw.js lists every file with its present contents (if not, run: node tools/offline.mjs)', () => { const { was, now } = check(); assert.equal(was, now); });

test('everything the app asks for is in the list', () => {
  const all = files(), at = (p, from) => new URL(p, new URL(from, 'http://x/')).pathname.slice(1);
  for (const p of Object.keys(all).filter(p => p.endsWith('.js'))) for (const [, q] of read(p).matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) assert.ok(all[at(q, p)], `${p} loads ${q}`);
  for (const [, q] of read('index.html').matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(all[at(q, '')], 'the page loads ' + q);
  for (const [, q] of read('app.css').matchAll(/url\("?([^")]+)"?\)/g)) if (!q.startsWith('data:')) assert.ok(all[at(q, 'app.css')], 'the styles load ' + q);
  for (const { src } of JSON.parse(read('manifest.webmanifest')).icons) assert.ok(all[src], src);
});
