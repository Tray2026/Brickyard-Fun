import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { seed, typeNamed } from '../js/catalog.js';
import * as E from '../js/edit.js';
import { volumeOf } from '../js/mesh.js';
import { near } from './build.test.js';

function room() {
  const doc = new Doc(); seed(doc);
  const [L1, L2] = doc.levels().map(l => l.id), T = (of, n) => typeNamed(doc, of, n).id, c = [[0, 0], [0, 4], [6, 4], [6, 0]];
  const w = c.map((p, i) => doc.add({ cat: 'wall', type: T('wall', 'Generic'), level: L1, top: L2, a: p, b: c[(i + 1) % 4], loc: 'center' }));
  const mid = doc.add({ cat: 'wall', type: T('wall', 'Generic'), level: L1, top: L2, a: [3, 0], b: [3, 4], loc: 'center' });
  const door = doc.add({ cat: 'door', type: T('door', 'Single'), host: w[1], d: 1.5, sill: 0, mark: 'D01' });
  const r = doc.add({ cat: 'room', level: L1, at: [1, 2], number: '01' });
  doc.flush();
  const model = new Model(doc), app = { doc, model };
  return { doc, model, app, w, mid, door, r, T, L1 };
}
const world = (m, d) => m.place(m.doc.get(d)).at.map(v => +v.toFixed(6));

test('moving a wall stretches its neighbours and keeps doors in place', () => {
  const { doc, model, app, w, mid, door, r } = room(), at = world(model, door);
  doc.edit('Move', () => E.move(app, [w[0]], [-2, 0]));
  assert.deepEqual(doc.get(w[1]).a, [-2, 4]); assert.deepEqual(doc.get(w[3]).b, [-2, 0]);
  assert.deepEqual(world(model, door), at); near(model.facts(doc.get(r)).area, 4.8 * 3.8, 1e-3);
  doc.edit('Move', () => E.move(app, [w[1]], [0, 1]));
  assert.deepEqual(doc.get(mid).b.map(v => +v.toFixed(6)), [3, 5]); near(model.facts(doc.get(r)).area, 4.8 * 4.8, 1e-3);
  doc.undo(); doc.undo(); near(model.facts(doc.get(r)).area, 2.8 * 3.8, 1e-3);
});

test('a partition slides along the walls it meets', () => {
  const { doc, app, mid } = room();
  doc.edit('Move', () => E.move(app, [mid], [1, 0.5]));
  assert.deepEqual(doc.get(mid).a, [4, 0]); assert.deepEqual(doc.get(mid).b, [4, 4]);
});

test('turning, mirroring and copying keep solids whole', () => {
  const { doc, model, app, w, mid, door, T, L1 } = room();
  const sofa = doc.edit('add', () => doc.add({ cat: 'component', type: T('component', 'Sofa'), level: L1, at: [1, 1], rot: 0.3 }));
  const vol = id => model.volume(id), all = [...w, mid], v0 = all.map(vol), d0 = vol(door), s0 = vol(sofa);
  doc.edit('Turn', () => E.rotate(app, [...all, sofa], [2, 2], 0.7)); all.forEach((id, i) => near(vol(id), v0[i], 1e-3)); near(vol(sofa), s0, 1e-4);
  doc.edit('Mirror', () => E.mirror(app, [...all, sofa], [0, 0], [1, 3]));
  all.forEach((id, i) => near(vol(id), v0[i], 1e-3)); near(vol(door), d0, 1e-4); near(vol(sofa), s0, 1e-4);
  assert.ok(volumeOf(model.geo.get(sofa).parts[0]) > 0, 'still right way out');
  const ids = doc.edit('Copy', () => { const n = E.copy(app, [w[1]]); E.move(app, n, [0, 10], { join: false }); return n; });
  assert.equal(ids.length, 1); assert.equal(doc.count('door'), 2); assert.equal(doc.of('door')[1].mark, 'D02');
});

test('mirroring a door across its own wall line puts the hinge on the mirrored side', () => {
  const { doc, model, app, w, door } = room();
  const tip = () => { const g = model.geo.get(door), b = g.box; return [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2]; }, a = tip();
  doc.edit('Mirror', () => E.mirror(app, w, [3, 0], [3, 4]));
  const b = tip(); near(b[0], 6 - a[0], 1e-3); near(b[1], a[1], 1e-3);
});

test('split, trim, extend and delete', () => {
  const { doc, model, app, w, mid, door } = room();
  const n = doc.edit('Split', () => E.split(app, w[1], 3)); near(doc.get(door).d, 1.5); assert.equal(doc.get(door).host, w[1]); assert.deepEqual(doc.get(n).a, [3, 4]);
  doc.undo();
  doc.edit('Shorten', () => E.setEnd(app, w[2], 'a', [6, 3])); doc.edit('Trim', () => assert.ok(E.trimCorner(app, w[1], [1, 4], w[2], [6, 1]))); assert.deepEqual(doc.get(w[2]).a.map(v => +v.toFixed(6)), [6, 4]);
  doc.edit('Short', () => E.setEnd(app, mid, 'b', [3, 2])); doc.edit('Extend', () => E.extendTo(app, mid, [0, 4], [6, 4], [3, 1])); near(doc.get(mid).b[1], 4);
  doc.edit('Delete', () => E.erase(app, [w[1]])); assert.ok(!doc.has(door)); assert.ok(model.regions.get(doc.of('room')[0].id) === null);
  doc.undo(); assert.ok(doc.has(door));
});

test('deleting a level takes its contents, and walls that rose to it keep their height', () => {
  const { doc, app, w } = room(), L2 = doc.levels()[1].id;
  doc.edit('Delete', () => E.erase(app, [L2])); assert.equal(doc.get(w[0]).top, null); near(doc.get(w[0]).h, 3);
});
