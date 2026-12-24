// The properties palette: what is selected, or else the view on screen.
import { CATEGORIES, categoryOf, familyOf, typeTitle } from '../catalog.js';
import * as E from '../edit.js';
import { dist, mad, sub, unit } from '../geom.js';
import { HOSTED } from '../model.js';
import { DETAILS, STYLES } from '../pane.js';
import * as U from '../units.js';
import { button, fill, h, icon, row } from './dom.js';
import { soon } from './frame.js';
import { popover } from './pop.js';
import { thumb } from './thumbs.js';

const LAYERED = new Set(['wall', 'floor', 'roof', 'ceiling']);
const open = new Map(); // which sections are folded, by name

export function propsPanel(app) {
  const box = document.getElementById('props');
  const body = h('div.body'), title = h('span', 'Properties');
  fill(box, h('div.title', title, h('button.only', { type: 'button', title: 'Close', 'aria-label': 'Close properties', onclick: () => app.ui.side('props', false) }, icon('close', 18))), body);
  let was = '';
  const busy = () => body.contains(document.activeElement) && document.activeElement.matches('input[type=text], textarea, select');
  const draw = soon(() => {
    if (!app.doc || box.hidden) return;
    const now = [...app.sel].join() + '|' + app.active.viewId, same = now === was;
    if (same && busy()) { document.activeElement.addEventListener('blur', () => setTimeout(draw), { once: true }); return; }
    const top = same ? body.scrollTop : 0;
    was = now;
    fill(body, contents(app));
    body.scrollTop = top;
  });
  for (const n of ['open', 'sel', 'view', 'doc', 'sides', 'prefs']) app.on(n, draw);
  return draw;
}

function contents(app) {
  const els = app.picked;
  if (!els.length) { const v = app.active.view; return [head(app, [v], v.name, { plan: 'Floor plan', ceiling: 'Ceiling plan', '3d': '3D view', elevation: 'Elevation', section: 'Section', schedule: 'Schedule' }[v.kind]), viewSections(app, v)]; }
  const cats = new Set(els.map(e => e.cat === 'view' ? 'view' : categoryOf(e, app.doc)));
  if (cats.size > 1) { const n = {}; for (const e of els) { const c = e.cat === 'view' ? 'Views' : CATEGORIES[categoryOf(e, app.doc)]?.name || 'Other'; n[c] = (n[c] || 0) + 1; } return [head(app, els, els.length + ' items', 'Several kinds'), sect(app, 'Selected', Object.entries(n).map(([k, v]) => ({ kind: 'node', label: k, node: button(`${v}. Keep these only`, () => app.select(els.filter(e => (e.cat === 'view' ? 'Views' : CATEGORIES[categoryOf(e, app.doc)]?.name || 'Other') === k).map(e => e.id)), { cls: 'plain' }) })))]; }
  if (cats.has('view')) return els.length === 1 ? [head(app, els, els[0].name, 'View mark'), viewSections(app, els[0])] : [head(app, els, els.length + ' views', '')];
  const C = CATEGORIES[[...cats][0]], typed = els.every(e => e.type && app.doc.has(e.type));
  return [head(app, els, els.length > 1 ? `${els.length} ${C.name.toLowerCase()}` : els[0].cat === 'component' ? familyOf(app.doc.typeOf(els[0])) || app.doc.typeOf(els[0]).name || C.one : C.one, typed ? '' : els[0].fam || '', typed), elementSections(app, els), fromFile(app, els)];
}

/** Where the look of something came from, when the Revit file gave no more than its size. */
const ROUGH = { box: 'The right size, but its shape couldn’t be read', veil: 'Its size only: its shape couldn’t be read', own: 'Place and size from the Revit file', spot: 'Place from the Revit file' };

function head(app, els, name, sub, typed) {
  const { doc } = app, one = els[0], out = h('div.head');
  if (!typed) { out.append(h('div.what', h('div', h('b', name), sub && h('small', sub)))); return out; }
  const type = els.every(e => e.type === one.type) ? one.type : null;
  out.append(h('div.what', h('div', h('b', name), one.src && h('small', ROUGH[one.rough] || (app.model.geo.get(one.id)?.came ? 'As drawn in the Revit file' : one.mesh === undefined && one.cat === 'wall' && one.attach ? 'From the Revit file, up to its roof' : 'From the Revit file')))));
  out.append(app.ui.typeButton({ of: doc.get(one.type).of, value: type, big: true, filter: t => sameGroup(doc.get(one.type), t), set: id => app.edit('Change type', () => { for (const e of els) doc.set(e.id, E.shaped({ type: id, ...(e.cat === 'door' || e.cat === 'window' ? { w: undefined, h: undefined } : {}), thick: undefined })); }) }));
  out.append(h('div.acts', button('Edit type', () => app.ui.editType(type || one.type), { ico: 'edit' }), button('All like this', () => app.run('all'))));
  return out;
}
const sameGroup = (a, t) => a.of !== 'component' || !a.group || t.group === a.group;

export function sect(app, name, rows) {
  rows = rows.filter(Boolean);
  if (!rows.length) return null;
  const d = h('details.sect', { open: open.get(name) !== false }, h('summary', name), h('div.rows', rows.map(r => row(app, r))));
  d.ontoggle = () => open.set(name, d.open);
  return d;
}

/** Rows for one or many elements of a kind. */
function elementSections(app, els) {
  const { doc, model } = app, one = els[0], cat = one.cat, single = els.length === 1, u = doc.units;
  const same = f => { const v = f(one); return els.every(e => { const q = f(e); return q === v || (typeof q === 'number' && typeof v === 'number' && Math.abs(q - v) < 1e-7); }) ? { value: v } : { value: undefined, varies: true }; };
  const put = (label, patch, plain) => app.edit(label, () => { for (const e of els) { const p = typeof patch === 'function' ? patch(e) : patch; if (p) doc.set(e.id, plain ? p : E.shaped(p)); } });
  const len = (label, k, def = 0, more) => ({ kind: 'length', label, ...same(e => e[k] ?? (typeof def === 'function' ? def(e) : def)), set: v => put('Change ' + label.toLowerCase(), { [k]: v }), ...more });
  const text = (label, k, more) => ({ kind: 'text', label, ...same(e => e[k] ?? ''), set: v => put('Change ' + label.toLowerCase(), { [k]: v || undefined }, true), ...more });
  const info = (label, f) => { const s = same(f); return s.varies || s.value === undefined || s.value === null || s.value === '' ? s.varies ? { kind: 'info', label, value: 'Varies' } : null : { kind: 'info', label, value: s.value }; };
  const sum = (label, k, say) => { let n = 0; for (const e of els) { const v = facts.get(e)[k]; if (v === undefined || !isFinite(v)) return null; n += v; } return { kind: 'info', label: single ? label : 'Total ' + label.toLowerCase(), value: say(n) }; };
  const facts = new Map(els.map(e => [e, els.length < 3000 ? model.facts(e) : {}]));
  const levels = doc.levels().map(l => [l.id, l.name]), level = (label, more) => ({ kind: 'select', label, ...same(e => e.level), options: levels, set: v => put('Change level', { level: +v }), ...more });
  const top = () => {
    const fixed = els.some(e => e.attach && doc.has(e.attach)), z = Math.min(...els.map(e => model.z(e)));
    const ups = doc.levels().filter(l => l.z > z + 0.05).map(l => [l.id, 'Up to ' + l.name]);
    return [
      { kind: 'select', label: 'Top', ...same(e => (e.top && doc.has(e.top) ? e.top : '') || 0), options: [[0, 'Set height'], ...ups], set: v => put('Change top', e => +v ? { top: +v, topOff: 0, h: undefined } : { top: undefined, topOff: undefined, h: model.topOf(e) - model.z(e) }) },
      els.every(e => e.top) ? len('Top offset', 'topOff') : null,
      { kind: 'length', label: 'Height', ...same(e => +(model.topOf(e) - model.z(e)).toFixed(6)), fixed, set: v => v > 0.05 && put('Change height', e => e.top ? { topOff: v - (doc.z(e.top) - model.z(e)) } : { h: v }) },
    ];
  };
  const turn = { kind: 'number', label: 'Rotation', suffix: '°', ...same(e => +(((e.rot || 0) * 180 / Math.PI % 360 + 360) % 360).toFixed(2)), set: v => put('Rotate', { rot: v * Math.PI / 180 }) };
  const flag = (label, k, def, more) => ({ kind: 'check', label, ...same(e => e[k] ?? def), set: v => put(label, { [k]: v }), ...more });
  const act = (label, ico, f) => ({ kind: 'button', label, icon: ico, run: () => app.edit(label, () => els.forEach(f)) });
  const place = [], size = [], about = [];
  const A = v => U.area(v, u), V = v => U.volume(v, u), L = v => U.length(v, u);
  const native = { wall: e => e.a && e.b, floor: e => e.poly, ceiling: e => e.poly, roof: e => e.poly, column: e => e.at, beam: e => e.a, stair: e => e.at && e.g !== null, railing: e => e.pts, component: e => e.at, room: e => e.at }[cat], shape = !native || els.every(native);

  switch (cat) {
    case 'wall':
      if (shape) {
        place.push({ kind: 'select', label: 'Location line', ...same(e => e.loc || 'center'), options: [['center', 'Centre'], ['outer', 'Outside face'], ['inner', 'Inside face']], set: v => put('Change location line', { loc: v }) }, level('Base'), len('Base offset', 'base'), ...top());
        if (els.some(e => e.attach && doc.has(e.attach))) place.push({ kind: 'button', label: 'Detach from roof', icon: 'attach', run: () => app.run('attach') });
        place.push(flag('Bounds rooms', 'bounding', true), act('Turn inside out', 'flip', e => E.flipWall(app, e.id)));
        size.push(single ? { kind: 'length', label: 'Length', value: dist(one.a, one.b), set: v => v > 0.05 && app.edit('Change length', () => E.setEnd(app, one.id, 'b', mad(one.a, unit(sub(one.b, one.a)), v))) } : sum('Length', 'length', L));
      } else size.push(sum('Length', 'length', L));
      size.push(sum('Area', 'area', A), sum('Volume', 'volume', V), single && { kind: 'info', label: 'Thickness', value: L(facts.get(one).width) });
      break;
    case 'door': case 'window': case 'opening': {
      if (els.every(e => e.host && doc.has(e.host))) {
        place.push(info('Level', e => doc.get(doc.get(e.host)?.level)?.name), len('Sill height', 'sill', 0, { min: -5 }));
        if (cat !== 'opening') place.push(act(cat === 'door' ? 'Swing the other way' : 'Turn inside out', 'flip', e => doc.set(e.id, E.shaped({ flipY: !e.flipY }))), act(cat === 'door' ? 'Swap hinge side' : 'Swap hand', 'flip', e => doc.set(e.id, E.shaped({ flipX: !e.flipX }))));
      }
      size.push(len('Width', 'w', e => doc.typeOf(e).w, { min: 0.1 }), len('Height', 'h', e => doc.typeOf(e).h, { min: 0.1 }));
      if (cat === 'door' && single) { const [a, b] = model.sidesOf(one); about.push({ kind: 'info', label: 'From', value: (one.flipY ? b : a)?.name || 'Outside' }, { kind: 'info', label: 'To', value: (one.flipY ? a : b)?.name || 'Outside' }); }
      break;
    }
    case 'floor': case 'ceiling': case 'roof':
      if (shape) {
        place.push(level('Level'), len(cat === 'ceiling' ? 'Height above' : 'Offset', 'off'));
        if (cat === 'roof') place.push({ kind: 'select', label: 'Shape', ...same(e => e.form || (e.slope ? (e.gables?.length ? 'gable' : 'hip') : 'flat')), options: [['gable', 'Gable'], ['hip', 'Hip'], ['shed', 'Shed'], ['flat', 'Flat']], set: v => app.ui.roofForm(els, v) }, els.every(e => (e.form || 'hip') !== 'flat') && { kind: 'number', label: 'Slope', suffix: '°', ...same(e => +(Math.atan(e.slope || 0) * 180 / Math.PI).toFixed(1)), min: 0, max: 80, set: v => put('Change slope', { slope: Math.tan(v * Math.PI / 180) }) }, len('Overhang', 'overhang', 0, { min: 0 }));
      }
      size.push(sum('Area', 'area', A), sum('Perimeter', 'perimeter', L), sum('Volume', 'volume', V), single && facts.get(one).width && { kind: 'info', label: 'Thickness', value: L(facts.get(one).width) });
      break;
    case 'column': if (shape) place.push(level('Base'), len('Base offset', 'base'), ...top(), turn); size.push(sum('Volume', 'volume', V)); break;
    case 'beam': if (shape) place.push(level('Level'), len('Offset', 'off'), len('Start offset', 'za'), len('End offset', 'zb')); size.push(sum('Length', 'length', L), sum('Volume', 'volume', V)); break;
    case 'stair':
      if (els.every(e => !e.mesh && e.at)) {
        const s = facts.get(one);
        place.push(level('Base'), len('Base offset', 'base'), { kind: 'select', label: 'Top', ...same(e => e.top || 0), options: doc.levels().filter(l => l.z > doc.z(one.level) + 0.3).map(l => [l.id, l.name]), set: v => put('Change top', { top: +v }) }, { kind: 'select', label: 'Shape', ...same(e => e.shape || 'straight'), options: [['straight', 'Straight'], ['L', 'Quarter turn'], ['U', 'Half turn']], set: v => put('Change stair shape', { shape: v }) }, els.every(e => e.shape && e.shape !== 'straight') && act('Turn the other way', 'flip', e => doc.set(e.id, { flip: !e.flip })), turn);
        size.push(len('Width', 'w', e => doc.typeOf(e).w, { min: 0.4 }), { kind: 'number', label: 'Risers', ...same(e => facts.get(e).risers), min: 2, max: 80, set: v => put('Change risers', { risers: Math.round(v) }) }, len('Tread depth', 'going', e => doc.typeOf(e).going, { min: 0.15 }), info('Riser height', () => L(s.riser)));
        about.push({ kind: 'select', label: 'Handrail', ...same(e => e.rails || 'both'), options: [['both', 'Both sides'], ['left', 'Left'], ['right', 'Right'], ['none', 'None']], set: v => put('Change handrail', { rails: v }) }, { kind: 'select', label: 'Rail type', ...same(e => e.rail || 0), options: [[0, 'None'], ...doc.types('railing').map(t => [t.id, t.name])], set: v => put('Change rail type', { rail: +v || undefined }) }, flag('Opens the floor above', 'cut', true));
      }
      break;
    case 'railing': if (shape) place.push(level('Level'), len('Offset', 'off')); size.push(sum('Length', 'length', L)); break;
    case 'component': if (shape) { place.push(level('Level'), len('Offset', 'off'), turn, act('Mirror it', 'mirror', e => doc.set(e.id, E.shaped({ flipX: !e.flipX })))); } break;
    case 'room': {
      about.push(text('Name', 'name'), single && text('Number', 'number'));
      place.push(info('Level', e => doc.get(e.level)?.name), { kind: 'length', label: 'Ceiling', ...same(e => +(model.regions.get(e.id) ? model.roomHeight(e, model.regions.get(e.id)) : e.h || 0).toFixed(6)), empty: 'By level', set: v => put('Change room height', { h: v > 0 ? v : undefined }) });
      const lost = els.filter(e => !model.regions.get(e.id)).length;
      if (els.some(e => e.fixed)) about.push({ kind: 'button', label: 'Follow the walls', icon: 'wall', run: () => put('Follow the walls', { fixed: undefined, poly: undefined, holes: undefined }, true) });
      if (lost) size.push({ kind: 'info', label: 'Area', value: single ? 'Not enclosed. Close the gap in its walls or draw a room divider' : lost + ' not enclosed' }); else size.push(sum('Area', 'area', A), sum('Perimeter', 'perimeter', L), sum('Volume', 'volume', V));
      break;
    }
    case 'grid': about.push(single && text('Name', 'name')); if (one.a) size.push({ kind: 'info', label: 'Length', value: L(dist(one.a, one.b)) }); about.push({ kind: 'select', label: 'Bubbles', ...same(e => e.ends ?? 2), options: [[2, 'At the far end'], [1, 'At the near end'], [3, 'Both ends'], [0, 'None']], set: v => put('Change bubbles', { ends: +v }, true) }); break;
    case 'level': about.push(single && text('Name', 'name'), { kind: 'length', label: 'Elevation', ...same(e => e.z), set: v => put('Move level', { z: v }, true) }); break;
    case 'text': about.push(single && { kind: 'area', label: 'Text', value: one.text, rows: 3, set: v => v.trim() && put('Change text', { text: v }, true) }, { kind: 'select', label: 'Size', ...same(e => e.size || 3), options: [2, 2.5, 3, 3.5, 5, 7, 10].map(s => [s, U.imperial(u) ? `${+(s / 25.4).toFixed(2)}"` : s + ' mm']), set: v => put('Change text size', { size: +v }, true) }); break;
    case 'line': about.push({ kind: 'check', label: 'Heavy', ...same(e => !!e.heavy), set: v => put('Change line', { heavy: v || undefined }, true) }, { kind: 'check', label: 'Dashed', ...same(e => !!e.dash), set: v => put('Change line', { dash: v || undefined }, true) }); size.push({ kind: 'info', label: 'Length', value: L(els.reduce((s, e) => s + dist(e.a, e.b), 0)) }); break;
  }
  if (['door', 'window', 'column', 'wall', 'component', 'beam'].includes(cat)) about.push(text('Mark', 'mark'));
  if (!['dim', 'line', 'text', 'separator'].includes(cat)) about.push({ kind: 'area', label: 'Comments', ...same(e => e.note || ''), set: v => put('Change comments', { note: v.trim() || undefined }, true) });
  if (HOSTED.has(cat) || cat === 'room') return [sect(app, 'Identity', about), sect(app, 'Placement', place), sect(app, 'Size', size)];
  return [sect(app, 'Placement', place), sect(app, 'Size', size), sect(app, 'Identity', about)];
}

/** Everything the Revit file said about one element, just as it said it. */
function fromFile(app, els) {
  if (els.length !== 1) return null;
  const e = els[0], sets = e.src && app.doc.blobs.get(e.src[0])?.props?.[e.src[1]];
  if (!e.src) return null;
  return [sect(app, 'In the Revit file', [{ kind: 'info', label: 'Element ID', value: String(e.src[1]) }, e.fam && { kind: 'info', label: 'Family', value: e.fam }]), (sets || []).map(([name, list]) => sect(app, name, list.map(([k, v]) => ({ kind: 'info', label: k, value: sayValue(v, app.doc.units) }))))];
}
const FT = 0.3048;
/** [kind, value] from the file, in words. */
export function sayValue([k, v], u) {
  switch (k) {
    case 'b': return v ? 'Yes' : 'No';
    case 'L': return U.length(v * FT, u);
    case 'A': return U.area(v * FT * FT, u);
    case 'V': return U.volume(v * FT ** 3, u);
    case 'a': return U.degrees(v);
    case 'n': return Number.isInteger(v) ? String(v) : String(+v.toFixed(4));
    case 't': return String(v);
    default: return `${typeof v === 'number' ? +v.toFixed(3) : v} ${k}`;
  }
}

function viewSections(app, v) {
  const { doc } = app, set = (label, patch) => app.edit(label, () => doc.set(v.id, patch)), plan = v.kind === 'plan' || v.kind === 'ceiling', flat = v.kind !== '3d' && v.kind !== 'schedule';
  const len = (label, k, def, more) => ({ kind: 'length', label, value: v[k] ?? def, set: x => set('Change ' + label.toLowerCase(), { [k]: x }), ...more });
  const head = [{ kind: 'text', label: 'Name', value: v.name, set: s => { if (!s.trim()) return false; set('Rename view', { name: s.trim() }); } }];
  if (v.kind === 'schedule') return [sect(app, 'View', head)];
  const look = [
    flat && { kind: 'select', label: 'Scale', value: v.scale, options: withOwn(U.SCALES[U.imperial(doc.units) ? 'imperial' : 'metric'], v.scale), set: s => set('Change scale', { scale: +s }) },
    { kind: 'select', label: 'Detail', value: v.detail || 'medium', options: Object.entries(DETAILS), set: s => set('Change detail', { detail: s }) },
    { kind: 'select', label: 'Style', value: v.style || 'shaded', options: Object.entries(STYLES), set: s => set('Change style', { style: s }) },
    plan && { kind: 'check', label: 'Colour rooms', value: !!v.fill, set: x => set('Colour rooms', { fill: x || undefined }) },
    plan && { kind: 'check', label: 'Door and window tags', value: v.tags !== false, set: x => set('Door and window tags', { tags: x ? undefined : false }) },
    v.kind === '3d' && { kind: 'check', label: 'Shadows', value: v.shadows !== false, set: x => set('Shadows', { shadows: x }) },
    { kind: 'button', label: 'Visibility…', icon: 'eye', run: () => app.run('visibility') },
  ];
  const reach = plan ? [{ kind: 'info', label: 'Level', value: doc.get(v.level)?.name }, len('Cut height', 'cut', v.kind === 'plan' ? 1.2 : 2.1, { min: 0.05 }), v.kind === 'plan' && len('View depth', 'depth', 0.35, { min: 0 })]
    : v.kind === 'section' ? [len('Looks as far as', 'far', null, { empty: 'Everything', set: x => set('Change section depth', { far: x > 0 ? x : undefined }) }), { kind: 'text', label: 'Mark', value: v.mark, set: s => set('Change mark', { mark: s }) }, { kind: 'button', label: 'Look the other way', icon: 'flip', run: () => set('Flip section', { side: v.side === -1 ? 1 : -1 }) }]
      : v.eye ? cameraRows() : v.kind === '3d' ? [{ kind: 'check', label: 'Parallel, no perspective', value: !!app.panes.find(p => p.viewId === v.id)?.cam.ortho, set: x => { const p = app.panes.find(p => p.viewId === v.id); if (p) { p.cam.ortho = x; app.invalidate(); } } }, app.active.viewId === v.id && { kind: 'button', label: 'Make a camera view of this', icon: 'camera', run: () => app.ui.keepCamera() }, { kind: 'check', label: 'Section box', value: !!v.box, set: () => app.run('sectionBox') }, { kind: 'button', label: 'Sun…', icon: 'sun', run: () => app.ui.sun(document.querySelector('#props .title')) }] : [];
  function cameraRows() {
    const high = (label, k) => ({ kind: 'length', label, value: v[k][2], set: z => set('Move camera', { [k]: [v[k][0], v[k][1], z] }) });
    return [{ kind: 'info', label: 'Level', value: doc.get(v.level)?.name }, high('Eye height', 'eye'), high('Look at height', 'look'), { kind: 'number', label: 'Angle of view', value: v.angle || 65, min: 10, max: 110, suffix: '°', set: x => set('Change angle of view', { angle: x }) },
      { kind: 'check', label: 'Section box', value: !!v.box, set: () => { app.openView(v.id); app.run('sectionBox'); } }, { kind: 'button', label: 'Sun…', icon: 'sun', run: () => { app.openView(v.id); app.ui.sun(document.querySelector('#props .title')); } }];
  }
  const hidden = (v.hidden || []).filter(id => doc.has(id)).length, off = (v.hide || []).length;
  return [sect(app, 'View', head), sect(app, 'Appearance', look), sect(app, 'Extents', reach), (hidden || off) > 0 && sect(app, 'Hidden here', [{ kind: 'info', label: 'Hidden', value: [hidden && `${hidden} ${hidden === 1 ? 'item' : 'items'}`, off && `${off} ${off === 1 ? 'category' : 'categories'}`].filter(Boolean).join(', ') }, { kind: 'button', label: 'Show everything', icon: 'eye', run: () => set('Show everything', { hidden: undefined, hide: undefined }) }])];
}
const withOwn = (list, s) => list.some(([k]) => k === s) ? list : [[s, U.scaleName(s)], ...list];

// ---- Choosing a type ----

/** The button that shows a type and opens the picker. */
export function typeButton(app, d) {
  const t = app.doc.get(d.value), b = h('button.type', { type: 'button', title: 'Change type', 'aria-label': 'Type: ' + (typeTitle(t) || 'varies') }, thumb(app, t, d.big ? 42 : 32, d.big ? 42 : 32), h('span', familyOf(t) && h('small', familyOf(t)), t?.name || 'Varies'));
  b.onclick = () => pickType(app, b, d);
  return b;
}
export function pickType(app, at, { of, filter = () => true, value, set }) {
  const { doc } = app, all = doc.types(of).filter(filter), lines = LAYERED.has(of) && !all.every(t => t.kind === 'curtain'), find = h('input', { type: 'search', placeholder: 'Search types', 'aria-label': 'Search types' }), list = h('div.pick');
  let shut = null;
  const card = t => h('button', { type: 'button', class: t.id === value ? 'on' : '', onclick: () => { shut(); set(t.id); } }, thumb(app, t, lines ? 44 : 76, lines ? 44 : 60), lines ? h('span', t.name, h('small', t.kind === 'curtain' ? 'Glazed' : U.length(app.model.thickness(t), doc.units, { unit: true }))) : h('span', familyOf(t) || t.name, familyOf(t) && h('small', t.name)));
  const own = all.some(t => t.obj) || (all.some(t => t.file) && !all.every(t => t.file)), kind = t => (own ? t.obj ? 'From OBJ files' : t.file ? 'From Revit' : 'Draftyard’s own' : '') + (of === 'component' ? (own ? ' · ' : '') + (CATEGORIES[t.group]?.name || 'Other') : '');
  if (own) all.sort((a, b) => !!b.file - !!a.file || !!a.obj - !!b.obj);
  const draw = () => {
    const q = find.value.trim().toLowerCase(), hits = all.filter(t => !q || (t.name + ' ' + (t.fam || '') + ' ' + (CATEGORIES[t.group]?.name || '')).toLowerCase().includes(q)), groups = new Map();
    for (const t of hits) { const g = kind(t); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }
    fill(list, hits.length ? [...groups].map(([g, l]) => [g && h('h3', g), h('div.cards', { class: lines ? 'lines' : '' }, l.map(card))]) : h('p.quiet', 'Nothing by that name'));
  };
  find.oninput = draw; find.onkeydown = e => { if (e.key === 'Enter') list.querySelector('button')?.click(); if (e.key !== 'Escape') e.stopPropagation(); };
  draw();
  shut = popover(at, h('div.pick', all.length > 9 && find, list, h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, value && button('Edit this type', () => { shut(); app.ui.editType(value); }, { ico: 'edit' }), ['door', 'window', 'component', 'column'].includes(of) && button('Load a family', () => { shut(); app.run('family'); }, { ico: 'rvt' }), of === 'component' && button('Import an OBJ', () => { shut(); app.run('obj'); }, { ico: 'sectionbox' }))), { wide: lines ? 340 : all.length > 6 ? 460 : 360 });
  list.querySelector('.on')?.scrollIntoView({ block: 'center' });
  if (all.length > 9 && matchMedia('(hover: hover)').matches) find.focus();
}
