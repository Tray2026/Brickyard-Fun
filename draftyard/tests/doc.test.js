import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { length, parseLength, area } from '../js/units.js';

const near = (a, b, t = 1e-9) => assert.ok(Math.abs(a - b) <= t, `${a} is not ${b}`);

test('undo, redo and previews', () => {
  const d = new Doc(), log = [];
  d.on(m => log.push([...m.keys()]));
  const id = d.edit('Add', () => d.add({ cat: 'wall', h: 3 }));
  assert.equal(d.count('wall'), 1);
  d.begin('Drag');
  for (const h of [4, 5, 6]) { d.rollback(); d.set(id, { h }); const tmp = d.add({ cat: 'wall', h }); assert.equal(tmp, id + 1); d.flush(); }
  d.commit();
  assert.equal(d.count('wall'), 2); assert.equal(d.get(id).h, 6);
  d.undo(); assert.equal(d.count('wall'), 1); assert.equal(d.get(id).h, 3);
  d.redo(); assert.equal(d.get(id).h, 6);
  d.undo(); d.undo(); assert.equal(d.count('wall'), 0); assert.equal(d.undo(), null);
  assert.ok(log.length >= 7);
});

test('a cancelled edit leaves no trace', () => {
  const d = new Doc();
  const id = d.edit('Add', () => d.add({ cat: 'wall', h: 3 }));
  d.begin('x'); d.set(id, { h: 9 }); d.remove(id); d.cancel();
  assert.equal(d.get(id).h, 3); assert.equal(d.past.length, 1);
  assert.throws(() => d.edit('bad', () => { d.set(id, { h: 1 }); throw new Error('no'); }));
  assert.equal(d.get(id).h, 3);
});

test('round trip', () => {
  const d = new Doc();
  d.edit('a', () => { d.add({ cat: 'level', z: 0 }); d.add({ cat: 'level', z: 3 }); });
  const e = Doc.from(JSON.parse(JSON.stringify(d)));
  assert.deepEqual(e.levels().map(l => l.z), [0, 3]); assert.equal(e.next, d.next);
});

test('lengths as text', () => {
  assert.equal(length(3.5, 'mm'), '3500'); assert.equal(length(0.0125, 'mm'), '12.5'); assert.equal(length(3.5, 'm', { unit: true }), '3.500 m');
  assert.equal(length(12.5 * 0.3048, 'ft'), `12' 6"`); assert.equal(length(0.3048 / 24, 'ft'), '1/2"');
  assert.equal(length(3.6576, 'ft'), `12' 0"`); assert.equal(length(3.657599, 'ft'), `12' 0"`); assert.equal(length(-0.1524, 'ft'), '-6"');
  assert.equal(length(0.9144, 'in'), '36"'); assert.equal(area(20, 'mm'), '20.00 m²'); assert.equal(area(20, 'ft'), '215 SF');
});

test('lengths as typed', () => {
  const F = 0.3048;
  for (const [t, u, v] of [
    ['3500', 'mm', 3.5], ['3.5m', 'mm', 3.5], ['3,500', 'mm', 3.5], ['3,5', 'm', 3.5], ['350 cm', 'mm', 3.5], ['=3600/2', 'mm', 1.8], ['=2*(1200+50)', 'mm', 2.5],
    ['-150', 'mm', -0.15], ["12'", 'ft', 12 * F], ['12', 'ft', 12 * F], ['12 6', 'ft', 12.5 * F], [`12' 6 1/2"`, 'ft', (12 + 6.5 / 12) * F], [`12'-6"`, 'ft', 12.5 * F],
    ['6"', 'ft', F / 2], ['1/2"', 'ft', F / 24], ['6 1/2"', 'ft', 6.5 * 0.0254], ['36', 'in', 0.9144], ['3 1/2', 'in', 3.5 * 0.0254], ["8'", 'mm', 8 * F], ['5 ft', 'mm', 5 * F],
    ['1200+300', 'mm', 1.5], [`-1' 6"`, 'ft', -1.5 * F], ['3 ft 6 in', 'ft', 3.5 * F],
  ]) near(parseLength(t, u), v, 1e-9);
  for (const t of ['', 'abc', '12 x', '=1/0', "1'2'3"]) assert.ok(Number.isNaN(parseLength(t, 'mm')), t);
});

test('what is shown can be typed back', () => {
  for (const u of ['mm', 'cm', 'm', 'ft', 'in']) for (const v of [0, 0.0127, 0.6096, 2.4384, 3.81, 12.192]) near(parseLength(length(v, u), u), v, 0.0009);
});
