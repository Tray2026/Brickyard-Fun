// What a view shows is its own business: whatever was open in its pane before makes no difference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { Pane } from '../js/pane.js';
import { sampleHouse } from '../js/sample.js';
import { seed } from '../js/catalog.js';
import { theme } from '../js/theme.js';

theme.gl ||= { paper: [1, 1, 1], ink: [0, 0, 0], accent: [0, 0, 1], sky: [[1, 1, 1], [1, 1, 1]] }; // the page has them

/** As much of the app as a pane asks for. */
function app() {
  const doc = new Doc(); sampleHouse(doc); doc.flush();
  const model = new Model(doc), all = model.box;
  return { doc, model, main: all, world: () => all, workLevel: () => doc.levels()[0].id, cams: new Map(), sel: new Set(), hover: null, temp: null, sun: () => [0, 0, 1], invalidate() {} };
}
const VIEWS = ['plan', 'ceiling', 'elevation', 'section', '3d'];

test('a view looks the same whatever its pane showed before', () => {
  const { doc } = app(), views = VIEWS.map(kind => [...doc.els.values()].find(e => e.cat === 'view' && e.kind === kind)).filter(Boolean).map(v => v.id);
  assert.ok(views.length >= 4, 'the sample has too few kinds of view');
  const seen = p => { const { crop, ...look } = p.look(), cam = { x: 3, y: 2, ppm: 50, w: 800, h: 600 }; return { look, crop: crop ? crop(cam) : null, cut: p.flat ? [p.cutAt, p.far, ...p.extents()] : null, flat: !!p.flat, F: p.cam.F, near: p.cam.near, far: p.cam.far }; };
  for (const id of views) {
    const own = seen(new Pane(app(), id));
    for (const before of views) {
      const p = new Pane(app(), before); p.look(); p.show(id);
      assert.deepEqual(seen(p), own, `${doc.get(id).name} after ${doc.get(before).name}`);
    }
  }
});

test('a section ends where its line does, a plan nowhere', () => {
  const a = app(), of = kind => [...a.doc.els.values()].find(e => e.cat === 'view' && e.kind === kind), p = new Pane(a, of('section').id), v = p.view, L = Math.hypot(v.b[0] - v.a[0], v.b[1] - v.a[1]);
  assert.ok(Math.abs(p.span[1] - p.span[0] - L) < 1e-9); assert.ok(p.look().crop);
  p.show(of('plan').id); assert.equal(p.span, null); assert.equal(p.look().crop, undefined);
  // Unless it is cropped itself.
  a.doc.edit('Crop', () => a.doc.set(p.viewId, { crop: [0, 0, 5, 4] })); assert.ok(p.look().crop);
});

test('a plan closes the end of a wall where what it meets is lower, or open there', () => {
  const doc = new Doc(); seed(doc, { units: 'mm', levels: [['Ground', 0], ['First', 3]] });
  const level = doc.levels()[0].id, plan = [...doc.of('view')].find(v => v.kind === 'plan').id, type = doc.types('wall').find(t => t.kind !== 'curtain').id, T = doc.typeOf({ type }).layers.reduce((s, y) => s + y.t, 0);
  const wall = (a, b, o = {}) => doc.add({ cat: 'wall', type, level, a, b, h: 3, loc: 'center', ...o });
  // Two at a corner, and a third that runs into the first from the side.
  const one = wall([0, 0], [5, 0]), two = wall([5, 0], [5, 4]), three = wall([2, 0], [2, 4]);
  doc.flush();
  const model = new Model(doc), app = { doc, model, main: model.box, world: () => model.box, workLevel: () => level, cams: new Map(), sel: new Set(), hover: null, temp: null, sun: () => [0, 0, 1], invalidate() {} };
  const run = id => { const p = new Pane(app, plan); p.recut(); const l = p.cuts.get(id)?.thick || []; let s = 0; for (let i = 0; i < l.length; i += 6) s += Math.hypot(l[i + 3] - l[i], l[i + 4] - l[i + 1]); return s; }, near = (a, b, say) => assert.ok(Math.abs(a - b) < 2e-3, `${say}: ${a} should be ${b}`);
  const edit = f => { let diff; const off = doc.on(d => { diff = d; }); doc.edit('x', f); off(); model.update(diff); };
  const met = { one: run(one), two: run(two), three: run(three) };
  near(met.two, 8 + T, 'a corner has no line across it'); near(met.three, 2 * (4 - T / 2) + T, 'nor has a wall that runs into another');
  // The first is a low wall now, not cut by this plan: the others end in the open.
  edit(() => doc.set(one, { h: 0.9 })); assert.equal(run(one), 0); near(run(two), met.two + T * Math.SQRT2, 'its mitred end shows'); near(run(three), met.three + T, 'and so does this end');
  edit(() => doc.set(one, { h: 3 })); near(run(two), met.two, 'and are gone again'); near(run(three), met.three, 'and are gone again');
  // An opening that runs out at the corner has the same effect there, and not at the other.
  let hole; edit(() => { hole = doc.add({ cat: 'opening', type: doc.types('opening')[0].id, host: one, d: 4.25, w: 1.5, h: 2.1, sill: 0 }); }); near(run(two), met.two + T * Math.SQRT2, 'the corner is open'); near(run(three), met.three, 'this end is not');
  edit(() => doc.set(hole, { d: 3.5 })); near(run(two), met.two, 'a bit of wall is left at the corner');
});
