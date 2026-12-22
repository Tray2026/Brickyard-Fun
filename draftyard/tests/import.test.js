// The importer on a building we know: the sample house as the Revit reader hands
// it over (tests/fixtures), compared with the house it was made from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Doc } from '../js/doc.js';
import * as E from '../js/edit.js';
import { area, dist, dot, left, rot, sub, unit } from '../js/geom.js';
import { toProject, unitsOf } from '../js/io/rvt-map.js';
import { Model } from '../js/model.js';
import { house } from './house.js';

const TURN = 0.3, SHIFT = [12, -7], W = p => { const q = rot(p, TURN); return [q[0] + SHIFT[0], q[1] + SHIFT[1]]; };
const near = (a, b, tol, say) => assert.ok(Math.abs(a - b) <= tol, `${say}: ${a} should be ${b}`);

function load() {
  const f = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/house.json.gz', import.meta.url)))), arr = (T, s) => { const b = Buffer.from(s, 'base64'); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
  const p = toProject({ name: 'House', key: 'k', units: 'mm', model: f.model, materials: f.materials, pos: arr(Float32Array, f.pos), idx: arr(Uint32Array, f.idx), edge: arr(Float32Array, f.edge), parts: arr(Uint32Array, f.parts) });
  const doc = Doc.from(JSON.parse(JSON.stringify(p.doc.toJSON())));
  doc.blobs.set('k', p.blob);
  return { ...p, doc, model: new Model(doc) };
}
const was = house(), now = load(), { doc, model } = now, of = id => [...doc.els.values()].find(e => e.src?.[1] === String(300000 + id));
const app = { doc, model, edit: (l, f) => doc.edit(l, f) };

test('levels keep their names and heights', () => {
  assert.deepEqual(doc.levels().map(l => [l.name, +l.z.toFixed(6)]), was.doc.levels().map(l => [l.name, +l.z.toFixed(6)]));
  assert.equal(doc.of('view').filter(v => v.kind === 'plan').length, 3);
});

test('every wall comes back as a wall in the same place', () => {
  for (const w of was.doc.of('wall')) {
    const e = of(w.id), t = was.doc.typeOf(w), say = `wall ${w.id} (${t.name})`;
    assert.ok(e?.a, say + ' has a line');
    const n = v => v.flip ? -1 : 1, out = rot(left(unit(sub(w.b, w.a))), TURN).map(c => c * n(w)), mine = left(unit(sub(e.b, e.a))).map(c => c * n(e));
    // Curtain walls stop at the faces of solid ones, so only their line is checked.
    if (t.kind !== 'curtain') { const [p, q] = dot(sub(e.b, e.a), sub(W(w.b), W(w.a))) > 0 ? [e.a, e.b] : [e.b, e.a]; near(dist(p, W(w.a)), 0, 0.002, say + ' start'); near(dist(q, W(w.b)), 0, 0.002, say + ' end'); near(dot(out, mine), 1, 1e-6, say + ' faces out'); }
    near(model.z(e), was.model.z(w), 1e-4, say + ' base'); if (!w.attach) near(model.topOf(e), was.model.topOf(w), 0.002, say + ' top');
    assert.equal(doc.get(e.attach)?.src[1], w.attach && String(300000 + w.attach), say + ' runs up to its roof');
    const u = doc.typeOf(e);
    assert.equal(u.kind, t.kind, say); assert.equal(u.name, t.name);
    if (t.layers) assert.deepEqual(u.layers.map(y => [doc.get(y.m).name, +y.t.toFixed(4)]), t.layers.map(y => [was.doc.get(y.m).name, +y.t.toFixed(4)]), say);
  }
});

test('doors and windows sit in their walls', () => {
  for (const c of ['door', 'window', 'opening']) for (const h of was.doc.of(c)) {
    const e = of(h.id), p = was.model.place(h), say = `${c} ${h.id}`;
    assert.ok(e, say); assert.equal(e.cat, c);
    assert.equal(doc.get(e.host)?.src[1], String(300000 + h.host), say + ' wall');
    const q = model.place(e), t = doc.typeOf(e), s = was.doc.typeOf(h);
    near(dist(q.at, W(p.at)), 0, 0.003, say + ' place'); near(q.z, p.z, 1e-4, say + ' sill');
    near(e.w || t.w, h.w || s.w, 1e-3, say + ' width'); near(e.h || t.h, h.h || s.h, 1e-3, say + ' height');
    if (h.mark) assert.equal(e.mark, h.mark);
  }
  assert.equal(new Set(doc.of('door').map(e => e.type)).size, new Set(was.doc.of('door').map(e => e.type)).size, 'one type for each kind of door');
});

test('floors, ceilings and roofs keep their outlines', () => {
  for (const c of ['floor', 'ceiling', 'roof']) for (const f of was.doc.of(c)) {
    const e = of(f.id), say = `${c} ${f.id}`;
    assert.ok(e, say);
    if (c === 'roof' && f.form !== 'flat') { // recognised from its triangles, with the overhang now part of its outline
      const o = was.model.roofOf(f), r = model.roofOf(e);
      assert.deepEqual([e.form, e.gables.length, e.overhang], [f.form, f.gables.length, 0]); near(e.slope, f.slope, 1e-3, say + ' pitch'); near(Math.abs(area(e.poly)), Math.abs(area(o.eaves)), 0.02, say + ' area');
      for (const p of [[1, 1], [6, 3], [11, 6], [3, 7], [6, 3.6]]) near(r.z(W(p)), o.z(p), 0.004, say + ' underside');
      continue;
    }
    near(Math.abs(area(e.poly)), Math.abs(area(f.poly)), 0.01, say + ' area'); near(model.z(e), was.model.z(f), 0.001, say + ' height');
    assert.equal((e.holes || []).length, c === 'floor' ? was.model.wells(f).length : 0, say + ' holes');
  }
});

test('rooms are found by their walls again', () => {
  for (const r of was.doc.of('room')) {
    const e = of(r.id), g = model.regions.get(e.id), o = was.model.regions.get(r.id);
    assert.equal(e.name, r.name); assert.equal(e.number, r.number);
    near(g.area, o.area, 0.05 * o.area, r.name);
  }
  // Only the two rooms split by a drawn line need the outline the file gives.
  assert.deepEqual(doc.of('room').filter(r => r.fixed).map(r => r.name).sort(), ['Kitchen and dining', 'Living room']);
});

test('structure, stairs and furniture', () => {
  for (const c of was.doc.of('column')) { const e = of(c.id); near(dist(e.at, W(c.at)), 0, 0.002, 'column'); near(model.topOf(e) - model.z(e), was.model.topOf(c) - was.model.z(c), 0.002, 'column height'); assert.equal(doc.typeOf(e).shape, was.doc.typeOf(c).shape); }
  for (const b of was.doc.of('beam')) { const e = of(b.id), L = was.model.facts(b).length; near(model.facts(e).length, L, 0.12, 'beam length'); near((e.zb || 0) - (e.za || 0), 0, 0.85, 'beam pitch'); assert.equal(doc.typeOf(e).shape, was.doc.typeOf(b).shape); }
  assert.equal(doc.of('stair').length, 1); assert.equal(model.facts(doc.of('stair')[0]).risers, was.model.stairOf(was.doc.of('stair')[0]).n);
  for (const c of was.doc.of('component')) { const e = of(c.id), t = doc.typeOf(e), s = was.doc.typeOf(c), a = model.geo.get(e.id).box, b = was.model.geo.get(c.id).box; assert.equal(t.group, s.group); near(a[2], b[2], 0.002, s.name + ' stands at'); near(a[5], b[5], 0.002, s.name + ' reaches'); }
});

test('nothing is drawn any differently from how the file had it', () => {
  for (const e of was.doc.els.values()) {
    if (!['wall', 'door', 'window', 'floor', 'roof', 'ceiling', 'column', 'beam', 'stair', 'railing', 'component'].includes(e.cat)) continue;
    const m = of(e.id), g = model.geo.get(m.id);
    if (e.attach) { // the reader made a box of it, so it is drawn up to the roof here
      const o = was.model.geo.get(e.id); near(model.volume(m.id), was.model.volume(e.id), 0.01 * was.model.volume(e.id), `wall ${e.id} volume`); near(g.box[5], o.box[5], 0.005, `wall ${e.id} top`); near(g.box[2], o.box[2], 1e-3, `wall ${e.id} base`);
      continue;
    }
    assert.ok(g?.came, `${e.cat} ${e.id} is drawn from the file`);
    if (e.cat === 'floor' || e.cat === 'column' || e.cat === 'beam') near(model.volume(m.id), was.model.volume(e.id), 0.02 * was.model.volume(e.id) + 1e-4, `${e.cat} ${e.id} volume`);
  }
});

test('a door goes where its wall goes, and flips in place', () => {
  const h = was.doc.of('door').find(d => was.doc.typeOf(d).name.startsWith('Single')), d = of(h.id), w = doc.get(d.host), box = () => model.geo.get(d.id).box.slice(), b0 = box();
  doc.begin('move'); E.move(app, [w.id], [1, 2], { join: false }); doc.flush();
  const b1 = box();
  for (const [i, by] of [[0, 1], [1, 2], [2, 0], [3, 1], [4, 2], [5, 0]]) near(b1[i] - b0[i], by, 1e-4, 'moved');
  assert.ok(model.geo.get(d.id).came && model.geo.get(w.id).came, 'both still drawn from the file');
  doc.cancel(); near(box()[0], b0[0], 1e-6, 'back again');
  doc.begin('flip'); doc.set(d.id, E.shaped({ flipX: true, flipY: true })); doc.flush();
  const p = model.place(doc.get(d.id)), b2 = box(), turned = [0, 1].map(i => 2 * p.at[i] - (b0[i] + b0[i + 3]) / 2);
  near((b2[0] + b2[3]) / 2, turned[0], 1e-3, 'turned about its middle'); near((b2[1] + b2[4]) / 2, turned[1], 1e-3, 'turned about its middle');
  doc.cancel();
});

test('walls follow a roof from the file that nothing here can draw', () => {
  const r = of(was.doc.of('roof').find(r => r.form !== 'flat').id), walls = doc.of('wall').filter(w => w.attach === r.id), tall = () => walls.map(w => model.volume(w.id)), v0 = tall();
  assert.ok(walls.length >= 4 && walls.some(w => w.mesh) && walls.some(w => !w.mesh), 'some as drawn, some drawn here');
  doc.begin('as drawn'); doc.set(r.id, { poly: undefined, slope: undefined, gables: undefined, form: undefined }); doc.flush();
  tall().forEach((v, i) => near(v, v0[i], 0.004 * v0[i], 'the same under its triangles'));
  doc.set(r.id, { mesh: { ...r.mesh, t: [0, 0, 0.5] } }); doc.flush();
  tall().forEach((v, i) => assert.ok(v > v0[i] * 1.05, 'taller when it is lifted'));
  doc.cancel(); tall().forEach((v, i) => near(v, v0[i], 1e-6, 'back again'));
});

test('a new door cuts an imported wall', () => {
  const w = of(was.doc.of('wall').find(w => was.doc.typeOf(w).name.startsWith('Interior – Stud partition') && !(was.model.hosted.get(w.id) || []).length && dist(w.a, w.b) > 3).id), v0 = model.volume(w.id), t = doc.of('door').map(d => doc.typeOf(d)).find(t => t.name.startsWith('Single'));
  doc.begin('door'); const id = doc.add({ cat: 'door', type: t.id, host: w.id, d: dist(w.a, w.b) / 2, sill: 0 }); doc.flush();
  assert.ok(!model.geo.get(w.id).came, 'the wall is built afresh');
  near(v0 - model.volume(w.id), t.w * t.h * model.thickness(doc.typeOf(w)), 0.02, 'what the door takes out');
  assert.ok(model.geo.get(id).came, 'the new door has the shape its type came with');
  const p = model.place(doc.get(id)), b = model.geo.get(id).box;
  near((b[0] + b[3]) / 2, p.at[0], 0.6, 'in the wall'); near(b[2], p.z, 0.02, 'on the floor');
  doc.cancel(); assert.ok(model.geo.get(w.id).came, 'and back to the shape from the file');
});

test('built afresh, a wall is the same size as it was in the file', () => {
  for (const w of doc.of('wall')) {
    if (doc.typeOf(w).kind === 'curtain') continue;
    const v = model.volume(w.id);
    doc.begin('x'); doc.set(w.id, { mesh: undefined }); doc.flush();
    near(model.volume(w.id), v, 0.06 * v + 0.05, `wall ${w.src[1]} (${doc.typeOf(w).name})`);
    doc.cancel();
  }
});

test('changing a type changes what came with it', () => {
  const w = of(was.doc.of('wall').find(w => was.doc.typeOf(w).name.startsWith('Exterior – Brick')).id), t = doc.typeOf(w);
  doc.begin('x'); doc.set(t.id, { layers: t.layers.map((y, i) => i ? y : { ...y, t: y.t * 2 }) }); doc.flush();
  assert.ok(!model.geo.get(w.id).came); doc.cancel(); assert.ok(model.geo.get(w.id).came);
  const m = doc.get(t.layers[0].m), c0 = model.geo.get(w.id).parts[0].col;
  doc.begin('x'); doc.set(m.id, { color: '#123456' }); doc.flush(); assert.notEqual(model.geo.get(w.id).parts[0].col, c0, 'a new colour shows'); doc.cancel();
});

test('units are read from how the project writes lengths', () => {
  const u = v => unitsOf({ 'autodesk.spec.aec:length-2.0.0': 'autodesk.unit.unit:' + v + '-1.0.0', 'autodesk.spec.aec:area-2.0.0': 'autodesk.unit.unit:squareFeet-1.0.0' });
  assert.deepEqual(['millimeters', 'centimeters', 'meters', 'feetFractionalInches', 'feet', 'fractionalInches'].map(u), ['mm', 'cm', 'm', 'ft', 'ft', 'in']);
  assert.equal(unitsOf({}), null);
});

test('a browser that can’t run the reader is told why', async () => {
  const { cannotRead } = await import('../js/io/rvt.js');
  assert.equal(cannotRead(), null, 'this one can');
  assert.match(cannotRead(null), /Lockdown Mode/);
  assert.match(cannotRead({ validate: () => false }), /too old/);
});
