// What the importer makes of walls whose true shape is known: their openings, outlines and
// thickness, the doors in them, and what is only filed under walls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { triangulate } from '../js/geom.js';
import { toProject } from '../js/io/rvt-map.js';
import { volumeOf } from '../js/mesh.js';
import { Model } from '../js/model.js';

const FT = 0.3048, near = (a, b, tol, say) => assert.ok(Math.abs(a - b) <= tol, `${say}: ${a} should be ${b}`);
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/**
 * An upright slab as the reader gives a solid: its outline (along it and up) with holes, from n0 to n1 across. Everything
 * stands in a building that is turned and well away from the middle of the plan, as real ones are. Sizes are in metres.
 */
const TURN = 0.4, c = Math.cos(TURN), s = Math.sin(TURN), W = (x, y, z) => [x * c - y * s + 40, x * s + y * c - 25, z];
function slab(ring, holes, n0, n1, [x, y] = [0, 0], up = false) {
  const { pts, tri } = triangulate(ring, holes), P = (q, n) => up ? W(x - n, y + q[0], q[1]) : W(x + q[0], y + n, q[1]), out = [], a = Math.min(n0, n1), b = Math.max(n0, n1);
  for (let i = 0; i < tri.length; i += 3) { const [p, q, r] = [0, 1, 2].map(k => pts[tri[i + k]]); out.push([P(p, a), P(q, a), P(r, a)], [P(p, b), P(r, b), P(q, b)]); }
  const turns = l => l.reduce((k, p, i) => { const q = l[(i + 1) % l.length]; return k + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
  for (const [l, hole] of [[ring, false], ...holes.map(h => [h, true])]) l.forEach((p, i) => { let q = l[(i + 1) % l.length]; if (turns(l) === hole) [p, q] = [q, p]; out.push([P(p, a), P(p, b), P(q, b)], [P(p, a), P(q, b), P(q, a)]); });
  return out;
}
function file(things, over) {
  const pos = [], idx = [], parts = [], elements = [];
  things.forEach(({ t = 'IFCWALL', n = 'Basic Wall:Generic:1', cat = 'Walls', tris, at = [0, 0, 0], ps = [], ...more }, k) => {
    const i = k + 1, v0 = pos.length / 3, i0 = idx.length, l = tris.flat(), o = W(...at), q = l.map(p => { const x = p[0] - o[0], y = p[1] - o[1]; return [x * c + y * s, y * c - x * s, p[2] - o[2]]; }), low = f => [0, 1, 2].map(a => f(...q.map(p => p[a])) / FT);
    pos.push(...l.flat()); l.forEach((_, j) => idx.push(j)); parts.push(i, v0, l.length, i0, l.length, 0xffc0c0c0, 0, 0, 0, 0);
    const [fam, typ] = n.split(':');
    elements.push({ i, t, n: `${fam}:${typ}:${1000 + i}`, id: String(1000 + i), s: 0, at: o.map(v => v / FT), rot: TURN, bb: [...low(Math.min), ...low(Math.max)], solid: true, ps: [['Pset', [['Category', ['t', cat]], ...(fam ? [['Family', ['t', fam]]] : []), ...(typ ? [['Type', ['t', typ]]] : []), ...ps]]], ...more });
  });
  const model = { project: 'Slabs', units: [], storeys: [['Ground', 0], ['First', 3 / FT]], materials: [], layerSets: [], layers: {}, aggregates: [], elements, openings: [], ...over };
  const p = toProject({ name: 'Slabs', key: 'k', units: 'mm', model, materials: [['Grey', 0xc0c0c0, 0]], pos: new Float32Array(pos), idx: new Uint32Array(idx), edge: new Float32Array(0), parts: new Uint32Array(parts) });
  p.doc.blobs.set('k', p.blob);
  const model3 = new Model(p.doc), of = k => [...p.doc.els.values()].find(e => e.src?.[1] === String(1001 + k)), volume = geo => geo.parts.reduce((v, q) => v + volumeOf(q), 0);
  /** Its volume as it is, and as it would be if it were drawn here instead. */
  const both = e => [model3.volume(e.id), volume(model3.build({ ...e, mesh: undefined }, model3.hosted.get(e.id) || []))];
  const holes = e => p.doc.of('opening').filter(o => o.host === e.id).map(o => [o.d - o.w / 2, o.sill, o.d + o.w / 2, o.sill + o.h].map(v => +v.toFixed(3) + 0)).sort((a, b) => a[0] - b[0]);
  return { ...p, model: model3, of, both, holes };
}
const wall = (ring, holes = [], T = 0.2, more = {}) => ({ tris: slab(ring, holes, -T / 2, T / 2), ...more });

test('holes nothing fills stay openings when a wall is drawn afresh, also those that run out at its top or its end', () => {
  const hatch = rect(3, 1, 3.6, 1.8);
  // A passage and a hatch; a glass front up to the top; one from the corner on, clear of the floor; and a slot right along the wall.
  const plain = [[0, 0], [1, 0], [1, 2.1], [2, 2.1], [2, 0], [6, 0], [6, 3], [0, 3]], front = [[0, 0], [6, 0], [6, 3], [5, 3], [5, 0.5], [2, 0.5], [2, 3], [0, 3]], end = [[0, 0], [6, 0], [6, 0.8], [2, 0.8], [2, 2.9], [6, 2.9], [6, 3], [0, 3]];
  const { of, both, holes } = file([wall(plain, [hatch]), wall(front), wall(end), { tris: [...slab(rect(0, 0, 6, 1), [], -0.1, 0.1), ...slab(rect(0, 1.4, 6, 3), [], -0.1, 0.1)] }]);
  assert.deepEqual(holes(of(0)), [[1, 0, 2, 2.1], [3, 1, 3.6, 1.8]]); assert.deepEqual(holes(of(1)), [[2, 0.5, 5, 3]]); assert.deepEqual(holes(of(2)), [[2, 0.8, 6, 2.9]]); assert.deepEqual(holes(of(3)), [[0, 1, 6, 1.4]]);
  for (const k of [0, 1, 2, 3]) { const e = of(k), [was, now] = both(e); assert.equal(e.mesh.own, undefined, `wall ${k}`); near(now, was, 2e-3, `wall ${k}`); }
});

test('a wall with a slope or a step to its outline says so, and gets no made-up openings', () => {
  const slope = [[0, 0], [6, 0], [6, 3], [0, 2.4]], gable = [[0, 0], [6, 0], [6, 2], [3, 3.5], [0, 2]], dip = [[0, 0], [6, 0], [6, 3], [4, 3], [3, 2], [2, 3], [0, 3]];
  const { of, holes } = file([wall(slope), wall(gable), wall(dip), wall(rect(0, 0, 6, 3))]);
  for (const k of [0, 1, 2]) { assert.deepEqual(holes(of(k)), [], `wall ${k}`); assert.equal(of(k).mesh.own, true, `wall ${k}`); assert.ok(of(k).a, 'and is a wall all the same'); }
  assert.equal(of(3).mesh.own, undefined);
});

test('a skirting on both sides is no slot in the wall, and what the next wall takes off an end is no opening', () => {
  // As Revit gives a wall with its skirting: one solid, with no face of the wall behind it.
  const skirted = { tris: [...slab(rect(0, 0, 6, 0.15), [], -0.12, 0.12), ...slab(rect(0, 0.15, 6, 3), [], -0.1, 0.1)] }, trimmed = wall([[0.1, 0], [6, 0], [6, 3], [0, 3], [0, 2.5], [0.1, 2.5]]);
  const { of, holes } = file([skirted, trimmed]);
  assert.deepEqual(holes(of(0)), []); assert.equal(of(0).mesh.own, true); assert.deepEqual(holes(of(1)), []); assert.equal(of(1).mesh.own, undefined);
});

test('a door is placed by its hole when the file’s own place for it is off', () => {
  const door = (x0, x1, h, at, more) => ({ t: 'IFCDOOR', n: 'Single:900 x 2100:7', cat: 'Doors', tris: slab(rect(x0 - 0.05, 0, x1 + 0.05, h + 0.05), [], -0.12, 0.12), at: [at, 0, 0], host: 1, ...more });
  const cut = [[0, 0], [1, 0], [1, 2.1], [1.9, 2.1], [1.9, 0], [4, 0], [4, 2.1], [4.9, 2.1], [4.9, 0], [8, 0], [8, 3], [0, 3]];
  const { doc, of, both, holes, model } = file([wall(cut), door(1, 1.9, 2.1, 1, { size: [0.9 / FT, 2.1 / FT] }), door(4, 4.9, 2.1, 5.2, { size: [2 / FT, 2.1 / FT] })]);
  for (const [k, d] of [[1, 1.45], [2, 4.45]]) { const e = of(k), t = doc.typeOf(e); assert.equal(e.host, of(0).id); near(e.d, d, 1e-3, 'middle'); near(e.w || t.w, 0.9, 1e-3, 'width'); near(e.h || t.h, 2.1, 1e-3, 'height'); near(e.sill, 0, 1e-3, 'sill'); }
  assert.deepEqual(holes(of(0)), [], 'they fill both'); const [was, now] = both(of(0)); near(now, was, 2e-3, 'the wall afresh');
  // It is still drawn just where the file has it.
  const g = model.geo.get(of(1).id).box, at = W(1.45, 0, 0); near((g[0] + g[3]) / 2, at[0], 1e-3, 'x'); near((g[1] + g[4]) / 2, at[1], 1e-3, 'y');
});

test('types whose names can’t be read are told apart by how thick their walls are', () => {
  const w = (T, y) => ({ tris: slab(rect(0, 0, 5, 3), [], -T / 2, T / 2, [0, y]), at: [0, y, 0], n: ':' }), { doc, model, of } = file([w(0.1, 0), w(0.25, 4), w(0.1, 8)]);
  assert.equal(of(0).type, of(2).type); assert.notEqual(of(0).type, of(1).type); assert.notEqual(doc.typeOf(of(0)).name, doc.typeOf(of(1)).name);
  for (const [k, T] of [[0, 0.1], [1, 0.25], [2, 0.1]]) { const { l, r } = model.sides(of(k)); near(l + r, T, 1e-3, `wall ${k}`); near(model.wallLine(of(k)).a[0], of(k).a[0], 1e-9, 'line'); }
});

test('shapes modelled in place and filed under walls stay shapes, and crowd no list of types', () => {
  const block = (n, tris, more) => ({ n, tris, ...more }), ramp = () => slab([[0, 0], [4, 0], [4, 0.4]], [], -1.5, 1.5), post = slab(rect(0, 0, 0.12, 5), [], -0.06, 0.06);
  const real = wall([[0, 0], [2, 0], [2, 2.1], [3, 2.1], [3, 0], [6, 0], [6, 3], [0, 3]]), { doc, of, model } = file([
    real, real, real, block('Ramps 12:Ramps 3', ramp()), block('Ramps 15:Ramps 3', ramp()), block('Lamp Post2:Lamp Post', post), block(':', ramp()),
    // One that a door stands in is a wall, whatever it is called.
    block('Facade 1:Facade 1', slab(rect(0, 0, 5, 3), [], -0.15, 0.15)), { t: 'IFCDOOR', n: 'Single:900:7', cat: 'Doors', tris: slab(rect(1, 0, 1.9, 2.1), [], -0.02, 0.02), at: [1.45, 0, 0], host: 8, size: [0.9 / FT, 2.1 / FT] },
  ]);
  for (const k of [3, 4, 5, 6]) { const e = of(k), t = doc.typeOf(e); assert.equal(e.cat, 'wall'); assert.equal(e.a, undefined, `thing ${k} has no line`); assert.ok(t.fixed); assert.ok(model.geo.get(e.id).came); assert.ok(!doc.types('wall').includes(t)); assert.equal(model.facts(e.id)?.width, undefined); }
  assert.equal(of(3).type, of(4).type, 'one type for all of a name'); assert.equal(doc.typeOf(of(5)).name, 'Lamp Post');
  for (const k of [0, 1, 2, 7]) { assert.ok(of(k).a, `wall ${k} has a line`); assert.ok(!doc.typeOf(of(k)).fixed); }
  assert.equal(of(8).host, of(7).id);
});
