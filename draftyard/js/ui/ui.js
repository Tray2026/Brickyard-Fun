// Ties the interface to the app: what each command opens, the project's life
// from opening to saving, and what to do when the drawing tools ask for help.
import { CATEGORIES, planView, seed } from '../catalog.js';
import { Doc } from '../doc.js';
import * as E from '../edit.js';
import { HOSTED } from '../model.js';
import * as store from '../io/store.js';
import { WHAT_IT_IS, choose, give, kindOf, pack, unpack } from '../io/file.js';
import { sightNow } from '../pane.js';
import { gableEnds } from '../roofs.js';
import { sampleHouse } from '../sample.js';
import { readTheme } from '../theme.js';
import * as U from '../units.js';
import { browserPanel } from './browser.js';
import { clean, control, h, row } from './dom.js';
import { cmd, cubes, footBar, toolOptions, topBar, viewTabs } from './frame.js';
import { homeScreen } from './home.js';
import * as P from './panels.js';
import { ask, askText, askWhich, confirm, dialog, menu, note, progress } from './pop.js';
import { propsPanel, typeButton } from './props.js';
import { SCHEDULES, csvOf, tables } from './table.js';

const el = id => document.getElementById(id), given = document.documentElement.dataset.theme;

export class UI {
  constructor(app) {
    this.app = app; app.ui = this;
    this.id = null; this.saved = -1; this.timer = 0;
    this.theme(app.prefs.theme, true);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.recolour());
    new MutationObserver(() => this.recolour()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    app.ask = o => ask(el('stage'), o);
    app.on('note', (t, a, o) => note(t, a, o));
    this.top = topBar(app); viewTabs(app); footBar(app); toolOptions(app); cubes(app); tables(app); propsPanel(app); browserPanel(app);
    this.homePage = homeScreen(app, this);
    this.narrow = matchMedia('(max-width: 1040px)');
    const sides = () => { for (const s of ['props', 'tree']) el(s).hidden = this.narrow.matches || app.prefs[s] === false; app.emit('sides'); };
    this.narrow.addEventListener('change', sides); sides();
    app.on('menu', e => this.context(e));
    app.on('open-item', (e, ev) => this.openItem(e, ev));
    app.on('made', id => this.made(id));
    app.on('pen', () => { if (!app.prefs.fingers || app.prefs.pen) return; app.setPref('pen', true); app.setPref('fingers', false); note('Pencil found, so one finger now moves the view', { label: 'Draw with both', run: () => app.setPref('fingers', true) }); });
    app.on('doc', () => this.touch());
    addEventListener('visibilitychange', () => { if (document.hidden) this.save(true); });
    addEventListener('pagehide', () => this.save(true));
    this.drops();
  }

  // ---- Looks ----

  theme(v, quiet) {
    const r = document.documentElement;
    if (v === 'auto') { if (given) r.dataset.theme = given; else delete r.dataset.theme; } else r.dataset.theme = v;
    if (!quiet) this.app.setPref('theme', v);
    this.recolour();
  }
  recolour() { readTheme(); const { app } = this; if (app.doc) { app.uiDirty = true; app.invalidate('draw'); app.emit('open-theme'); } }
  side(name, on = el(name).hidden) {
    const { app } = this;
    if (!this.narrow.matches) app.setPref(name, on);
    else if (on) el(name === 'props' ? 'tree' : 'props').hidden = true;
    el(name).hidden = !on;
    app.emit('sides');
  }
  /** Get drawers out of the way once something has been chosen from them. */
  tuck() { if (this.narrow.matches) for (const s of ['props', 'tree']) if (!el(s).hidden) this.side(s, false); }
  menu(at, items) { menu(at, items); }
  typeButton(d) { return typeButton(this.app, d); }

  // ---- A project's life ----

  get atHome() { return !el('home').hidden; }
  async home() { await this.save(true); this.app.setTool(null); this.homePage.show(); el('app').inert = true; }
  start(doc, meta = {}, id = store.newId(), fresh) {
    const { app } = this;
    this.id = id; this.fresh = fresh; this.tabs = '';
    el('app').hidden = false; el('app').inert = false; this.homePage.hide();
    app.load(doc, meta);
    app.setTool(null);
    this.saved = fresh ? -1 : doc.rev;
    app.emit('saved', fresh ? 'Saving…' : '');
    if (fresh) this.touch();
    document.title = 'Draftyard';
  }
  touch() {
    const { app } = this;
    if (!this.id || !app.doc || app.doc.tx || app.doc.rev === this.saved) return;
    app.emit('saved', 'Saving…'); clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 1100);
  }
  async save(leaving) {
    const { app } = this, { doc, id } = { doc: app.doc, id: this.id };
    clearTimeout(this.timer);
    if (!doc || !id || doc.tx || this.atHome || (doc.rev === this.saved && !(leaving && this.wasSaved === id))) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    const rev = doc.rev;
    try {
      let thumb;
      if (leaving || !this.shotAt || this.shotAt.id !== id || performance.now() - this.shotAt.t > 30000) { thumb = this.thumb(); this.shotAt = { id, t: performance.now() }; }
      await store.save(id, { doc, ui: app.uiState(), meta: app.meta && { source: app.meta.source, report: app.meta.report }, thumb });
      if (this.id === id) { this.saved = rev; this.wasSaved = id; app.emit('saved', 'Saved'); if (!this.asked) { this.asked = true; store.keep(); } }
    } catch (e) {
      console.warn('Could not save', e);
      app.emit('saved', 'Not saved');
      if (!this.warned) { this.warned = true; note(/quota|full/i.test(e?.name + e?.message) ? 'There is no room left to keep this project. Save a copy as a file' : 'This browser isn’t keeping projects. Save a copy as a file before you leave', { label: 'Save a copy', run: () => this.saveCopy() }, { bad: true }); }
    }
    this.busy = false;
    if (this.again) { this.again = false; this.touch(); }
  }
  thumb() {
    const { app } = this, v = app.doc.first('view', v => v.kind === '3d' && !v.eye) || app.doc.first('view', v => v.kind === 'plan');
    try { const c = v && app.shoot(v.id, 440, 275, { notes: false, dpr: 1 }); return c?.toDataURL('image/jpeg', 0.82); } catch (e) { console.warn('No picture', e); }
  }
  async openSaved(id) {
    try { const s = await store.load(id), doc = Doc.from(s.saved.doc); doc.blobs = s.blobs; this.start(doc, { ...s.saved.meta, ui: s.saved.ui }, id); this.wasSaved = id; this.app.emit('saved', 'Saved'); } catch (e) { note(e.message, null, { bad: true }); }
  }
  sample() { const doc = new Doc(), m = sampleHouse(doc, this.app.prefs.units || P.guessUnits()); doc.seen.clear(); this.start(doc, { start: m.v3 }); }
  newProject(then) {
    const { app } = this, o = { name: '', units: app.prefs.units || P.guessUnits(), floors: 2, high: null }, box = h('div', { style: { display: 'grid', gap: '6px' } });
    const draw = () => { const high = o.high ?? (U.imperial(o.units) ? 3.048 : 3); box.replaceChildren(...[{ kind: 'text', label: 'Name', value: o.name, empty: 'Untitled project', set: v => { o.name = v; } }, { kind: 'select', label: 'Units', value: o.units, options: Object.entries(U.LENGTHS), set: v => { o.units = v; o.high = null; draw(); } }, { kind: 'number', label: 'Floors', value: o.floors, min: 1, max: 60, set: v => { o.floors = Math.round(v); } }].map(d => row(app, d)), h('div.row', h('span.name', 'Floor to floor'), control({ doc: { units: o.units } }, { kind: 'length', label: 'Floor to floor', value: high, min: 1.5, set: v => { o.high = v; } }))); };
    draw();
    dialog('New project', box, [{ label: 'Cancel' }, { label: 'Create', primary: true, run: () => {
      const doc = new Doc(), high = o.high ?? (U.imperial(o.units) ? 3.048 : 3), levels = [...Array(o.floors)].map((_, i) => ['Level ' + (i + 1), i * high]).concat([['Roof', o.floors * high]]);
      app.setPref('units', o.units);
      const m = seed(doc, { units: o.units, name: o.name.trim() || 'Untitled project', levels });
      doc.seen.clear();
      this.start(doc, { start: m.start });
      if (typeof then === 'function') { then(); return; }
      app.run('wall');
      note('Start with some walls. They join up by themselves');
    } }], { cls: 'small' });
  }
  async openFile(file) {
    file = file || await choose();
    if (!file) return;
    try {
      const head = new Uint8Array(await file.slice(0, 64).arrayBuffer()), kind = kindOf(head, file.name);
      if (kind === 'revit') { await this.openRevit(file); return; }
      if (kind === 'obj') { await this.importObjects([file]); return; }
      if (kind === 'zip') { const inner = await this.fromZip(file); if (inner !== undefined) { if (inner === 'obj') await this.importObjects([file]); else if (Array.isArray(inner)) await this.loadFamilies(inner); else if (inner) await this.openFile(inner); return; } }
      if (kind !== 'draftyard') { dialog('Can’t open ' + file.name, h('p', WHAT_IT_IS[kind]), [{ label: 'OK', primary: true }], { cls: 'small' }); return; }
      await this.save(true);
      const p = await unpack(new Uint8Array(await file.arrayBuffer()));
      this.start(p.doc, { ...p.meta, ui: p.ui }, undefined, true);
    } catch (e) { console.error(e); dialog('Can’t open ' + file.name, h('p', e.message || String(e)), [{ label: 'OK', primary: true }], { cls: 'small' }); }
  }
  /** Bring Revit families (.rfa) into this project, on their own or in zips. */
  async loadFamilies(files) {
    files = files || await choose(true);
    if (!files?.length) return;
    if (files.some(f => /\.obj$/i.test(f.name))) { await this.importObjects(files); return; }
    const all = [], odd = [];
    try {
      for (const f of files) {
        const kind = kindOf(new Uint8Array(await f.slice(0, 64).arrayBuffer()), f.name);
        if (kind === 'revit') all.push(f);
        else if (kind === 'zip') { const { unzip } = await import('../io/zip.js'), l = (await unzip(f)).filter(x => /\.rfa$/i.test(x.name)); for (const x of l) all.push(await x.open()); if (!l.length) odd.push(f.name); } else odd.push(f.name);
      }
    } catch (e) { dialog('Can’t load that', h('p', e.message || String(e)), [{ label: 'OK', primary: true }], { cls: 'small' }); return; }
    if (!all.length) { dialog('No families there', h('p', `${odd.length > 1 ? 'None of these is' : odd[0] + ' isn’t'} a Revit family. Families are files ending in .rfa, on their own or in a zip.`), [{ label: 'OK', primary: true }], { cls: 'small' }); return; }
    if (all.length === 1 && this.atHome) { await this.openRevit(all[0]); return; }
    const go = async () => { const { loadFamilies } = await import('../io/rvt.js'); await loadFamilies(this, all, { progress, dialog, note }); };
    if (this.atHome || !this.app.doc) this.newProject(go); else await go();
  }
  /** Bring 3D models (.obj) into this project, with the materials and pictures chosen along with them, or in zips. */
  async importObjects(files) {
    files = files || await choose(true);
    if (!files?.length) return;
    const go = async () => { const { importObjects } = await import('../io/obj-import.js'); await importObjects(this, files, { progress, dialog, note, choose }); };
    if (files.every(f => /\.rfa$/i.test(f.name))) await this.loadFamilies(files);
    else if (this.atHome || !this.app.doc) this.newProject(go); else await go();
  }
  /** The file to open in a zip, or all of them if they are families: undefined if it has none, null if they changed their mind, 'obj' if what it has is 3D models. */
  async fromZip(file) {
    const { unzip, worthOpening } = await import('../io/zip.js'), list = worthOpening(await unzip(file));
    if (!list.length) return (await unzip(file)).some(f => /\.obj$/i.test(f.name)) ? 'obj' : undefined;
    if (list.length > 1 && list.every(f => /\.rfa$/i.test(f.name))) return Promise.all(list.map(f => f.open()));
    const it = list.length === 1 ? list[0] : await askWhich('Open which file?', list.map(f => [f, f.name, f.size > 1e6 ? Math.round(f.size / 1e6) + ' MB' : Math.ceil(f.size / 1e3) + ' KB']));
    if (!it) return null;
    const wait = progress('Unpacking ' + it.name);
    wait.set('From ' + file.name);
    try { return await it.open(); } finally { wait.done(); }
  }
  async openRevit(file) {
    const { importRevit } = await import('../io/rvt.js');
    await importRevit(this, file, { progress, dialog, note, confirm });
  }
  async saveCopy() {
    const { app } = this;
    app.tool?.drop();
    await give(await pack(app.doc, { ui: app.uiState(), meta: app.meta && { source: app.meta.source, report: app.meta.report } }), clean(app.doc.project.name) + '.draftyard');
  }
  async exportIfc() { const { exportIfc } = await import('../io/ifc.js'); await exportIfc(this.app, { progress, dialog, note, give }); }
  async csv(id = this.app.active.viewId) { await give(new Blob([csvOf(this.app, id)], { type: 'text/csv' }), `${clean(this.app.doc.project.name)} - ${clean(this.app.doc.get(id).name)}.csv`); }
  async report() { const { showReport } = await import('../io/rvt.js'); showReport(this.app, this.app.meta.report, { dialog }); }
  drops() {
    let deep = 0;
    addEventListener('dragenter', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { deep++; document.body.classList.add('dropping'); } });
    addEventListener('dragleave', () => { if (deep && !--deep) document.body.classList.remove('dropping'); });
    addEventListener('dragover', e => { if (deep) e.preventDefault(); });
    addEventListener('drop', e => { e.preventDefault(); deep = 0; document.body.classList.remove('dropping'); this.take([...(e.dataTransfer?.files || [])]); });
  }
  /** Files that came all at once, dropped here or opened with Draftyard. */
  take(l) {
    if (l.some(f => /\.obj$/i.test(f.name))) this.importObjects(l);
    else if (l.length > 1 && l.every(f => /\.rfa$/i.test(f.name))) this.loadFamilies(l);
    else if (l[0]) this.openFile(l[0]);
  }

  // ---- Dialogs ----

  editType(id) { P.editType(this.app, id); }
  types() { P.types(this.app); }
  materials() { P.materials(this.app); }
  levels() { P.levels(this.app); }
  visibility() { P.visibility(this.app); }
  projectInfo() { P.projectInfo(this.app); }
  sun(at) { P.sun(this.app, at || el('bar')); }
  copyToLevels() { P.copyToLevels(this.app); }
  picture() { P.picture(this.app, give); }
  settings() { P.settings(this.app, v => this.theme(v)); }
  help() { P.help(); }

  // ---- Views ----

  open3d() {
    const { app } = this, { doc } = app;
    const id = app.tabs.find(t => doc.get(t)?.kind === '3d' && !doc.get(t).eye) || doc.first('view', v => v.kind === '3d' && !v.eye)?.id || app.edit('3D view', () => doc.add({ cat: 'view', kind: '3d', name: '3D view', scale: 100, detail: 'medium', style: 'shaded', shadows: true }));
    app.openView(id);
  }
  newPlan(kind) {
    const { app } = this, { doc } = app, word = kind === 'plan' ? 'Floor plan' : 'Ceiling plan';
    const make = l => { const old = doc.first('view', v => v.kind === kind && v.level === l.id); app.openView(old ? old.id : app.edit(word, () => doc.add({ ...planView(l.id, l.name + (kind === 'ceiling' ? ' ceiling' : ''), doc.first('view', v => v.kind === 'plan')?.scale || 100), kind }))); };
    const at = [...document.querySelectorAll('#ribbon button')].find(b => b.getAttribute('aria-label') === word) || el('ribbon');
    menu(at, [word + ' of', ...doc.levels().reverse().map(l => ({ label: l.name, icon: kind === 'plan' ? 'plan' : 'ceilingplan', run: () => make(l) }))]);
  }
  elevations(at) {
    const { app } = this, { doc } = app;
    menu(at || el('ribbon'), ['Elevations', ...[['n', 'North'], ['e', 'East'], ['s', 'South'], ['w', 'West']].map(([d, n]) => { const v = doc.first('view', v => v.kind === 'elevation' && v.dir === d); return { label: v?.name || n, icon: 'elevation', run: () => app.openView(v?.id || app.edit('Elevation', () => doc.add({ cat: 'view', kind: 'elevation', name: n, dir: d, scale: 100, detail: 'medium', style: 'shaded' }))) }; })]);
  }
  newSchedule(at) {
    const { app } = this, { doc } = app;
    menu(at || el('ribbon'), ['Schedule of', ...Object.entries(SCHEDULES).map(([of, [n]]) => ({ label: n, icon: 'schedule', run: () => app.openView(doc.first('view', v => v.kind === 'schedule' && v.of === of)?.id || app.edit('Schedule', () => doc.add({ cat: 'view', kind: 'schedule', name: n + ' schedule', of }))) }))]);
  }
  /** Keep where the 3D view on screen is looking from: as a camera of its own, or as where its camera stands from now on. */
  keepCamera(pane = this.app.active) {
    const { app } = this, { doc } = app, v = pane.view;
    if (v.eye) { app.edit('Move camera', () => doc.set(v.id, sightNow(doc, pane.cam, v.level))); note(`${v.name} looks from here now`); return; }
    const level = pane.level, { hidden, hide, box, sun, detail, style, shadows } = v;
    app.openView(app.edit('Camera', () => doc.add(Object.fromEntries(Object.entries({ cat: 'view', kind: '3d', name: E.nextCamera(doc), level, scale: 100, hidden, hide, box, sun, detail, style, shadows, ...sightNow(doc, pane.cam, level) }).filter(([, x]) => x !== undefined)))));
  }
  duplicateView(id, notes) {
    const { app } = this, { doc } = app, v = doc.get(id);
    const made = app.edit('Duplicate view', () => {
      const c = { ...v, name: v.name + ' copy' }; delete c.id;
      if (v.kind === 'section') { c.mark = E.nextLetter(doc); c.name = 'Section ' + c.mark; }
      const n = doc.add(c);
      if (notes) for (const k of ['dim', 'text', 'line']) for (const e of doc.of(k)) if (e.view === id) { const x = { ...e, view: n }; delete x.id; doc.add(x); }
      return n;
    });
    const p = app.panes.find(p => p.viewId === id); if (p?.cam) app.cams.set(made, p.cam.save());
    app.openView(made);
  }
  viewMenu(id, at) {
    const { app } = this, { doc } = app, v = doc.get(id), last = doc.of('view').filter(x => x.kind !== 'schedule').length < 2 && v.kind !== 'schedule', noted = ['dim', 'text', 'line'].some(k => doc.of(k).some(e => e.view === id));
    menu(at, [{ label: 'Open', icon: 'open', run: () => app.openView(id) }, app.panes.length < 2 && app.active.viewId !== id && { label: 'Open beside this one', icon: 'tile', run: () => { const keep = app.active; app.tile(true); const other = app.panes.find(p => p !== keep); if (other) app.openView(id, other); } }, '-', { label: 'Rename', icon: 'edit', run: async () => { const n = await askText('Rename view', v.name); if (n) app.edit('Rename view', () => doc.set(id, { name: n })); } }, { label: 'Duplicate', icon: 'duplicate', run: () => this.duplicateView(id) }, noted && { label: 'Duplicate with its notes', icon: 'duplicate', run: () => this.duplicateView(id, true) }, '-', { label: 'Delete', icon: 'trash', danger: true, disabled: last, run: () => { app.edit('Delete view', () => E.erase(app, [id])); note(`Deleted ${v.name}`, { label: 'Undo', run: () => app.undo() }); } }]);
  }
  /** Turn the section box on around the selection or the whole model, or off. */
  sectionBox() {
    const { app } = this, { doc, model } = app, ids = [...app.sel].filter(id => model.geo.has(id));
    if (app.active.kind !== '3d') this.open3d();
    const v = app.active.view;
    if (v.box && !ids.length) { app.edit('Section box off', () => doc.set(v.id, { box: undefined })); return; }
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], m = ids.length ? 0.6 : 0.3;
    if (ids.length) for (const id of ids) { const g = model.geo.get(id).box; for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], g[k]); b[k + 3] = Math.max(b[k + 3], g[k + 3]); } } else if (model.box) b.splice(0, 6, ...model.box); else return;
    app.edit('Section box', () => doc.set(v.id, { box: b.map((x, i) => i < 3 ? x - m : x + m) }));
    if (ids.length) { app.active.fit(b); app.select([]); }
    note(app.prefs.boxed ? 'Section box on' : 'Drag the arrows to cut into the model'); app.setPref('boxed', true);
  }
  roofForm(els, form) {
    const { app } = this;
    app.edit('Change roof shape', () => { for (const e of els) { const n = e.poly.length, L = i => Math.hypot(e.poly[(i + 1) % n][0] - e.poly[i][0], e.poly[(i + 1) % n][1] - e.poly[i][1]), long = e.poly.reduce((b, _, i) => L(i) > L(b) + 1e-6 ? i : b, 0); app.doc.set(e.id, E.shaped({ form, slope: form === 'flat' ? 0 : e.slope || 0.7, gables: form === 'gable' ? gableEnds(e.poly) : form === 'shed' ? e.poly.map((_, i) => i).filter(i => i !== long) : [] })); } });
  }

  // ---- When the drawing asks ----

  context(ev) {
    const { app } = this, at = { x: ev.cx, y: ev.cy }, l = app.picked;
    if (!l.length) { menu(at, [app.clip && cmd(app, 'paste'), cmd(app, app.last || 'wall', { label: 'Repeat: ' + (app.last || 'wall') }), '-', cmd(app, 'fit'), cmd(app, 'selectAll'), !app.active.table && cmd(app, 'visibility'), app.temp && cmd(app, 'tempReset'), { label: 'View properties', icon: 'props', run: () => this.side('props', true) }]); return; }
    if (l.length === 1 && l[0].cat === 'view') { this.viewMenu(l[0].id, at); return; }
    menu(at, [app.nameOf(app.sel), cmd(app, 'move'), cmd(app, 'copy'), cmd(app, 'rotate'), cmd(app, 'mirror'), '-', l.some(e => e.type) && cmd(app, 'editType'), l.some(e => e.type) && cmd(app, 'all'), l.some(e => e.level) && cmd(app, 'toLevels'), cmd(app, 'clip'), '-', cmd(app, 'isolate'), cmd(app, 'hide'), cmd(app, 'hideCat'), app.reveal && cmd(app, 'unhide'), !app.active.flat && cmd(app, 'sectionBox', { label: 'Box around it' }), cmd(app, 'pin', { label: l.every(e => e.pin) ? 'Unpin' : 'Pin' }), '-', cmd(app, 'delete', { danger: true }), { label: 'Properties', icon: 'props', run: () => this.side('props', true) }]);
  }
  openItem(e, ev) {
    const { app } = this, { doc } = app, at = { x: ev.X, y: ev.Y, centre: true };
    if (e.cat === 'text') app.ask({ ...at, value: e.text, lines: true, label: 'Text', ok: s => { if (!s.trim()) return false; app.edit('Change text', () => doc.set(e.id, { text: s })); } });
    else if (e.cat === 'room' || e.cat === 'grid') app.ask({ ...at, value: e.name || '', label: 'Name', ok: s => { if (!s.trim()) return false; app.edit('Rename', () => doc.set(e.id, { name: s.trim() })); } });
    else if (el('props').hidden) this.side('props', true);
  }
  /** Say where a new thing went if this view can't show it. */
  made(id) {
    const { app } = this, p = app.active, g = app.model.geo.get(id), e = app.doc.get(id);
    if (!g || !e || !p.flat || p.table) return;
    const [lo, hi] = p.depthOf(g.box);
    if (hi > 1e-4 && lo <= p.far && p.shows(e)) return;
    const what = CATEGORIES[e.cat]?.one || 'It';
    const off = app.on('view', () => { off(); note.hide?.(); });
    note(p.hides(e.cat) ? `${what} added. This view doesn’t show ${CATEGORIES[e.cat].name.toLowerCase()}` : `${what} added ${hi <= 1e-4 ? 'above' : 'below'} what this plan shows`, { label: 'Show in 3D', run: () => { this.open3d(); app.select([id]); } });
  }
}
export { HOSTED };
