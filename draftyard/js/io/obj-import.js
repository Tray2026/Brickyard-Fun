// Importing OBJ files: reading them, and asking what the files don't say: what
// they count in, which way is up and what sort of thing it is.
import { CATEGORIES } from '../catalog.js';
import { button, fill, h, plural, row } from '../ui/dom.js';
import { shapePicture } from '../ui/thumbs.js';
import * as U from '../units.js';
import { rgba } from '../mesh.js';
import { addObject, groupOf, looks } from './obj-add.js';
import { guess, materials, placed } from './obj.js';

const OBJ = /\.obj$/i, MTL = /\.mtl$/i, PICTURE = /\.(png|jpe?g|webp|gif|bmp)$/i, base = s => s.split(/[\\/]/).pop().toLowerCase(), MANY = 150000;
const COUNTS = [[0.001, 'Millimetres'], [0.01, 'Centimetres'], [1, 'Metres'], [0.0254, 'Inches'], [0.3048, 'Feet']];
const GROUPS = ['generic', 'furniture', 'casework', 'plumbing', 'lighting', 'equipment', 'planting', 'entourage', 'site'];

export async function importObjects(ui, files, { progress, dialog, note, choose }) {
  const { app } = ui, small = { cls: 'small' }, ok = [{ label: 'OK', primary: true }], sorry = (title, text) => dialog(title, h('p', text), ok, small);
  let worker, stop, gone = false, side;
  const bad = [], got = [], objs = [], wait = progress('Reading ' + (files.length > 1 ? 'the files' : files[0].name), () => { gone = true; worker?.terminate(); stop?.(null); });
  try {
    side = await sort(files, objs);
    for (const [i, f] of objs.entries()) {
      if (gone) break;
      wait.set('Reading ' + f.name, i / objs.length);
      const m = await new Promise(done => {
        stop = done;
        if (!worker) worker = new Worker(new URL('./obj-worker.js', import.meta.url), { type: 'module' });
        worker.onerror = e => { e.preventDefault(); worker = null; done({ type: 'failed', message: e.message }); };
        worker.onmessage = ({ data }) => { if (data.type === 'step') wait.set('Reading ' + f.name, (i + data.k) / objs.length); else done(data); };
        worker.postMessage({ file: f });
      });
      if (!m) break;
      if (m.type === 'done') got.push({ name: f.name, ...m });
      else bad.push([f.name, m.type === 'none' ? 'There are no surfaces in it, only points or lines, or it isn’t a 3D model.' : /memory|allocation|array (buffer|length)|string length/i.test(m.message) ? 'It is too big for the memory this browser allows.' : 'It couldn’t be read. It may be damaged, or not finished downloading.']);
    }
  } catch (e) { console.error(e); if (!gone) { wait.done(); sorry('Can’t import that', e.message || String(e)); } return; } finally { worker?.terminate(); wait.done(); }
  if (gone) return;
  if (!objs.length) { sorry('No OBJ file there', side.some(f => MTL.test(f.name)) ? 'An .mtl file holds only materials. Choose it together with the .obj it belongs to.' : 'Choose files ending in .obj, on their own or in a zip. Any .mtl files and pictures that belong to them can be chosen at the same time.'); return; }
  const trouble = () => bad.length && dialog(bad.length > 1 ? 'These can’t be imported' : 'Can’t import ' + bad[0][0], bad.length > 1 ? h('ul', bad.map(([n, w]) => h('li', h('b', n), ': ' + w))) : h('p', bad[0][1]), ok, small);
  if (!got.length) { trouble(); return; }
  await tones(got, side);
  ask();

  /** What they are like, with a picture, before they go in. */
  function ask() {
    const [first] = got, one = got.length === 1, { units } = app.doc, long = f => Math.max(...[0, 1, 2].map(i => f.box[i + 3] - f.box[i])), big = got.reduce((a, b) => (long(b) > long(a) ? b : a));
    const span = [0, 1, 2].map(i => big.box[i + 3] - big.box[i]), say = { k: guess(big.units, big.box), up: Math.min(span[0], span[1]) > span[2] * 25 ? 'z' : 'y', group: one ? groupOf(first.name) : 'each' }, box = h('div.objs'), len = v => U.length(v, units);
    const size = f => { const s = [0, 1, 2].map(i => (f.box[i + 3] - f.box[i]) * say.k); return say.up === 'y' ? [s[0], s[2], s[1]] : s; };
    let picture, drawn = null;
    const draw = () => {
      if (drawn !== say.up) { drawn = say.up; picture = got.slice(0, one ? 1 : 6).map(f => { const p = placed(f, 1, say.up), l = parts(f, p); return one ? shapePicture(l, 300, 190) : shapePicture(l, 92, 74); }); }
      const s = size(first), sized = (label, i) => ({ kind: 'length', label, value: s[i], min: 1e-4, set: v => { if (!(s[i] > 0)) return false; say.k *= v / s[i]; draw(); } }), known = COUNTS.find(([k]) => Math.abs(k / say.k - 1) < 1e-6), missing = got.filter(f => f.names.some(n => !f.mtl.has(n))), dense = got.reduce((n, f) => n + f.count, 0);
      fill(box, one ? h('div.objpic', picture[0]) : h('div.objlist', got.map((f, i) => h('div', picture[i], h('b', f.name), h('small', size(f).map(len).join(' × '))))),
        row(app, { kind: 'select', label: 'One unit in the file is', value: known ? String(known[0]) : '', options: [...COUNTS.map(([k, n]) => [String(k), n.replace(/s$/, '').replace('Feet', 'Foot').replace('Inche', 'Inch')]), ...(known ? [] : [['', 'Set by the size below']])], set: v => { if (v) { say.k = +v; draw(); } } }),
        row(app, { kind: 'seg', label: 'Up in the file is', value: say.up, options: [['y', 'Y'], ['z', 'Z']], set: v => { say.up = v; draw(); } }),
        one && row(app, sized('Width', 0)), one && row(app, sized('Depth', 1)), one && row(app, sized('Height', 2)),
        row(app, { kind: 'select', label: 'Kind of thing', value: say.group, options: [...(one ? [] : [['each', 'Going by their names']]), ...GROUPS.map(g => [g, CATEGORIES[g].name])], set: v => { say.group = v; draw(); } }),
        h('p.quiet', `An OBJ file doesn’t say what it counts in or which way is up. Check the size${one ? ' and the picture' : 's and the pictures'}.`),
        missing.length > 0 && h('p.quiet', `Its colours are in another file${first.libs[0] ? `, ${base(first.libs[0])}` : ' (.mtl)'}. Without it, it comes in grey.`),
        missing.length > 0 && h('div', button('Add the .mtl file', more, { ico: 'open' })),
        dense > MANY && h('p.quiet', `It is very detailed (${plural(dense, 'triangle')}). Placing it many times may make the views slow.`));
    };
    const more = async () => { const l = await choose(true); if (!l?.length) return; try { side.push(...await sort(l, [])); await tones(got, side); drawn = null; draw(); } catch (e) { sorry('Can’t read that', e.message || String(e)); } };
    draw();
    dialog(one ? 'Import ' + first.name : `Import ${got.length} objects`, box, [{ label: 'Cancel' }, { label: 'Import', primary: true, run: () => add(say) }], { wide: 420 });
  }

  function add({ k, up, group }) {
    const made = [], at = Date.now().toString(36);
    app.tool?.drop();
    app.edit(got.length > 1 ? 'Import objects' : 'Import object', () => { for (const [i, f] of got.entries()) made.push(addObject(app.doc, { name: f.name, key: `obj${at}-${i}`, read: f, look: f.look, k, up, group: group === 'each' ? groupOf(f.name) : group, skip: made.map(m => m.id) })); });
    app.types.component = made[0].id;
    if (!app.active.table) app.run('component');
    note(`${got.length > 1 ? got.length + ' objects' : app.doc.get(made[0].id).name} imported${made[0].again && got.length === 1 ? ' again. Those already placed have changed too' : ''}. ${app.active.table ? 'Open a plan to place ' : 'Tap to place '}${got.length > 1 ? 'the first' : 'it'}`);
    trouble();
  }
}

/** Puts the .obj files among these in `objs` and gives back what might go with them. Zips are looked into. */
async function sort(files, objs) {
  const side = [], put = f => { if (OBJ.test(f.name)) objs.push(f); else if (MTL.test(f.name) || PICTURE.test(f.name)) side.push(f); };
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) { const { unzip } = await import('./zip.js'); for (const x of await unzip(f)) if ((OBJ.test(x.name) || MTL.test(x.name) || PICTURE.test(x.name)) && !/^(__MACOSX|\.)|\/\._/.test(x.name)) put(await x.open()); } else put(f);
  }
  return side;
}

/** Works out how the materials of each file look, from the .mtl files and pictures there are. */
async function tones(got, side) {
  const libs = new Map(), seen = new Map();
  for (const f of side) if (MTL.test(f.name)) libs.set(base(f.name), materials(await f.text()));
  for (const f of got) {
    const named = f.libs.map(n => libs.get(base(n))).filter(Boolean), use = named.length ? named : [...libs.values()].filter(l => got.length === 1 || f.names.some(n => l.has(n)));
    f.mtl = new Map(use.flatMap(l => [...l]));
    for (const n of f.names) {
      const m = f.mtl.get(n), pic = m?.map && side.find(s => base(s.name) === base(m.map));
      if (!pic) continue;
      if (!seen.has(pic)) seen.set(pic, await average(pic));
      if (seen.get(pic)) f.mtl.set(n, { ...m, color: seen.get(pic) });
    }
    f.look = looks(f.names, f.mtl, f.name.replace(/\.[^.]+$/, ''));
  }
}
/** The average colour of a picture, which is as near as Draftyard comes to painting with it. */
async function average(file) {
  try {
    const map = await createImageBitmap(file), pen = h('canvas', { width: 32, height: 32 }).getContext('2d');
    pen.drawImage(map, 0, 0, 32, 32); map.close();
    const { data } = pen.getImageData(0, 0, 32, 32), sum = [0, 0, 0]; let n = 0;
    for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; n += a; for (let k = 0; k < 3; k++) sum[k] += data[i + k] * a; }
    return n ? sum.map(v => v / n / 255) : null;
  } catch { return null; }
}

const NONE = new Uint32Array(0);
function parts(f, { pos, edge }) {
  return f.parts.map(([v0, vn, i0, n, e0, en, g]) => { const l = f.look[g] || f.look.at(-1), idx = f.idx.subarray(i0, i0 + n), clear = l.alpha < 1; return { pos: pos.subarray(v0 * 3, (v0 + vn) * 3), col: rgba(l.color, l.alpha), idx: clear ? NONE : idx, glass: clear ? idx : NONE, edge: edge.subarray(e0 * 3, (e0 + en) * 3) }; });
}
