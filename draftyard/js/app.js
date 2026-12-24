// The app itself: one open project, the views on screen, what is selected and
// the frame loop that keeps the picture in step with the document.
import { V3 } from './camera.js';
import { COMMANDS, run, start } from './commands.js';
import { categoryOf, CATEGORIES } from './catalog.js';
import { drawNotes } from './draw2d.js';
import { FACING, Pane } from './pane.js';
import { Model } from './model.js';
import { Renderer } from './gl.js';
import { Snap } from './snap.js';
import { Sunk } from './sunk.js';
import { theme } from './theme.js';

const PREFS = 'draftyard-prefs';

export class App {
  constructor({ stage, gl, ink }) {
    this.els = { stage, gl, ink };
    this.ctx = ink.getContext('2d');
    this.gl = new Renderer(gl);
    this.gl.onrestore = () => { for (const p of this.panes) p.fresh = true; this.gl.sync(); this.invalidate('state'); };
    this.subs = new Map();
    this.prefs = { snap: true, fingers: true, theme: 'auto', units: null, level: 'plan', ...stored() };
    this.sel = new Set(); this.hover = null; this.ghost = null;
    this.temp = null; this.tones = null; this.reveal = null;
    this.cams = new Map(); this.panes = []; this.active = null; this.tabs = [];
    this.types = {}; this.memo = {};
    this.snap = new Snap(this);
    this.geoIds = new Set(); this.geoGone = new Set();
    this.dirty = { state: false, draw: false, ink: false };
    this.raf = 0;
    new ResizeObserver(() => this.layout()).observe(stage);
  }

  // ---- Telling people things ----

  on(name, f) { let l = this.subs.get(name); if (!l) this.subs.set(name, l = new Set()); l.add(f); return () => l.delete(f); }
  emit(name, ...a) { for (const f of this.subs.get(name) || []) f(...a); }
  setPref(k, v) { this.prefs[k] = v; try { localStorage.setItem(PREFS, JSON.stringify(this.prefs)); } catch { /* private browsing */ } this.emit('prefs', k); }

  // ---- The open project ----

  load(doc, meta = {}) {
    this.close();
    this.doc = doc; this.meta = meta;
    this.model = new Model(doc);
    this.model.on(u => this.changed(u));
    this.sunk = new Sunk(this.model);
    this.gl.bulk = true;
    for (const [id, lines] of this.sunk.update(this.model.geo.keys())) this.gl.set(id, this.model.geo.get(id), lines);
    this.gl.bulk = false; this.gl.hot = null;
    this.gl.sync();
    this.plain = new Set(doc.of('wall').filter(w => w.mesh?.own && !this.model.geo.get(w.id)?.came).map(w => w.id)); this.fresh = new Set();
    const ui = meta.ui || {}, ok = id => doc.get(id)?.cat === 'view';
    this.cams = new Map((ui.cams || []).filter(([id]) => ok(id)));
    this.types = { ...ui.types };
    this.tabs = (ui.tabs || []).filter(ok);
    const views = (ui.panes || []).filter(ok), first = views[0] || meta.start || doc.first('view', v => v.kind === '3d' && !v.eye)?.id || doc.first('view')?.id;
    this.panes = [this.makePane(first)]; this.active = this.panes[0];
    if (views[1]) this.panes.push(this.makePane(views[1]));
    for (const p of this.panes) if (!this.tabs.includes(p.viewId)) this.tabs.push(p.viewId);
    this.emit('open'); this.layout(); this.emit('view'); this.emit('sel');
    this.invalidate('state');
  }
  close() {
    if (!this.doc) return;
    this.setTool(null);
    for (const p of this.panes) p.close();
    this.model.close(); this.gl.clear(); this.snap.dirty();
    this.panes = []; this.active = null; this.tabs = []; this.cams.clear(); this.sel.clear();
    this.hover = this.temp = this.tones = this.reveal = this.ghost = this.worldBox = null;
    this.geoIds.clear(); this.geoGone.clear(); this.memo = {};
    this.doc = this.model = this.sunk = null;
  }
  /** What to remember about the screen, saved alongside the project. */
  uiState() {
    for (const p of this.panes) if (p.cam) this.cams.set(p.viewId, p.cam.save());
    return { tabs: this.tabs, panes: this.panes.map(p => p.viewId), cams: [...this.cams], types: this.types };
  }

  changed({ built, gone, diff }) {
    for (const [id, lines] of this.sunk.update(built, gone)) this.gl.set(id, this.model.geo.get(id) || null, lines);
    for (const id of built) { const g = this.model.geo.get(id); (g ? this.geoIds : this.geoGone).add(id); (g ? this.geoGone : this.geoIds).delete(id); }
    for (const id of gone) { this.gl.set(id, null); this.geoGone.add(id); this.geoIds.delete(id); }
    if (!this.doc.tx) this.snap.dirty(); // a preview must not snap to itself
    // Walls that lost the outline they had in their file, as a wall drawn here has none of its own.
    for (const id of built) {
      const was = (diff.get(id)?.[0] || this.doc.get(id))?.mesh?.own, came = this.model.geo.get(id)?.came;
      if (came) { this.plain.delete(id); this.fresh.delete(id); } else if (was && !this.plain.has(id) && this.model.geo.has(id)) { this.plain.add(id); this.fresh.add(id); }
    }
    this.worldBox = null;
    let lost = false, views = false;
    for (const [id, [was, now]] of diff) {
      const c = (now || was).cat;
      if (!now) { if (this.sel.delete(id)) lost = true; if (this.hover === id) this.hover = null; }
      if (c === 'level') for (const p of this.panes) p.stale = true;
      if (c !== 'view') continue;
      views = true;
      if (!now) { this.tabs = this.tabs.filter(t => t !== id); this.cams.delete(id); }
      for (const p of this.panes) if (p.viewId === id) { p.stale = true; if (now) p.lastView = now; }
    }
    if (views) for (const p of this.panes) if (!this.doc.has(p.viewId)) this.swap(p, this.tabs.find(t => !this.panes.some(q => q.viewId === t)) || this.doc.first('view', v => v.kind !== 'schedule')?.id);
    if (lost) this.emit('sel');
    if (views) this.emit('view');
    this.uiDirty = true;
    this.invalidate('state');
  }

  // ---- Views on screen ----

  makePane(id) {
    const v = this.doc.get(id);
    return v?.kind === 'schedule' ? new TablePane(this, id) : new Pane(this, id);
  }
  swap(pane, id) {
    if (!this.doc.has(id)) return pane;
    const i = this.panes.indexOf(pane), table = this.doc.get(id).kind === 'schedule';
    if (!!pane.table === table) { pane.show(id); return pane; }
    const next = this.makePane(id);
    if (pane.cam) this.cams.set(pane.viewId, pane.cam.save());
    pane.close(); this.panes[i] = next;
    if (this.active === pane) this.active = next;
    return next;
  }
  openView(id, pane = this.active) {
    const v = this.doc.get(id);
    if (!v) return;
    const there = this.panes.find(p => p.viewId === id);
    if (there) { this.activate(there); return; }
    pane = this.swap(pane, id);
    if (!this.tabs.includes(id)) { const i = this.tabs.indexOf(this.lastTab); this.tabs.splice(i < 0 ? this.tabs.length : i + 1, 0, id); }
    this.reveal = null; this.setHover(null);
    this.activate(pane, true);
    this.layout();
  }
  activate(pane, force) {
    if (this.active === pane && !force) return;
    this.active = pane; this.lastTab = pane.viewId;
    if (pane.view.level && this.doc.has(pane.view.level)) this.level = pane.view.level;
    this.emit('view');
    if (this.tool && !this.tool.fits(pane)) this.setTool(null);
    this.invalidate('ink');
  }
  closeTab(id) {
    if (this.tabs.length < 2) return;
    const i = this.tabs.indexOf(id);
    this.tabs = this.tabs.filter(t => t !== id);
    const pane = this.panes.find(p => p.viewId === id);
    if (pane) {
      const next = [this.tabs[i], this.tabs[i - 1], ...this.tabs].find(t => t && !this.panes.some(p => p.viewId === t));
      if (next) this.swap(pane, next); else if (this.panes.length > 1) { pane.close(); this.panes = this.panes.filter(p => p !== pane); this.active = this.panes[0]; }
      this.layout();
    }
    this.activate(this.active, true);
  }
  /** Two views side by side, or back to one. */
  tile(on = this.panes.length < 2) {
    if (on && this.panes.length < 2) {
      const flat = this.active.kind !== '3d', other = this.tabs.find(t => t !== this.active.viewId && (this.doc.get(t).kind === '3d') === flat) || (flat ? this.doc.first('view', v => v.kind === '3d' && !v.eye) : this.doc.first('view', v => v.kind === 'plan'))?.id;
      if (!other || other === this.active.viewId) return;
      if (!this.tabs.includes(other)) this.tabs.push(other);
      this.panes.push(this.makePane(other));
      for (const p of this.panes) p.toFit = p.toFit || p.flat;
    } else if (!on && this.panes.length > 1) {
      for (const p of this.panes) if (p !== this.active) { if (p.cam) this.cams.set(p.viewId, p.cam.save()); p.close(); }
      this.panes = [this.active];
    }
    this.layout(); this.emit('view');
  }
  layout() {
    const { stage, ink } = this.els, w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = w; this.h = h; this.dpr = dpr;
    this.gl.resize(w, h, dpr);
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (ink.width !== W || ink.height !== H) { ink.width = W; ink.height = H; }
    if (!this.doc) return;
    if (this.panes.length === 1) this.panes[0].resize({ x: 0, y: 0, w, h });
    else if (w > h * 0.9) { const a = Math.round((w - 1) / 2); this.panes[0].resize({ x: 0, y: 0, w: a, h }); this.panes[1].resize({ x: a + 1, y: 0, w: w - a - 1, h }); }
    else { const a = Math.round((h - 1) / 2); this.panes[0].resize({ x: 0, y: 0, w, h: a }); this.panes[1].resize({ x: 0, y: a + 1, w, h: h - a - 1 }); }
    this.emit('layout');
    // Draw now: a resized canvas is blank until it is drawn again.
    this.dirty.draw = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.frame();
  }
  paneAt(x, y) { return this.panes.find(p => x >= p.rect.x && y >= p.rect.y && x < p.rect.x + p.rect.w && y < p.rect.y + p.rect.h); }

  /** The level new things go on. */
  workLevel() {
    if (this.level && this.doc.has(this.level)) return this.level;
    const l = this.doc.levels();
    return (l.find(l => Math.abs(l.z) < 0.01) || l[0])?.id;
  }
  levelAbove(id) { const z = this.doc.z(id); return this.doc.levels().find(l => l.z > z + 0.5)?.id || null; }
  /** What views are fitted to: the building, or everything where nothing stands far from it. */
  get main() { return this.doc.project.main || this.model.box; }
  world() {
    if (this.worldBox) return this.worldBox;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const g of this.model.geo.values()) if (!g.room) for (let k = 0; k < 3; k++) { if (g.box[k] < b[k]) b[k] = g.box[k]; if (g.box[k + 3] > b[k + 3]) b[k + 3] = g.box[k + 3]; }
    return this.worldBox = b[0] === Infinity ? [-8, -8, 0, 8, 8, 3] : b;
  }
  /** Which way the sun lies in a 3D view. */
  sun(v) {
    const s = v.sun;
    if (!s) return DAYLIGHT;
    const p = this.doc.project, lat = (p.lat ?? 45) * Math.PI / 180, day = (s.month - 1) * 30.4 + 21, dec = -0.4093 * Math.cos(2 * Math.PI * (day + 10) / 365), H = (s.hour - 12) * Math.PI / 12;
    const e = -Math.cos(dec) * Math.sin(H), n = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(H), z = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H), t = (p.north || 0) * Math.PI / 180;
    return V3.norm([e * Math.cos(t) - n * Math.sin(t), e * Math.sin(t) + n * Math.cos(t), Math.max(0.07, z)]);
  }
  markAt(v) {
    const b = this.main || [-5, -5, 0, 5, 5, 3], F = FACING[v.dir];
    return v.mark || [(b[0] + b[3]) / 2 - F[0] * ((b[3] - b[0]) / 2 + 4), (b[1] + b[4]) / 2 - F[1] * ((b[4] - b[1]) / 2 + 4)];
  }

  // ---- Selection ----

  select(ids, how = 'only') {
    const was = [...this.sel].join();
    if (how === 'only') this.sel = new Set(ids);
    else for (const id of ids) how === 'toggle' && this.sel.has(id) ? this.sel.delete(id) : how === 'remove' ? this.sel.delete(id) : this.sel.add(id);
    for (const id of this.sel) if (!this.doc.has(id)) this.sel.delete(id);
    if ([...this.sel].join() === was) return;
    this.emit('sel'); this.invalidate('state');
  }
  get picked() { return [...this.sel].map(id => this.doc.get(id)).filter(Boolean); }
  setHover(id) { if (this.hover === id) return; this.hover = id; this.invalidate('hover'); }
  /** "Wall" or "3 walls" or "5 items". */
  nameOf(ids) {
    const l = [...ids].map(id => this.doc.get(id)).filter(Boolean);
    if (!l.length) return '';
    const c = new Set(l.map(e => e.cat === 'view' ? 'view' : categoryOf(e, this.doc)));
    if (l.length === 1) return l[0].cat === 'view' ? l[0].name : CATEGORIES[[...c][0]]?.one || 'Item';
    return c.size === 1 && CATEGORIES[[...c][0]] ? l.length + ' ' + CATEGORIES[[...c][0]].name.toLowerCase() : l.length + ' items';
  }

  // ---- Tools and changes ----

  setTool(t) {
    if (this.tool === t && t) return;
    const old = this.tool;
    this.tool = null;
    old?.stop();
    if (this.doc?.tx) this.doc.cancel();
    this.ghost = null;
    this.tool = t || this.pointer || null;
    this.tool?.start();
    this.emit('tool'); this.invalidate('state');
  }
  start(t) { start(this, t); }
  run(name, at) { if (COMMANDS[name]?.tool) this.last = name; run(this, name, at); }
  zoomTo(ids, pane = this.active) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const id of ids) { const g = this.model.geo.get(id); if (g) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], g.box[k]); b[k + 3] = Math.max(b[k + 3], g.box[k + 3]); } }
    if (b[0] === Infinity || pane.table) return;
    const m = Math.max(0.8, 0.25 * Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]));
    if (!pane.flat) { pane.cam.fit(b.map((v, i) => i < 3 ? v - m * 0.5 : v + m * 0.5)); this.invalidate(); return; }
    const p = [0, 1, 2, 3, 4, 5, 6, 7].map(i => pane.cam.page([b[(i & 1) * 3], b[(i >> 1 & 1) * 3 + 1], b[(i >> 2) * 3 + 2]])), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    pane.fit([Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m]);
  }
  edit(label, f) { this.tool?.drop(); return this.doc.edit(label, f); }
  undo() { this.tool?.drop(); const l = this.doc.undo(); this.fresh.clear(); if (l) this.emit('note', 'Undid ' + l.toLowerCase()); }
  redo() { this.tool?.drop(); const l = this.doc.redo(); this.fresh.clear(); if (l) this.emit('note', 'Redid ' + l.toLowerCase()); }

  // ---- Drawing ----

  invalidate(what = 'draw') {
    this.dirty[what] = true;
    if (!this.raf) this.raf = requestAnimationFrame(() => this.frame());
  }
  frame() {
    this.raf = 0;
    if (!this.doc) return;
    const d = this.dirty, t0 = performance.now();
    this.dirty = {};
    const geo = this.geoIds.size + this.geoGone.size > 0;
    if (geo) { this.gl.tidy(); this.gl.sync(); }
    for (const p of this.panes) {
      if (p.table) { if (d.state) p.refresh(); continue; }
      let cuts = d.state;
      if (p.stale) { p.setup(); p.fresh = true; p.stale = false; }
      if (geo && p.kind === 'elevation') { p.setup(); p.fresh = true; }
      if (p.fresh) { p.recut(); p.fresh = false; cuts = true; } else if (geo) { p.recut(this.geoIds, this.geoGone); cuts = true; }
      if (cuts || d.hover) p.refresh();
      if (cuts) p.pushCuts();
      if (d.draw || d.hover || cuts || this.loupe) p.draw();
    }
    this.geoIds.clear(); this.geoGone.clear();
    if (d.draw) this.emit('drawn');
    this.drawInk();
    this.took = performance.now() - t0;
    if (this.uiDirty) { this.uiDirty = false; this.emit('doc'); }
    if (this.fresh.size && !this.doc.tx) {
      const n = this.fresh.size; this.fresh.clear();
      this.emit('note', n > 1 ? `${n} walls are plain now, without the outlines they had in Revit` : 'That wall is plain now, without the outline it had in Revit', { label: 'Undo', run: () => this.undo() });
    }
  }
  drawInk() {
    const { ctx: c, dpr } = this;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, this.w, this.h);
    for (const p of this.panes) {
      if (p.table) continue;
      c.save(); c.translate(p.rect.x, p.rect.y); c.beginPath(); c.rect(0, 0, p.rect.w, p.rect.h); c.clip();
      const pen = drawNotes(c, p);
      this.tool?.draw(pen, p);
      if (this.temp && !this.temp.quiet) { c.strokeStyle = theme.accent; c.lineWidth = 3; c.strokeRect(1.5, 1.5, p.rect.w - 3, p.rect.h - 3); }
      if (this.reveal === p) { c.strokeStyle = theme.red; c.lineWidth = 3; c.strokeRect(1.5, 1.5, p.rect.w - 3, p.rect.h - 3); }
      c.restore();
    }
    if (this.panes.length > 1) {
      const a = this.active.rect; c.strokeStyle = theme.accent; c.lineWidth = 2; c.strokeRect(a.x + 1, a.y + 1, a.w - 2, a.h - 2);
    }
    if (this.loupe) this.drawLoupe(c);
  }
  /** A magnified look at what is under a finger, held clear of it. */
  drawLoupe(c) {
    const { x, y } = this.loupe, R = 58, k = 2, { dpr } = this, up = y > R * 2 + 46, cx = Math.max(R + 6, Math.min(this.w - R - 6, x)), cy = up ? y - R - 44 : y + R + 52, s = R / k;
    c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
    c.fillStyle = theme.paper; c.fillRect(cx - R, cy - R, R * 2, R * 2);
    c.drawImage(this.els.gl, (x - s) * dpr, (y - s) * dpr, s * 2 * dpr, s * 2 * dpr, cx - R, cy - R, R * 2, R * 2);
    c.drawImage(this.els.ink, (x - s) * dpr, (y - s) * dpr, s * 2 * dpr, s * 2 * dpr, cx - R, cy - R, R * 2, R * 2);
    c.restore(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.strokeStyle = theme.ink; c.lineWidth = 2; c.stroke();
    c.beginPath(); c.moveTo(cx - 7, cy); c.lineTo(cx + 7, cy); c.moveTo(cx, cy - 7); c.lineTo(cx, cy + 7); c.strokeStyle = theme.accent; c.lineWidth = 1.5; c.stroke();
  }

  /** A picture of a view, off screen. `cam` overrides where it looks from. */
  shoot(viewId, w, h, { notes = true, dpr = 1, cam, box, style } = {}) {
    const out = document.createElement('canvas'), W = Math.round(w * dpr), H = Math.round(h * dpr), keep = [this.w, this.h, this.dpr], hold = { sel: this.sel, hover: this.hover, temp: this.temp, reveal: this.reveal, active: this.active };
    out.width = W; out.height = H;
    const real = this.doc.get(viewId);
    if (!real || real.kind === 'schedule') return null;
    Object.assign(this, { sel: new Set(), hover: null, temp: null, reveal: null });
    const pane = new Pane(this, viewId);
    try {
      if (style) pane.override = style;
      pane.resize({ x: 0, y: 0, w, h });
      if (cam) pane.cam.load(cam); else pane.fit(box);
      this.gl.resize(w, h, dpr); this.gl.sync();
      pane.recut(); pane.refresh(); pane.pushCuts(); pane.draw();
      const c = out.getContext('2d');
      c.drawImage(this.els.gl, 0, 0);
      if (notes) { c.setTransform(dpr, 0, 0, dpr, 0, 0); drawNotes(c, pane); }
    } finally {
      pane.close();
      Object.assign(this, hold); [this.w, this.h, this.dpr] = keep;
      this.gl.resize(this.w, this.h, this.dpr);
      for (const p of this.panes) if (!p.table) p.draw();
    }
    return out;
  }
}

/** A schedule on screen. The table itself is built by whoever listens for 'layout'. */
class TablePane {
  constructor(app, id) { this.app = app; this.table = true; this.flat = false; this.rect = { x: 0, y: 0, w: 1, h: 1 }; this.el = document.createElement('div'); this.el.className = 'table-pane'; app.els.stage.append(this.el); this.show(id); }
  get view() { return this.app.doc.get(this.viewId) || this.lastView; }
  get kind() { return 'schedule'; }
  get level() { return this.app.workLevel(); }
  show(id) { this.viewId = id; this.lastView = this.app.doc.get(id); this.app.emit('table', this); }
  resize(r) { this.rect = r; Object.assign(this.el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }); this.app.emit('table', this); }
  refresh() { this.app.emit('table', this); }
  fit() {} draw() {}
  close() { this.el.remove(); }
}

const DAYLIGHT = V3.norm([-0.45, -0.6, 0.75]);
function stored() { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } }
