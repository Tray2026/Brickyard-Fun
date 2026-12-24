// Opening a Revit file: the wait, what to say if it can't be read, and the
// account of what came across.
import { CATEGORIES } from '../catalog.js';
import { Doc } from '../doc.js';
import { HOSTED } from '../model.js';
import { h, plural } from '../ui/dom.js';
import { addFamily, cannotPlace } from './family.js';

const STAGES = {
  fetch: ['Getting the Revit reader', 0, 0.06], open: ['Opening the file', 0.06, 0.08],
  'schema-parse': ['Working out how this version of Revit writes things', 0.08, 0.12], 'candidate-scan': ['Looking through the file', 0.12, 0.2], 'element-decode': ['Reading walls, doors and floors', 0.2, 0.45], 'partition-scan': ['Reading walls, doors and floors', 0.45, 0.6],
  'saved-graphics': ['Reading shapes', 0.6, 0.7], 'saved-meshes': ['Reading shapes', 0.7, 0.85], 'partition-recovery': ['Picking up what was missed', 0.85, 0.88], meshes: ['Cutting openings and drawing edges', 0.88, 0.95], sort: ['Putting the building together', 0.95, 1],
};

// The smallest program with 128-bit instructions in it, which the reader is made with.
const PROBE = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];
/** Why this browser can't run the reader, or null if it can. */
export function cannotRead(W = globalThis.WebAssembly) {
  if (!W) return 'This browser has WebAssembly turned off, which reading Revit files needs. On iPhone and iPad, Lockdown Mode does that.';
  return W.validate(new Uint8Array(PROBE)) ? null : 'This browser is too old to read Revit files. It takes Safari 16.4 or later (iPadOS 16.4, from 2023), or Chrome, Edge or Firefox from 2021 on.';
}

const keyFor = n => 'rvt' + Date.now().toString(36) + (n ? '-' + n : '');
const refuse = (name, no, dialog) => dialog('Can’t read ' + name, h('p', no), [{ label: 'OK', primary: true }], { cls: 'small' });

export async function importRevit(ui, file, { progress, dialog, note }) {
  const no = cannotRead();
  if (no) { refuse(file.name, no, dialog); return; }
  const { app } = ui, key = keyFor();
  let worker, stop, picture = null, looked;
  const wait = progress('Opening ' + file.name, () => { worker?.terminate(); stop(null); });
  wait.set('Getting the Revit reader');
  let far = 0;
  const said = await new Promise((done, fail) => {
    stop = done;
    worker = start(fail);
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'step') { const [text, a, b] = STAGES[m.stage] || STAGES['element-decode']; far = Math.max(far, m.total ? a + (b - a) * Math.min(1, m.done / m.total) : a); wait.set(text, far); }
      else if (m.type === 'info') { if (m.preview) looked = pictureOf(m.preview).then(src => { if (!src) return; picture = src; wait.show(h('img.filepic', { src, alt: 'The picture Revit saved in the file' })); }); }
      else done(m);
    };
    ask(worker, file, key, app.prefs.units);
  }).catch(e => ({ type: 'failed', message: e.message }));
  worker.terminate();
  await looked;
  if (!said) { wait.done(); return; }
  if (said.type === 'family') { wait.done(); await oneFamily(ui, file, said, picture, { dialog, note }); return; }
  if (said.type === 'failed') { wait.done(); failed(file, said, picture, dialog); return; }
  const n = Object.values(said.report.counts).reduce((a, b) => a + b, 0);
  if (!n) { wait.done(); nothing(file, said.report, picture, dialog); return; }
  wait.set('Drawing it', 1);
  await new Promise(r => setTimeout(r, 30)); // let that be seen
  await ui.save(true);
  try {
    const doc = Doc.from(said.data);
    doc.blobs.set(key, said.blob);
    ui.start(doc, { source: file.name, report: said.report, start: said.start }, undefined, true);
  } finally { wait.done(); if (picture) URL.revokeObjectURL(picture); }
  note(`${said.report.version ? 'Revit ' + said.report.version + ': ' : ''}${top(said.report.counts, 3)}`, { label: 'What came across', run: () => ui.report() });
}

function start(fail) {
  const worker = new Worker(new URL('./rvt-worker.js', import.meta.url), { type: 'module' });
  worker.onerror = e => { e.preventDefault(); fail(new Error(e.message || 'The Revit reader could not start in this browser.')); };
  return worker;
}
const ask = (worker, file, key, units) => worker.postMessage({ file, name: file.name, key, units, wasm: new URL('../../rvt/rvt_bg.wasm', import.meta.url).href });

// ---- Families ----

/** Load family files into the open project, and get ready to place the last of them. */
export async function loadFamilies(ui, files, { progress, dialog, note }) {
  const no = cannotRead(), { app } = ui;
  if (no) { refuse(files[0].name, no, dialog); return; }
  let worker, stop, gone = false, fail;
  const wait = progress(files.length > 1 ? `Loading ${files.length} families` : 'Loading ' + files[0].name, () => { gone = true; worker?.terminate(); stop?.(null); }), got = [], bad = [];
  wait.set('Getting the Revit reader');
  for (const [i, file] of files.entries()) {
    if (gone) break;
    const said = await new Promise((done, no) => {
      stop = done; fail = no;
      worker ||= start(e => { worker = null; fail(e); });
      worker.onmessage = ({ data: m }) => { if (m.type === 'step') wait.set(m.stage === 'fetch' && !i ? STAGES.fetch[0] : 'Reading ' + file.name, (i + (m.stage === 'fetch' ? 0 : 0.5)) / files.length); else if (m.type !== 'info') done(m); };
      ask(worker, file, keyFor(i), app.prefs.units);
    }).catch(e => ({ type: 'failed', message: e.message }));
    if (!said) break;
    const why = said.type === 'done' ? 'It is a project, not a family. Open it by itself.' : said.type === 'failed' ? 'It couldn’t be read. It may be damaged, or not finished downloading.' : cannotPlace(said);
    if (why) bad.push([file.name, why]); else got.push({ name: file.name, ...said });
  }
  worker?.terminate(); wait.done();
  if (gone) return;
  place(ui, got, bad, { dialog, note });
}

/** A family opened by itself: into the open project, or into a new one. */
async function oneFamily(ui, file, said, picture, { dialog, note }) {
  const why = cannotPlace(said);
  if (why) { familyCard(file, said.info, why, picture, dialog); return; }
  const go = () => place(ui, [{ name: file.name, ...said }], [], { dialog, note });
  if (ui.app.doc && !ui.atHome) { go(); return; }
  const n = said.said.types.length;
  dialog(file.name, [about(said.info, picture), h('p', `This is a Revit family${n > 1 ? ` with ${n} types` : ''}: one component to place in a building. Start a project with it, or open one of yours first and load it there.`)], [{ label: 'Cancel' }, { label: 'New project with it', primary: true, run: () => ui.newProject(go) }], { cls: 'small' });
}

function place(ui, got, bad, { dialog, note }) {
  const { app } = ui, made = [];
  app.tool?.drop();
  if (got.length) app.edit(got.length > 1 ? 'Load families' : 'Load family', () => {
    for (const f of got) {
      const { doc } = app, had = doc.next;
      try { made.push(addFamily(doc, f)); } catch (e) { console.error(e); for (let i = had; i < doc.next; i++) if (doc.has(i)) doc.remove(i); doc.blobs.delete(f.key); bad.push([f.name, e.message]); }
    }
  });
  const last = made.at(-1), types = made.reduce((s, m) => s + m.ids.length, 0);
  if (last) {
    app.types[last.of] = last.first;
    if (!app.active.table) app.run(last.of);
    const what = made.length > 1 ? `${plural(made.length, 'family', 'families')} loaded with ${plural(types, 'type')}` : `${last.name} ${last.again ? 'loaded again' : 'loaded'}${types > 1 ? ` with ${types} types` : ''}`;
    if (!bad.length) note(`${what}. ${app.active.table ? 'Open a plan to place it' : HOSTED.has(last.of) ? 'Tap a wall to place it' : 'Tap to place it'}`);
  }
  if (bad.length) dialog(made.length ? 'Some families weren’t loaded' : bad.length > 1 ? 'These can’t be loaded' : 'Can’t load ' + bad[0][0], [made.length > 0 && h('p', `${plural(made.length, 'family', 'families')} loaded and ready to place.`), bad.length > 1 || made.length ? h('ul', bad.map(([n, w]) => h('li', h('b', n), ': ' + w))) : h('p', bad[0][1])], [{ label: 'OK', primary: true }], { cls: 'small' });
}

/** The address of the picture Revit saved in the file, or null if there's nothing on it. */
async function pictureOf(png) {
  const file = new Blob([png], { type: 'image/png' });
  try {
    const map = await createImageBitmap(file), pen = h('canvas', { width: map.width, height: map.height }).getContext('2d');
    pen.drawImage(map, 0, 0);
    const dots = new Uint32Array(pen.getImageData(0, 0, map.width, map.height).data.buffer);
    return dots.every(c => c === dots[0]) ? null : URL.createObjectURL(file);
  } catch { return null; } // damaged
}

const word = k => k === 'opening' ? 'Openings' : CATEGORIES[k]?.name || 'Other';
const MANY = { furniture: 'pieces of furniture', casework: 'casework units', lighting: 'lights', equipment: 'pieces of equipment', planting: 'plants', site: 'site items' };
const some = (k, n) => `${n.toLocaleString()} ${(n === 1 ? CATEGORIES[k]?.one || 'other' : MANY[k] || word(k)).toLowerCase()}`;
const top = (counts, n) => { const l = Object.entries(counts).filter(([k]) => k !== 'opening').sort((a, b) => b[1] - a[1]), rest = l.slice(n).reduce((s, x) => s + x[1], 0); return l.slice(0, n).map(([k, v]) => some(k, v)).join(', ') + (rest ? ` and ${rest.toLocaleString()} more` : ''); };

const about = (info, picture) => h('div.filehead', picture && h('img.filepic', { src: picture, alt: 'The picture Revit saved in the file' }), h('p.quiet', [info?.version && 'Revit ' + info.version, info?.saved && 'saved ' + String(info.saved).slice(0, 10)].filter(Boolean).join(', ')));

function failed(file, { message, info }, picture, dialog) {
  const old = info?.version && info.version < 2008;
  dialog('Can’t read ' + file.name, [about(info, picture), h('p', old ? `This file was saved by Revit ${info.version}. Only files from Revit 2008 and later can be read.`
    : /memory|allocation|unreachable/i.test(message) ? 'The file is too big for the memory this browser allows. A computer may manage it where a tablet can’t.' : 'It looks like a Revit file, but the reader couldn’t make sense of it. It may be damaged, or not finished downloading.'), h('p.quiet', message)], [{ label: 'OK', primary: true }], { cls: 'small' });
}
function nothing(file, r, picture, dialog) {
  dialog('Nothing to show in ' + file.name, [about(r, picture), h('p', r.shapeless ? `The file opened and ${plural(r.shapeless, 'item')} ${r.shapeless === 1 ? 'was' : 'were'} found in it, but none with a shape that can be read.` : 'The file opened, but no walls, floors or other building elements were found in it. It may be an empty template, or hold only drawings and links.')], [{ label: 'OK', primary: true }], { cls: 'small' });
}
/** A family that can't be placed: why, and what is in it. */
function familyCard(file, info, why, picture, dialog) {
  const cats = (info.categories || []).filter(c => !/^adsk|revit:/i.test(c)), types = info.types || [];
  dialog(file.name, [about(info, picture), h('p', `This is a Revit family${cats.length ? ': ' + cats[cats.length - 1] : ''}, and it can’t be loaded. ${why}`),
    types.length > 0 && h('h3', plural(types.length, 'type')), types.length > 0 && h('div.famtypes', types.slice(0, 200).map(t => h('details', h('summary', t.name || 'Type'), h('dl', (t.params || []).filter(p => p.value !== undefined && p.value !== null && p.value !== '').map(p => [h('dt', p.display_name || p.name), h('dd', String(p.value?.value ?? p.value) + (p.units ? ' ' + p.units : ''))])))))], [{ label: 'OK', primary: true }], { wide: 520 });
}

const WHY = {
  room_not_in_export_phase: n => `${plural(n, 'room')} from other phases`, element_record_without_element_id: n => `${plural(n, 'item')} that can’t be told apart from deleted ones`,
};
/** What came across and what didn't. */
export function showReport(app, r, { dialog }) {
  if (!r) return;
  const list = Object.entries(r.counts || {}).sort((a, b) => b[1] - a[1]), total = list.reduce((s, x) => s + x[1], 0), out = [];
  const { box = 0, own = 0, spot = 0, veil = 0 } = r.rough || {}, are = n => n === 1 ? 'is' : 'are';
  if (box) out.push(h('li', `${plural(box, 'item')} ${are(box)} drawn as a plain box the right size, because only the size could be read.`));
  if (veil) out.push(h('li', `${plural(veil, 'item')} ${are(veil)} only an outline: a stair whose shape couldn’t be read, room to turn a car in, or something with other things inside the space it takes up.`));
  if (own) out.push(h('li', `${plural(own, 'door, window, railing or plant', 'doors, windows, railings and plants')} ${are(own)} in the right place and size, but drawn by Draftyard. Check which side doors are hung.`));
  if (spot) out.push(h('li', `${plural(spot, 'light')} ${are(spot)} marked where ${spot === 1 ? 'it hangs' : 'they hang'}. The file gives the space they light, not the fitting.`));
  if (r.holed) out.push(h('li', `${plural(r.holed, 'item')} ${are(r.holed)} missing some surfaces that couldn’t be read.`));
  if (r.apart) out.push(h('li', 'Other things in the file stand apart from the building. Views show the building; press Fit twice to see everything.'));
  if (r.shapeless) out.push(h('li', `${plural(r.shapeless, 'item')} had no shape to read and ${r.shapeless === 1 ? 'was' : 'were'} left out.`));
  if (r.rooms) out.push(h('li', `${plural(r.rooms, 'room')} had no outline and no walls around ${r.rooms === 1 ? 'it' : 'them'}.`));
  for (const s of r.skipped || []) if (WHY[s.reason] && s.count) out.push(h('li', WHY[s.reason](s.count) + (s.phase ? ` (${s.phase})` : '') + ' were left out.'));
  if (r.phase) out.push(h('li', `Rooms are from the “${r.phase}” phase, the latest one that has any.`));
  const best = r.version >= 2015 && r.version <= 2025;
  dialog('What came across', [
    h('p', h('b', r.file), h('br'), h('span.quiet', [r.version && 'Revit ' + r.version, r.saved && 'saved ' + String(r.saved).slice(0, 10)].filter(Boolean).join(', '))),
    h('p', `${plural(total, 'thing')} on ${plural(r.levels, 'level')} came across as real walls, doors, rooms and so on, with what the file says about each one in Properties.`),
    h('div.tally', list.map(([k, n]) => h('div', h('b', n.toLocaleString()), h('span', word(k))))),
    out.length > 0 && [h('h3', 'Worth checking'), h('ul', out)],
    h('h3', 'Not read from Revit files'), h('p', 'Grids, sheets, saved views, dimensions, tags, text, which side doors are hung, and links to other files. Plans, elevations and schedules here are drawn afresh from the building.'),
    h('p.quiet', (best ? '' : `Files from Revit 2015 to 2025 read best. ${r.version ? `Reading ${r.version} files is still experimental, so check anything that matters. ` : ''}`) + 'Revit files can’t be written, so your changes are saved as a Draftyard project. To take them back to Revit, export IFC and open or link that.'),
  ], [{ label: 'Done', primary: true }], { wide: 560 });
}
