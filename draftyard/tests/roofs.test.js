import test from 'node:test';
import assert from 'node:assert/strict';
import { area, bounds, inside } from '../js/geom.js';
import { gableEnds, profileUnder, roofShape, sweep } from '../js/roofs.js';

const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const cover = s => s.reduce((t, k) => t + area([k.a0, k.b0, k.b1, k.a1]), 0);
const ridge = s => Math.max(...s.map(k => k.z1));
const all = (poly, k = 1) => poly.map(() => k);
const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 9], [0, 9]];
const T = [[0, 0], [12, 0], [12, 4], [8, 4], [8, 10], [4, 10], [4, 4], [0, 4]];
const U = [[0, 0], [12, 0], [12, 9], [9, 9], [9, 4], [3, 4], [3, 9], [0, 9]];
const H = [[0, 0], [4, 0], [4, 5], [8, 5], [8, 0], [12, 0], [12, 12], [8, 12], [8, 8], [4, 8], [4, 12], [0, 12]];
const odd = [[0, 0], [7, -1], [11, 3], [8, 5], [9, 9], [3, 8], [2, 4]];

test('hip on a rectangle', () => {
  const s = sweep(rect(0, 0, 10, 6), all([1, 1, 1, 1]));
  near(cover(s), 60); near(ridge(s), 3);
});

test('gable and shed on a rectangle', () => {
  const g = sweep(rect(0, 0, 10, 6), [1, 0, 1, 0]);
  near(cover(g.filter(s => s.side % 2 === 0)), 60); near(ridge(g), 3);
  const shed = sweep(rect(0, 0, 10, 6), [0.25, 0, 0, 0]);
  near(cover(shed.filter(s => s.side === 0)), 60); near(ridge(shed), 1.5);
});

test('hips cover L, T, U, H and uneven plans exactly once', () => {
  for (const [name, p] of Object.entries({ L, T, U, H, odd })) {
    const s = sweep(p, all(p, 0.5));
    assert.ok(s, name + ' swept');
    near(cover(s), area(p), 1e-3);
  }
});

test('an L is the higher of the hips over its two wings', () => {
  const r = roofShape({ poly: L, slope: 1, thickness: 0.2 });
  const hip = ([x0, y0, x1, y1], p) => Math.min(p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]);
  let n = 0;
  for (let x = 0.31; x < 10; x += 0.73) for (let y = 0.23; y < 9; y += 0.67) {
    if (!inside([x, y], L)) continue;
    near(r.z([x, y]), Math.max(hip([0, 0, 10, 4], [x, y]), hip([0, 0, 4, 9], [x, y])), 1e-3); n++;
  }
  assert.ok(n > 50);
});

test('gables on the ends of an L', () => {
  const ends = gableEnds(L);
  assert.deepEqual(ends.sort(), [1, 4]);
  const s = sweep(L, L.map((_, i) => ends.includes(i) ? 0 : 0.5));
  near(cover(s.filter(k => !ends.includes(k.side))), area(L), 1e-3);
});

test('gable ends are the short sides, whichever way the outline turns', () => {
  const r = rect(0, 0, 10, 6);
  assert.deepEqual(gableEnds(r).sort(), [1, 3]);
  const c = r.slice().reverse(), g = gableEnds(c);
  for (const i of g) near(Math.abs(c[i][1] - c[(i + 1) % 4][1]), 6);
  const s = roofShape({ poly: c, slope: 1, gables: g });
  near(Math.max(...s.strips.map(k => k.z1)), 3);
});

test('eaves drop below the wall line by the overhang', () => {
  const r = roofShape({ poly: rect(0, 0, 10, 6), slope: 0.5, overhang: 0.4, base: 3 });
  near(r.bottom, 2.8); near(r.z([5, 0]), 3); near(r.z([5, 3]), 4.5);
  const [x0, y0, x1, y1] = bounds(r.eaves);
  assert.deepEqual([x0, y0, x1, y1].map(v => +v.toFixed(6)), [-0.4, -0.4, 10.4, 6.4]);
});

test('a gable wall is told where it peaks', () => {
  const r = roofShape({ poly: rect(0, 0, 10, 6), slope: 0.5, overhang: 0.4, base: 3, gables: [1, 3] });
  const p = profileUnder(r, [10, 0], [10, 6]);
  assert.equal(p.length, 3); near(p[1][0], 3); near(p[1][1], 4.5); near(p[0][1], 3); near(p[2][1], 3);
});

test('random simple plans never fail', () => {
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let k = 0; k < 300; k++) {
    // Rectilinear: a comb of random blocks along a spine, as houses are.
    const m = 2 + Math.floor(rnd() * 4), top = [], w = 3 + Math.round(rnd() * 6) / 2;
    let x = 0;
    for (let i = 0; i < m; i++) { const h = 4 + Math.round(rnd() * 16) / 2; top.push([x, h], [x += w, h]); }
    const p = [[0, 0], [x, 0], ...top.reverse()].filter((q, i, a) => i === 0 || q[0] !== a[i - 1][0] || q[1] !== a[i - 1][1]);
    const clean = p.filter((q, i) => { const a = p[(i + p.length - 1) % p.length], b = p[(i + 1) % p.length]; return Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) > 1e-9; });
    const s = sweep(clean, all(clean, 0.5));
    assert.ok(s, 'swept ' + JSON.stringify(clean));
    near(cover(s), area(clean), 1e-2);
  }
});
