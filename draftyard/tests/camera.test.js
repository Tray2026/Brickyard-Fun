// Camera views: where they stand, what they see, and that they stay put.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCam } from '../js/camera.js';
import { Doc } from '../js/doc.js';
import * as E from '../js/edit.js';
import { Model } from '../js/model.js';
import { Pane, sightNow } from '../js/pane.js';
import { sampleHouse } from '../js/sample.js';

const near = (a, b, say, tol = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < tol, `${say}: ${a} should be ${b}`));
function app() {
  const doc = new Doc(); sampleHouse(doc); doc.flush();
  const model = new Model(doc), a = { doc, model, main: model.box, world: () => model.box, workLevel: () => doc.levels()[0].id, cams: new Map(), sel: new Set(), invalidate() {} }, up = doc.levels()[1];
  a.id = doc.edit('Camera', () => doc.add({ cat: 'view', kind: '3d', name: E.nextCamera(doc), level: up.id, eye: [2, 1, 1.6], look: [6, 4, 1.2], angle: 60 })); a.up = up;
  return a;
}

test('what it looks at is in the middle of the screen, and it stands at eye height above its level', () => {
  const a = app(), p = new Pane(a, a.id); p.resize({ x: 0, y: 0, w: 900, h: 600 });
  near(p.cam.eye, [2, 1, a.up.z + 1.6], 'eye'); near(p.cam.toScreen([6, 4, a.up.z + 1.2]).slice(0, 2), [450, 300], 'middle'); assert.equal(p.toFit, false); assert.equal(p.strayed, false);
});
test('it looks each way round, and straight down', () => {
  for (const at of [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0], [1, -2, 3], [0.001, 0, -5]]) {
    const c = new OrbitCam(); c.w = 800; c.h = 600; c.stand([0, 0, 0], at, 1);
    if (Math.hypot(at[0], at[1]) > 0.1) near(c.toScreen(at).slice(0, 2), [400, 300], 'middle', 1e-4); near(c.eye, [0, 0, 0], 'eye');
  }
});
test('the angle from side to side holds whatever the window, and it never steps back through a wall', () => {
  const a = app(), p = new Pane(a, a.id), side = () => { const r = p.cam.ray(p.cam.w, p.cam.h / 2).d, f = p.cam.F; return Math.acos(r[0] * f[0] + r[1] * f[1] + r[2] * f[2]) * 180 / Math.PI; };
  for (const [w, h] of [[1200, 800], [800, 900], [500, 500]]) { p.resize({ x: 0, y: 0, w, h }); near([side()], [30], 'half the angle', 1e-4); near(p.cam.eye, [2, 1, a.up.z + 1.6], 'eye'); }
  p.resize({ x: 0, y: 0, w: 300, h: 1200 }); assert.ok(p.cam.fov <= 100.001 * Math.PI / 180);
});
test('looking round stays on the spot, walking keeps its height, and Fit goes back', () => {
  const a = app(), p = new Pane(a, a.id); p.resize({ x: 0, y: 0, w: 900, h: 600 });
  const eye = p.cam.eye.slice(), under = p.cam.ray(450, 300).d; p.cam.look(40, 0); near(p.cam.eye, eye, 'eye'); const s = p.cam.toScreen(eye.map((v, i) => v + under[i] * 5)); assert.ok(Math.abs(s[0] - 490) < 1, 'what was under the finger goes with it'); assert.ok(p.strayed);
  p.cam.zoom(1.5); assert.ok(Math.abs(p.cam.eye[2] - eye[2]) < 1e-9); assert.ok(Math.hypot(p.cam.eye[0] - eye[0], p.cam.eye[1] - eye[1]) > 0.3); p.fit(null, true); near(p.cam.eye, eye, 'back'); assert.equal(p.strayed, false);
});
test('a change to how it looks leaves one where one is; moving the camera or its level does not', () => {
  const a = app(), { doc } = a, p = new Pane(a, a.id); p.resize({ x: 0, y: 0, w: 900, h: 600 }); p.cam.look(100, 20); const F = p.cam.F.slice();
  doc.edit('Style', () => doc.set(a.id, { style: 'lines' })); p.setup(); near(p.cam.F, F, 'still turned');
  doc.edit('Move', () => doc.set(a.id, { eye: [3, 1, 1.6] })); p.setup(); near(p.cam.eye, [3, 1, a.up.z + 1.6], 'moved');
  doc.edit('Level', () => doc.set(a.up.id, { z: a.up.z + 1 })); p.setup(); near(p.cam.eye, [3, 1, doc.z(a.up.id) + 1.6], 'up with its level');
});
test('keeping a view gives the same view', () => {
  const a = app(), { doc } = a, p = new Pane(a, a.id); p.resize({ x: 0, y: 0, w: 900, h: 600 }); p.cam.look(100, 20); p.cam.zoom(2);
  const { eye, F } = p.cam, was = [eye.slice(), F.slice()]; doc.edit('Keep', () => doc.set(a.id, sightNow(doc, p.cam, p.view.level))); p.setup(); near(p.cam.eye, was[0], 'eye', 1e-3); near(p.cam.F, was[1], 'way', 1e-3); assert.equal(p.strayed, false);
});
test('an ordinary 3D view is itself again after a camera has been in its pane', () => {
  const a = app(), v = a.doc.first('view', v => v.kind === '3d' && !v.eye), p = new Pane(a, a.id); p.resize({ x: 0, y: 0, w: 900, h: 600 }); p.show(v.id); assert.ok(!p.cam.wide); if (v.cam) near(p.cam.t, v.cam.t, 'where it was left'); else assert.ok(p.toFit); assert.ok(Math.abs(p.cam.fov - 40 * Math.PI / 180) < 1e-9);
});
test('moved, turned, copied and erased with its level', () => {
  const a = app(), { doc } = a, was = doc.get(a.id); doc.edit('Move', () => E.move(a, [a.id], [1, 2])); near(doc.get(a.id).eye, [3, 3, 1.6], 'eye'); near(doc.get(a.id).look, [7, 6, 1.2], 'look');
  doc.edit('Turn', () => E.rotate(a, [a.id], [3, 3], Math.PI / 2)); near(doc.get(a.id).look, [0, 7, 1.2], 'turned');
  const [c] = doc.edit('Copy', () => E.copy(a, [a.id])); assert.equal(doc.get(c).name, 'Camera 2'); assert.equal(was.name, 'Camera 1'); assert.equal(doc.get(c).mark, undefined);
  doc.edit('Erase', () => E.erase(a, [a.up.id])); assert.equal(doc.has(a.id), false);
});
