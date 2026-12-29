// Lines that lie inside a roof, a floor or a wall, or close under one, are left out while it is shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { Mesh, PLANONLY, paint } from '../js/mesh.js';
import { Body, Sunk, beneath, stretches, under } from '../js/sunk.js';
import { sampleHouse } from '../js/sample.js';

const box = (x0, y0, z0, x1, y1, z1, leave = () => false) => {
  const M = new Mesh(); M.box(x0, y0, z0, x1, y1, z1, paint('#888888')); const g = M.done(), idx = [];
  // Some of its faces may be missing.
  for (let i = 0; i < g.idx.length; i += 3) { const z = [0, 1, 2].map(k => g.pos[g.idx[i + k] * 3 + 2]); if (!leave(z)) idx.push(...g.idx.subarray(i, i + 3)); }
  return { parts: [{ ...g, idx: new Uint32Array(idx) }], box: g.box };
};
/** Just enough of a model: things of a category with a shape each. */
function model(things) {
  const els = new Map(things.map(([id, cat, , rest]) => [id, { id, cat, ...rest }])), geo = new Map(things.map(([id, , g]) => [id, g]));
  return { doc: { get: id => els.get(id), typeOf: () => ({}) }, geo };
}
/** The lengths of an element's lines by what they lie in. */
function lengths(parts, own) {
  const by = {};
  for (const { edge, over } of parts || own.parts) for (let i = 0; i < edge.length / 6; i++) { const k = over?.[i] || 0, L = Math.hypot(edge[i * 6 + 3] - edge[i * 6], edge[i * 6 + 4] - edge[i * 6 + 1], edge[i * 6 + 5] - edge[i * 6 + 2]); by[k] = (by[k] || 0) + L; }
  return by;
}
/** Give or take what is lost where a line is cut. */
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.05, `${a} not ${b}`);

test('what is inside a solid and what is only near it', () => {
  const g = box(0, 0, 3, 10, 8, 3.3), b = new Body(g.parts);
  assert.ok(b.deep(5, 4, 3.28)); assert.ok(b.deep(5, 4, 3.15)); assert.ok(b.deep(0.01, 0.01, 3.01));
  for (const p of [[5, 4, 3.3], [5, 4, 3.299], [5, 4, 3], [0, 4, 3.1], [5, 8, 3.1], [5, 4, 2.9], [5, 4, 3.4], [12, 4, 3.1]]) assert.ok(!b.deep(...p), p.join());
  // Straight up through it: only the stretch between its faces.
  const [[from, to], ...more] = stretches(b, g.box, [5, 4, 0], [5, 4, 6]);
  assert.equal(more.length, 0); assert.ok(Math.abs(from * 6 - 3) < 0.004 && Math.abs(to * 6 - 3.3) < 0.004, `${from * 6} ${to * 6}`);
  assert.deepEqual(stretches(b, g.box, [1, 1, 3.3], [9, 7, 3.3]), []);
  assert.deepEqual(stretches(b, g.box, [1, 1, 3.28], [9, 7, 3.28]), [[0, 1]]);
});

test('a wall that ends just under the top of a roof', () => {
  const roof = box(-1, -1, 3, 11, 9, 3.3), wall = box(2, 0, 0, 2.2, 8, 3.285), m = model([[1, 'roof', roof], [2, 'wall', wall], [3, 'furniture', box(5, 5, 0, 6, 6, 1)]]), s = new Sunk(m);
  const got = new Map(s.update([1, 2, 3]));
  assert.deepEqual([...got.keys()], [1, 2, 3]); assert.equal(got.get(3), null);
  // The four lines round its top and the last of its corners, 0.285 m each, are in the roof.
  const l = lengths(got.get(2)); near(l[0], 16.4 + 4 * 3); near(l[1], 16.4 + 4 * 0.285);
  // The roof's own lines all show: none of them is in the wall.
  assert.equal(got.get(1), null);

  // Taken away, it hides nothing any more; put back higher up, it doesn't either.
  const { geo } = m; geo.delete(1);
  assert.deepEqual(s.update([], [1]), [[2, null]]);
  geo.set(1, box(-1, -1, 5, 11, 9, 5.3));
  assert.deepEqual(s.update([1]), [[1, null]]);
  geo.set(1, roof);
  assert.deepEqual(s.update([1]).map(([id, l]) => [id, !!l]), [[1, false], [2, true]]);
  // Something else moves: nothing to say about the wall, though it is looked at again.
  assert.deepEqual(s.update([3]).map(([id]) => id), [3]);
  assert.deepEqual(s.update([1]).map(([id]) => id), [1]);
});

test('the lines where two things meet still show', () => {
  const lines = (g, over) => lengths(new Map(new Sunk(model([[1, 'floor', over], [2, 'wall', g]])).update([1, 2])).get(2), g), slab = box(-1, -1, -0.3, 11, 9, 0);
  // A wall that stands 5 mm into the floor: the four lines round its foot say where it does. One that goes on down says nothing.
  const l = lines(box(2, 1, -0.005, 2.2, 7, 3), slab); near(l[0], 2 * 12.4 + 4 * 3); assert.ok(!l[1] || l[1] < 0.03, `${l[1]}`);
  near(lines(box(2, 1, -0.2, 2.2, 7, 3), slab)[1], 12.4 + 4 * 0.2);
  // One that ends 5 mm under the top comes out below, not there: its top and all that is in the floor are hidden.
  const up = lines(box(2, 1, -3, 2.2, 7, -0.005), slab); near(up[1], 12.4 + 4 * 0.295); near(up[0], 12.4 + 4 * 2.7);
  // A thin floor too, though the way out to where the wall comes from isn't far.
  near(lines(box(2, 1, -3, 2.2, 7, -0.005), box(-1, -1, -0.09, 11, 9, 0))[1], 12.4 + 4 * 0.085);
  // The end of a wall a little way into another, which it meets at a right angle.
  const end = lines(box(2.095, 3, 0, 6, 3.2, 3), box(2, 0, 0, 2.1, 8, 3)); near(end[0], 2 * (2 * (3.905 + 0.2)) + 4 * 3);
});

test('signs that only plans show are not hidden', () => {
  // A door: its frame well inside a wall, and its leaf drawn open for the plan, across another wall.
  const M = new Mesh(), m = paint('#888888'); M.box(1, 0.03, 0.5, 2, 0.17, 2, m); M.flag = PLANONLY; M.box(1, -1, 0.5, 1.05, 0.1, 2, m);
  const door = M.done(), [part] = new Map(new Sunk(model([[1, 'wall', box(0, 0, 0, 5, 0.2, 3)], [2, 'wall', box(0.5, -0.6, 0, 5, -0.4, 3)], [3, 'door', { parts: [door], box: door.box }]])).update([1, 2, 3])).get(3);
  part.over.forEach((o, i) => assert.equal(o, part.ef[i] & PLANONLY ? 0 : 1));
});

test('a line close under a roof is hidden from above, and from how steep above', () => {
  const steep = s => 1 + Math.ceil(254 * s / Math.hypot(1, s)), M = new Mesh(); // as the renderer is told it
  M.prism([[0, 0], [10, 0], [10, 8], [0, 8]], [[[6, 3], [8, 3], [8, 5], [6, 5]]], 3, 3.3, paint('#888888'));
  const b = new Body([M.done()]);
  assert.equal(under(b, [2, 2, 3], [2, 6, 3]), 1, 'against its underside: from anywhere above');
  assert.equal(under(b, [2, 2, 2.8], [2, 6, 2.8]), steep(0.2 / 2), 'its edge is 2 m away');
  assert.equal(under(b, [5.5, 2, 2.8], [5.5, 6, 2.8]), steep(0.2 / 0.5), 'and its opening half a metre');
  for (const [a, c, why] of [
    [[2, 2, 2.3], [2, 6, 2.3], 'too far below'], [[2, 2, 3.3], [2, 6, 3.3], 'on top'], [[2, 2, 3.1], [2, 6, 3.1], 'inside'], [[12, 2, 3], [12, 6, 3], 'beside it'],
    [[0, 2, 3], [0, 6, 3], 'on its edge'], [[7, 3.5, 3], [7, 4.5, 3], 'under its opening'], [[5, 4, 3], [9, 4, 3], 'across its opening'], [[-4, 4, 3], [4, 4, 3], 'running out from under it'],
  ]) assert.equal(under(b, a, c), 0, why);

  // What runs out from under it is hidden as far as that: here a centimetre short of the edges, there two and a half times as far as it is below.
  const is = (got, want) => { assert.equal(got.length, want.length); got.forEach(([u, v, k], i) => { assert.ok(Math.abs(u - want[i][0]) < 1e-3 && Math.abs(v - want[i][1]) < 1e-3, `${u}–${v}`); assert.equal(k, want[i][2]); }); };
  is(beneath(b, [-4, 1, 3], [16, 1, 3]), [[4.01 / 20, 13.99 / 20, 1]]);
  is(beneath(b, [2, 4, 3], [12, 4, 3]), [[0, 3.99 / 10, 1], [6.01 / 10, 7.99 / 10, 1]]);
  is(beneath(b, [2, 4, 2.8], [12, 4, 2.8]), [[0, 3.5 / 10, steep(0.4)], [6.5 / 10, 7.5 / 10, steep(0.4)]]);
  is(beneath(b, [2, 2, 3], [2, 6, 3]), [[0, 1, 1]]);
  is(beneath(b, [-4, 1, 2.3], [16, 1, 2.3]), []);
});

test('a roof that slopes hides what follows its underside', () => {
  // Ten metres deep, one up in every two; a rafter against it, one a hand below it, and a level beam it climbs away from.
  const at = y => 3 + y / 2, M = new Mesh(), m = paint('#888888'), q = (y, d) => at(y) + d;
  M.face([[0, 0, q(0, .3)], [8, 0, q(0, .3)], [8, 10, q(10, .3)], [0, 10, q(10, .3)]], m); M.face([[0, 0, q(0, 0)], [0, 10, q(10, 0)], [8, 10, q(10, 0)], [8, 0, q(0, 0)]], m);
  const b = new Body([M.done()]), k = under(b, [4, 2, at(2)], [4, 8, at(8)]);
  // Looked at from up the slope it is seen from under the roof unless the eye is above the slope.
  assert.ok((k - 1) / 254 >= Math.sin(Math.atan(0.5)) && (k - 1) / 254 < Math.sin(Math.atan(0.5)) + 0.01, k);
  assert.ok(under(b, [4, 2, at(2) - 0.1], [4, 8, at(8) - 0.1]) > k);
  assert.equal(under(b, [4, 1, 3.4], [4, 9, 3.4]), 0);
});

test('a wall that ends where the roof begins', () => {
  const roof = box(-1, -1, 3, 11, 9, 3.3), wall = box(2, 1, 0, 2.2, 7, 3), s = new Sunk(model([[1, 'roof', roof], [2, 'wall', wall]])), parts = new Map(s.update([1, 2])).get(2), l = lengths(parts, wall);
  // The lines round its top, and the last 60 cm of its corners.
  near(l[1], 12.4 + 4 * 0.6); near(l[0], 12.4 + 4 * 2.4);
  const p = parts[0]; p.over.forEach((o, i) => { const top = p.edge[i * 6 + 2] === 3 && p.edge[i * 6 + 5] === 3; if (top) assert.equal(p.from[i], 1); else if (o) assert.ok(p.from[i] > 1 && p.from[i] < 122); else assert.equal(p.from[i], 0); });
  // A wall hides what is in it, not what stands under it.
  assert.equal(new Map(new Sunk(model([[1, 'wall', roof], [2, 'wall', wall]])).update([1, 2])).get(2), null);
});

test('a roof with faces missing hides what is between its top and its underside', () => {
  const wall = box(2, 0, 0, 2.2, 8, 3.285), upright = z => Math.max(...z) - Math.min(...z) > 0.1, top = z => Math.min(...z) > 3.2;
  const lines = (g, rest) => lengths(new Map(new Sunk(model([[1, 'roof', { ...g, open: true }, rest], [2, 'wall', wall]])).update([1, 2])).get(2), wall);
  near(lines(box(-1, -1, 3, 11, 9, 3.3, upright))[1], 16.4 + 4 * 0.285);
  assert.equal(lines(box(-1, -1, 3, 11, 9, 3.3, top))[1], undefined);
  assert.equal(lines(box(-1, -1, 3, 11, 9, 3.3), { rough: 'veil' })[1], undefined, 'a shape nobody knows hides nothing');
});

test('in a finished house every hidden line is hidden by something that is there', () => {
  const d = new Doc(); sampleHouse(d); d.flush();
  const m = new Model(d), s = new Sunk(m), got = new Map(s.update(m.geo.keys())), sum = o => Object.values(o).reduce((a, v) => a + v, 0);
  assert.equal(got.size, m.geo.size);
  let n = 0;
  for (const [id, parts] of got) for (const [k, p] of (parts || []).entries()) {
    const own = m.geo.get(id).parts[k];
    if (p === own) continue;
    assert.ok(Math.abs(sum(lengths([p])) - sum(lengths([own]))) < 0.01, 'some of a line is lost');
    for (const o of p.over) if (o) { n++; assert.ok(m.geo.has(o) && o !== id); }
  }
  assert.ok(n > 0, 'nothing in the sample lies in anything');
  // After each change the same as from scratch.
  const tell = l => l?.map(p => [...(p.over || []), ...(p.from || [])].concat([...p.edge].map(v => +v.toFixed(3)))) ?? null;
  const check = why => { for (const [id, l] of new Sunk(m).update(m.geo.keys())) assert.deepEqual(tell(got.get(id)), tell(l), `${why}: ${d.get(id).cat} ${id}`); };
  m.on(({ built, gone }) => { for (const id of gone) got.delete(id); for (const [id, l] of s.update(built, gone)) got.set(id, l); });
  const wall = [...d.of('wall')][0], roof = [...d.of('roof')][0];
  d.edit('Move', () => d.set(wall.id, { a: [wall.a[0] - 0.4, wall.a[1]], b: [wall.b[0] - 0.4, wall.b[1]] })); check('a wall moved');
  d.edit('Delete', () => d.remove(roof.id)); check('no roof');
  d.undo(); check('the roof is back');
});
