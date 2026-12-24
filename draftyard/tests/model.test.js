import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { seed, typeNamed } from '../js/catalog.js';
import { Model } from '../js/model.js';
import { slice, unseamed } from '../js/cut.js';
import { near } from './build.test.js';
import { UNCUT, categoryOf } from '../js/catalog.js';
import { sampleHouse } from '../js/sample.js';

function start() {
  const d = new Doc(); seed(d);
  const [L1, L2, R] = d.levels().map(l => l.id), T = (of, n) => typeNamed(d, of, n).id;
  const wall = (a, b, rest) => d.add({ cat: 'wall', type: T('wall', 'Generic'), level: L1, a, b, loc: 'center', top: L2, ...rest });
  return { d, L1, L2, R, T, wall };
}

test('a small house: joins, rooms, openings and quantities', () => {
  const { d, L1, T, wall } = start();
  const w = [wall([0, 0], [8, 0]), wall([8, 0], [8, 6]), wall([8, 6], [0, 6]), wall([0, 6], [0, 0]), wall([4, 0], [4, 6])];
  const door = d.add({ cat: 'door', type: T('door', 'Single'), host: w[4], d: 3, sill: 0 }), win = d.add({ cat: 'window', type: T('window', 'Casement'), host: w[0], d: 2, sill: 0.9 });
  const r1 = d.add({ cat: 'room', level: L1, at: [2, 3], name: 'Living', number: '1' }), r2 = d.add({ cat: 'room', level: L1, at: [6, 3], name: 'Bed', number: '2' });
  const m = (d.flush(), new Model(d));
  near(m.facts(d.get(r1)).area, 3.8 * 5.8, 1e-3); near(m.facts(d.get(r2)).area, 3.8 * 5.8, 1e-3);
  near(m.facts(d.get(w[4])).volume, (5.8 * 3 - 0.8 * 2.1) * 0.2, 1e-3);
  assert.deepEqual(m.sidesOf(d.get(door)).map(r => r.name).sort(), ['Bed', 'Living']);
  near(m.outlinesOn(L1)[0].length, 4);

  // Moving the partition reshapes both rooms and rebuilds only what it touches.
  let last;
  m.on(c => { last = c; });
  d.edit('Move', () => d.set(w[4], { a: [5, 0], b: [5, 6] }));
  near(m.facts(d.get(r1)).area, 4.8 * 5.8, 1e-3); near(m.facts(d.get(r2)).area, 2.8 * 5.8, 1e-3);
  assert.ok(last.built.has(w[4]) && last.built.has(door) && last.built.has(w[0]) && !last.built.has(w[1]) && !last.built.has(win), [...last.built].join());
  d.undo(); near(m.facts(d.get(r1)).area, 3.8 * 5.8, 1e-3);

  // Taking a wall away opens the room; undo closes it again.
  d.edit('Delete', () => d.remove(w[2]));
  assert.equal(m.regions.get(r1), null); assert.ok(!m.geo.has(r1));
  d.undo(); assert.ok(m.geo.has(r1));
});

test('changing a type changes everything of that type', () => {
  const { d, T, wall } = start(), a = wall([0, 0], [5, 0]), b = wall([0, 3], [5, 3], { type: T('wall', 'Concrete') }), m = (d.flush(), new Model(d));
  const v = m.volume(b);
  let last; m.on(c => { last = c; });
  d.edit('Type', () => { const t = d.typeOf(d.get(a)); d.set(t.id, { layers: [{ ...t.layers[0], t: 0.4 }] }); });
  near(m.volume(a), 5 * 3 * 0.4, 1e-3); near(m.volume(b), v, 1e-9); assert.ok(last.built.has(a) && !last.built.has(b));
  d.edit('Level', () => d.set(d.levels()[1].id, { z: 4 }));
  near(m.volume(a), 5 * 4 * 0.4, 1e-3);
});

test('walls attached to a gable roof rise to it', () => {
  const { d, L2, T, wall } = start(), c = [[0, 0], [8, 0], [8, 6], [0, 6]], w = c.map((p, i) => wall(p, c[(i + 1) % 4]));
  const roof = d.add({ cat: 'roof', type: T('roof', 'Clay'), level: L2, off: 0, poly: c, slope: 0.5, overhang: 0.4, gables: [1, 3] });
  for (const id of w) d.set(id, { attach: roof });
  const m = (d.flush(), new Model(d));
  near(m.geo.get(w[1]).box[5], 3 + 1.5, 0.01); near(m.geo.get(w[0]).box[5], 3.05, 0.011);
});

test('a stair cuts the floor it rises to', () => {
  const { d, L1, L2, T } = start();
  const f = d.add({ cat: 'floor', type: T('floor', 'Concrete slab'), level: L2, off: 0, poly: [[0, 0], [8, 0], [8, 6], [0, 6]] });
  const m = new Model(d), before = m.facts(d.get(f)).area;
  const s = d.edit('Stair', () => d.add({ cat: 'stair', type: T('stair', 'Timber'), level: L1, top: L2, at: [1, 3], rot: 0, shape: 'straight' }));
  near(before - m.facts(d.get(f)).area, 15 * 0.26 * 1, 1e-6);
  d.edit('Off', () => d.set(s, { cut: false })); near(m.facts(d.get(f)).area, 48);
});

test('plan cut: thick outside, thin between layers, no seams', () => {
  const { d, T, wall } = start(), t = T('wall', 'Exterior – Brick'), c = [[0, 0], [6, 0], [6, 4], [0, 4]], w = c.map((p, i) => wall(p, c[(i + 1) % 4], { type: t, loc: 'center' })), m = (d.flush(), new Model(d));
  let thick = 0, thin = 0, caps = 0;
  const capArea = c => { let s = 0; for (let i = 0; i < c.tri.length; i += 3) { const [a, b, d] = [0, 1, 2].map(k => c.tri[i + k] * 3), p = c.pos; s += ((p[b] - p[a]) * (p[d + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[d] - p[a])) / 2; } return s; };
  const L = r => { let s = 0; for (let i = 0; i < r.length; i += 6) s += Math.hypot(r[i + 3] - r[i], r[i + 4] - r[i + 1]); return s; };
  for (const id of w) { const o = slice(m.geo.get(id), [0, 0, 1], 1.2, [1, 0, 0], [0, 1, 0], 1); caps += o.caps.reduce((s, c) => s + capArea(c), 0); thick += L(unseamed(o.thick, m.near.get(id))); thin += L(o.thin); }
  const T0 = 0.315; near(thick, 2 * (6 + T0 + 4 + T0) + 2 * (6 - T0 + 4 - T0), 0.02);
  // Three boundaries inside, each its own ring, and each drawn from both sides.
  let want = 0; for (const o of [0.102, 0.202, 0.302]) { const k = o - T0 / 2; want += 2 * (6 + 2 * k + 4 + 2 * k); } near(thin, want * 2, 0.02);
  near(caps, (6 + T0) * (4 + T0) - (6 - T0) * (4 - T0), 1e-3);
});

test('every solid in the sample closes where it is cut', () => {
  const d = new Doc(); sampleHouse(d); d.flush();
  const m = new Model(d), open = [];
  for (const [id, g] of m.geo) {
    const e = d.get(id); if (g.room || UNCUT.has(categoryOf(e, d))) continue;
    for (const [n, R, U, cs] of [[[0, 0, 1], [1, 0, 0], [0, 1, 0], [0.4, 1.2, 4.2, 7]], [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1.7, 5.7, 9.3]], [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, 2.85, 6.6]]])
      for (const c of cs) if (!slice(g, n, c, R, U).caps) open.push(e.cat + ' ' + (d.typeOf(e).name || '') + ' at ' + n + '=' + c);
  }
  assert.deepEqual(open, []);
});

test('every kind of element builds', () => {
  const { d, L1, L2, T, wall } = start();
  const w = wall([0, 0], [9, 0], { type: T('wall', 'Curtain') });
  const ids = [w, d.add({ cat: 'door', type: T('door', 'Glazed'), host: w, d: 4, sill: 0 }), d.add({ cat: 'opening', type: T('opening', 'Wall'), host: w, d: 7, sill: 0 }),
    d.add({ cat: 'ceiling', type: T('ceiling', 'Suspended'), level: L1, off: 2.6, poly: [[0, 0], [4, 0], [4, 3], [0, 3]] }), d.add({ cat: 'column', type: T('column', 'Steel'), level: L1, top: L2, at: [2, 2], rot: 0.3 }),
    d.add({ cat: 'beam', type: T('beam', 'Steel'), level: L2, off: 0, a: [0, 2], b: [5, 2] }), d.add({ cat: 'stair', type: T('stair', 'Open'), level: L1, top: L2, at: [1, 5], shape: 'U', rail: T('railing', 'Glass') }),
    d.add({ cat: 'railing', type: T('railing', 'Cable'), level: L2, pts: [[0, 0], [3, 0], [3, 2]] }), d.add({ cat: 'component', type: T('component', 'Sofa'), level: L1, at: [3, 3], rot: 1 }),
    d.add({ cat: 'roof', type: T('roof', 'Flat'), level: L2, form: 'flat', poly: [[0, 0], [4, 0], [4, 3], [0, 3]], overhang: 0 })];
  const m = (d.flush(), new Model(d));
  for (const id of ids) assert.ok(m.geo.get(id)?.box, d.get(id).cat);
  for (const id of ids) assert.ok(m.facts(d.get(id)));
});
