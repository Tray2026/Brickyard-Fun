// OBJ files made up here, read, sized and placed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seed } from '../js/catalog.js';
import { Doc } from '../js/doc.js';
import { addObject, groupOf, looks } from '../js/io/obj-add.js';
import { build, guess, materials, parse, placed } from '../js/io/obj.js';
import { Model } from '../js/model.js';

const near = (a, b, say) => assert.ok(Math.abs(a - b) < 1e-4, `${say}: ${a} should be ${b}`);
/** A box as four-cornered faces turning outwards. */
const box = (x, y, z, w, h, d, from = 0) => [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(([a, b, c]) => `v ${x + a * w} ${y + b * h} ${z + c * d}`).join('\n') + '\n'
  + [[4, 3, 2, 1], [5, 6, 7, 8], [1, 2, 6, 5], [3, 4, 8, 7], [2, 3, 7, 6], [4, 1, 5, 8]].map(f => 'f ' + f.map(i => i + from).join(' ')).join('\n') + '\n';
const volume = ({ pos, idx }) => { let v = 0; for (let i = 0; i < idx.length; i += 3) { const [a, b, c] = [0, 1, 2].map(k => pos.subarray(idx[i + k] * 3, idx[i + k] * 3 + 3)); v += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]); } return v / 6; };
const project = () => { const doc = new Doc(); seed(doc, { units: 'mm', name: 'T', levels: [['Ground', 0], ['First', 3]] }); return { doc, lv: doc.levels()[0].id }; };

test('a box is read whole, closed and with its twelve edges', () => {
  const b = build(parse(box(0, 0, 0, 1, 2, 3)));
  assert.equal(b.count, 12); assert.equal(b.open, false); assert.equal(b.edge.length / 6, 12); near(volume(b), 6, 'volume');
});
test('a box wound inside out is turned over', () => {
  const t = box(0, 0, 0, 1, 1, 1).replace(/^f (.*)$/gm, (_, f) => 'f ' + f.split(' ').reverse().join(' ')), b = build(parse(t));
  near(volume(b), 1, 'volume');
});
test('counting back from the last point, broken lines, Windows line ends and faces with every kind of corner', () => {
  const r = parse('v 0 0 0\r\nv 1 0 0\r\nv 1 1 0\r\nv 0 1 0\r\nvt 0 0\r\nvn 0 0 1\r\nf -4 -3 \\\r\n -2 -1\r\nf 1/1 2/1 3/1\r\nf 1//1 2//1 3//1\r\nf 1/1/1 2/1/1 3/1/1\r\nf 1 2\r\nf 1 2 9\r\n');
  assert.equal(r.tri.length / 3, 5); assert.equal(r.bad, 1); assert.deepEqual([...r.norm.slice(9, 12)], [0, 0, 0].map(() => r.norm[9]));
});
test('a face with a corner that goes in is filled without spilling out', () => {
  const b = build(parse('v 0 0 0\nv 2 0 0\nv 2 2 0\nv 1 0.5 0\nv 0 2 0\nf 1 2 3 4 5\n')); let area = 0;
  for (let i = 0; i < b.idx.length; i += 3) { const [p, q, r] = [0, 1, 2].map(k => b.pos.subarray(b.idx[i + k] * 3, b.idx[i + k] * 3 + 3)); area += ((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2; }
  near(area, 2.5, 'area'); assert.equal(b.open, true);
});
test('points that are not numbers and files with no faces give nothing', () => {
  assert.equal(build(parse('v nan nan nan\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')), null); assert.equal(build(parse('v 0 0 0\nv 1 1 1\nl 1 2\n')), null);
});
test('detail survives a long way from nought', () => {
  const b = build(parse(box(5e5, 4e6, 100, 0.013, 0.02, 0.5)));
  near(b.box[3] - b.box[0], 0.013, 'width'); near(Math.max(...b.pos.filter((_, i) => i % 3 === 0)), 0.0065, 'half of it');
});
test('what it counts in: as a comment says, or going by its size', () => {
  assert.equal(parse('# File units = inches\n').units, 0.0254); assert.equal(parse('# File units = millimeters\n').units, 0.001); assert.equal(parse('# Made by a unit in my program\n').units, null);
  assert.equal(guess(null, [0, 0, 0, 0.5, 0.9, 0.5]), 1); assert.equal(guess(null, [0, 0, 0, 50, 90, 50]), 0.01); assert.equal(guess(null, [0, 0, 0, 500, 900, 500]), 0.001);
});
test('materials: colours, see-through either way round, and pictures with options before their names', () => {
  const m = materials('newmtl My wood\nKd 1 0.5 0\nmap_Kd -s 2 2 1 -clamp on textures\\oak board.png\nnewmtl Pane\nd 0.3\nTr 0.3\nnewmtl Old\nTr 0.75\n');
  assert.deepEqual(m.get('My wood').color, [1, 0.5, 0]); assert.equal(m.get('My wood').map, 'oak board.png'); near(m.get('Pane').alpha, 0.3, 'd'); near(m.get('Old').alpha, 0.25, 'Tr');
});
test('something smooth gets an outline for plans', () => {
  const n = 24, v = [], f = [], at = (i, j) => i * n + (j % n) + 1;
  for (let i = 0; i <= 12; i++) for (let j = 0; j < n; j++) { const a = i * Math.PI / 12, b = j * 2 * Math.PI / n; v.push(`v ${Math.sin(a) * Math.cos(b)} ${Math.cos(a)} ${Math.sin(a) * Math.sin(b)}`); }
  for (let i = 0; i < 12; i++) for (let j = 0; j < n; j++) f.push(`f ${at(i, j)} ${at(i, j + 1)} ${at(i + 1, j + 1)} ${at(i + 1, j)}`);
  const b = build(parse([...v, ...f].join('\n'))), { top } = placed(b, 1, 'y');
  assert.equal(b.open, false); assert.equal(b.edge.length, 0); assert.equal(top.length / 6, n);
  for (let i = 0; i < top.length; i += 3) { near(Math.hypot(top[i], top[i + 1]), 1, 'round it'); near(top[i + 2], 1, 'half way up'); }
});
test('it stands on the floor over its own middle, whichever way was up', () => {
  const b = build(parse(box(10, 20, 30, 1, 2, 3))), y = placed(b, 0.5, 'y'), z = placed(b, 0.5, 'z');
  [0.5, 1.5, 1].forEach((v, i) => near(y.size[i], v, 'up is y')); [0.5, 1, 1.5].forEach((v, i) => near(z.size[i], v, 'up is z'));
  near(Math.min(...y.pos.filter((_, i) => i % 3 === 2)), 0, 'foot'); near(volume({ ...b, pos: y.pos }), 0.75, 'still the right way out');
});
test('an object goes in, is placed, resized and imported again', () => {
  const { doc, lv } = project(), read = text => { const r = parse(text); return { ...r, ...build(r) }; }, a = read('usemtl Red\n' + box(0, 0, 0, 1, 1, 1) + 'usemtl Clear\n' + box(0, 1, 0, 1, 1, 1, 8));
  const look = looks(a.names, materials('newmtl Red\nKd 1 0 0\nnewmtl Clear\nKd 0 0 1\nd 0.4\n'), 'Chair'), one = addObject(doc, { name: 'Chair.obj', key: 'o1', read: a, look, k: 0.5, up: 'y', group: groupOf('Chair.obj') });
  const t = doc.get(one.id); assert.equal(t.group, 'furniture'); assert.equal(t.name, 'Chair'); near(t.h, 1, 'height');
  const mats = t.proto.p.map(r => doc.get(r[7])).filter(Boolean); assert.deepEqual(mats.map(m => [m.name, m.color, m.alpha || 1]), [['Red', '#ff0000', 1], ['Clear', '#0000ff', 0.4]]);
  const id = doc.add({ cat: 'component', type: one.id, level: lv, at: [4, 5], rot: Math.PI / 2, off: 0 }), m = new Model(doc);
  const at = () => { m.sync?.(); return m.build?.(doc.get(id)) || m.asDrawn(doc.get(id)); };
  let g = at(); [3.75, 4.75, 0, 4.25, 5.25, 1].forEach((v, i) => near(g.box[i], v, 'where it stands'));
  assert.equal(g.parts.filter(p => p.glass.length).length, 1);
  doc.set(one.id, { h: 2 }); g = at(); near(g.box[5], 2, 'taller'); near(Math.max(...g.parts[0].pos.filter((_, i) => i % 3 === 2)), 1, 'all of it gives alike');
  const b = read(box(0, 0, 0, 2, 2, 2)), two = addObject(doc, { name: 'Chair.obj', key: 'o2', read: b, look: looks([], new Map(), 'Chair'), k: 1, up: 'y', group: 'furniture' });
  assert.equal(two.id, one.id); assert.equal(two.again, true); near(at().box[5], 2, 'what is placed follows');
  assert.notEqual(addObject(doc, { name: 'Chair.obj', key: 'o3', read: b, look: looks([], new Map(), 'Chair'), k: 1, up: 'y', group: 'generic', skip: [one.id] }).id, one.id);
});
