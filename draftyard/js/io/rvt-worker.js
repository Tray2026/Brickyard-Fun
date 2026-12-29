// Reads a Revit file away from the page, so the page stays alive meanwhile.
import init, { RvtFile } from '../../rvt/rvt.js';
import { toProject, unitsOf } from './rvt-map.js';

const step = (stage, done = null, total = null) => postMessage({ type: 'step', stage, done, total });

let ready = false;
/** The reader itself, saying how much of it has arrived. */
async function reader(url) {
  if (ready) return;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not get the Revit reader. Check your connection and try again.');
  const total = +r.headers.get('Content-Length') || 7.6e6, zipped = r.headers.get('Content-Encoding');
  let got = 0;
  const body = r.body.pipeThrough(new TransformStream({ transform(chunk, c) { got += chunk.length; step('fetch', zipped ? null : Math.min(got, total), total); c.enqueue(chunk); } }));
  await init({ module_or_path: new Response(body, { headers: { 'Content-Type': 'application/wasm' } }) });
  ready = true;
}

onmessage = async ({ data: { file, name, key, units, wasm } }) => {
  let info = null;
  try {
    step('fetch');
    await reader(wasm);
    step('open');
    // A piece at a time, as the reader asks for it: a big file would take memory the building needs.
    const ask = new FileReaderSync(), f = RvtFile.open(file.size, (from, to) => new Uint8Array(ask.readAsArrayBuffer(file.slice(from, to))));
    info = JSON.parse(f.info());
    const pic = f.preview();
    postMessage({ type: 'info', info, preview: pic || null });
    if (/\.(rfa|rft)$/i.test(name) || info.types?.length) { family(f, info, key); return; }
    // From 2015 to 2022 most shapes come only from the meshes Revit saved for its own views.
    const all = info.version >= 2015 && info.version <= 2022;
    f.convert(step, all);
    step('sort');
    const model = JSON.parse(f.model()), report = JSON.parse(f.report()), materials = JSON.parse(f.materials());
    const pos = f.positions(), nrm = f.normals(), idx = f.indices(), edge = f.edges(), parts = f.parts();
    f.free();
    const own = unitsOf(report?.diagnostics?.decoded?.project_display_units), title = model.project && !/^project name$/i.test(model.project.trim()) ? model.project.trim() : name.replace(/\.[^.]+$/, '');
    const p = toProject({ name: title, key, units: own || units, model, materials, pos, nrm, idx, edge, parts }, (n, of) => step('sort', n, of));
    postMessage({ type: 'done', data: p.doc.toJSON(), blob: p.blob, start: p.start, report: summary(name, info, report, p, all) }, [pos.buffer, nrm.buffer, idx.buffer, edge.buffer]);
  } catch (e) {
    console.error(e);
    postMessage({ type: 'failed', message: String(e?.message || e), info });
  }
};

/** A family: what it says of itself and its solids, or no more than its name and types if they can't be read. */
function family(f, info, key) {
  step('meshes');
  let said = null;
  try { said = JSON.parse(f.family()); } catch (e) { console.warn(e); }
  const got = said ? { pos: f.positions(), nrm: f.normals(), idx: f.indices(), edge: f.edges(), parts: f.parts() } : {};
  f.free();
  postMessage({ type: 'family', info, said, key, ...got }, Object.values(got).map(a => a.buffer));
}

/** What is worth telling someone about the import, small enough to keep with the project. */
function summary(name, info, r, p, all) {
  const d = r?.diagnostics || {};
  return {
    file: name, version: info.version, build: info.build, saved: info.saved, support: d.input?.release_support, counts: p.counts, all, rough: p.rough, apart: !!p.main,
    levels: p.doc.levels().length, shapeless: p.none, holed: p.some, rooms: p.spare,
    phase: d.room_phase_fallback?.phase, partial: !!r?.partial,
    skipped: (d.skipped || []).map(s => ({ reason: s.reason, count: s.count, classes: Object.entries(s.classes || {}).sort((a, b) => b[1] - a[1]).slice(0, 6), phase: s.phase })).slice(0, 40),
    warnings: (d.warnings || []).slice(0, 40), notes: (r?.notes || []).slice(0, 40),
  };
}
