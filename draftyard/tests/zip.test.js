// Zips made here, and zips from elsewhere.
import assert from 'node:assert/strict';
import test from 'node:test';
import { unzip, worthOpening, zip } from '../js/io/zip.js';

const PY = 'UEsDBBQAAAAAAABQll0AAAAAAAAAAAAAAAAGAAAAaG91c2UvUEsDBBQAAAAAAABQll340SreCwAAAAsAAAAOAAAAaG91c2UvcGxhbi5ydnRyZXZpdCBieXRlc1BLAwQUAAAAAAAAUJZdgxbcjAEAAAABAAAAGQAAAF9fTUFDT1NYL2hvdXNlLy5fcGxhbi5ydnR4UEsDBBQAAAAIAABQll0iqG1PBgAAAMgAAAAJAAAAbm90ZXMudHh0y8sbHgAAUEsBAhQDFAAAAAAAAFCWXQAAAAAAAAAAAAAAAAYAAAAAAAAAAAAAAIABAAAAAGhvdXNlL1BLAQIUAxQAAAAAAABQll340SreCwAAAAsAAAAOAAAAAAAAAAAAAACAASQAAABob3VzZS9wbGFuLnJ2dFBLAQIUAxQAAAAAAABQll2DFtyMAQAAAAEAAAAZAAAAAAAAAAAAAACAAVsAAABfX01BQ09TWC9ob3VzZS8uX3BsYW4ucnZ0UEsBAhQDFAAAAAgAAFCWXSKobU8GAAAAyAAAAAkAAAAAAAAAAAAAAIABkwAAAG5vdGVzLnR4dFBLBQYAAAAABAAEAO4AAADAAAAAAAA=';
const text = 'A model of a house. '.repeat(400), read = async f => new TextDecoder().decode(await f.arrayBuffer());

test('a file comes back out of a zip as it went in', async () => {
  const z = await zip('Café, 1:50.ifc', new Blob([text])), [f, ...rest] = await unzip(new File([z], 'a.zip'));
  assert.equal(rest.length, 0); assert.equal(f.name, 'Café, 1:50.ifc'); assert.equal(f.size, text.length); assert.ok(z.size < text.length / 4, 'and is packed');
  const got = await f.open(); assert.equal(got.name, f.name); assert.equal(await read(got), text);
});

test('what a Mac adds and folders are left out, and unpacked files are read too', async () => {
  // Made with Python's zipfile: a folder, house/plan.rvt kept as it is, __MACOSX/house/._plan.rvt, and notes.txt packed.
  const b = Buffer.from(PY, 'base64'), l = await unzip(new File([b], 'b.zip'));
  assert.deepEqual(l.map(f => [f.name, f.size]), [['plan.rvt', 11], ['notes.txt', 200]]);
  assert.equal(await read(await l[0].open()), 'revit bytes'); assert.equal(await read(await l[1].open()), 'n'.repeat(200));
});

test('a zip cut short says so', async () => {
  const z = await zip('a.rvt', new Blob([text]));
  await assert.rejects(unzip(new File([z.slice(0, z.size - 30)], 'c.zip')), /damaged/);
  const b = new Uint8Array(await z.arrayBuffer()); b.fill(7, 60, 70); // the packed bytes spoilt
  const [f] = await unzip(new File([b], 'd.zip')); await assert.rejects(f.open(), /damaged/);
});

test('projects are offered before backups and families', () => {
  const of = (...l) => worthOpening(l.map(name => ({ name }))).map(f => f.name);
  assert.deepEqual(of('House.rvt', 'House.0001.rvt', 'House.0002.rvt', 'Door.rfa', 'notes.txt'), ['House.rvt']);
  assert.deepEqual(of('A.RVT', 'b.draftyard', 'c.rte'), ['A.RVT', 'b.draftyard']);
  assert.deepEqual(of('House.0001.rvt', 'House.0002.rvt', 'Door.rfa'), ['House.0001.rvt', 'House.0002.rvt']);
  assert.deepEqual(of('Door.rfa', 'x.pdf'), ['Door.rfa']); assert.deepEqual(of('x.pdf'), []);
});
