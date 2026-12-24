// Projects as files: what goes in comes out, shapes from Revit included.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import { pack, unpack } from '../js/io/file.js';
import { Model } from '../js/model.js';
import { house } from './house.js';

/** A project with one post from a file in it: round, so its points know which way they look. */
function post(smooth) {
  const { doc } = house(), n = 12, pos = [], nrm = [], idx = [];
  for (let k = 0; k < n; k++) for (const z of [0, 3]) { const a = k / n * Math.PI * 2; pos.push(Math.cos(a) / 5, Math.sin(a) / 5, z); nrm.push(Math.round(Math.cos(a) * 127), Math.round(Math.sin(a) * 127), 0, 127); }
  for (let k = 0; k < n; k++) { const a = k * 2, b = (k * 2 + 2) % (n * 2); idx.push(a, b, b + 1, a, b + 1, a + 1); }
  doc.blobs.set('k', { pos: new Float32Array(pos), ...(smooth ? { nrm: new Int8Array(nrm) } : {}), idx: new Uint32Array(idx), edge: new Float32Array([0.2, 0, 0, 0.2, 0, 3]), props: { 7: [['Pset', [['Mark', ['t', 'P1']]]]] } });
  const type = doc.types('component')[0].id, e = doc.add({ cat: 'component', type, level: doc.levels()[0].id, at: [30, 0], rot: 0, src: ['k', '7'], mesh: { b: 'k', p: [[0, n * 2, 0, idx.length, 0xffc0c0c0, 0, 2, 0]] } });
  return { doc, id: typeof e === 'object' ? e.id : e };
}
const bytes = async b => new Uint8Array(await b.arrayBuffer());

test('a project comes back from its file as it was', async () => {
  for (const smooth of [true, false]) {
    const { doc, id } = post(smooth), back = await unpack(await bytes(await pack(doc, { ui: { view: 3 }, meta: { source: 'a.rvt' } })));
    assert.deepEqual(back.doc.toJSON(), doc.toJSON()); assert.deepEqual([back.ui, back.meta], [{ view: 3 }, { source: 'a.rvt' }]);
    const a = doc.blobs.get('k'), b = back.doc.blobs.get('k');
    for (const k of ['pos', 'nrm', 'idx', 'edge']) assert.deepEqual(b[k], a[k], k); // files from before there were normals open too
    assert.deepEqual(b.props, a.props); assert.ok(new Model(back.doc).geo.get(id).parts.length);
  }
});

test('a round thing still looks the right way once turned or mirrored', () => {
  const { doc } = post(true), model = new Model(doc), g = { b: 'k', p: [[0, 24, 0, 72, 0xffc0c0c0, 0, 2, 0]] };
  for (const [r, m] of [[0, false], [0.7, false], [0, true], [2.5, true], [Math.PI, false]]) {
    const { parts: [p] } = model.meshParts(g, [5, 6, 0], r, m);
    assert.equal(p.nrm.length / 4, p.pos.length / 3);
    for (let i = 0; i < p.pos.length / 3; i++) { const out = [(p.pos[i * 3] - 5) * 5, (p.pos[i * 3 + 1] - 6) * 5]; for (const k of [0, 1]) assert.ok(Math.abs(p.nrm[i * 4 + k] / 127 - out[k]) < 0.02, `turned ${r}${m ? ' and mirrored' : ''}: ${p.nrm[i * 4 + k] / 127} should be ${out[k]}`); assert.equal(p.nrm[i * 4 + 3], 127); }
  }
  assert.deepEqual([...doc.blobs.get('k').nrm.subarray(0, 4)], [127, 0, 0, 127], 'what is stored stays as it was');
});
