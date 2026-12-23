import test from 'node:test';
import assert from 'node:assert/strict';
import { area, dist, left, sub, unit } from '../js/geom.js';
import { neighbours, solveJoins } from '../js/joins.js';
import { Mesh, paint, volumeOf } from '../js/mesh.js';
import { buildWall } from '../js/build/walls.js';

export const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
/** Every directed side of every triangle must be matched by its opposite. */
export function closed(geo, tol = 1e-4) {
  const key = i => [0, 1, 2].map(k => Math.round(geo.pos[i * 3 + k] / tol)).join(), m = new Map();
  for (const idx of [geo.idx, geo.glass]) for (let i = 0; i < idx.length; i += 3) {
    const t = [key(idx[i]), key(idx[i + 1]), key(idx[i + 2])];
    if (t[0] === t[1] || t[1] === t[2] || t[2] === t[0]) continue;
    for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], r = b + '|' + a; if (m.get(r)) m.set(r, m.get(r) - 1); else m.set(a + '|' + b, (m.get(a + '|' + b) || 0) + 1); }
  }
  let open = 0;
  for (const v of m.values()) open += v;
  return open;
}

const brick = paint('#aa5544', 1), board = paint('#ffffff', 0);
const layers3 = t => [{ m: brick, t: t * 0.4 }, { m: board, t: t * 0.4 }, { m: brick, t: t * 0.2 }];
function build(defs) {
  const walls = defs.map((w, i) => ({ id: i, l: 0.1, r: 0.1, z0: 0, z1: 3, ...w }));
  const feet = solveJoins(walls), nb = neighbours(feet);
  return walls.map(w => {
    const M = new Mesh();
    buildWall(M, { a: w.a, d: unit(sub(w.b, w.a)), l: w.l, r: w.r, foot: feet.get(w.id), layers: w.layers || layers3(w.l + w.r), openings: w.openings || [], z0: w.z0, z1: w.z1, top: w.top || (() => w.z1), breaks: w.breaks, near: nb.get(w.id) });
    return { geo: M.done(), foot: feet.get(w.id) };
  });
}

test('a plain wall is a closed box with twelve edges', () => {
  const [{ geo }] = build([{ a: [0, 0], b: [5, 0] }]);
  near(volumeOf(geo), 5 * 0.2 * 3); assert.equal(closed(geo), 0); assert.equal(geo.ef.length, 12);
});

test('openings leave exact holes and closed solids', () => {
  const win = { s0: 1, s1: 2.2, z0: 0.9, z1: 2.1 }, door = { s0: 3, s1: 3.9, z0: 0, z1: 2.1 };
  const [{ geo }] = build([{ a: [1, 1], b: [5, 4], openings: [win, door] }]);
  near(volumeOf(geo), (5 * 3 - 1.2 * 1.2 - 0.9 * 2.1) * 0.2, 1e-3); assert.equal(closed(geo), 0);
});

test('overlapping and touching openings do not tear the wall', () => {
  const ops = [{ s0: 1, s1: 2, z0: 0.5, z1: 2 }, { s0: 1.5, s1: 2.5, z0: 1, z1: 2.4 }, { s0: 2.5, s1: 3, z0: 1, z1: 2.4 }];
  const [{ geo }] = build([{ a: [0, 0], b: [5, 0], openings: ops }]);
  near(volumeOf(geo), (15 - (1.5 + 1.4 - 0.5 + 0.7)) * 0.2, 1e-3); assert.equal(closed(geo), 0);
});

test('an opening as tall as its wall, or taller, only takes away what there is', () => {
  const high = (z0, z1, o = {}) => { const [{ geo }] = build([{ a: [0, 0], b: [5, 0], openings: [{ s0: 1, s1: 2, z0, z1 }], ...o }]); assert.equal(closed(geo), 0, `${z0} to ${z1}`); return { v: volumeOf(geo) / 0.2, lines: geo.ef.length, top: Math.max(...geo.pos.filter((_, i) => i % 3 === 2)) }; };
  near(high(0.5, 3).v, 15 - 2.5, 1e-3); near(high(0.5, 3.4).v, 15 - 2.5, 1e-3); near(high(0, 9).v, 15 - 3, 1e-3);
  assert.equal(high(0.5, 3.4).lines, high(0.5, 3).lines, 'no lines above the wall'); near(high(0.5, 3.4).top, 3);
  // Wholly above it: as if it weren't there.
  const none = high(8, 9); near(high(3.2, 4).v, 15, 1e-3); near(high(3.2, 4).top, 3); assert.equal(high(3.2, 4).lines, none.lines);
  // Under a sloping top, the head of one is part in and part out.
  const slope = { top: s => 2 + 0.2 * s, z1: 3 }, one = high(0.5, 2.3, slope); near(one.v, 12.5 - (1.7 + 1.8) / 2 - 0, 0.06); near(high(0.5, 2.1, slope).v, 12.5 - 1.6, 1e-3); near(high(0.5, 2.6, slope).v, 12.5 - (1.7 + 1.9) / 2, 1e-3);
});

test('an opening may run out through the end of its wall', () => {
  // At a corner the wall goes on past the end of its line; nothing is left standing there.
  const at = (o, more = []) => build([{ a: [0, 0], b: [5, 0], openings: [o] }, { a: [0, 0], b: [0, 4] }, ...more])[0].geo, whole = at({ s0: 9, s1: 9.5, z0: 0, z1: 1 });
  const low = at({ s0: -0.6, s1: 1, z0: 0, z1: 2 }), all = at({ s0: -0.6, s1: 1, z0: 0, z1: 5 }), end = at({ s0: 4, s1: 5.6, z0: 1, z1: 5 });
  for (const g of [low, all, end]) assert.equal(closed(g), 0);
  near(volumeOf(whole) - volumeOf(low), 1 * 0.2 * 2, 1e-3); near(volumeOf(all), 4 * 0.2 * 3, 1e-3); near(volumeOf(whole) - volumeOf(end), 1 * 0.2 * 2, 1e-3);
  const xs = all.pos.filter((_, i) => i % 3 === 0); near(Math.min(...xs), 1);
});

test('mitred walls fill their footprints and draw no seam', () => {
  const out = build([{ a: [0, 0], b: [6, 0] }, { a: [6, 0], b: [6, 4] }, { a: [6, 4], b: [0, 4] }, { a: [0, 4], b: [0, 0] }, { a: [3, 0], b: [3, 4] }]);
  let v = 0;
  for (const { geo, foot } of out) { near(volumeOf(geo), Math.abs(area(foot.ring)) * 3, 1e-3); assert.equal(closed(geo), 0); v += volumeOf(geo); }
  near(v, (6.2 * 4.2 - 5.8 * 3.8 + 0.2 * 3.8) * 3, 1e-3);
  // Plan lines at the top: the outside, and round both rooms. Nothing across joins.
  let L = 0;
  for (const { geo } of out) for (let i = 0; i < geo.edge.length; i += 6) if (geo.edge[i + 2] > 2.99 && geo.edge[i + 5] > 2.99) L += dist([geo.edge[i], geo.edge[i + 1]], [geo.edge[i + 3], geo.edge[i + 4]]);
  near(L, 2 * (6.2 + 4.2) + 2 * 2 * (2.8 + 3.8), 0.02);
});

test('three and four walls at a point stay closed', () => {
  for (const ends of [[[4, 0], [0, 4], [-4, 0]], [[4, 0], [0, 4], [-4, 0], [0, -4]], [[4, 1], [-3, 3], [0, -4]]]) {
    let v = 0, a = 0;
    for (const { geo, foot } of build(ends.map(b => ({ a: [0, 0], b })))) { assert.equal(closed(geo), 0); v += volumeOf(geo); a += Math.abs(area(foot.ring)); }
    near(v, a * 3, 1e-3);
  }
});

test('a gable top follows its roof', () => {
  const top = s => 3 + Math.min(s, 6 - s) * 0.5;
  const [{ geo }] = build([{ a: [0, 0], b: [6, 0], z1: 3, top, breaks: [3], openings: [{ s0: 2.5, s1: 3.5, z0: 3.2, z1: 4 }] }]);
  near(volumeOf(geo), (18 + 4.5 - 0.8) * 0.2, 1e-3); assert.equal(closed(geo), 0);
});

test('a low wall against a tall one keeps the line between them', () => {
  const [lo] = build([{ a: [0, 0], b: [4, 0], z1: 1.2 }, { a: [4, -2], b: [4, 2] }]);
  const across = [];
  for (let i = 0; i < lo.geo.edge.length; i += 6) { const e = lo.geo.edge.slice(i, i + 6); if (Math.abs(e[0] - 3.9) < 1e-4 && Math.abs(e[3] - 3.9) < 1e-4 && Math.abs(e[2] - 1.2) < 1e-4 && Math.abs(e[5] - 1.2) < 1e-4) across.push(e); }
  assert.equal(across.length, 1);
});
export { left };
