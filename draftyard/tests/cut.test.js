import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { seed } from '../js/catalog.js';
import { Model } from '../js/model.js';
import { Seams, slice } from '../js/cut.js';
import { Mesh, paint } from '../js/mesh.js';
import { near } from './build.test.js';

// What a file gives is one solid, however many layers the thing has. These are made here in one layer, then
// handed back as if they had come from a file, with a type of several layers as thick together.
const areaOf = c => { let s = 0; for (let i = 0; i < c.tri.length; i += 3) { const [a, b, d] = [0, 1, 2].map(k => c.tri[i + k] * 3), p = c.pos, u = [0, 1, 2].map(k => p[b + k] - p[a + k]), v = [0, 1, 2].map(k => p[d + k] - p[a + k]); s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
const sum = l => l.reduce((s, v) => s + v, 0), runOf = r => { let s = 0; for (let i = 0; i < r.length; i += 6) s += Math.hypot(r[i + 3] - r[i], r[i + 4] - r[i + 1], r[i + 5] - r[i + 2]); return s; };
const PLAN = [[0, 0, 1], 1.2, [1, 0, 0], [0, 1, 0]], ACROSS = x => [[1, 0, 0], x, [0, 1, 0], [0, 0, 1]];

function project() {
  const d = new Doc(), { mat, v3 } = seed(d, { units: 'mm', levels: [['Ground', 0], ['First', 3]] }), level = d.levels()[0].id;
  const m = ['Brick', 'Insulation', 'Block', 'Plaster'].map((name, i) => d.add({ cat: 'material', name, color: '#' + (0x202020 * (i + 1)).toString(16).padStart(6, '0'), hatch: 0 }));
  const type = (of, name, layers, rest) => d.add({ cat: 'type', of, name, layers: layers.map(([k, t, role]) => ({ m: m[k], t, ...(role ? { role } : {}) })), ...rest });
  return { d, mat, v3, level, m, type, cut: (id, at) => { const g = M.geo.get(id); return slice(g, at[0], at[1], at[2], at[3], 1, M.beds(d.get(id), g)); }, colour: (M, i) => M.P(m[i]).c };
}
let M;

/** The same thing as it would come from a file: `paintOf(normal)` says which material a face is in. */
function filed(d, model, id, type, paintOf) {
  const g = model.geo.get(id), pos = [], idx = [], p = [], by = new Map();
  for (const q of g.parts) for (const l of [q.idx, q.glass]) for (let i = 0; i < l.length; i += 3) {
    const t = [0, 1, 2].map(k => [...q.pos.slice(l[i + k] * 3, l[i + k] * 3 + 3)]), u = t[1].map((v, k) => v - t[0][k]), v = t[2].map((w, k) => w - t[0][k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], L = Math.hypot(...n) || 1, m = paintOf(n.map(c => c / L));
    (by.get(m) || by.set(m, []).get(m)).push(t);
  }
  for (const [m, tris] of by) { const v0 = pos.length / 3, i0 = idx.length; tris.forEach((t, k) => { pos.push(...t.flat()); idx.push(k * 3, k * 3 + 1, k * 3 + 2); }); p.push([v0, tris.length * 3, i0, tris.length * 3, 0xffffffff, 0, 0, m]); }
  const { id: _, ...rest } = d.get(id);
  d.blobs.set('f' + id, { pos: new Float32Array(pos), idx: new Uint32Array(idx), edge: new Float32Array(0) });
  return d.add({ ...rest, type, mesh: { b: 'f' + id, p } });
}

test('a wall from a file, its faces in different materials, is filled layer by layer', () => {
  const { d, level, m, type, cut } = project(), T = 0.3, L = 5;
  const plain = type('wall', 'Plain', [[2, T, 'structure']], { kind: 'basic', use: 'exterior' }), full = type('wall', 'Full', [[0, 0.1], [1, 0.05], [2, 0.14, 'structure'], [3, 0.01]], { kind: 'basic', use: 'exterior' });
  const made = (a, b, more = {}) => { const id = d.add({ cat: 'wall', type: plain, level, a, b, h: 3, loc: 'center', ...more }); d.add({ cat: 'opening', type: d.types('opening')[0].id, host: id, d: 2, sill: 0.8, w: 1, h: 1.2 }); return id; };
  const one = made([1, 1], [1 + L, 1]), two = made([20, 1], [20 + L * 0.8, 1 + L * 0.6]), three = made([1, 20], [1 + L, 20], { flip: true });
  M = (d.flush(), new Model(d));
  // The left is the outside: brick there, plaster inside, and the ends and the reveals in block.
  const ids = [[one, [0, 1]], [two, [-0.6, 0.8]], [three, [0, -1]]].map(([id, n]) => [filed(d, M, id, full, q => { const s = q[0] * n[0] + q[1] * n[1]; return s > 0.99 ? m[0] : s < -0.99 ? m[3] : m[2]; }), n, d.get(id).a]);
  d.flush(); M = new Model(d);
  for (const [id, n, a] of ids) {
    const c = cut(id, PLAN); assert.ok(c.caps, 'it closes');
    const base = c.caps.slice(0, 2), beds = c.caps.slice(2), long = L - 1; // cut through its opening: two pieces
    near(sum(base.map(areaOf)), long * T, 1e-4); assert.ok(base.every(k => k.c === M.P(m[2]).c));
    assert.deepEqual(beds.map(k => k.c), m.map(k => M.P(k).c)); [0.1, 0.05, 0.14, 0.01].forEach((t, i) => near(areaOf(beds[i]), long * t, 1e-4));
    near(runOf(c.thin), 3 * long, 1e-3); near(runOf(c.thick), 2 * long + 4 * T, 1e-3);
    // The brick is on the outside.
    const o = []; for (let i = 0; i < beds[0].pos.length; i += 3) o.push((beds[0].pos[i] - a[0]) * n[0] + (beds[0].pos[i + 1] - a[1]) * n[1]);
    near(Math.max(...o), T / 2, 1e-4); near(Math.min(...o), T / 2 - 0.1, 1e-4);
  }
  // Along its middle there is only one layer to see.
  const along = slice(M.geo.get(ids[0][0]), [0, 1, 0], 0.95, [1, 0, 0], [0, 0, 1], 2, M.beds(d.get(ids[0][0])));
  assert.equal(along.caps.length, 2); assert.equal(along.caps[1].c, M.P(m[2]).c); near(areaOf(along.caps[1]), L * 3 - 1.2, 1e-3); assert.equal(along.thin.length, 0);
});

test('a skirting on a wall from a file is not taken for a layer', () => {
  const { d, level, m, type, cut } = project(), T = 0.2;
  const plain = type('wall', 'Plain', [[2, T, 'structure']], { kind: 'basic', use: 'interior' }), full = type('wall', 'Full', [[3, 0.05], [2, 0.1, 'structure'], [0, 0.05]], { kind: 'basic', use: 'interior' });
  const id = d.add({ cat: 'wall', type: plain, level, a: [0, 0], b: [4, 0], h: 3, loc: 'center' }); M = (d.flush(), new Model(d));
  const f = filed(d, M, id, full, () => m[2]), blob = d.blobs.get('f' + id);
  // The lowest 10 cm stand out by 2 cm: every corner there on the inside goes out, and a ledge closes it.
  const tris = []; const q = (a, b, c, e) => tris.push(a, b, c, a, c, e), y0 = -T / 2, y1 = y0 - 0.02, X = 4, h = 0.1;
  q([0, T / 2, 3], [0, y0, 3], [X, y0, 3], [X, T / 2, 3]); q([X, T / 2, 0], [X, T / 2, 3], [X, y0, 3], [X, y0, h]); tris.push([X, T / 2, 0], [X, y0, h], [X, y1, h], [X, T / 2, 0], [X, y1, h], [X, y1, 0]);
  q([0, y0, 3], [0, T / 2, 3], [0, T / 2, 0], [0, y0, h]); tris.push([0, T / 2, 0], [0, y1, h], [0, y0, h], [0, T / 2, 0], [0, y1, 0], [0, y1, h]);
  q([0, T / 2, 0], [0, T / 2, 3], [X, T / 2, 3], [X, T / 2, 0]); q([0, y0, 3], [0, y0, h], [X, y0, h], [X, y0, 3]); q([0, y0, h], [0, y1, h], [X, y1, h], [X, y0, h]); q([0, y1, h], [0, y1, 0], [X, y1, 0], [X, y1, h]); q([0, y1, 0], [0, T / 2, 0], [X, T / 2, 0], [X, y1, 0]);
  Object.assign(blob, { pos: new Float32Array(tris.flat()), idx: Uint32Array.from(tris, (_, i) => i) }); d.set(f, { mesh: { b: 'f' + id, p: [[0, tris.length, 0, tris.length, 0xffffffff, 0, 0, m[2]]] } });
  d.flush(); M = new Model(d);
  const c = cut(f, ACROSS(2)); near(areaOf(c.caps[0]), 3 * T + 0.1 * 0.02, 1e-4);
  assert.deepEqual(c.caps.slice(1).map(k => +areaOf(k).toFixed(4)), [0.15, 0.3, 0.15]); near(runOf(c.thin), 6, 1e-3);
});

test('a roof from a file shows its layers down both slopes, as one drawn here does', () => {
  const { d, level, m, type, cut } = project(), list = [[0, 0.02], [1, 0.1], [2, 0.2, 'structure'], [3, 0.03]], T = 0.35;
  const plain = type('roof', 'Plain', [[2, T, 'structure']]), full = type('roof', 'Full', list), shape = { cat: 'roof', level, off: 3, form: 'gable', slope: 0.6, overhang: 0, gables: [1, 3], poly: [[0, 0], [8, 0], [8, 6], [0, 6]] };
  const a = d.add({ ...shape, type: plain }), b = d.add({ ...shape, type: full, poly: shape.poly.map(([x, y]) => [x + 20, y]) }); M = (d.flush(), new Model(d));
  const f = filed(d, M, a, full, n => (n[2] > 0.1 ? m[0] : m[2])); d.flush(); M = new Model(d);
  assert.equal(M.beds(d.get(f)).faces.length > 1, true);
  const mine = cut(f, ACROSS(4.01)), own = cut(b, ACROSS(24.01)), of = (caps, k) => sum(caps.filter(c => c.c === M.P(m[k]).c).map(areaOf)), over = mine.caps.slice(-4);
  assert.ok(mine.caps && own.caps); list.forEach(([k], i) => near(areaOf(over[i]), of(own.caps, k), 0.002)); near(sum(over.map(areaOf)), sum(mine.caps.slice(0, -4).map(areaOf)), 0.002);
  // Three lines on each side, from the eaves to the ridge.
  const eaves = []; for (let i = 0; i < mine.thin.length; i += 6) eaves.push([mine.thin[i + 1], mine.thin[i + 4]].map(v => +v.toFixed(2)).sort((p, q) => p - q));
  assert.equal(eaves.length, 6); assert.ok(eaves.every(([p, q]) => (p === 0 && q === 3) || (p === 3 && q === 6)), JSON.stringify(eaves));
});

test('what does not fit its layers is filled in one', () => {
  const { d, level, m, type, cut } = project(), plain = type('floor', 'Plain', [[2, 0.2, 'structure']]), full = type('floor', 'Full', [[0, 0.05], [2, 0.25, 'structure']]);
  const id = d.add({ cat: 'floor', type: plain, level, off: 0, poly: [[0, 0], [4, 0], [4, 3], [0, 3]] }); M = (d.flush(), new Model(d));
  const f = filed(d, M, id, full, n => (n[2] > 0.9 ? m[0] : m[2])); d.flush(); M = new Model(d);
  assert.equal(M.beds(d.get(f)), null); const c = cut(f, ACROSS(2)); assert.equal(c.caps.length, 1); assert.equal(c.caps[0].c, M.P(m[2]).c); near(areaOf(c.caps[0]), 0.6, 1e-4); assert.equal(c.thin.length, 0);
});

test('walls from a file that meet share no line, and have it again when one of them goes', () => {
  const { d, level, m, type } = project(), t = type('wall', 'Full', [[0, 0.1], [2, 0.2, 'structure']], { kind: 'basic', use: 'exterior' });
  // Butted together, as Revit may do it: one runs through to the corner, two others end against its side. All at an angle, so that nothing is square to the page.
  const k = Math.hypot(4, 3), turn = ([x, y]) => [(x * 4 - y * 3) / k + 100, (x * 3 + y * 4) / k - 50];
  const box = (x0, y0, x1, y1, a, b) => { const M = new Mesh(), id = d.next; M.prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(turn), [], 0, 3, paint('#888888')); const g = M.done(); d.blobs.set('b' + id, { pos: g.pos, idx: g.idx, edge: g.edge }); return d.add({ cat: 'wall', type: t, level, a: turn(a), b: turn(b), h: 3, loc: 'center', mesh: { b: 'b' + id, p: [[0, g.pos.length / 3, 0, g.idx.length, 0xffffffff, 0, g.edge.length / 3, m[0]]] } }); };
  const long = box(0, 0, 6, 0.3, [0, 0.15], [6, 0.15]), end = box(0, 0.3, 0.3, 5, [0.15, 0.3], [0.15, 5]), mid = box(3, 0.3, 3.3, 5, [3.15, 5], [3.15, 0.3]);
  M = (d.flush(), new Model(d));
  const seams = new Seams(), cuts = new Map([long, end, mid].map(id => [id, slice(M.geo.get(id), ...PLAN, 1, M.beds(d.get(id)))])), all = () => sum([...cuts.values()].map(c => runOf(c.thick))), each = 2 * (4.7 + 0.3);
  for (const [id, c] of cuts) { assert.equal(c.whole, 1); assert.equal(c.caps.length, 3); seams.add(id, c); }
  near(all(), 12.6 + 2 * each, 1e-3); seams.sew(); near(all(), 12.6 + 2 * each - 4 * 0.3, 1e-3);
  // Not a hair is missing beside the joins, though the parts they are filled with have very sharp tips.
  near(runOf(cuts.get(end).thick), each - 0.3, 1e-3); near(runOf(cuts.get(long).thick), 12.6 - 0.6, 1e-3);
  seams.drop(mid); cuts.delete(mid); seams.sew(); near(runOf(cuts.get(long).thick), 12.6 - 0.3, 1e-3); near(runOf(cuts.get(end).thick), each - 0.3, 1e-3);
  // One drawn here covers the footprint it was given.
  const ring = [[3, 0.3], [3.3, 0.3], [3.3, 5], [3, 5]].map(turn); seams.add('own', { thick: [], caps: [] }, ring); seams.sew(); near(runOf(cuts.get(long).thick), 12.6 - 0.6, 5e-3);
});
