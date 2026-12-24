// What the importer makes of things a Revit file gives no more than the size of,
// and which of several groups of things it takes for the building.
import test from 'node:test';
import assert from 'node:assert/strict';
import { groupsOf, mainGroup } from '../js/groups.js';
import * as E from '../js/edit.js';
import { toProject } from '../js/io/rvt-map.js';
import { Model } from '../js/model.js';

const FT = 0.3048, near = (a, b, tol, say) => assert.ok(Math.abs(a - b) <= tol, `${say}: ${a} should be ${b}`);

/** A file of plain boxes, as the reader would give it. Sizes here are in metres. */
function file(things, over) {
  const pos = [], idx = [], edge = [], parts = [], elements = [];
  things.forEach(({ t, n, cat, box, more, ps = [], turn = 0 }, k) => {
    const i = k + 1, [x0, y0, z0, x1, y1, z1] = box, v0 = pos.length / 3, i0 = idx.length, e0 = edge.length / 3, X = (x0 + x1) / 2, Y = (y0 + y1) / 2, c = Math.cos(turn), s = Math.sin(turn);
    const P = [0, 1, 2, 3, 4, 5, 6, 7].map(q => { const x = (q & 1 ? x1 : x0) - X, y = (q & 2 ? y1 : y0) - Y; return [X + x * c - y * s, Y + x * s + y * c, q & 4 ? z1 : z0]; });
    pos.push(...P.flat());
    for (const [a, b, d, e] of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) idx.push(a, b, d, a, d, e);
    for (const [a, b] of [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) edge.push(...P[a], ...P[b]);
    parts.push(i, v0, 8, i0, 36, 0xffc0c0c0, e0, 24, more?.plain ? 1 : 0, 0);
    elements.push({ i, t, n, id: String(1000 + i), s: over?.storeys?.length === 0 ? null : 0, at: [X / FT, Y / FT, z0 / FT], rot: 0, bb: [(x0 - X) / FT, (y0 - Y) / FT, 0, (x1 - X) / FT, (y1 - Y) / FT, (z1 - z0) / FT], ps: [['Pset', [...(cat ? [['Category', ['t', cat]]] : []), ...ps]]], ...more });
  });
  const model = { project: 'Boxes', units: [], storeys: [['Ground', 0], ['First', 3 / FT]], materials: [], layerSets: [], layers: {}, aggregates: [], elements, openings: [], ...over };
  const p = toProject({ name: 'Boxes', key: 'k', units: 'mm', model, materials: [['Grey', 0xc0c0c0, 0], ['Category IFCPLATE', 0xc0c0c0, 0]], pos: new Float32Array(pos), idx: new Uint32Array(idx), edge: new Float32Array(edge), parts: new Uint32Array(parts) });
  p.doc.blobs.set('k', p.blob);
  return { ...p, model: new Model(p.doc), of: k => [...p.doc.els.values()].find(e => e.src?.[1] === String(1001 + k)) };
}
const wall = (box, turn) => ({ t: 'IFCWALL', n: 'Basic Wall:Generic - 200mm:1', cat: 'Walls', box, turn });

test('a door known by its box is drawn as a door in its wall, swinging the way the box says', () => {
  const door = (box, more) => ({ t: 'IFCDOOR', n: 'Single:900 x 2100:7', cat: 'Doors', box, more: { size: [0.9 / FT, 2.1 / FT], ...more } });
  const { doc, model, of, rough } = file([
    wall([0, -0.1, 0, 6, 0.1, 3]),
    door([1, -0.1, 0, 1.95, 1, 2.1], { host: 1 }),
    door([3, -1, 0, 3.95, 0.1, 2.1]), // no host given
    door([4.5, 5, 0, 5.4, 6, 2.1]), // in no wall at all
    wall([8, 0, 0, 8.2, 5, 3]),
    door([7.2, 2, 0, 8.2, 2.95, 2.1]),
  ]);
  const w = of(0), [a, b, lost, , c] = [1, 2, 3, 4, 5].map(of);
  for (const [d, on, at, side, say] of [[a, w, [1.475, 0], 1, 'north'], [b, w, [3.475, 0], -1, 'south'], [c, of(4), [8.1, 2.475], 0, 'west']]) {
    assert.equal(d.host, on.id, `the one swinging ${say} is in its wall`); assert.equal(d.rough, 'own'); assert.equal(d.mesh, undefined);
    const p = model.place(d), t = doc.typeOf(d); near(p.at[0], at[0], 0.03, say); near(p.at[1], at[1], 0.03, say); near(t.w, 0.9, 1e-6, 'width'); near(t.h, 2.1, 1e-6, 'height');
    const g = model.geo.get(d.id).box; // with its leaf's swing drawn in plan
    if (side) assert.ok(side > 0 ? g[4] > 0.8 && g[1] > -0.3 : g[1] < -0.8 && g[4] < 0.3, `swings ${say}: ${g}`); else assert.ok(g[0] < 7.4 && g[3] < 8.5, `swings ${say}: ${g}`);
  }
  assert.equal(lost.host, undefined); assert.equal(lost.rough, 'veil'); assert.ok(lost.mesh);
  assert.deepEqual(rough, { own: 3, veil: 1 });
});

test('a light is marked where it hangs, without the space it lights', () => {
  const light = (box, n = 'Downlight:Type 1:9') => ({ t: 'IFCLIGHTFIXTURE', n, cat: 'Lighting Fixtures', box });
  const { model, of } = file([light([1, 1, 2.1, 1.6, 1.6, 2.7]), light([0, 0, -3, 7, 10, 2.7], 'Track:Type 2:9'), light([4, 4, 0, 4.4, 4.4, 1.5], 'Standard lamp:Type 3:9'), light([3, 3, 2.6, 3.6, 4.2, 2.7], 'Panel:Type 4:9')]);
  const size = k => { const g = model.geo.get(of(k).id).box; return [g[3] - g[0], g[4] - g[1], g[2], g[5]].map(v => +v.toFixed(2)); };
  assert.deepEqual(size(0), [0.6, 0.6, 2.62, 2.7]); assert.deepEqual(size(1), [0.3, 0.3, 2.62, 2.7]);
  assert.deepEqual(size(2), [0.4, 0.4, 0, 1.5]); assert.deepEqual(size(3), [0.6, 1.2, 2.6, 2.7]);
  assert.deepEqual([0, 1, 2, 3].map(k => of(k).rough), ['spot', 'spot', 'box', 'box']);
});

test('a shape that was read is kept as it is, box or not', () => {
  const thing = (n, cat, t, box) => ({ t, n, cat, box, more: { solid: true } });
  const { of, rough } = file([wall([0, -0.1, 0, 6, 0.1, 3]), thing('Panel:Type 4:9', 'Lighting Fixtures', 'IFCLIGHTFIXTURE', [1, 1, 2, 1.6, 1.6, 2.7]), thing('Flush:900 x 2100:7', 'Doors', 'IFCDOOR', [1, -0.02, 0, 1.9, 0.02, 2.1]), thing('Cupboard:x:4', 'Casework', 'IFCFURNITURE', [3, 1, 0, 4, 1.6, 0.9]), thing('Hedge:x:4', 'Planting', 'IFCGEOGRAPHICELEMENT', [8, 0, 0, 9, 1, 1.5])]);
  assert.deepEqual(rough, {}); for (const k of [1, 2, 3, 4]) { assert.equal(of(k).rough, undefined); assert.ok(of(k).mesh, `thing ${k} has its own shape`); }
});

test('a box with other things in it is faint, and one without is not', () => {
  const thing = (box, cat = 'Furniture', t = 'IFCFURNITURE') => ({ t, n: 'Chair:Type:3', cat, box }), chairs = [0, 1, 2, 3, 4].map(k => thing([1 + k, 1, 0, 1.5 + k, 1.5, 0.8]));
  const { doc, model, of } = file([thing([0, 0, 0, 8, 3, 1.2], 'Generic Models', 'IFCBUILDINGELEMENTPROXY'), ...chairs, thing([0, 6, 0, 8, 9, 1.2], 'Generic Models', 'IFCBUILDINGELEMENTPROXY')]);
  assert.equal(of(0).rough, 'veil'); assert.equal(of(6).rough, 'box'); assert.equal(of(1).rough, 'box');
  const m = doc.get(of(0).mesh.p[0][7]); assert.ok(m.faint && m.alpha < 0.2); assert.equal(model.geo.get(of(0).id).parts[0].fl >> 3 & 15, 15, 'drawn as an outline in plans');
  E.setType?.({ doc }, of(0).id, of(6).type);
  doc.edit('Stretch', () => doc.set(of(6).id, E.shaped({ type: of(0).type }))); assert.equal(of(6).rough, undefined, 'once reshaped here it is ours');
});

test('straight railings, plants, people and cars get a shape of their own', () => {
  const thing = (n, cat, t, box) => ({ t, n, cat, box });
  const { doc, of } = file([
    thing('Railing-1001', 'Railings', 'IFCRAILING', [0, 0, 3, 4, 0.05, 3.9]), thing('Railing-1002', 'Railings', 'IFCRAILING', [0, 0, 3, 4, 3, 3.9]),
    thing('Oak-1003', 'Planting', 'IFCGEOGRAPHICELEMENT', [10, 0, 0, 14, 4, 6]), thing('Common Juniper:2m:4', 'Planting', 'IFCGEOGRAPHICELEMENT', [16, 0, 0, 17, 1, 2]), thing('Hedge:long:4', 'Planting', 'IFCGEOGRAPHICELEMENT', [20, 0, 0, 26, 1, 1.5]),
    thing('Elena, Standing 02:x:4', 'Planting', 'IFCGEOGRAPHICELEMENT', [30, 0, 0, 30.5, 0.5, 1.7]), thing('Some_Suv_3d_car:x:4', 'Entourage', 'IFCBUILDINGELEMENTPROXY', [40, 0, 0, 44.6, 2, 1.7]),
  ]);
  const r = of(0); assert.deepEqual(r.pts, [[0, 0.025], [4, 0.025]].map(p => p.map(v => Math.fround(v))).map((p, k) => [r.pts[k][0], p[1]])); near(doc.typeOf(r).h, 0.9, 1e-6, 'railing height'); assert.equal(doc.z(r.level) + (r.off || 0), 3);
  assert.equal(of(1).rough, 'veil', 'one that turns a corner is only a box');
  const shape = k => doc.typeOf(of(k)).shape; assert.equal(shape(2), 'tree'); assert.equal(shape(3), 'conifer'); assert.equal(of(4).rough, 'box'); assert.equal(shape(5), 'person'); assert.equal(shape(6), 'car');
  near(of(6).rot, Math.PI / 2, 1e-9, 'the car is turned to lie along its box'); near(doc.typeOf(of(6)).d, 4.6, 1e-3, 'as long as its box');
});

test('what has nothing solid to it in Revit is not made solid here', () => {
  const thing = (n, cat, t, box, more) => ({ t, n, cat, box, more: { void: true, ...more } }), pane = (fam, typ, x) => thing(`${fam}:${typ}:4`, 'Curtain Panels', 'IFCPLATE', [x, 0, 0, x + 1, 0.05, 2.5], { fam, typ, plain: true });
  const { doc, of, counts, none } = file([
    wall([0, -0.1, 0, 6, 0.1, 3]),
    thing('Simple Gap:3x7:4', 'Doors', 'IFCDOOR', [1, -0.1, 0, 2, 0.5, 2.1], { host: 1 }),
    pane('Empty System Panel', 'Empty', 10), pane('Leeres Systemelement', 'Leer', 12), pane('Horizontal_Siding', 'Horizontal_Siding', 14), pane('System Panel', 'Glazed', 16),
    thing('Turning Radius - Semi:x:4', 'Generic Models', 'IFCBUILDINGELEMENTPROXY', [20, 0, 0, 45, 40, 0.01]),
    thing('alex 23800:alex 23800:4', 'Entourage', 'IFCBUILDINGELEMENTPROXY', [50, 0, 0, 50.6, 0.5, 1.8]), thing('RPC Beetle:x:4', 'Entourage', 'IFCBUILDINGELEMENTPROXY', [60, 0, 0, 64.1, 1.7, 1.5]),
  ]);
  const shape = k => doc.typeOf(of(k)).shape, made = k => doc.get(of(k).mesh.p[0][7]).name;
  assert.equal(shape(1), 'cased', 'a door with no leaf is an opening');
  assert.equal(of(2), undefined, 'a gap in a curtain wall is a gap'); assert.equal(of(3), undefined, 'in any language'); assert.equal(none, 0, 'and nothing was missed'); assert.equal(counts.wall, 3);
  assert.notEqual(made(4), 'Glass', 'siding is not glass'); assert.equal(made(5), 'Glass'); assert.equal(of(4).rough, 'box');
  assert.equal(of(6).rough, 'veil', 'room to turn in is not a block'); assert.equal(shape(7), 'person'); assert.equal(shape(8), 'car');
});

test('names: numbers go, unreadable ones are left out, other alphabets stay', () => {
  const thing = (n, more, k = 0) => ({ t: 'IFCFURNITURE', n, cat: 'Furniture', box: [k, 0, 0, k + 0.5, 0.5, 0.8], more }), name = (f, k) => f.doc.typeOf(f.of(k)).name;
  const many = Array.from({ length: 30 }, (_, k) => thing('Chair:Type ' + k + ':1', { fam: 'Chair', typ: 'Type ' + k }, k + 5));
  const f = file([thing('LightingFixture-1001'), thing('x', { fam: '쑗A쑘A', typ: '쑗A쑘A' }, 2), ...many]); assert.equal(name(f, 0), 'Lighting fixture'); assert.ok(!/쑗/.test(name(f, 1)), name(f, 1)); assert.equal(name(f, 2), 'Type 0');
  const g = file([thing('의자:기본:1', { fam: '의자', typ: '기본' }), thing('책상:기본:2', { fam: '책상', typ: '큰 것' }, 2)]); assert.equal(name(g, 0), '기본'); assert.equal(name(g, 1), '큰 것');
});

test('the building is told from a yard of samples far away', () => {
  const box = (x, y, cat, n, w = 1) => Array.from({ length: n }, (_, k) => ({ box: [x + k % 7 * 2, y + Math.floor(k / 7) * 2, 0, x + k % 7 * 2 + w, y + Math.floor(k / 7) * 2 + 1, 3], cat }));
  const house = [...box(500, 500, 'wall', 30, 2), ...box(500, 500, 'door', 9), ...box(500, 500, 'roof', 2), ...box(502, 502, 'room', 6)], yard = [...box(0, 0, 'wall', 200), ...box(0, 0, 'stair', 5)];
  const all = [...yard, ...house], m = mainGroup(all);
  assert.equal(groupsOf(all).length, 2); assert.equal(m.others, 1); assert.deepEqual(m.box.slice(0, 2), [500, 500]); assert.ok(m.apart > 490);
  assert.equal(mainGroup(house), null, 'one building on its own'); assert.equal(mainGroup([...house, ...box(500, 560, 'wall', 4), ...box(500, 560, 'roof', 1)]), null, 'an outbuilding nearby'); assert.equal(mainGroup([...house, ...box(500, 560, 'wall', 40)]).others, 1, 'a row of sample walls nearby'); assert.equal(mainGroup([]), null);
  assert.equal(mainGroup([...house, ...box(900, 900, 'planting', 9)]), null, 'plants say nothing');
  const spare = mainGroup([...house, ...box(530, 500, 'equipment', 40)]); assert.ok(spare.box[3] < 520, 'spare equipment beside it'); assert.equal(mainGroup([...house, ...box(500, 524, 'equipment', 3)]).others, 1);
  assert.equal(mainGroup([...house, ...box(500, 511, 'equipment', 7)]), null, 'and what stands close by is part of it');
  const hut = [[0, 0, 0, 6, 0.2, 3], [0, 4, 0, 6, 4.2, 3], [0, 0, 0, 0.2, 4.2, 3], [5.8, 0, 0, 6, 4.2, 3]].map(b => ({ box: b, cat: 'wall' })).concat(box(2, 2, 'floor', 1), box(2, 0, 'door', 1), box(2, 2, 'lighting', 2));
  const rows = [...box(200, 0, 'wall', 8), ...box(200, 0, 'door', 6), ...box(200, 0, 'floor', 1), ...box(200, 0, 'equipment', 2)];
  assert.deepEqual(mainGroup([...rows, ...hut]).box.slice(0, 2), [0, 0], 'walls that meet, not more kinds of things on their own');
});

test('levels that could not be read are worked out from what stands on them', () => {
  const on = (id, box, t = 'IFCWALL', cat = 'Walls') => ({ t, n: 'Basic Wall:Generic - 200mm:1', cat, box, ps: id ? [['LevelElementId', ['n', id]]] : [] }), W = (id, z, k) => on(id, [k * 3, 0, z, k * 3 + 2, 0.2, z + 2.6]);
  const things = [W(30, 0, 0), W(30, 0, 1), W(30, 0, 2), on(30, [1, 5, 0.9, 2, 5.2, 2]), W(77, 3.2, 0), W(77, 3.2, 1), W(77, 3.2, 2), on(77, [9, 9, -4, 10, 10, -3], 'IFCBUILDINGELEMENTPROXY', 'Generic Models'), W(88, -9, 7)];
  const { doc, of } = file(things, { storeys: [] });
  assert.deepEqual(doc.levels().map(l => [l.name, +l.z.toFixed(3)]), [['Level 1', 0], ['Level 2', 3.2]]); assert.equal(doc.get(of(5).level).name, 'Level 2'); assert.equal(doc.get(of(7).level).name, 'Level 2', 'the file says so, wherever it is'); assert.equal(doc.get(of(3).level).name, 'Level 1');
  assert.deepEqual(file([W(0, 1.5, 0), W(0, 1.5, 1), on(0, [0, 0, -6, 1, 1, -5], 'IFCBUILDINGELEMENTPROXY', 'Generic Models')], { storeys: [] }).doc.levels().map(l => l.z), [1.5], 'or by the walls alone');
});

test('a box that runs down to the zero of a survey is taken up to its level', () => {
  const { model, of } = file([wall([0, 0, 266, 9, 0.2, 269]), { t: 'IFCRAILING', n: 'Railing-1002', cat: 'Railings', box: [2, 2, 0.9, 6, 4, 267] }], { storeys: [['First', 266 / FT]] }), g = model.geo.get(of(1).id);
  near(g.box[2], 266, 1e-4, 'its foot'); near(g.box[5], 267, 1e-4, 'its top'); assert.ok([...g.parts[0].edge].filter((_, i) => i % 3 === 2).every(z => z > 265), 'its edges too');
});

test('the box round a wall at an angle is an outline, not a block', () => {
  const { doc, of } = file([wall([0, 0, 0, 5, 4.4, 3]), wall([10, 0, 0, 16, 0.2, 3]), wall([20, 0, 0, 24, 3, 3])]);
  assert.deepEqual([0, 1, 2].map(k => of(k).rough), ['veil', undefined, 'veil']); assert.ok(of(1).a && !of(0).a); near(doc.typeOf(of(1)).layers.reduce((s, l) => s + l.t, 0), 0.2, 1e-6, 'and does not make the type thick');
});
