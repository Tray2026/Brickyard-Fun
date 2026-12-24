import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { sampleHouse } from '../js/sample.js';

for (const units of ['mm', 'ft']) test('sample house builds in ' + units, () => {
  const d = new Doc(), warn = console.warn, bad = [];
  console.warn = (...a) => bad.push(a.join(' '));
  d.edit('new', () => sampleHouse(d, units));
  const t = performance.now(), m = new Model(d), ms = performance.now() - t;
  console.warn = warn;
  assert.deepEqual(bad, []);
  for (const r of d.of('room')) assert.ok(m.regions.get(r.id)?.area > 1.5, r.name + ' ' + m.regions.get(r.id)?.area);
  for (const c of ['wall', 'door', 'window', 'floor', 'roof', 'stair', 'railing', 'component', 'ceiling']) for (const e of d.of(c)) assert.ok(m.geo.get(e.id)?.box, c + ' ' + e.id);
  const tri = [...m.geo.values()].reduce((s, g) => s + g.parts.reduce((q, p) => q + (p.idx.length + p.glass.length) / 3, 0), 0);
  console.log(`# ${units}: ${d.els.size} elements, ${tri} triangles, ${ms.toFixed(0)} ms;`, d.of('room').map(r => `${r.name} ${m.regions.get(r.id).area.toFixed(1)}`).join(', '));
});
