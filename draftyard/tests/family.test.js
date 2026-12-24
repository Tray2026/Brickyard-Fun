// Revit families as the reader hands them over, made up here so that every size
// in them is known, loaded into a project, placed and changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../js/catalog.js';
import { Doc } from '../js/doc.js';
import { addFamily, cannotPlace } from '../js/io/family.js';
import { Model } from '../js/model.js';
import { stretch } from '../js/stretch.js';

const FT = 0.3048, near = (a, b, say) => assert.ok(Math.abs(a - b) < 1e-4, `${say}: ${a} should be ${b}`);

/** Boxes and lines as the reader's arrays. */
function shapes(list) {
  const pos = [], nrm = [], idx = [], edge = [], parts = [], solids = [];
  for (const { box, line, mat = 0xffffffff, ...says } of list) {
    const v0 = pos.length / 3, i0 = idx.length, e0 = edge.length / 3;
    if (box) { const [a, b, c, d, e, f] = box; for (let i = 0; i < 8; i++) { pos.push(i & 1 ? d : a, i & 2 ? e : b, i & 4 ? f : c); nrm.push(0, 0, 127, 0); } idx.push(0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6); edge.push(a, b, c, d, e, f); }
    if (line) for (let i = 1; i < line.length; i++) edge.push(...line[i - 1], ...line[i]);
    parts.push(solids.length, v0, pos.length / 3 - v0, i0, idx.length - i0, 0, e0, edge.length / 3 - e0, mat, 0);
    solids.push(line ? { line: true, bent: line.length > 2, when: null, shown: true, ...says } : { class: 'ExtrusionElem', kind: -1, style: null, when: null, shown: true, plan: true, made: null, ...says });
  }
  return { pos: new Float32Array(pos), nrm: new Int8Array(nrm), idx: new Uint32Array(idx), edge: new Float32Array(edge), parts: new Uint32Array(parts), solids };
}
const arc = [...Array(9)].map((_, i) => [0.45 - 0.9 * Math.cos(i * Math.PI / 16), -0.1 - 0.9 * Math.sin(i * Math.PI / 16), 0]);
const list = [
  { box: [-0.45, -0.1, 0, -0.4, 0.1, 2], mat: 0 }, { box: [0.4, -0.1, 0, 0.45, 0.1, 2], mat: 0 }, // jambs, face to face
  { box: [-0.5, -0.12, 0, 0.5, -0.1, 2.05], mat: 0 }, { box: [-0.5, 0.1, 0, 0.5, 0.12, 2.05], mat: 0 }, // trims, inside and out
  { box: [-0.4, -0.1, 0, 0.4, -0.06, 1.95], when: 7, made: 9, mat: 0, plan: false }, { box: [-0.4, -0.1, 0, 0.4, -0.06, 1.95], when: 8, shown: false, mat: 1, plan: false }, // a leaf of wood, or of glass
  { line: arc }, { line: [[0.45, -0.1, 0], [0.45, -1, 0]] }, { line: [[-0.45, 0, 0.7], [0.45, 0, 0.7]] }, // its swing, and a line of an elevation
];
const type = (name, w, h, wood, made = 100) => ({ name, says: { '-1001301': [w / FT, 0, -1], '-1001300': [h / FT, 0, -1], 7: [0, wood ? 1 : 0, -1], 8: [0, wood ? 0 : 1, -1], 9: [0, 0, made] } });
const door = (more = {}) => {
  const { solids, ...arrays } = shapes(list), types = [type('900', 0.9, 2, true), type('1100', 1.1, 2.1, true, 102), type('900 glazed', 0.9, 2, false)];
  return { name: 'Oak door.rfa', key: 'f1', info: { version: 2020, categories: ['Türen'] }, said: { release: 2020, category: -2000023, solids, hole: { x: [-0.45, 0.45], y: [-0.1, 0.1], z: [0, 2] }, names: {}, types, now: types[0].says, at: 0, holed: 0,
    materials: [{ id: 100, name: 'Mahogany', class: 'Wood', color: 0x336699, clear: 0 }, { id: 101, name: 'GL', class: 'Glass', color: 0xffeedd, clear: 0 }, { id: 102, name: 'Ash', class: 'Wood', color: 0xccddee, clear: 0 }] }, ...arrays, ...more };
};
function project() {
  const doc = new Doc(); seed(doc, { units: 'mm', name: 'T', levels: [['Ground', 0], ['First', 3]] });
  const lv = doc.levels()[0].id, wall = doc.add({ cat: 'wall', type: doc.types('wall')[0].id, level: lv, a: [0, 0], b: [6, 0], h: 3, thick: 0.2 });
  return { doc, lv, wall, model: new Model(doc), load: f => doc.edit('Load family', () => addFamily(doc, f)), put: el => doc.edit('p', () => doc.add(el)) };
}
const extent = (parts, k, f = () => true) => { let a = Infinity, b = -Infinity; for (const p of parts) if (!(p.ef & 2) && f(p)) for (let i = k; i < p.pos.length; i += 3) { a = Math.min(a, p.pos[i]); b = Math.max(b, p.pos[i]); } return [a, b]; };

test('a door family brings its types, sizes and materials', () => {
  const { doc, load } = project(), got = load(door()), [a, b, c] = got.ids.map(i => doc.get(i));
  assert.equal(got.of, 'door'); assert.deepEqual([a.name, b.name, c.name, a.fam], ['900', '1100', '900 glazed', 'Oak door']);
  near(a.w, 0.9, 'width'); near(b.w, 1.1, 'width'); near(b.h, 2.1, 'height');
  assert.deepEqual(got.stretched, ['1100']); assert.equal(b.like, '900'); assert.equal(a.like, undefined);
  const mats = t => [...new Set(t.proto.p.map(p => doc.get(p[7])?.name).filter(Boolean))].sort();
  assert.deepEqual([mats(a), mats(b), mats(c)], [['Mahogany'], ['Ash', 'Mahogany'], ['GL', 'Mahogany']]);
  assert.equal(doc.first('material', m => m.name === 'Mahogany').color, '#996633'); assert.ok(doc.first('material', m => m.name === 'GL').alpha < 0.6);
});

test('its plan symbol is drawn on plans only, and the closed leaf is not', () => {
  const { doc, load } = project(), t = doc.get(load(door()).first), flags = t.proto.p.map(p => p[8]);
  assert.equal(flags.filter(f => f === 2).length, 2); assert.equal(flags.filter(f => f === 1).length, 1); // the swing, not the elevation; the leaf
});

test('placed in a wall it reaches both faces, whatever the wall', () => {
  const { doc, model, wall, load, put } = project(), t = load(door()).first, id = put({ cat: 'door', type: t, host: wall, d: 3, sill: 0 }), y = () => extent(model.geo.get(id).parts, 1);
  near(y()[0], -0.12, 'inside trim'); near(y()[1], 0.12, 'outside trim'); assert.deepEqual(extent(model.geo.get(id).parts, 0).map(v => +v.toFixed(3)), [2.5, 3.5]);
  doc.edit('thick', () => doc.set(wall, { thick: 0.4 }));
  near(y()[0], -0.22, 'inside trim'); near(y()[1], 0.22, 'outside trim');
  const leaf = model.geo.get(id).parts[4]; near(extent([leaf], 1)[0], -0.2, 'the leaf stays by the face it was at'); near(extent([leaf], 1)[1], -0.16, 'and as thick as it was');
  doc.undo(); near(y()[1], 0.12, 'undone');
});

test('other sizes keep the width of frames, and swings stay round', () => {
  const { doc, model, wall, load, put } = project(), got = load(door()), id = put({ cat: 'door', type: got.ids[1], host: wall, d: 3, sill: 0 }), p = model.geo.get(id).parts, [a, b] = extent([p[0]], 0);
  near(b - a, 0.05, 'jamb'); near(a, 2.45, 'its place'); near(extent([p[0]], 2)[1], 2.1, 'height');
  const e = p.find(x => x.ef === 2).edge, c = [3.55, -0.1]; for (let i = 0; i < e.length; i += 3) near(Math.hypot(e[i] - c[0], e[i + 1] - c[1]), 1.1, 'radius');
  doc.edit('w', () => doc.set(id, { w: 1.5 })); near(extent([model.geo.get(id).parts[0]], 0)[0], 2.25, 'this one alone');
});

test('loading it again changes the types that are there', () => {
  const { doc, model, wall, load, put } = project(), one = load(door()), id = put({ cat: 'door', type: one.first, host: wall, d: 3, sill: 0 }), n = [doc.count('type'), doc.count('material')], next = door({ key: 'f2' });
  next.said.solids[4].shown = true; next.pos[4 * 24 + 1] -= 0.05; // the leaf changed
  const two = load(next);
  assert.deepEqual(two.ids, one.ids); assert.equal(two.again, true); assert.deepEqual([doc.count('type'), doc.count('material')], n);
  assert.equal(doc.get(one.first).proto.b, 'f2'); near(extent([model.geo.get(id).parts[4]], 1)[0], -0.15, 'the placed one follows');
  doc.undo(); assert.equal(doc.get(one.first).proto.b, 'f1');
});

test('a piece of furniture stands on its footprint and takes the sizes of its types', () => {
  const { solids, ...arrays } = shapes([{ box: [0, 0, 0.7, 1.6, 0.8, 0.75] }, { box: [0, 0, 0, 0.05, 0.05, 0.7] }]), { doc, lv, model, load, put } = project();
  const t = (name, w) => ({ name, says: { 5: [w / FT, 0, -1], 6: [0.8 / FT, 0, -1] } }), types = [t('1600', 1.6), t('2000', 2)];
  const got = load({ name: 'Desk.rfa', key: 'd', info: {}, ...arrays, said: { category: -2000080, solids, hole: null, names: { 5: 'Width', 6: 'Depth' }, types, now: types[0].says, at: 0, materials: [], holed: 0 } });
  assert.equal(got.of, 'component'); assert.equal(got.group, 'furniture'); assert.deepEqual(got.stretched, ['2000']);
  const id = put({ cat: 'component', type: got.ids[1], level: lv, at: [3, -3], rot: 0 }), b = model.geo.get(id).box.map(v => +v.toFixed(3));
  assert.deepEqual(b, [2, -3.4, 0, 4, -2.6, 0.75]);
  near(extent([model.geo.get(id).parts[1]], 0)[1], 2.05, 'a leg stays as thick'); assert.equal(doc.get(doc.get(got.first).proto.p[0][7]).name, 'Oak');
});

test('what cannot be placed says why', () => {
  const say = (more, info = { version: 2020 }) => cannotPlace({ info, said: more && { solids: [{ class: 'ExtrusionElem' }], category: -2000151, ...more } });
  assert.equal(say({}), null);
  assert.match(say(null, { version: 2013 }), /Revit 2013/); assert.match(say({ category: -2003000 }), /profile/); assert.match(say({ category: -2000280 }), /title block/);
  assert.match(say({ flat: true }), /tag/); assert.match(say({ long: true }), /along a line/); assert.match(say({ solids: [{ line: true }] }), /only lines/);
});

test('nothing is stretched that is the right size', () => {
  const fit = { x: [0, 1], y: [0, 1], z: [0, 1] };
  assert.equal(stretch(fit, { w: 1, h: 1, d: 1 }), null); assert.equal(stretch(fit, {}), null);
  // A wall thinner than what stands in it is still crossed in order.
  const s = stretch({ ...fit, wall: true, unit: [0, 0.8, -1] }, { w: 1, h: 1, d: 0.3 }), ys = [0, 0.2, 0.5, 0.8, 1].map(y => s.solid(new Float32Array([0, y, 0]))[1]);
  assert.ok(ys.every((y, i) => !i || y > ys[i - 1]), ys.join());
});
