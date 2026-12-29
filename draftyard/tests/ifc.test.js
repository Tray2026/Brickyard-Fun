// The IFC writer. The files were checked with IfcOpenShell when it was written: grammar, rules,
// and the size of every solid. What is checked here is what is easy to break afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeIfc, guid, text } from '../js/io/ifc.js';
import { house } from './house.js';

/** The file as {id: [class, attributes as text]}, reading brackets and quotes properly. */
function read(s) {
  const all = new Map();
  for (const m of s.matchAll(/^#(\d+)=(IFC\w+)\((.*)\);$/gm)) {
    const args = []; let deep = 0, quoted = false, from = 0;
    for (let i = 0; i < m[3].length; i++) { const c = m[3][i]; if (c === "'") quoted = !quoted; else if (quoted) continue; else if (c === '(') deep++; else if (c === ')') deep--; else if (c === ',' && !deep) { args.push(m[3].slice(from, i)); from = i + 1; } }
    all.set('#' + m[1], [m[2], [...args, m[3].slice(from)]]);
  }
  return all;
}
const { doc, model } = house();
doc.set(doc.project.id, { uid: 'fixed', name: 'O’Brien’s house', client: "D'Arcy \\ Sons" }); doc.flush();
const out = (await writeIfc(doc, model, { now: new Date(0) })), file = out.parts.join(''), all = read(file), of = c => [...all].filter(([, e]) => e[0] === c), get = r => all.get(r);

test('every line that is pointed to is there', () => {
  assert.equal(all.size, out.lines);
  for (const [id, [cls, args]] of all) for (const r of args.join().replace(/'(?:[^']|'')*'/g, '').match(/#\d+/g) || []) { assert.ok(all.has(r), `${id} ${cls} points to ${r}`); assert.ok(+r.slice(1) < +id.slice(1), `${id} ${cls} comes after ${r}`); }
});

test('each class has the attributes IFC4 gives it', () => {
  const want = { PROJECT: 9, SITE: 14, BUILDING: 12, BUILDINGSTOREY: 10, SPACE: 11, WALLSTANDARDCASE: 9, SLAB: 9, ROOF: 9, COVERING: 9, COLUMN: 9, BEAM: 9, STAIR: 9, RAILING: 9, CURTAINWALL: 9, DOOR: 13, WINDOW: 13, OPENINGELEMENT: 9, FURNITURE: 9, DOORTYPE: 13, WINDOWTYPE: 13, WALLTYPE: 10, SLABTYPE: 10, FURNITURETYPE: 11, GRID: 11, MATERIALLAYER: 7, MATERIALLAYERSETUSAGE: 5, TRIANGULATEDFACESET: 5, SURFACESTYLERENDERING: 9, PROPERTYSINGLEVALUE: 4, QUANTITYLENGTH: 5, RELFILLSELEMENT: 6, RELVOIDSELEMENT: 6 };
  for (const [c, n] of Object.entries(want)) { const l = of('IFC' + c); assert.ok(l.length, c + ' is in the file'); for (const [id, e] of l) assert.equal(e[1].length, n, `${id} ${c}`); }
});

test('walls are real walls, with layers, openings and what fills them', () => {
  const solid = doc.of('wall').filter(w => doc.typeOf(w).kind !== 'curtain'), holes = ['door', 'window', 'opening'].flatMap(c => doc.of(c)).filter(h => solid.some(w => w.id === h.host));
  assert.equal(of('IFCWALLSTANDARDCASE').length, solid.length);
  assert.equal(of('IFCOPENINGELEMENT').length, holes.length); assert.equal(of('IFCRELVOIDSELEMENT').length, holes.length);
  assert.equal(of('IFCRELFILLSELEMENT').length, holes.filter(h => h.cat !== 'opening').length);
  const used = new Set(of('IFCRELASSOCIATESMATERIAL').filter(([, e]) => get(e[1][5])[0] === 'IFCMATERIALLAYERSETUSAGE').flatMap(([, e]) => e[1][4].match(/#\d+/g)));
  for (const [id] of of('IFCWALLSTANDARDCASE')) assert.ok(used.has(id), id + ' says how its layers lie');
  assert.equal(of('IFCROOF').length, doc.count('roof')); assert.equal(of('IFCSPACE').length, doc.count('room'));
});

test('walls under a pitched roof are cut to it', () => {
  const cut = doc.of('wall').filter(w => w.attach).length, clipped = of('IFCSHAPEREPRESENTATION').filter(([, e]) => e[1][2] === "'Clipping'").length;
  assert.ok(cut > 3); assert.equal(clipped, cut);
});

test('everything is in a storey or on the site, once', () => {
  const held = of('IFCRELCONTAINEDINSPATIALSTRUCTURE').flatMap(([, e]) => e[1][4].match(/#\d+/g)).concat(of('IFCRELAGGREGATES').filter(([, e]) => get(e[1][4])[0] === 'IFCBUILDINGSTOREY').flatMap(([, e]) => e[1][5].match(/#\d+/g)));
  assert.equal(new Set(held).size, held.length);
  const things = Object.values(out.counts).reduce((s, n) => s + n, 0) - out.counts.opening - out.counts.grid + 1;
  assert.equal(held.length, things);
});

test('ids are well formed, all different, and the same next time', async () => {
  const ids = file.match(/'[0-3][0-9A-Za-z_$]{21}'/g); assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length > 300);
  const again = (await writeIfc(doc, model, { now: new Date(0) })).parts.join(''); assert.equal(again, file);
  assert.notEqual(guid('a'), guid('b')); assert.match(guid('a'), /^[0-3][0-9A-Za-z_$]{21}$/);
});

test('text is written the way the format wants', () => {
  assert.equal(text("D'Arcy \\ Sons"), "'D''Arcy \\\\ Sons'");
  assert.equal(text('Größe – 2 m²'), "'Gr\\X2\\00F600DF\\X0\\e \\X2\\2013\\X0\\ 2 m\\X2\\00B2\\X0\\'");
  assert.equal(text('🏠'), "'\\X4\\0001F3E0\\X0\\'");
  assert.ok(/^[\x20-\x7e\n]*$/.test(file), 'nothing but plain characters');
});

test('lengths follow the project’s units', async () => {
  const wall = f => +read(f).get([...read(f)].find(([, e]) => e[0] === 'IFCQUANTITYLENGTH' && e[1][0] === "'Length'")[0])[1][3], metric = wall(file);
  doc.begin('units'); doc.set(doc.project.id, { units: 'ft' }); doc.flush();
  const feet = (await writeIfc(doc, model)).parts.join(''); doc.cancel();
  assert.ok(feet.includes("'FOOT'") && !file.includes("'FOOT'"));
  assert.ok(Math.abs(wall(feet) * 304.8 - metric) < 0.01);
});
