// Remakes tests/fixtures/house.json.gz: the sample house, with a few columns and
// beams added, as the Revit reader hands it over. Needs Rust.
//   node tests/fixture.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { asRevit } from './as-revit.js';
import { house } from './house.js';

const root = new URL('..', import.meta.url).pathname, dir = mkdtempSync(join(tmpdir(), 'draftyard-')), { doc, model } = house();
writeFileSync(join(dir, 'in.json'), JSON.stringify(asRevit(doc, model)));
execFileSync('cargo', ['run', '--locked', '--example', 'from_json', '--', join(dir, 'in.json'), join(dir, 'out')], { cwd: join(root, 'tools/rvt-web'), stdio: 'inherit' });
const bin = n => readFileSync(join(dir, 'out', n + '.bin')).toString('base64'), json = n => JSON.parse(readFileSync(join(dir, 'out', n + '.json'), 'utf8'));
mkdirSync(join(root, 'tests/fixtures'), { recursive: true });
writeFileSync(join(root, 'tests/fixtures/house.json.gz'), gzipSync(JSON.stringify({ model: json('model'), materials: json('materials'), pos: bin('pos'), idx: bin('idx'), edge: bin('edges'), parts: bin('parts') }), { level: 9 }));
console.log('Written.');
