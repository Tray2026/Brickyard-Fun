// What a view shows is its own business: whatever was open in its pane before makes no difference.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { Pane } from '../js/pane.js';
import { sampleHouse } from '../js/sample.js';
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
