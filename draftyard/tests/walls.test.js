import test from 'node:test';
import assert from 'node:assert/strict';
import { area, dist } from '../js/geom.js';
import { neighbours, solveJoins, visible } from '../js/joins.js';
import { network, outlines, regionAt, regions } from '../js/regions.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
let n = 0;
const wall = (a, b, t = 0.2, o = {}) => ({ id: ++n, a, b, l: t / 2, r: t / 2, z0: 0, z1: 3, ...o });
const box = (w, h, t) => {
  const c = [[0, 0], [w, 0], [w, h], [0, h]];
  return c.map((p, i) => wall(p, c[(i + 1) % 4], t));
};
const sum = (feet, walls) => walls.reduce((s, w) => s + area(feet.get(w.id).ring), 0);

test('a box of walls tiles exactly: outer less inner', () => {
  const w = box(6, 4, 0.3), f = solveJoins(w);
  near(sum(f, w), 6.3 * 4.3 - 5.7 * 3.7);
  for (const x of w) assert.equal(f.get(x.id).a + f.get(x.id).b, 'cornercorner');
});

test('walls of different thickness still tile', () => {
  const w = [wall([0, 0], [5, 0], 0.4), wall([5, 0], [5, 4], 0.1)], f = solveJoins(w);
  // An L: the 0.4 arm to the outer face of the 0.1 arm, then the rest of that arm.
  near(sum(f, w), 5.05 * 0.4 + (4 - 0.2) * 0.1);
});

test('location line on the outside face', () => {
  const c = [[0, 0], [0, 4], [6, 4], [6, 0]]; // clockwise, so left is outside
  const w = c.map((p, i) => ({ ...wall(p, c[(i + 1) % 4]), l: 0, r: 0.25 })), f = solveJoins(w);
  near(sum(f, w), 6 * 4 - 5.5 * 3.5);
});

test('a wall running into another stops at its face', () => {
  const w = [wall([0, 0], [6, 0], 0.3), wall([3, 0], [3, 4], 0.2)], f = solveJoins(w);
  assert.equal(f.get(w[1].id).a, 'tee');
  near(area(f.get(w[1].id).ring), (4 - 0.15) * 0.2);
  near(area(f.get(w[0].id).ring), 6 * 0.3);
});

test('a skewed wall running into another is trimmed along the face', () => {
  const w = [wall([0, 0], [6, 0], 0.3), wall([3, 0], [5, 3], 0.2)], f = solveJoins(w);
  near(f.get(w[1].id).La[1], 0.15); near(f.get(w[1].id).Ra[1], 0.15);
});

test('three walls in a T of ends, four in a cross, tile without overlap', () => {
  const t = [wall([0, 0], [-3, 0]), wall([0, 0], [3, 0]), wall([0, 0], [0, 3])], f = solveJoins(t);
  near(sum(f, t), 6 * 0.2 + 2.9 * 0.2);
  const x = [wall([0, 0], [-3, 0]), wall([0, 0], [3, 0]), wall([0, 0], [0, 3]), wall([0, -3], [0, 0])], g = solveJoins(x);
  near(sum(g, x), 6 * 0.2 + 2 * 2.9 * 0.2);
});

test('walls on different storeys do not join', () => {
  const w = [wall([0, 0], [5, 0]), wall([5, 0], [5, 4], 0.2, { z0: 3, z1: 6 })], f = solveJoins(w);
  assert.equal(f.get(w[0].id).b, 'free');
});

test('a very sharp corner is not mitred to infinity', () => {
  const w = [wall([0, 0], [5, 0]), wall([0, 0], [5, 0.4])], f = solveJoins(w);
  for (const x of w) for (const p of f.get(x.id).ring) assert.ok(dist(p, [0, 0]) < 6);
});

test('cut lines leave out the seams of a joined corner and tee', () => {
  const w = [...box(6, 4, 0.2), wall([3, 0], [3, 4], 0.2)], f = solveJoins(w), nb = neighbours(f);
  let total = 0;
  for (const x of w) {
    const r = f.get(x.id).ring;
    r.forEach((p, i) => { for (const [a, b] of visible(p, r[(i + 1) % r.length], nb.get(x.id))) total += dist(a, b); });
  }
  // The outside once, and round each of the two rooms.
  near(total, 2 * (6.2 + 4.2) + 2 * 2 * (2.8 + 3.8), 0.05);
});

test('rooms measure to wall faces', () => {
  const w = [...box(6, 4, 0.2), wall([3, 0], [3, 4], 0.1)], faces = network(w);
  const r = regionAt([1, 1], faces);
  near(r.area, (3 - 0.1 - 0.05) * 3.8);
  near(r.perimeter, 2 * (2.85 + 3.8));
  assert.equal(regions(faces).length, 2);
  assert.equal(regionAt([10, 10], faces), null);
});

test('a room closes where a wall only reaches a face', () => {
  const w = [...box(6, 4, 0.2), wall([3, 0.1], [3, 3.9], 0.1)];
  assert.equal(regions(network(w)).length, 2);
});

test('a room goes round a stub wall and a free-standing box', () => {
  const stub = [...box(6, 4, 0.2), wall([3, 0], [3, 2], 0.1)];
  near(regionAt([1, 1], network(stub)).area, 5.8 * 3.8 - 0.1 * 1.9);
  const c = [[2, 1], [3, 1], [3, 2], [2, 2]];
  const island = [...box(6, 4, 0.2), ...c.map((p, i) => wall(p, c[(i + 1) % 4], 0.2))];
  const r = regionAt([5, 3], network(island));
  near(r.area, 5.8 * 3.8 - 1.2 * 1.2); assert.equal(r.holes.length, 1);
});

test('separators split an open room', () => {
  const faces = network(box(6, 4, 0.2), [{ a: [2, 0], b: [2, 4] }]);
  near(regionAt([1, 1], faces).area, 1.9 * 3.8);
});

test('the building outline runs along outer faces and ignores stubs', () => {
  const w = [...box(6, 4, 0.2), wall([3, 0], [3, 4]), wall([6, 2], [8, 2])];
  const o = outlines(network(w, [], { prune: true }));
  assert.equal(o.length, 1); near(area(o[0]), 6.2 * 4.2);
});

test('a curtain wall stops at the faces of solid walls', () => {
  const f = solveJoins([{ id: 1, a: [0, 0], b: [5, 0], l: 0.15, r: 0.15, z0: 0, z1: 3 }, { id: 2, a: [0, 0], b: [0, 4], l: 0.05, r: 0.05, z0: 0, z1: 3, soft: true }]);
  assert.ok(Math.abs(f.get(2).La[1] - 0.15) < 1e-6 && Math.abs(f.get(2).Ra[1] - 0.15) < 1e-6);
  assert.ok(Math.abs(f.get(1).La[0] + 0.05) < 1e-6 && Math.abs(f.get(1).Ra[0] + 0.05) < 1e-6);
});
