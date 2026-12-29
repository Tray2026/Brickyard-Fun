// Everything the app can be told to do, by name: what it is called, its icon,
// its keys and when it applies. Ribbon, menus and keyboard all read from here.
import { CATEGORIES, categoryOf } from './catalog.js';
import * as E from './edit.js';
import { HOSTED } from './model.js';
import { CameraTool, ColumnTool, ComponentTool, DimTool, HostedTool, LevelTool, LineTool, MeasureTool, RailingTool, RoomTool, SectionTool, SlabTool, StairTool, TextTool, WallTool } from './tools/draw.js';
import { AlignTool, ArrayTool, AttachTool, CopyTool, ExtendTool, MatchTool, MirrorTool, MoveTool, OffsetTool, PasteTool, RotateTool, SplitTool, TrimTool, clip, pasteAt } from './tools/modify.js';
import { chainOf } from './tools/select.js';

const has = a => a.sel.size > 0, any = (...c) => a => a.picked.some(e => c.includes(e.cat));
const tool = (label, ico, key, make, more) => ({ label, icon: ico, key, tool: make, ...more });

export const COMMANDS = {
  select: { label: 'Select', icon: 'select', key: 'MD', run: a => a.setTool(null), tip: 'Pick things up. Esc also gets you here' },
  // Architecture and structure
  wall: tool('Wall', 'wall', 'WA', a => new WallTool(a)),
  curtain: tool('Curtain wall', 'curtain', 'CW', a => new WallTool(a, { name: 'curtain', label: 'Curtain wall', filter: t => t.kind === 'curtain' })),
  foundation: tool('Foundation wall', 'foundation', 'FW', a => new WallTool(a, { name: 'foundation', label: 'Foundation wall', below: true, filter: t => t.kind !== 'curtain' && /foundation|concrete/i.test(t.name) })),
  door: tool('Door', 'door', 'DR', a => new HostedTool(a, { name: 'door', label: 'Door' })),
  window: tool('Window', 'window', 'WN', a => new HostedTool(a, { name: 'window', label: 'Window' })),
  opening: tool('Opening', 'opening', 'OP', a => new HostedTool(a, { name: 'opening', label: 'Opening' })),
  component: tool('Component', 'component', 'CM', a => new ComponentTool(a), { tip: 'Furniture, kitchens, bathrooms, lights, trees, cars' }),
  family: { label: 'Load family', icon: 'rvt', key: 'LF', tip: 'Bring in Revit families (.rfa): doors, windows, furniture and more', run: a => a.ui.loadFamilies() },
  obj: { label: 'Import OBJ', icon: 'sectionbox', key: 'OB', tip: 'Bring in 3D models (.obj) to place like furniture', run: a => a.ui.importObjects() },
  column: tool('Column', 'column', 'CL', a => new ColumnTool(a)),
  beam: tool('Beam', 'beam', 'BM', a => new LineTool(a, { name: 'beam', label: 'Beam', where: ['plan', 'ceiling', '3d'] })),
  floor: tool('Floor', 'floor', 'SB', a => new SlabTool(a, { name: 'floor' })),
  ceiling: tool('Ceiling', 'ceiling', 'CG', a => new SlabTool(a, { name: 'ceiling' })),
  roof: tool('Roof', 'roof', 'RF', a => new SlabTool(a, { name: 'roof' })),
  stair: tool('Stair', 'stair', 'ST', a => new StairTool(a)),
  railing: tool('Railing', 'railing', 'RL', a => new RailingTool(a)),
  room: tool('Room', 'room', 'RM', a => new RoomTool(a)),
  separator: tool('Room divider', 'separator', 'RS', a => new LineTool(a, { name: 'separator', label: 'Room divider', where: ['plan', 'ceiling'] }), { tip: 'A line that splits rooms where there is no wall' }),
  level: tool('Level', 'level', 'LL', a => new LevelTool(a), { tip: 'Drawn in an elevation or section' }),
  grid: tool('Grid', 'grid', 'GR', a => new LineTool(a, { name: 'grid', label: 'Grid', where: ['plan', 'ceiling'] })),
  // Annotate
  dim: tool('Dimension', 'dim', 'DI', a => new DimTool(a)),
  text: tool('Text', 'text', 'TX', a => new TextTool(a)),
  line: tool('Line', 'line', 'DL', a => new LineTool(a)),
  measure: tool('Measure', 'measure', 'ME', a => new MeasureTool(a)),
  section: tool('Section', 'section', 'SE', a => new SectionTool(a)),
  camera: tool('Camera', 'camera', 'CA', a => new CameraTool(a), { tip: 'A 3D view from where you stand: tap there, then what to look at' }),
  // Modify
  move: tool('Move', 'move', 'MV', a => new MoveTool(a)),
  copy: tool('Copy', 'copy', 'CO', a => new CopyTool(a)),
  rotate: tool('Rotate', 'rotate', 'RO', a => new RotateTool(a)),
  mirror: tool('Mirror', 'mirror', 'MM', a => new MirrorTool(a)),
  align: tool('Align', 'align', 'AL', a => new AlignTool(a)),
  offset: tool('Offset', 'offset', 'OF', a => new OffsetTool(a)),
  trim: tool('Trim corner', 'trim', 'TR', a => new TrimTool(a)),
  extend: tool('Trim / extend', 'extend', 'TE', a => new ExtendTool(a)),
  split: tool('Split', 'split', 'SL', a => new SplitTool(a)),
  array: tool('Array', 'array', 'AR', a => new ArrayTool(a)),
  match: tool('Match type', 'match', 'MA', a => new MatchTool(a)),
  attach: { label: 'Attach to roof', icon: 'attach', key: 'AT', when: any('wall'), run: a => {
    const walls = a.picked.filter(e => e.cat === 'wall'), roofs = a.doc.of('roof').filter(r => r.poly || r.mesh);
    if (walls.every(w => w.attach)) a.edit('Detach walls', () => { for (const w of walls) a.doc.set(w.id, E.shaped({ attach: undefined })); });
    else if (!roofs.length) a.emit('note', 'Add a roof first, then attach walls to it');
    else if (roofs.length === 1) a.edit('Attach walls', () => { for (const w of walls) a.doc.set(w.id, E.shaped({ attach: roofs[0].id })); });
    else a.setTool(new AttachTool(a));
  } },
  delete: { label: 'Delete', icon: 'trash', key: 'DE', when: has, run: a => {
    const ids = [...a.sel], pinned = a.picked.filter(e => e.pin).length, views = a.picked.filter(e => e.cat === 'view').length;
    if (views >= a.doc.of('view').length) return;
    const name = a.nameOf(ids).toLowerCase(), n = a.edit('Delete ' + name, () => E.erase(a, ids));
    a.emit('note', pinned ? (n ? `Deleted ${n}. ${pinned} pinned and left alone` : 'That is pinned. Unpin it first') : n > ids.length ? `Deleted ${name} and ${n - ids.length} attached to ${ids.length > 1 ? 'them' : 'it'}` : `Deleted ${name}`, n ? { label: 'Undo', run: () => a.undo() } : null);
  } },
  pin: { label: 'Pin', icon: 'pin', key: 'PN', when: has, on: a => has(a) && a.picked.every(e => e.pin), run: a => { const on = !a.picked.every(e => e.pin); a.edit(on ? 'Pin' : 'Unpin', () => { for (const e of a.picked) a.doc.set(e.id, { pin: on || undefined }); }); } },
  flipWall: { label: 'Flip', icon: 'flip', when: any('wall', 'door', 'window', 'component', 'stair'), run: a => a.pointer.key(' ') },
  chain: { label: 'Joined walls', icon: 'outline', when: any('wall'), run: a => a.select(a.picked.filter(e => e.cat === 'wall').flatMap(e => chainOf(a, e.id))) },
  all: { label: 'All of this type', icon: 'multi', key: 'SA', when: a => a.picked.some(e => e.type), run: a => { const t = new Set(a.picked.map(e => e.type).filter(Boolean)); a.select([...a.doc.els.values()].filter(e => t.has(e.type)).map(e => e.id)); a.emit('note', `${a.sel.size} selected in the whole project`); } },
  selectAll: { label: 'Select everything', key: '⌘A', run: a => a.select([...a.model.geo.keys()].filter(id => { const e = a.doc.get(id); return e && !a.active.table && a.active.shows(e) && !a.model.geo.get(id).room; })) },
  // Clipboard
  clip: { label: 'Copy', icon: 'copy', key: '⌘C', when: has, run: a => { const n = clip(a, [...a.sel]); a.emit('note', n ? 'Copied. Paste puts it down anywhere, on any level' : 'That can’t be copied'); } },
  clipCut: { label: 'Cut', icon: 'cut', key: '⌘X', when: has, run: a => { if (clip(a, [...a.sel])) a.edit('Cut', () => E.erase(a, [...a.sel])); } },
  paste: { label: 'Paste', icon: 'paste', key: '⌘V', when: a => !!a.clip, run: a => { if (a.clip) a.start(new PasteTool(a)); } },
  toLevels: { label: 'Copy to levels', icon: 'levels', when: a => a.picked.some(e => e.level && e.cat !== 'level'), run: a => a.ui.copyToLevels() },
  // Seeing
  hide: { label: 'Hide in view', icon: 'hide', key: 'EH', when: has, run: a => { const v = a.active.view, ids = [...a.sel]; a.edit('Hide in view', () => a.doc.set(v.id, { hidden: [...new Set([...(v.hidden || []), ...ids])] })); a.select([]); } },
  hideCat: { label: 'Hide category', icon: 'layers', key: 'VH', when: has, run: a => { const v = a.active.view, c = a.picked.map(e => e.cat === 'view' ? 'mark' : categoryOf(e, a.doc)); a.edit('Hide category', () => a.doc.set(v.id, { hide: [...new Set([...(v.hide || []), ...c])] })); a.select([]); } },
  unhide: { label: 'Unhide', icon: 'eye', key: 'EU', when: a => a.reveal && has(a), run: a => { const v = a.active.view, c = new Set(a.picked.map(e => categoryOf(e, a.doc))); a.edit('Unhide', () => a.doc.set(v.id, { hidden: (v.hidden || []).filter(id => !a.sel.has(id)), hide: (v.hide || []).filter(k => !c.has(k)) })); } },
  isolate: { label: 'Isolate', icon: 'isolate', key: 'HI', when: has, run: a => { a.temp = { only: new Set(a.sel) }; a.emit('temp'); a.invalidate('state'); } },
  tempHide: { label: 'Hide for now', icon: 'hide', key: 'HH', when: has, run: a => { const s = a.temp?.hide || new Set(); for (const id of a.sel) s.add(id); a.temp = { hide: s }; a.select([]); a.emit('temp'); a.invalidate('state'); } },
  tempReset: { label: 'Show everything again', icon: 'eye', key: 'HR', when: a => !!a.temp, run: a => { a.temp = null; a.emit('temp'); a.invalidate('state'); } },
  reveal: { label: 'Show hidden', icon: 'reveal', key: 'RH', on: a => a.reveal === a.active, run: a => { a.reveal = a.reveal === a.active ? null : a.active; a.emit('temp'); a.invalidate('state'); } },
  visibility: { label: 'Visibility', icon: 'eye', key: 'VV', run: a => a.ui.visibility() },
  fit: { label: 'Fit to view', icon: 'fit', key: 'ZF', run: a => a.active.fit(null, true) },
  zoomTo: { label: 'Zoom to selection', icon: 'search', key: 'ZS', when: has, run: a => a.zoomTo([...a.sel]) },
  tile: { label: 'Two views', icon: 'tile', key: 'WT', on: a => a.panes.length > 1, run: a => a.tile() },
  view3d: { label: '3D view', icon: 'view3d', key: '3D', run: a => a.ui.open3d() },
  newPlan: { label: 'Floor plan', icon: 'plan', run: a => a.ui.newPlan('plan') },
  newCeiling: { label: 'Ceiling plan', icon: 'ceilingplan', run: a => a.ui.newPlan('ceiling') },
  elevations: { label: 'Elevations', icon: 'elevation', run: (a, at) => a.ui.elevations(at) },
  newSchedule: { label: 'Schedule', icon: 'schedule', run: (a, at) => a.ui.newSchedule(at) },
  duplicate: { label: 'Duplicate view', icon: 'duplicate', run: a => a.ui.duplicateView(a.active.viewId) },
  sun: { label: 'Sun', icon: 'sun', when: a => a.active?.kind === '3d', run: (a, at) => a.ui.sun(at) },
  sectionBox: { label: 'Section box', icon: 'sectionbox', key: 'BX', when: a => a.active?.kind === '3d' || has(a), run: a => a.ui.sectionBox() },
  close: { label: 'Close view', run: a => a.closeTab(a.active.viewId) },
  picture: { label: 'Picture', icon: 'picture', run: a => a.ui.picture() },
  // Files and project
  home: { label: 'Home', icon: 'home', run: a => a.ui.home() },
  open: { label: 'Open', icon: 'open', key: '⌘O', run: a => a.ui.openFile() },
  save: { label: 'Save a copy', icon: 'save', key: '⌘S', run: a => a.ui.saveCopy() },
  ifc: { label: 'Export IFC', icon: 'export', run: a => a.ui.exportIfc() },
  project: { label: 'Project info', icon: 'project', run: a => a.ui.projectInfo() },
  units: { label: 'Units', icon: 'units', key: 'UN', run: a => a.ui.projectInfo() },
  levels: { label: 'Levels', icon: 'levels', run: a => a.ui.levels() },
  materials: { label: 'Materials', icon: 'material', run: a => a.ui.materials() },
  types: { label: 'Types', icon: 'layers', run: a => a.ui.types() },
  editType: { label: 'Edit type', icon: 'edit', key: 'ET', when: a => a.picked.some(e => e.type), run: a => a.ui.editType(a.picked.find(e => e.type).type) },
  report: { label: 'Import report', icon: 'info', when: a => !!a.meta?.report, run: a => a.ui.report() },
  settings: { label: 'Settings', icon: 'settings', run: a => a.ui.settings() },
  help: { label: 'Help', icon: 'help', key: 'F1', run: a => a.ui.help() },
  undo: { label: 'Undo', icon: 'undo', key: '⌘Z', when: a => a.doc?.past.length > 0, run: a => a.undo() },
  redo: { label: 'Redo', icon: 'redo', key: '⇧⌘Z', when: a => a.doc?.future.length > 0, run: a => a.redo() },
};

export const RIBBON = [
  ['Architecture', [['wall', 'curtain', 'door', 'window', 'opening'], ['floor', 'ceiling', 'roof'], ['stair', 'railing', 'column'], ['component', 'family'], ['room', 'separator'], ['level', 'grid']]],
  ['Insert', [['family', 'obj'], ['component', 'door', 'window', 'column']]],
  ['Structure', [['column', 'beam', 'foundation'], ['wall', 'floor'], ['grid', 'level']]],
  ['Annotate', [['dim', 'text', 'line'], ['measure'], ['section']]],
  ['View', [['view3d', 'camera', 'newPlan', 'newCeiling', 'section', 'elevations', 'newSchedule'], ['duplicate', 'tile'], ['visibility', 'reveal'], ['sun', 'sectionBox'], ['picture']]],
  ['Manage', [['open', 'save', 'ifc'], ['project', 'levels', 'materials', 'types'], ['report', 'settings', 'help']]],
  ['Modify', [['select'], ['move', 'copy', 'rotate', 'mirror', 'array'], ['align', 'offset', 'trim', 'extend', 'split'], ['match', 'attach', 'flipWall'], ['clip', 'paste', 'toLevels'], ['isolate', 'hide', 'unhide'], ['pin', 'delete']]],
];

export function run(app, name, at) {
  const c = COMMANDS[name];
  if (!c || (c.when && !c.when(app))) return;
  if (!app.doc && !['open', 'help', 'settings', 'home'].includes(name)) return;
  if (c.tool) app.start(c.tool(app)); else c.run(app, at);
}
export const usable = (app, name) => { const c = COMMANDS[name]; return !c.when || !!c.when(app); };

/** Start a tool, going to a view it works in if this one won't do. */
export function start(app, t) {
  if (!t.fits(app.active)) {
    const other = app.panes.find(p => t.fits(p)), fits = v => t.where.includes(v.kind), open = app.tabs.map(id => app.doc.get(id)).filter(fits);
    if (other) app.activate(other);
    else {
      const v = open.find(v => v.level === app.workLevel()) || open[0] || app.doc.first('view', v => fits(v) && (!v.level || v.level === app.workLevel())) || app.doc.first('view', fits);
      if (!v) return;
      app.openView(v.id);
      app.emit('note', `${t.label} works in ${v.kind === 'elevation' ? 'an elevation' : 'a plan'}, so this is ${v.name}`);
    }
  }
  app.setTool(t);
}

// ---- Keyboard ----

const keys = new Map(Object.entries(COMMANDS).filter(([, c]) => /^[A-Z0-9]{2}$/.test(c.key || '')).map(([n, c]) => [c.key, n]));
export function keyboard(app) {
  let typed = '', at = 0;
  addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select, dialog, .menu, .pop') || document.querySelector('dialog[open]')) return;
    if (!app.doc || app.ui.atHome) { if ((e.metaKey || e.ctrlKey) && e.key === 'o') { e.preventDefault(); run(app, 'open'); } return; }
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod) {
      const c = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', a: 'selectAll', c: 'clip', x: 'clipCut', v: 'paste', s: 'save', o: 'open' }[k];
      if (c) { e.preventDefault(); run(app, c); }
      return;
    }
    if (e.key === 'F1') { e.preventDefault(); run(app, 'help'); return; }
    if (e.key === 'Escape') { e.preventDefault(); typed = ''; escape(app); return; }
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('button')) return;
    if (app.tool?.key(e.key, e)) { e.preventDefault(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); run(app, 'delete'); return; }
    if (e.key === 'Enter' && app.tool?.select && !app.sel.size && app.last) { run(app, app.last); return; }
    if (!/^[a-z0-9]$/.test(k) || e.altKey) return;
    const now = performance.now();
    typed = now - at < 1400 ? typed + k.toUpperCase() : k.toUpperCase(); at = now;
    if (typed.length > 2) typed = typed.slice(-1);
    if (keys.has(typed)) { const n = keys.get(typed); typed = ''; e.preventDefault(); run(app, n); app.emit('keys', ''); } else app.emit('keys', typed.length === 1 ? typed : (typed = '', ''));
  });
}
/** One step back: the current step, then the tool, then the selection. */
export function escape(app) {
  if (app.tool?.cancel()) return;
  if (app.tool && !app.tool.select) { app.setTool(null); return; }
  if (app.sel.size) app.select([]); else if (app.reveal) run(app, 'reveal');
}
export { CATEGORIES, HOSTED, pasteAt };
