// Dialogs: types, materials, levels, visibility, project, sun, pictures, help.
import { CATEGORIES, FINISHES, UNCUT, planView } from '../catalog.js';
import * as E from '../edit.js';
import { COMMANDS } from '../commands.js';
import { addLevel } from '../tools/draw.js';
import { clip, pasteAt } from '../tools/modify.js';
import * as U from '../units.js';
import { button, clean, control, fill, h, icon, plural, row } from './dom.js';
import { keyName } from './frame.js';
import { askText, confirm, dialog, note, popover } from './pop.js';
import { swatch, thumb } from './thumbs.js';

/** A dialog that redraws itself whenever the project changes. */
function live(app, title, make, buttons, opt = {}) {
  const box = h('div.stack');
  let off = () => {};
  const draw = () => { const a = document.activeElement; if (box.contains(a) && a.matches('input[type=text], textarea, input[type=range]')) { a.addEventListener('blur', () => setTimeout(() => box.isConnected && draw()), { once: true }); return; } const s = box.parentElement?.scrollTop; fill(box, make(draw)); if (s) box.parentElement.scrollTop = s; };
  fill(box, make(draw));
  const shut = dialog(title, box, buttons || [{ label: 'Done', primary: true }], { ...opt, onclose: () => { off(); opt.onclose?.(); } });
  off = app.on('doc', draw);
  return Object.assign(shut, { draw });
}
const usedBy = (app, id) => { let n = 0; for (const e of app.doc.els.values()) if (e.type === id || e.rail === id) n++; return n; };
const materialUses = (app, id) => { const l = new Set(); for (const t of app.doc.of('type')) if (t.layers?.some(y => y.m === id) || ['m', 'm2', 'frame', 'panel', 'glass', 'side', 'rail'].some(k => t[k] === id)) l.add(t.name); return [...l]; };

// ---- Types ----

const SHAPES = {
  door: [['single', 'Single'], ['double', 'Double'], ['sliding', 'Sliding'], ['pocket', 'Pocket'], ['bifold', 'Bifold'], ['garage', 'Garage'], ['cased', 'Cased opening']],
  window: [['fixed', 'Fixed'], ['casement', 'Casement'], ['hung', 'Double hung'], ['slider', 'Slider'], ['awning', 'Awning']],
  column: [['rect', 'Rectangular'], ['round', 'Round'], ['i', 'I section']], beam: [['rect', 'Rectangular'], ['round', 'Round'], ['i', 'I section']],
};
const ROLES = [['', 'Finish'], ['structure', 'Structure'], ['insulation', 'Insulation'], ['air', 'Air gap']];

export function editType(app, id) {
  const { doc } = app;
  let shut = null;
  const go = to => { shut(); editType(app, to); };
  shut = live(app, 'Edit type', () => {
    const t = doc.get(id);
    if (!t) { setTimeout(() => shut()); return []; }
    const set = (label, patch) => app.edit(label, () => doc.set(id, patch)), mats = doc.of('material').sort((a, b) => a.name.localeCompare(b.name)).map(m => [m.id, m.name]);
    const L = (label, k, min = 0.001) => ({ kind: 'length', label, value: t[k], min, set: v => set('Change type', { [k]: v }) }), M = (label, k) => ({ kind: 'select', label, value: t[k] || '', options: mats, set: v => set('Change material', { [k]: +v }) }), C = (label, k) => ({ kind: 'check', label, value: !!t[k], set: v => set('Change type', { [k]: v || undefined }) });
    const n = usedBy(app, id), wide = !!t.layers;
    const rows = {
      door: () => [{ kind: 'select', label: 'Kind', value: t.shape, options: SHAPES.door, set: v => set('Change type', { shape: v }) }, L('Width', 'w', 0.2), L('Height', 'h', 0.3), M('Frame', 'frame'), M('Panel', 'panel'), M('Glass', 'glass'), C('Glazed panels', 'glazed'), C('Small window in it', 'lite')],
      window: () => [{ kind: 'select', label: 'Kind', value: t.shape, options: SHAPES.window, set: v => set('Change type', { shape: v }) }, L('Width', 'w', 0.2), L('Height', 'h', 0.2), L('Usual sill', 'sill', 0), M('Frame', 'frame'), M('Glass', 'glass')],
      opening: () => [L('Width', 'w', 0.1), L('Height', 'h', 0.1), L('Usual sill', 'sill', 0)],
      column: () => [{ kind: 'select', label: 'Section', value: t.shape, options: SHAPES.column, set: v => set('Change type', { shape: v, ...(v === 'i' && !t.web ? { web: t.w * 0.05, flange: t.w * 0.08 } : {}) }) }, L('Width', 'w', 0.02), L('Depth', 'd', 0.02), t.shape === 'i' && L('Web', 'web'), t.shape === 'i' && L('Flange', 'flange'), M('Material', 'm')],
      beam: () => [{ kind: 'select', label: 'Section', value: t.shape, options: SHAPES.beam, set: v => set('Change type', { shape: v, ...(v === 'i' && !t.web ? { web: t.w * 0.05, flange: t.w * 0.08 } : {}) }) }, L('Width', 'w', 0.02), L('Depth', 'h', 0.02), t.shape === 'i' && L('Web', 'web'), t.shape === 'i' && L('Flange', 'flange'), M('Material', 'm')],
      stair: () => [L('Tallest riser', 'rise', 0.08), L('Tread depth', 'going', 0.15), L('Usual width', 'w', 0.4), M('Treads', 'm'), M('Sides', 'side'), C('Open between treads', 'open')],
      railing: () => [L('Height', 'h', 0.2), { kind: 'select', label: 'Infill', value: t.infill, options: [['balusters', 'Balusters'], ['glass', 'Glass'], ['cable', 'Cables']], set: v => set('Change type', { infill: v, ...(v === 'glass' && !t.glass ? { glass: doc.first('material', m => m.name === 'Glass')?.id } : {}) }) }, M('Posts', 'm'), M('Handrail', 'rail')],
      component: () => [L('Width', 'w', 0.02), L('Depth', 'd', 0.02), L('Height', 'h', 0.02), t.off !== undefined && L('Mounted at', 'off', -5), M('Main material', 'm'), M('Second material', 'm2')],
      wall: () => t.kind === 'curtain' ? [L('Panel width', 'u', 0.2), L('Panel height', 'v', 0.2), L('Mullion width', 'mull', 0.01), L('Mullion depth', 'deep', 0.02), M('Frame', 'frame'), M('Glass', 'glass')] : [{ kind: 'select', label: 'Used', value: t.use, options: [['exterior', 'Outside'], ['interior', 'Inside']], set: v => set('Change type', { use: v }) }],
      ceiling: () => [{ kind: 'length', label: 'Grid of tiles', value: t.grid, empty: 'None', set: v => set('Change type', { grid: v > 0.05 ? v : undefined }) }],
    }[t.of]?.().filter(Boolean) || [];
    // What was drawn in Revit keeps its shape, so its sizes are all there is to change.
    if (t.proto?.fit) { const kept = rows.filter(r => r.kind === 'length'); rows.length = 0; rows.push(...kept, ...(t.obj ? objectMaterials() : [])); }
    /** What an imported object is made of, each to be changed for another. */
    function objectMaterials() {
      const { p } = t.proto, own = [...new Set(p.filter(r => r[3]).map(r => r[7]))].slice(0, 24);
      return own.map((m, i) => ({ kind: 'select', label: own.length > 1 ? `Material ${i + 1}` : 'Material', value: m || '', options: mats, set: v => set('Change material', { proto: { ...t.proto, p: p.map(r => (r[3] && r[7] === m ? r.map((x, c) => (c === 7 ? +v : x)) : r)) } }) }));
    }
    const layers = t.layers && (() => {
      const put = (label, f) => { const l = t.layers.map(y => ({ ...y })); f(l); set(label, { layers: l }); }, last = t.layers.length - 1;
      return h('div.layers', h('h3', t.of === 'wall' ? 'Layers, outside to inside' : 'Layers, top to bottom'), t.layers.map((y, i) => {
        const chip = h('canvas.chip'); chip.width = 28; chip.height = 72; swatch(chip.getContext('2d'), [0, 0, 28, 72], doc.get(y.m), 2);
        return h('div.lay', chip, control(app, { kind: 'select', label: 'Material', value: y.m, options: mats, set: v => put('Change layer', l => { l[i].m = +v; }) }), control(app, { kind: 'length', label: 'Thickness', value: y.t, min: 0.0005, set: v => put('Change layer', l => { l[i].t = v; }) }), control(app, { kind: 'select', label: 'Job', value: y.role || '', options: ROLES, set: v => put('Change layer', l => { if (v) l[i].role = v; else delete l[i].role; }) }),
          h('button', { type: 'button', 'aria-label': `More for layer ${i + 1}`, onclick: e => app.ui.menu(e.currentTarget, [{ label: 'Move up', icon: 'up', disabled: !i, run: () => put('Move layer', l => l.splice(i - 1, 0, l.splice(i, 1)[0])) }, { label: 'Move down', icon: 'down', disabled: i === last, run: () => put('Move layer', l => l.splice(i + 1, 0, l.splice(i, 1)[0])) }, { label: 'Add one below', icon: 'plus', run: () => put('Add layer', l => l.splice(i + 1, 0, { ...y })) }, '-', { label: 'Remove', icon: 'trash', danger: true, disabled: !last, run: () => put('Remove layer', l => l.splice(i, 1)) }]) }, icon('more', 18)));
      }), h('div.row.fixed', h('span.name', 'Total'), h('span.info', U.length(app.model.thickness(t), doc.units, { unit: true }))), h('div', button('Add a layer', () => put('Add layer', l => l.push({ m: l[last].m, t: U.imperial(doc.units) ? 0.0127 : 0.0125 })), { ico: 'plus' })));
    })();
    return [h('div.typetop', thumb(app, t, 104, 84), h('div', control(app, { kind: 'text', label: 'Name', value: t.name, set: s => { if (!s.trim()) return false; set('Rename type', { name: s.trim() }); } }), h('p.quiet', n ? `${plural(n, 'item')} in the project ${n === 1 ? 'uses' : 'use'} this. They change with it.` : 'Nothing in the project uses this yet.'))), rows.length > 0 && h('div.two', rows.map(r => row(app, r))), t.proto?.fit && h('p.quiet', fromFamily(t)), layers, wide && null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, button('Make a copy to change', () => { const made = app.edit('Duplicate type', () => { const c = { ...doc.get(id) }; delete c.id; let i = 2; while (doc.first('type', x => x.of === t.of && x.name === `${t.name} ${i}`)) i++; const nid = doc.add({ ...c, name: `${t.name} ${i}` }); for (const e of app.picked) if (e.type === id) doc.set(e.id, E.shaped({ type: nid })); return nid; }); app.types[t.of] = made; go(made); }, { ico: 'duplicate' }), !n && doc.types(t.of).length > 1 && button('Delete', () => { app.edit('Delete type', () => doc.remove(id)); }, { ico: 'trash', cls: 'danger' }), n > 0 && button('Select them all', () => { app.select([...doc.els.values()].filter(e => e.type === id).map(e => e.id)); shut(); }, { ico: 'multi' }))];
  });
}
/** Where the shape of a type from a Revit family comes from, and whether it is stretched. */
function fromFamily(t) {
  if (t.obj) return `Its shape comes from “${t.from}.obj”. Changing one size leaves the others as they are.`;
  const { x, y, z, wall } = t.proto.fit, off = (v, n) => n > 0 && Math.abs(v[1] - v[0] - n) > 1.5e-3, not = off(x, t.w) || off(z, t.h) || (!wall && off(y, t.d));
  return `Its shape comes from the Revit family “${t.from}”.` + (not ? ` A family file keeps the shape of one size only${t.like && t.like !== t.from ? `, “${t.like}”` : ''}, so this is that one stretched. Frames and edges keep their width.` : '');
}
/** Every type, by kind. */
export function types(app) {
  const kinds = [['wall', 'Walls'], ['door', 'Doors'], ['window', 'Windows'], ['floor', 'Floors'], ['roof', 'Roofs'], ['ceiling', 'Ceilings'], ['column', 'Columns'], ['beam', 'Beams'], ['stair', 'Stairs'], ['railing', 'Railings'], ['component', 'Components']];
  let of = 'wall';
  live(app, 'Types', draw => [h('label.field', h('span', 'Kind'), control(app, { kind: 'select', label: 'Kind', value: of, options: kinds, set: v => { of = v; draw(); } })), h('div.cards', app.doc.types(of).map(t => h('button', { type: 'button', onclick: () => editType(app, t.id) }, thumb(app, t, 80, 64), h('span', t.name))))], null, { wide: 620 });
}

// ---- Materials ----

export function materials(app, first) {
  const { doc } = app;
  let id = first || doc.first('material')?.id;
  live(app, 'Materials', draw => {
    const all = doc.of('material').sort((a, b) => a.name.localeCompare(b.name)), m = doc.get(id) || all[0], set = (label, patch) => app.edit(label, () => doc.set(m.id, patch)), used = materialUses(app, m.id);
    const pic = h('canvas'); pic.width = 480; pic.height = 160; Object.assign(pic.style, { width: '100%', height: '80px' }); swatch(pic.getContext('2d'), [0, 0, 480, 160], m, 2);
    const names = h('div.names', all.map(x => h('button', { type: 'button', class: x.id === m.id ? 'on' : '', onclick: () => { id = x.id; draw(); } }, h('i.chip', { style: { background: x.color } }), h('span.what', x.name)))), was = document.querySelector('.mats .names')?.scrollTop;
    requestAnimationFrame(() => { const on = names.querySelector('.on'); names.scrollTop = was ?? (on ? on.offsetTop - names.offsetTop - (names.clientHeight - on.offsetHeight) / 2 : 0); });
    return h('div.mats', names, h('div', { style: { overflowY: 'auto' } }, h('div.stack', pic, h('div', { style: { display: 'grid', gap: '6px' } }, [{ kind: 'text', label: 'Name', value: m.name, set: s => { if (!s.trim()) return false; set('Rename material', { name: s.trim() }); } }, { kind: 'color', label: 'Colour', value: m.color, set: v => set('Change colour', { color: v }) }, { kind: 'select', label: 'Pattern', value: m.hatch || 0, options: FINISHES.map((n, i) => [i, n]), set: v => set('Change pattern', { hatch: +v }) }, { kind: 'number', label: 'See-through', suffix: '%', value: Math.round((1 - (m.alpha ?? 1)) * 100), min: 0, max: 95, set: v => set('Change transparency', { alpha: v > 0 ? 1 - v / 100 : undefined }) }].map(r => row(app, r))),
      h('p.quiet', used.length ? 'Used in ' + used.slice(0, 6).join(', ') + (used.length > 6 ? ` and ${used.length - 6} more` : '') : 'Not used yet'), h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, button('Copy', () => { id = app.edit('Duplicate material', () => { const c = { ...m, name: m.name + ' copy' }; delete c.id; return doc.add(c); }); draw(); }, { ico: 'duplicate' }), !used.length && all.length > 1 && button('Delete', () => { app.edit('Delete material', () => doc.remove(m.id)); }, { ico: 'trash', cls: 'danger' })))));
  }, null, { wide: 660 });
}

// ---- Levels ----

export function levels(app) {
  const { doc } = app;
  live(app, 'Levels', () => {
    const l = doc.levels().reverse(), uses = id => [...doc.els.values()].filter(e => (e.level === id || e.top === id) && e.cat !== 'view').length;
    return [h('div', h('div.lev.top', h('span', 'Name'), h('span', 'Height above datum')), l.map(v => {
      const plan = doc.first('view', w => w.kind === 'plan' && w.level === v.id);
      return h('div.lev', control(app, { kind: 'text', label: 'Name', value: v.name, set: s => { if (!s.trim()) return false; app.edit('Rename level', () => { doc.set(v.id, { name: s.trim() }); if (plan?.name === v.name) doc.set(plan.id, { name: s.trim() }); }); } }), control(app, { kind: 'length', label: 'Height', value: v.z, set: z => app.edit('Move level', () => doc.set(v.id, { z })) }), plan ? button('Plan', () => { app.openView(plan.id); }, { title: 'Open its plan' }) : button('Make plan', () => app.edit('Floor plan', () => doc.add(planView(v.id, v.name, app.active.view.scale || 100))), {}),
        h('button.only', { type: 'button', 'aria-label': 'Delete ' + v.name, disabled: l.length < 2, onclick: async () => { const n = uses(v.id); if (n && !await confirm('Delete ' + v.name + '?', `${plural(n, 'item')} on it will be deleted too. You can undo this.`, 'Delete', { danger: true })) return; app.edit('Delete level', () => E.erase(app, [v.id])); } }, icon('trash', 19)));
    })), h('div', button('Add a level above', () => { const t = doc.levels().pop(), b = doc.levels().slice(-2)[0]; addLevel(app, (t?.z || 0) + (t && b && t !== b ? t.z - b.z : U.imperial(doc.units) ? 3.048 : 3)); }, { ico: 'plus' })), h('p.quiet', 'Walls, stairs and columns that reach up to a level stretch when it moves. Levels can also be dragged in elevations and sections.')];
  });
}

// ---- Visibility ----

export function visibility(app) {
  const v = app.active.view, { doc } = app;
  if (app.active.table) return;
  live(app, 'Visibility in ' + v.name, () => {
    const now = doc.get(v.id) || v, off = new Set(now.hide || []), set = s => app.edit('Change visibility', () => doc.set(v.id, { hide: s.size ? [...s] : undefined }));
    const list = keys => h('div.cats', keys.map(k => control(app, { kind: 'check', label: CATEGORIES[k].name, value: !off.has(k), set: on => { const s = new Set(off); on ? s.delete(k) : s.add(k); set(s); } })));
    const all = Object.keys(CATEGORIES), solid = all.filter(k => !CATEGORIES[k].note), notes = all.filter(k => CATEGORIES[k].note), n = (now.hidden || []).filter(i => doc.has(i)).length;
    const both = keys => h('div', button('All', () => { const s = new Set(off); keys.forEach(k => s.delete(k)); set(s); }, { cls: 'plain' }), button('None', () => set(new Set([...off, ...keys])), { cls: 'plain' }));
    return [h('div', h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, h('h3', 'Building'), both(solid)), list(solid)), h('div', h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } }, h('h3', 'Notes and marks'), both(notes)), list(notes)), n > 0 && h('div', h('p.quiet', `${plural(n, 'item')} hidden one by one in this view.`), button('Show them', () => app.edit('Show hidden', () => doc.set(v.id, { hidden: undefined })), { ico: 'eye' }))];
  });
}

// ---- Project ----

export function projectInfo(app) {
  const { doc } = app;
  live(app, 'Project', () => {
    const p = doc.project, set = (label, patch) => app.edit(label, () => doc.set(p.id, patch)), T = (label, k, more) => ({ kind: 'text', label, value: p[k] || '', set: s => set('Change project info', { [k]: s.trim() || undefined }), ...more });
    const n = c => doc.count(c), facts = [['Walls', n('wall')], ['Doors', n('door')], ['Windows', n('window')], ['Rooms', n('room')], ['Floors', n('floor')], ['Furniture and fittings', n('component')]].filter(f => f[1]), inside = doc.of('room').reduce((s, r) => s + (app.model.regions.get(r.id)?.area || 0), 0);
    return [h('div', { style: { display: 'grid', gap: '6px' } }, [T('Name', 'name', { set: s => { if (!s.trim()) return false; set('Rename project', { name: s.trim() }); } }), T('Number', 'number'), T('Client', 'client'), T('Address', 'address'), { kind: 'select', label: 'Units', value: doc.units, options: Object.entries(U.LENGTHS), set: v => set('Change units', { units: v }) }, { kind: 'number', label: 'True north', suffix: '° from up', value: +(p.north || 0).toFixed(1), min: -360, max: 360, set: v => set('Turn north', { north: v }) }, { kind: 'number', label: 'Latitude', suffix: '° north', value: +(p.lat ?? 45).toFixed(2), min: -90, max: 90, set: v => set('Change latitude', { lat: v }) }].map(r => row(app, r))), h('p.quiet', 'True north and latitude set where the sun is. Units change how sizes are shown and typed, never the sizes themselves.'), facts.length > 0 && h('div.stat', facts.flatMap(([k, v]) => [h('span', k), h('span', v.toLocaleString())]), inside > 0 && [h('span', 'Area of rooms'), h('span', U.area(inside, doc.units))])];
  });
}

// ---- Sun ----

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function sun(app, at) {
  const pane = app.active, id = pane.viewId, { doc } = app;
  if (pane.kind !== '3d') { note('Open a 3D view to set the sun'); return; }
  const s = { month: 6, hour: 15, ...doc.get(id).sun }, clock = v => `${Math.floor(v)}:${String(Math.round(v % 1 * 60)).padStart(2, '0')}`, m = h('b', MONTHS[s.month - 1]), t = h('b', clock(s.hour));
  const show = () => { m.textContent = MONTHS[s.month - 1]; t.textContent = clock(s.hour); pane.override = { sun: { ...s } }; app.invalidate(); }, keep = () => { pane.override = null; app.edit('Move the sun', () => doc.set(id, { sun: { ...s } })); };
  const slide = (label, k, min, max, step) => h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(s[k]), 'aria-label': label, oninput: e => { s[k] = +e.target.value; show(); }, onchange: keep });
  const shut = popover(at, h('div', { style: { display: 'grid', gap: '4px' } }, h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span.quiet', 'Month'), m), slide('Month', 'month', 1, 12, 1), h('div', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span.quiet', 'Time, by the sun'), t), slide('Time', 'hour', 5, 20, 0.25), h('div', { style: { display: 'flex', gap: '6px', marginTop: '6px' } }, button('Even light', () => { pane.override = null; app.edit('Even light', () => doc.set(id, { sun: undefined })); shut(); }, {}), button('Project north…', () => { shut(); app.run('project'); }, {}))), { wide: 280 });
}

// ---- Copying to other levels ----

export function copyToLevels(app) {
  const ids = [...app.sel], { doc } = app, from = app.picked.find(e => e.level)?.level, on = new Set();
  dialog('Copy to levels', h('div.stack', h('p.quiet', app.nameOf(ids) + ', in the same place on each level you tick.'), h('div', doc.levels().reverse().filter(l => l.id !== from).map(l => control(app, { kind: 'check', label: `${l.name}  (${U.length(l.z, doc.units)})`, value: false, set: v => { v ? on.add(l.id) : on.delete(l.id); } })))), [{ label: 'Cancel' }, { label: 'Copy', primary: true, run: () => {
    if (!on.size) return false;
    const was = app.clip;
    clip(app, ids);
    if (app.clip) { app.edit('Copy to levels', () => { for (const l of on) pasteAt(app, [0, 0], l); }); note(`Copied to ${plural(on.size, 'level')}`); }
    app.clip = was;
  } }], { cls: 'small' });
}

// ---- Pictures ----

const SIZES = [['1600x1000', '1600 × 1000'], ['2400x1500', '2400 × 1500'], ['3840x2160', '3840 × 2160 (4K)'], ['screen', 'Same shape as the screen']];
export function picture(app, give) {
  const pane = app.active, v = pane.view, o = { size: '2400x1500', notes: true, frame: 'view' };
  if (pane.table) return;
  const pic = h('canvas'), box = h('div', { style: { background: 'var(--hover)', borderRadius: '8px', overflow: 'hidden', display: 'grid', placeItems: 'center' } }, pic);
  const dims = () => { if (o.size !== 'screen') return o.size.split('x').map(Number); const k = 2400 / Math.max(pane.rect.w, pane.rect.h); return [Math.round(pane.rect.w * k), Math.round(pane.rect.h * k)]; };
  const make = (W, H, w) => { const k = W / w, cam = o.frame === 'view' ? pane.cam.save() : undefined; if (cam && pane.flat) cam.ppm *= Math.min(w / pane.rect.w, H / k / pane.rect.h); return app.shoot(pane.viewId, w, H / k, { notes: o.notes, dpr: k, cam }); };
  const show = () => { const [W, H] = dims(), c = make(500 * 2, 500 * 2 * H / W, 1000); if (!c) return; pic.width = c.width; pic.height = c.height; pic.getContext('2d').drawImage(c, 0, 0); Object.assign(pic.style, { width: '100%', maxHeight: '320px', objectFit: 'contain', display: 'block' }); };
  dialog('Save a picture', h('div.stack', box, h('div', { style: { display: 'grid', gap: '6px' } }, [{ kind: 'select', label: 'Size', value: o.size, options: SIZES, set: s => { o.size = s; show(); } }, { kind: 'select', label: 'Show', value: 'view', options: [['view', 'What is on screen'], ['all', 'Everything in the view']], set: s => { o.frame = s; show(); } }, pane.flat && { kind: 'check', label: 'Notes, dimensions and tags', value: true, set: x => { o.notes = x; show(); } }].filter(Boolean).map(r => row(app, r)))), [{ label: 'Cancel' }, { label: 'Save picture', icon: 'picture', primary: true, run: () => {
    const [W, H] = dims(), c = make(W, H, Math.min(1600, W));
    c.toBlob(b => b ? give(b, `${clean(app.doc.project.name)} - ${clean(v.name)}.png`) : note('That is too big for this device. Try a smaller size', null, { bad: true }), 'image/png');
  } }]);
  show();
}

// ---- Settings and help ----

export function settings(app, theme) {
  live(app, 'Settings', draw => [
    h('div', h('h3', 'Look'), control(app, { kind: 'seg', label: 'Theme', value: app.prefs.theme, options: [['auto', 'Match device', 'auto'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']], set: v => { theme(v); draw(); } })),
    h('div', h('h3', 'Drawing'), control(app, { kind: 'check', label: 'Draw with one finger', value: app.prefs.fingers, set: v => app.setPref('fingers', v) }), h('p.quiet', 'With this off, one finger always moves the view and only a pencil or mouse draws. It turns off by itself the first time you use a pencil.'), control(app, { kind: 'check', label: 'Snap to points and lines', value: app.prefs.snap, set: v => app.setPref('snap', v) })),
    h('div', h('h3', 'New projects'), row(app, { kind: 'select', label: 'Units', value: app.prefs.units || guessUnits(), options: Object.entries(U.LENGTHS), set: v => app.setPref('units', v) })),
  ]);
}
export const guessUnits = () => /^en-(US|LR)|^my/.test(navigator.language || '') ? 'ft' : 'mm';

export function help() {
  const keys = [...Object.values(COMMANDS)].filter(c => /^[A-Z0-9]{2}$/.test(c.key || '')).sort((a, b) => a.key.localeCompare(b.key)), T = (a, b) => h('tr', h('td', { style: { width: '120px' } }, a), h('td', b));
  dialog('Help', h('div.stack',
    h('div', h('h3', 'On a touch screen'), h('table.keys', T('One finger', 'Uses the current tool. With Select, drag empty space to move around'), T('Two fingers', 'Move and zoom. In 3D, twist to turn'), T('Three fingers', 'Look around in 3D'), T('Camera views', 'One finger looks around, a pinch walks'), T('Hold', 'Menu for whatever is under your finger'), T('Double tap', 'Open a view mark, change a number, or select joined walls'), T('Pencil', 'Draws and selects like a mouse'))),
    h('div', h('h3', 'With a mouse'), h('table.keys', T('Wheel', 'Zoom'), T('Middle drag', 'Move the view'), T('Right drag', 'Turn a 3D view'), T('Right click', 'Menu'), T('Drag right', 'Select what is wholly inside the box'), T('Drag left', 'Select whatever the box touches'), T('Alt', 'Hold to ignore snapping'), T('Tab', 'Step through things on top of each other'))),
    h('div', h('h3', 'Keyboard shortcuts'), h('p.quiet', { style: { marginBottom: '6px' } }, `The two-letter ones work as they do in Revit: type them one after the other. Space flips or turns, Esc goes back a step, and digits start typing a length while you draw. ${keyName('⌘Z')} undoes.`), h('div.keysgrid', [0, 1, 2].map(i => h('table.keys', keys.filter((_, j) => Math.floor(j * 3 / keys.length) === i).map(c => h('tr', h('td', c.key), h('td', c.label))))))),
    h('div.prose', h('h3', 'Working with Revit files'), h('ul', h('li', 'Open an .rvt file and it is read here on your device. It is never uploaded.'), h('li', 'Revit’s format isn’t published, so reading it is a best effort. Files from Revit 2015 to 2025 come through best. After opening one you get a report of what was and wasn’t read.'), h('li', 'Nothing but Revit can write .rvt files. To go back to Revit, export IFC here and open or link that there.'))),
    h('div.prose', h('h3', 'About'), h('p', 'Draftyard keeps projects in this browser. Save a copy as a file to move one elsewhere or keep it safe.'), h('p.quiet', 'Revit files are read by ', h('a', { href: 'https://github.com/DrunkOnJava/rvt-rs', target: '_blank', rel: 'noopener' }, 'rvt-rs'), ' (Apache 2.0, with changes to read more shapes in less memory and time). Faces are filled by earcut (ISC). Type is Barlow (Open Font License). Draftyard is an independent project and is not affiliated with Autodesk. Revit is a trademark of Autodesk.')),
  ), [{ label: 'Close', primary: true }], { wide: 720 });
}
export { UNCUT, askText };
