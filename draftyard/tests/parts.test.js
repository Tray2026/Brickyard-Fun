import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { seed } from '../js/catalog.js';
import { Mesh, paint, volumeOf, PLANONLY } from '../js/mesh.js';
import { buildCurtain, buildDoor, buildWindow } from '../js/build/openings.js';
import { buildBeam, buildColumn, buildStair, layStair } from '../js/build/frame.js';
import { buildRoof, buildSlab } from '../js/build/slabs.js';
import { buildThing } from '../js/build/things.js';
import { area } from '../js/geom.js';
import { gableEnds, roofShape } from '../js/roofs.js';
import { near, closed } from './build.test.js';

const P = Object.assign(() => paint('#cccccc'), { metal: paint('#888888') });

for (const units of ['mm', 'ft']) {
  const d = new Doc(); seed(d, { units });
  test(`every ${units} family builds right way out and to size`, () => {
    for (const t of d.of('type')) {
      const M = new Mesh();
      if (t.of === 'door') buildDoor(M, t, 0.3, P); else if (t.of === 'window') buildWindow(M, t, 0.3, P); else if (t.of === 'component') buildThing(M, t, P);
      else if (t.of === 'column') buildColumn(M, t, 0, 3, P); else if (t.of === 'beam') buildBeam(M, t, [0, 0, 3], [4, 2, 3.5], P); else continue;
      const g = M.done();
      assert.ok(volumeOf(g) > 1e-4, t.name + ' volume ' + volumeOf(g));
      assert.ok(g.pos.every(Number.isFinite), t.name + ' finite');
      if (t.of === 'component' && !['dining', 'roundtable'].includes(t.shape)) {
        const [x0, y0, z0, x1, y1, z1] = g.box;
        assert.ok(x1 - x0 < t.w * 1.12 + 0.05 && y1 - y0 < t.d * 1.12 + 0.12 && z1 < t.h * 1.1 + 0.25 && z0 > -1.5, `${t.name} ${[x1 - x0, y1 - y0, z1 - z0].map(v => v.toFixed(2))} for ${t.w} ${t.d} ${t.h}`);
      }
    }
  });
  test(`${units} doors, windows and structure are closed solids`, () => {
    for (const t of d.of('type')) {
      const M = new Mesh();
      if (t.of === 'door') buildDoor(M, t, 0.3, P); else if (t.of === 'window') buildWindow(M, t, 0.3, P); else if (t.of === 'column') buildColumn(M, t, 0, 3, P); else if (t.of === 'beam') buildBeam(M, t, [0, 0, 3], [4, 2, 3.5], P); else continue;
      assert.equal(closed(M.done()), 0, t.name);
    }
  });
}

test('mirrored doors still face outwards', () => {
  const d = new Doc(); seed(d);
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const M = new Mesh(); M.at(3, 2, 1, 0.7, sx, sy); buildDoor(M, d.types('door')[0], 0.2, P);
    const g = M.done(); near(volumeOf(g), (() => { const N = new Mesh(); buildDoor(N, d.types('door')[0], 0.2, P); return volumeOf(N.done()); })(), 1e-4);
  }
});

test('stairs climb to the floor above and clear their footprint', () => {
  const d = new Doc(); seed(d);
  for (const t of d.types('stair')) for (const shape of ['straight', 'L', 'U']) for (const flip of [false, true]) {
    const e = { at: [2, 1], rot: 0.5, shape, flip }, lay = layStair(e, t, 3), M = new Mesh();
    assert.ok(lay.r <= t.rise + 1e-9); assert.equal(lay.flights.reduce((s, f) => s + f.n, 0), lay.n);
    buildStair(M, e, t, lay, 0, P);
    const g = M.done(); near(g.box[5], 3 - lay.r, 0.25); assert.ok(g.box[2] > -0.05); assert.ok(volumeOf(g) > 0.05, t.name + shape + volumeOf(g));
    if (!t.open) assert.equal(closed(g), 0, t.name + ' ' + shape);
    assert.ok([...g.ef].filter(f => f & PLANONLY).length >= lay.n);
  }
});

test('slab with a hole', () => {
  const M = new Mesh(); buildSlab(M, { poly: [[0, 0], [5, 0], [5, 4], [0, 4]], holes: [[[1, 1], [2, 1], [2, 3], [1, 3]]], z: 3, layers: [{ m: P(), t: 0.05 }, { m: P(), t: 0.2 }] });
  const g = M.done(); near(volumeOf(g), 18 * 0.25, 1e-4); assert.equal(closed(g), 0);
});

test('roofs are solid: footprint times thickness', () => {
  const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 9], [0, 9]], R = [[0, 0], [10, 0], [10, 6], [0, 6]];
  for (const [poly, gables] of [[R, []], [R, [1, 3]], [L, []], [L, gableEnds(L)], [R, [1, 2, 3]]]) {
    const M = new Mesh(), s = roofShape({ poly, slope: 0.6, overhang: 0.4, thickness: 0.3, base: 3, gables });
    buildRoof(M, s, [{ m: P(), t: 0.05 }, { m: P(), t: 0.25 }]);
    const g = M.done(); near(volumeOf(g), area(s.eaves) * s.up, 0.01);
  }
});

test('curtain wall with a door in it', () => {
  const d = new Doc(); seed(d);
  const M = new Mesh(); buildCurtain(M, { a: [0, 0], turn: 0.3, s0: 0, s1: 6, z0: 0, top: () => 3, openings: [{ s0: 2, s1: 3.8, z0: 0, z1: 2.1 }] }, d.types('wall').find(t => t.kind === 'curtain'), P);
  const g = M.done(); assert.ok(volumeOf(g) > 0.1); assert.equal(closed(g), 0);
});
