// Tools that add things to the building.
import { rayPlane } from '../camera.js';
import { drawCamera, drawDim, drawSight } from '../draw2d.js';
import * as E from '../edit.js';
import { area, dist, dot, inside, left, mad, mid, nearest, sub, unit } from '../geom.js';
import { dimAt, dimsFor, drawDims } from '../handles.js';
import { lineNear, linesIn } from '../lines.js';
import { gableEnds } from '../roofs.js';
import { wallNear } from '../snap.js';
import { theme } from '../theme.js';
import * as U from '../units.js';
import { PointTool, Tool, drawGuides, drawSnap, label } from './base.js';
import { settleOnWall } from './select.js';

const ANY = ['plan', 'ceiling', '3d', 'section', 'elevation'], FLAT = ['plan', 'ceiling', 'section', 'elevation'];
const imp = t => U.imperial(t.units), size = (t, metric, feet) => imp(t) ? feet * 0.3048 : metric;

/** The dimensions of what was placed last stay on show, ready to be corrected. */
const Fixes = Base => class extends Base {
  tapDim(e) {
    const h = this.shown === e.pane && this.dims && dimAt(this.dims, e.x, e.y);
    if (!h) return false;
    const { app } = this, r = e.pane.rect, was = this.last;
    app.ask({ x: h.at[0] + r.x, y: h.at[1] + r.y, centre: true, value: U.length(h.dim.v, this.units), label: 'Distance', ok: s => { const v = U.parseLength(s, this.units); if (!isFinite(v) || v < 0) return false; app.edit('Change dimension', () => h.dim.set(v)); this.fixed?.(was); this.changed(); } });
    return true;
  }
  drawLast(pen, pane) {
    this.dims = []; this.shown = pane;
    const e = this.last && this.doc.get(this.last);
    if (e && pane === this.app.active && !this.press) this.dims = drawDims(pen, dimsFor(this.app, pane, e), this.units);
  }
  down(e) { this.skip1 = this.tapDim(e); if (!this.skip1) super.down(e); }
  move(e) { if (!this.skip1) super.move(e); }
  up(e) { if (this.skip1) { this.skip1 = false; return; } super.up(e); }
  double(e) { if (this.skip1) { this.skip1 = false; return; } super.double(e); }
};

const levelsAbove = (doc, id) => { const z = doc.z(id); return doc.levels().filter(l => l.z > z + 0.1); };

// ---- Walls ----

export class WallTool extends Fixes(PointTool) {
  constructor(app, o = {}) { super(app, { name: 'wall', label: 'Wall', want: Infinity, filter: t => t.kind !== 'curtain', chain: [], ...o }); }
  prompt() {
    if (this.from) return this.memo('mode', 'line') === 'rect' ? 'Tap the opposite corner' : 'Tap the next point, or type a length';
    return this.memo('mode', 'line') === 'rect' ? 'Tap one corner, or drag across' : 'Tap where the wall starts, or drag it out';
  }
  top(lv) { const t = this.memo('top', 'next'); if (t === 'next') return this.app.levelAbove(lv); return t && this.doc.has(t) && this.doc.z(t) > this.doc.z(lv) + 0.05 ? t : null; }
  spec() {
    const lv = this.pane.level, top = this.top(lv), t = this.typeFor('wall', this.filter);
    if (this.below) return { cat: 'wall', type: t.id, level: lv, base: -this.memo('deep', size(this, 1, 3)), top: lv, topOff: 0, loc: 'center' };
    return { cat: 'wall', type: t.id, level: lv, base: 0, loc: this.memo('loc', 'center'), ...(top ? { top, topOff: 0 } : { h: this.memo('h', size(this, 3, 10)) }), ...(this.flip ? { flip: true } : {}) };
  }
  typeFor(of, f) { const id = this.app.types[this.name], t = id && this.doc.get(id); return t && f(t) ? t : super.typeFor(of, f); }
  setType(of, id) { this.app.types[this.name] = id; this.preview(); this.changed(); }
  options() {
    const lv = this.app.active?.level, top = this.top(lv), o = [this.typeOption('wall', this.filter)];
    o.push({ kind: 'seg', label: 'Draw', value: this.memo('mode', 'line'), options: [['line', 'Line', 'line'], ['rect', 'Rectangle', 'rect']], set: v => { this.cancel(); this.setMemo('mode', v); } });
    if (this.below) o.push({ kind: 'length', label: 'Depth', value: this.memo('deep', size(this, 1, 3)), set: v => v > 0 && this.setMemo('deep', v) });
    else {
      o.push({ kind: 'select', label: 'Up to', value: top || '', options: [...levelsAbove(this.doc, lv).map(l => [l.id, l.name]), ['', 'Set height']], set: v => this.setMemo('top', v === '' ? null : +v) });
      if (!top) o.push({ kind: 'length', label: 'Height', value: this.memo('h', size(this, 3, 10)), set: v => v > 0 && this.setMemo('h', v) });
      o.push({ kind: 'select', label: 'Line at', value: this.memo('loc', 'center'), options: [['center', 'Centre'], ['outer', 'Outside face'], ['inner', 'Inside face']], set: v => this.setMemo('loc', v) });
    }
    if (this.memo('mode', 'line') === 'line') o.push({ kind: 'check', label: 'Chain', value: this.memo('chain', true), set: v => this.setMemo('chain', v) });
    o.push({ kind: 'button', label: 'Flip side', icon: 'flip', run: () => this.key(' ') }, ...this.lengthOption());
    if (this.from) o.push({ kind: 'button', label: 'Done', icon: 'check', primary: true, run: () => this.cancel() });
    return o;
  }
  runs(a, b) {
    if (this.memo('mode', 'line') !== 'rect') return [[a, b]];
    const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])], c = [[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
    return x1 - x0 < 0.05 || y1 - y0 < 0.05 ? [] : c.map((p, i) => [p, c[(i + 1) % 4]]); // clockwise, so the outside faces out
  }
  build(a, b) { return this.runs(a, b).map(([p, q]) => this.doc.add({ ...this.spec(), a: p, b: q })); }
  preview() {
    const { from, cur } = this;
    if (!from || !cur || dist(from, cur.p) < 0.02) { this.drop(); return; }
    this.app.ghost = null;
    const ids = this.live(() => this.build(from, cur.p));
    this.app.ghost = new Set(ids);
  }
  find(e) { const s = super.find(e); if (this.memo('mode', 'line') === 'rect' && this.from && s && !s.kind) { const p = e.pane.pointAt(e.x, e.y), k = U.step(this.units, e.pane.flat ? e.pane.cam.ppm : e.pane.cam.pxPerM(p)); s.p = [0, 1].map(i => this.from[i] + Math.round((p[i] - this.from[i]) / k) * k); s.guides = []; } return s; }
  push(p) {
    const { from } = this;
    if (!from) { this.pts = [p]; this.chain = []; this.begun = p; this.last = null; this.changed(); return; }
    if (dist(from, p) < 0.02) { this.cancel(); return; }
    const rect = this.memo('mode', 'line') === 'rect', closes = !rect && this.chain.length > 1 && dist(p, this.begun) < 0.013;
    this.app.ghost = null;
    const ids = this.live(() => {
      const made = this.build(from, p);
      if (closes) { // now it is clear which side is outside
        const all = [...this.chain, ...made].filter(id => this.doc.has(id));
        if (area(all.map(id => this.doc.get(id).a)) > 0 !== !!this.flip) for (const id of all) this.doc.set(id, { flip: !this.doc.get(id).flip });
      }
      return made;
    });
    this.keep(rect ? 'Walls' : 'Wall');
    this.chain.push(...ids); this.last = rect ? null : ids[0]; this.lock = null;
    this.pts = !rect && !closes && this.memo('chain', true) ? [p] : [];
    this.changed();
  }
  /** Its length was corrected: carry on from the new end. */
  fixed(id) { if (this.pts.length && this.doc.has(id)) this.pts = [this.doc.get(id).b]; }
  double(e) { this.up(e); this.cancel(); }
  key(k) {
    if (k === ' ') { this.flip = !this.flip; this.preview(); this.changed(); return true; }
    if (k === 'Enter' && this.from) { this.cancel(); return true; }
    return super.key(k);
  }
  dirs() { const w = this.last && this.doc.get(this.last); return w ? [sub(w.b, w.a)] : []; }
  draw(pen, pane) { this.drawLast(pen, pane); super.draw(pen, pane); }
}

// ---- Things in walls ----

export class HostedTool extends Fixes(Tool) {
  constructor(app, o) { super(app, { where: ANY, ...o }); }
  prompt() { return this.short ? 'That wall is too short for this' : 'Tap a wall to place it' + (this.name === 'door' ? '. Space swaps the hinge side' : ''); }
  options() {
    const o = [this.typeOption(this.name)], t = this.typeFor(this.name);
    if (this.name !== 'door') o.push({ kind: 'length', label: 'Sill', value: this.sill(t), set: v => v >= 0 && this.setMemo('sill' + t.id, v) });
    if (this.name !== 'opening') o.push({ kind: 'button', label: this.name === 'door' ? 'Swap hinge' : 'Flip', icon: 'flip', run: () => this.key(' ') });
    return o;
  }
  sill(t) { return this.memo('sill' + t.id, t.sill || 0); }
  spot(e) {
    const { app } = this, { pane } = e;
    let w, d, side;
    if (pane.isPlan) {
      const p = pane.pointAt(e.x, e.y), n = wallNear(app, [p[0], p[1]], pane.level, (e.touch ? 46 : 30) / pane.cam.ppm);
      if (!n) return null;
      ({ w, d, side } = n);
    } else {
      const hit = pane.pick(e.x, e.y, e.touch ? 12 : 3).map(h => h.e.host ? this.doc.get(h.e.host) : h.e).find(h => h?.cat === 'wall' && h.a);
      if (!hit) return null;
      const u = unit(sub(hit.b, hit.a)), n = left(u), ray = pane.cam.ray(e.x, e.y), q = rayPlane(ray, [n[0], n[1], 0], dot(hit.a, n));
      if (!q) return null;
      w = hit; d = dot(sub([q[0], q[1]], hit.a), u); side = (ray.d[0] * n[0] + ray.d[1] * n[1] < 0 ? 1 : -1) * (hit.flip ? -1 : 1);
    }
    const t = this.typeFor(this.name), k = t.w / 2;
    this.short = dist(w.a, w.b) < t.w;
    if (this.short) return null;
    return { w, d: settleOnWall(app, w, d, k, 12 / (pane.flat ? pane.cam.ppm : 60), -1, e.alt), side };
  }
  place(at) {
    const t = this.typeFor(this.name), { doc } = this, inn = at.side < 0;
    // On a flipped side the hinge would jump across; keep it where it looks to be.
    return doc.add({ cat: this.name, type: t.id, host: at.w.id, d: at.d, sill: this.name === 'door' ? 0 : this.sill(t), ...(this.name === 'opening' ? {} : { mark: E.nextMark(doc, this.name) }), ...(this.hand ? { flipX: true } : {}), ...(this.name === 'door' && inn ? { flipY: true } : this.name === 'window' && this.turned ? { flipY: true } : {}) });
  }
  down(e) { super.down(e); if (this.skip1) return; this.press = true; this.track(e); }
  move(e) { if (!this.skip1) this.track(e); }
  track(e) {
    const s = this.short;
    this.app.ghost = null;
    this.at = this.spot(e); this.ev = e;
    if (this.at) { const id = this.live(() => this.place(this.at)); this.app.ghost = new Set([id]); this.made = id; } else this.drop();
    if (e.touch && this.press) this.app.loupe = { x: e.X, y: e.Y };
    if (s !== this.short) this.changed();
    this.app.invalidate('ink');
  }
  up(e) {
    if (this.skip1) { this.skip1 = false; return; }
    this.press = false; this.track(e); this.app.loupe = null;
    if (!this.at) { this.drop(); return; }
    this.keep(this.label); this.last = this.made; this.changed();
  }
  abort() { this.press = false; this.app.loupe = null; this.drop(); }
  leave() { this.drop(); }
  key(k) { if (k !== ' ') return false; if (this.name === 'window') this.turned = !this.turned; else this.hand = !this.hand; if (this.ev && this.app.ghost) this.track(this.ev); this.changed(); return true; }
  draw(pen, pane) {
    if (!this.app.ghost) { this.drawLast(pen, pane); return; }
    const e = this.doc.get(this.made);
    this.dims = [];
    if (e && pane === this.app.active) drawDims(pen, dimsFor(this.app, pane, e), this.units);
  }
}

// ---- Loose things ----

export class ComponentTool extends Fixes(Tool) {
  constructor(app, o) { super(app, { name: 'component', label: 'Component', turn: 0, ...o }); }
  prompt() { return 'Tap to place it. Space turns it'; }
  type() { return this.typeFor('component'); }
  options() {
    const t = this.type();
    return [this.typeOption('component'), { kind: 'check', label: 'Against walls', value: this.memo('hug', true), set: v => this.setMemo('hug', v) },
      { kind: 'length', label: 'Raise', value: this.off(t), set: v => isFinite(v) && this.setMemo('off' + t.id, v) }, { kind: 'button', label: 'Turn', icon: 'rotate', run: () => this.key(' ') }];
  }
  off(t) {
    const m = this.memo('off' + t.id);
    if (m !== undefined) return m;
    if (!t.hang) return 0;
    const lv = this.app.active?.level, up = this.app.levelAbove(lv);
    return Math.max(0, (up ? this.doc.z(up) - this.doc.z(lv) - 0.35 : 2.5) - t.h);
  }
  spot(e) {
    const { app } = this, { pane } = e, raw = pane.pointAt(e.x, e.y), t = this.type();
    if (!raw) return null;
    const p = [raw[0], raw[1]], ppm = pane.flat ? pane.cam.ppm : pane.cam.pxPerM(raw);
    if (this.memo('hug', true) && !e.alt && !t.hang && !['planting', 'entourage', 'lighting'].includes(t.group)) { const h = E.hug(app, p, { w: t.w, d: t.d || t.w }, pane.level, Math.min(0.5, 26 / ppm), { tol: 14 / ppm }); if (h) return { at: h.at, rot: h.rot + this.turn }; }
    const s = app.snap.find(pane, e.x, e.y, { touch: e.touch, free: e.alt });
    return s && { at: s.p, rot: this.turn, s };
  }
  down(e) { super.down(e); if (this.skip1) return; this.press = true; this.track(e); }
  move(e) { if (!this.skip1) this.track(e); }
  track(e) {
    this.app.ghost = null; this.ev = e; this.pane = e.pane;
    this.at = this.spot(e);
    if (this.at) { const id = this.live(() => this.place()); this.app.ghost = new Set([id]); this.made = id; } else this.drop();
    if (e.touch && this.press) this.app.loupe = { x: e.X, y: e.Y };
    this.app.invalidate('ink');
  }
  place() { const t = this.type(); return this.doc.add({ cat: 'component', type: t.id, level: this.pane.level, at: this.at.at, rot: this.at.rot, off: this.off(t) }); }
  up(e) { if (this.skip1) { this.skip1 = false; return; } this.press = false; this.track(e); this.app.loupe = null; if (!this.at) return; this.keep(this.label); this.last = this.made; this.changed(); }
  abort() { this.press = false; this.app.loupe = null; this.drop(); }
  leave() { this.drop(); }
  key(k) { if (k !== ' ') return false; this.turn = (this.turn + Math.PI / 2) % (Math.PI * 2); if (this.ev && this.app.ghost) this.track(this.ev); return true; }
  draw(pen, pane) {
    if (!this.app.ghost) { this.drawLast(pen, pane); return; }
    this.dims = [];
    if (pane !== this.app.active) return;
    if (this.at?.s) { drawGuides(pen, this.at.s); if (this.at.s.kind) drawSnap(pen, this.at.s); }
    const e = this.doc.get(this.made); if (e) drawDims(pen, dimsFor(this.app, pane, e), this.units);
  }
}
export class ColumnTool extends ComponentTool {
  constructor(app, o) { super(app, { name: 'column', label: 'Column', ...o }); }
  prompt() { return 'Tap to place it. It snaps to grid crossings and walls'; }
  type() { return this.typeFor('column', this.filter); }
  options() { return [this.typeOption('column', this.filter), { kind: 'button', label: 'Turn', icon: 'rotate', run: () => this.key(' ') }, ...(this.doc.count('grid') > 1 ? [{ kind: 'button', label: 'On every crossing', icon: 'grid', run: () => this.all() }] : [])]; }
  spot(e) { const s = this.app.snap.find(e.pane, e.x, e.y, { touch: e.touch, free: e.alt }); return s && { at: s.p, rot: this.turn, s }; }
  spec(at) { const lv = this.pane.level, top = this.app.levelAbove(lv); return { cat: 'column', type: this.type().id, level: lv, base: 0, at, rot: this.turn, ...(top ? { top, topOff: 0 } : { h: size(this, 3, 10) }) }; }
  place() { return this.doc.add(this.spec(this.at.at)); }
  all() {
    const { app } = this; this.pane = app.active; this.drop();
    const pts = app.snap.index(this.pane.level).pts.filter(p => p.kind === 'cross'), there = this.doc.of('column').filter(c => c.level === this.pane.level && c.at);
    const n = app.edit('Columns on grid', () => pts.filter(p => !there.some(c => dist(c.at, p.p) < 0.1)).map(p => this.doc.add(this.spec(p.p)))).length;
    app.emit('note', n ? `Added ${n} column${n > 1 ? 's' : ''}` : 'Every crossing already has a column');
  }
}

export class StairTool extends PointTool {
  constructor(app, o) { super(app, { name: 'stair', label: 'Stair', ...o }); }
  prompt() { return this.from ? 'Tap which way it goes up' : 'Tap the foot of the stair'; }
  options() {
    const t = this.typeFor('stair'), rails = this.doc.types('railing');
    return [this.typeOption('stair'), { kind: 'seg', label: 'Shape', value: this.memo('shape', 'straight'), options: [['straight', 'Straight', 'stairI'], ['L', 'L', 'stairL'], ['U', 'U', 'stairU']], set: v => this.setMemo('shape', v) },
      { kind: 'length', label: 'Width', value: this.memo('w', t.w), set: v => v > 0.3 && this.setMemo('w', v) },
      { kind: 'select', label: 'Railing', value: this.memo('rail', rails[0]?.id) || '', options: [['', 'None'], ...rails.map(r => [r.id, r.name])], set: v => this.setMemo('rail', v ? +v : null) },
      ...(this.memo('shape', 'straight') === 'straight' ? [] : [{ kind: 'button', label: 'Turn the other way', icon: 'flip', run: () => this.key(' ') }])];
  }
  spec(at, rot) {
    const lv = this.pane.level, top = this.app.levelAbove(lv), rail = this.memo('rail', this.doc.types('railing')[0]?.id);
    return { cat: 'stair', type: this.typeFor('stair').id, level: lv, base: 0, at, rot, shape: this.memo('shape', 'straight'), flip: !!this.flip, w: this.memo('w', this.typeFor('stair').w), ...(top ? { top, topOff: 0 } : { h: size(this, 3, 10) }), ...(rail ? { rail, rails: 'both' } : {}) };
  }
  heading(p) { return this.from && dist(this.from, p) > 0.05 ? Math.atan2(p[1] - this.from[1], p[0] - this.from[0]) : this.memo('rot', Math.PI / 2); }
  preview() { const { cur } = this; if (!cur) { this.drop(); return; } this.app.ghost = null; const id = this.live(() => this.doc.add(this.spec(this.from || cur.p, this.heading(cur.p)))); this.app.ghost = new Set([id]); }
  finish(pts) { const rot = Math.atan2(pts[1][1] - pts[0][1], pts[1][0] - pts[0][0]); this.app.ghost = null; const id = this.live(() => this.doc.add(this.spec(pts[0], rot))); this.keep('Stair'); this.app.memo.stair.rot = rot; this.app.setTool(null); this.app.select([id]); }
  setMemo(k, v) { super.setMemo(k, v); if (this.cur) this.preview(); }
  start() { this.app.memo.stair = this.app.memo.stair || {}; }
  key(k) { if (k === ' ') { this.flip = !this.flip; if (this.cur) this.preview(); return true; } return false; }
}

// ---- Floors, ceilings and roofs ----

const NOUN = { floor: 'Floor', ceiling: 'Ceiling', roof: 'Roof' };
export class SlabTool extends PointTool {
  constructor(app, o) { super(app, { label: NOUN[o.name], want: Infinity, band: true, ...o }); }
  get mode() { return this.memo('mode', this.name === 'ceiling' ? 'room' : 'all'); }
  get picks() { return this.mode === 'all' || this.mode === 'room'; }
  /** Until a type is chosen: a ground slab where nothing is underneath, a floor on joists where something is. */
  start() {
    const { app, doc } = this;
    if (this.name !== 'floor' || app.types.floor) return;
    const z = doc.z(app.active.level), t = doc.levels().some(l => l.z < z - 1 && this.model.wallsAt(l.id).length) ? null : doc.types('floor').find(t => /ground|slab/i.test(t.name) && !t.site && t.layers?.some(y => y.role === 'insulation'));
    this.auto = t?.id;
  }
  typeFor(of, f) { return (!this.app.types.floor && of === 'floor' && this.auto && this.doc.get(this.auto)) || super.typeFor(of, f); }
  prompt() {
    if (this.picks) return this.none ? 'No walls close off this spot. Draw the outline instead' : this.mode === 'all' ? 'Tap inside the building to follow its walls' : 'Tap inside a room';
    if (this.mode === 'rect') return this.from ? 'Tap the opposite corner' : 'Tap one corner, or drag across';
    return this.pts.length > 2 ? 'Tap the first point again to close it, or Done' : 'Tap each corner';
  }
  options() {
    const o = [this.typeOption(this.name)], modes = [['all', this.name === 'roof' ? 'Over walls' : 'Whole floor', 'outline'], ['room', 'One room', 'room'], ['rect', 'Rectangle', 'rect'], ['poly', 'Outline', 'poly']];
    o.push({ kind: 'seg', label: 'By', value: this.mode, options: this.name === 'roof' ? modes.filter(m => m[0] !== 'room') : modes, set: v => { this.pts = []; this.drop(); this.setMemo('mode', v); } });
    if (this.name === 'roof') {
      o.push({ kind: 'select', label: 'Shape', value: this.memo('form', 'gable'), options: [['gable', 'Gable'], ['hip', 'Hip'], ['shed', 'Single slope'], ['flat', 'Flat']], set: v => this.setMemo('form', v) });
      if (this.memo('form', 'gable') !== 'flat') o.push({ kind: 'number', label: 'Pitch', suffix: '°', value: +this.memo('pitch', 35).toFixed(1), min: 1, max: 75, set: v => v > 0 && v < 80 && this.setMemo('pitch', v) });
      o.push({ kind: 'length', label: 'Overhang', value: this.memo('over', size(this, 0.4, 1.5)), set: v => v >= 0 && this.setMemo('over', v) }, { kind: 'select', label: 'On', value: this.level(), options: this.doc.levels().map(l => [l.id, l.name]), set: v => this.setMemo('level', +v) }, { kind: 'check', label: 'Run walls up to it', value: this.memo('attach', true), set: v => this.setMemo('attach', v) });
    } else o.push({ kind: 'length', label: this.name === 'floor' ? 'Raise' : 'Height', value: this.off(), set: v => isFinite(v) && this.setMemo('off', v) });
    if (this.pts.length > 2) o.push({ kind: 'button', label: 'Done', icon: 'check', primary: true, run: () => this.close() });
    return o;
  }
  off() { return this.memo('off', this.name === 'ceiling' ? size(this, 2.5, 8) : 0); }
  level() {
    if (this.name !== 'roof') return this.app.active.level;
    const m = this.memo('level');
    if (m && this.doc.has(m)) return m;
    // A roof belongs on top of the walls, not on the floor being looked at.
    const lv = this.app.active.level, tops = this.model.wallsAt(lv).map(w => w.z1), z = tops.length ? Math.max(...tops) : -Infinity;
    return this.doc.levels().find(l => Math.abs(l.z - z) < 0.05)?.id || this.app.levelAbove(lv) || lv;
  }
  make(ring, holes = []) {
    const { doc, app } = this, poly = E.cleanRing(ring);
    if (!poly) return null;
    const base = { cat: this.name, type: this.typeFor(this.name).id, level: this.level(), off: this.name === 'roof' ? 0 : this.off(), poly, ...(holes.length ? { holes } : {}) };
    if (this.name !== 'roof') return doc.add(base);
    const form = this.memo('form', 'gable'), long = poly.reduce((b, p, i) => dist(p, poly[(i + 1) % poly.length]) > dist(poly[b], poly[(b + 1) % poly.length]) + 1e-6 ? i : b, 0);
    const id = doc.add({ ...base, form, slope: form === 'flat' ? 0 : Math.tan(this.memo('pitch', 35) * Math.PI / 180), overhang: this.memo('over', size(this, 0.4, 1.5)), gables: form === 'gable' ? gableEnds(poly) : form === 'shed' ? poly.map((_, i) => i).filter(i => i !== long) : [] });
    if (this.memo('attach', true) && form !== 'flat') attachWalls(app, id);
    return id;
  }
  /** What walls enclose the pointer. */
  ringAt(e) {
    const raw = e.pane.pointAt(e.x, e.y);
    if (!raw) return null;
    const p = [raw[0], raw[1]], lv = e.pane.level;
    if (this.mode === 'room') { const r = this.model.regionAt(p, lv); return r && { ring: r.poly, holes: r.holes }; }
    const under = this.doc.levels().some(l => l.z < this.doc.z(lv) - 1 && this.model.wallsAt(l.id).length), where = this.name === 'roof' || !under ? 'outside' : 'centre';
    const ring = this.model.outlinesOn(lv, where).find(r => inside(p, r));
    return ring && { ring, holes: [] };
  }
  track(e) {
    if (!this.picks) { super.track(e); return; }
    this.pane = e.pane; this.app.ghost = null;
    const r = this.ringAt(e), none = !r;
    this.ring = r;
    if (r) { const id = this.live(() => this.make(r.ring, r.holes)); this.made = id; this.app.ghost = id ? new Set([id]) : null; } else this.drop();
    if (none !== this.none) { this.none = none; this.changed(); }
    this.app.invalidate('ink');
  }
  preview() {
    if (this.picks) return;
    const { from, cur } = this, r = !from || !cur ? null : this.mode === 'rect' ? box(from, cur.p) : this.pts.length > 1 ? [...this.pts, cur.p] : null, ok = r && E.cleanRing(r);
    this.app.ghost = null;
    if (!ok || crosses(ok)) { this.drop(); return; }
    this.made = this.live(() => this.make(ok)); this.app.ghost = this.made ? new Set([this.made]) : null;
  }
  down(e) { if (this.picks) { this.press = [e.x, e.y]; this.track(e); } else super.down(e); }
  move(e) { if (this.picks) this.track(e); else super.move(e); }
  up(e) {
    if (!this.picks) { super.up(e); return; }
    if (!this.press) return;
    this.press = null; this.track(e);
    if (this.ring && this.made) this.done(); else this.app.emit('note', 'No walls close off this spot. Choose Rectangle or Outline to draw it');
  }
  push(p) {
    if (!this.from) { this.pts = [p]; this.changed(); return; }
    if (this.mode === 'rect') { const r = box(this.from, p); if (E.cleanRing(r)) { this.app.ghost = null; this.made = this.live(() => this.make(r)); this.done(); } this.pts = []; this.changed(); return; }
    if (this.pts.length > 2 && dist(p, this.pts[0]) < 0.02) { this.close(); return; }
    if (dist(this.from, p) > 0.01) this.pts.push(p);
    this.lock = null; this.changed();
  }
  find(e) {
    if (this.pts.length > 2 && !this.picks) { const a = e.pane.cam.toScreen([...this.pts[0], this.doc.z(e.pane.level)]); if (Math.hypot(a[0] - e.x, a[1] - e.y) < (e.touch ? 22 : 12)) return { p: this.pts[0], kind: 'end', guides: [] }; }
    const s = super.find(e);
    if (this.mode === 'rect' && this.from && s && !s.kind) { const p = e.pane.pointAt(e.x, e.y), k = U.step(this.units, e.pane.flat ? e.pane.cam.ppm : e.pane.cam.pxPerM(p)); s.p = [0, 1].map(i => this.from[i] + Math.round((p[i] - this.from[i]) / k) * k); s.guides = []; }
    return s;
  }
  close() { const r = E.cleanRing(this.pts); this.pts = []; if (!r || crosses(r)) { this.drop(); this.app.emit('note', 'That outline crosses itself'); this.changed(); return; } this.app.ghost = null; this.made = this.live(() => this.make(r)); this.done(); this.changed(); }
  done() { const id = this.made; this.keep(this.label); if (!id) return; if (this.name === 'roof') { this.app.setTool(null); this.app.select([id]); } this.app.emit('made', id); }
  double(e) { if (this.picks || this.mode === 'rect' || this.pts.length < 2) { this.up(e); return; } this.press = null; this.close(); }
  key(k) { if (k === 'Enter' && this.pts.length > 2) { this.close(); return true; } if (k === 'Backspace' && this.pts.length) { this.pts.pop(); this.preview(); this.changed(); return true; } return this.picks ? false : super.key(k); }
  draw(pen, pane) {
    if (pane !== this.pane) return;
    if (this.picks) { if (this.ring) pen.line(this.ring.ring.map(p => pen.at(p)), { close: true, color: theme.accent, w: 2 }); return; }
    if (this.mode === 'poly') this.pts.forEach((p, i) => { if (i) pen.line([pen.at(this.pts[i - 1]), pen.at(p)], { color: theme.accent, w: 2 }); });
    super.draw(pen, pane);
  }
}
const box = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
function crosses(r) {
  const n = r.length, c = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (i === 0 && j === n - 1) continue; const [a, b, p, q] = [r[i], r[(i + 1) % n], r[j], r[(j + 1) % n]]; if (c(a, b, p) * c(a, b, q) < -1e-9 && c(p, q, a) * c(p, q, b) < -1e-9) return true; }
  return false;
}
/** Run the walls under a roof up to meet it. Returns how many. */
export function attachWalls(app, id) {
  const { doc, model } = app, r = doc.get(id), z = model.z(r), over = (r.overhang || 0) + 0.35;
  let n = 0;
  for (const w of doc.of('wall')) if (w.a && !w.attach && !w.mesh && Math.abs(model.topOf(w) - z) < 0.6 && [w.a, w.b, mid(w.a, w.b)].every(p => inside(p, r.poly) || r.poly.some((a, i) => nearest(p, a, r.poly[(i + 1) % r.poly.length]).d < over))) { doc.set(w.id, { attach: id }); n++; }
  return n;
}

// ---- Rooms ----

export class RoomTool extends Tool {
  constructor(app, o) { super(app, { name: 'room', label: 'Room', where: ['plan', 'ceiling'], ...o }); }
  prompt() { return this.why || 'Tap inside a space to name it as a room'; }
  options() { return [{ kind: 'button', label: 'Fill every space', icon: 'rooms', run: () => this.all() }]; }
  add(lv, at) { return this.doc.add({ cat: 'room', level: lv, at, name: 'Room', number: E.nextNumber(this.doc) }); }
  track(e) {
    const p = e.pane.pointAt(e.x, e.y).slice(0, 2), lv = e.pane.level, r = this.model.regionAt(p, lv), there = r && this.model.roomAt(p, lv);
    this.pane = e.pane; this.at = p; this.r = r; this.there = there;
    const why = !r ? 'Not enclosed. Walls or room separators must close it off' : there ? `This is already ${there.name || 'a room'}` : '';
    if (why !== this.why) { this.why = why; this.changed(); }
    this.app.invalidate('ink');
  }
  down(e) { this.track(e); } move(e) { this.track(e); }
  up(e) { this.track(e); if (this.r && !this.there) { const id = this.app.edit('Room', () => this.add(e.pane.level, this.at)); this.app.emit('made', id); this.track(e); } else if (this.there) this.app.select([this.there.id]); }
  leave() { this.r = null; this.why = ''; this.app.invalidate('ink'); }
  all() {
    const { app } = this, lv = app.active.level, free = this.model.regionsOn(lv).filter(r => { const p = inner(r); return !this.doc.of('room').some(o => o.level === lv && inside(o.at, r.poly) && !r.holes.some(h => inside(o.at, h))) && p; });
    app.edit('Fill every space', () => { for (const r of free) this.add(lv, inner(r)); });
    app.emit('note', free.length ? `Added ${free.length} room${free.length > 1 ? 's' : ''}` : 'Every enclosed space is already a room');
  }
  draw(pen, pane) {
    if (pane !== this.pane || !this.r) return;
    const { c } = pen; c.beginPath();
    for (const ring of [this.r.poly, ...this.r.holes]) { ring.forEach((p, i) => { const q = pen.at(p); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); }); c.closePath(); }
    c.fillStyle = this.there ? theme.faint : theme.accent; c.globalAlpha = 0.16; c.fill('evenodd'); c.globalAlpha = 1; c.strokeStyle = this.there ? theme.faint : theme.accent; c.lineWidth = 2; c.stroke();
    label(pen, pen.at(this.at).map((v, i) => i ? v - 26 : v), U.area(this.r.area, this.units), !!this.there);
  }
}
const inner = r => { for (let i = 0; i < r.poly.length; i++) { const a = r.poly[i], b = r.poly[(i + 1) % r.poly.length], p = mad(mid(a, b), left(unit(sub(b, a))), 0.15); if (inside(p, r.poly) && !r.holes.some(h => inside(p, h))) return p; } return null; };

// ---- Lines of one kind and another ----

export class LineTool extends Fixes(PointTool) {
  constructor(app, o) { super(app, { name: 'line', label: 'Line', where: FLAT, band: true, ...o }); }
  prompt() { return this.from ? 'Tap where it ends' : 'Tap where it starts, or drag it out'; }
  options() {
    const o = this.name === 'line' ? [{ kind: 'seg', label: 'Style', value: this.memo('style', 'thin'), options: [['thin', 'Thin'], ['heavy', 'Heavy'], ['dash', 'Dashed']], set: v => this.setMemo('style', v) }] : this.name === 'beam' ? [this.typeOption('beam'), { kind: 'length', label: 'Raise', value: this.memo('off', 0), set: v => isFinite(v) && this.setMemo('off', v) }] : [];
    if (this.name !== 'grid') o.push({ kind: 'check', label: 'Chain', value: this.memo('chain', this.name !== 'beam'), set: v => this.setMemo('chain', v) });
    o.push(...this.lengthOption());
    if (this.from) o.push({ kind: 'button', label: 'Done', icon: 'check', primary: true, run: () => this.cancel() });
    return o;
  }
  spec(a, b) {
    const { doc, pane } = this;
    switch (this.name) {
      case 'grid': { const up = Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]); return { cat: 'grid', name: E.nextGrid(doc, up), a, b }; }
      case 'separator': return { cat: 'separator', level: pane.level, a, b };
      case 'beam': return { cat: 'beam', type: this.typeFor('beam').id, level: pane.level, off: this.memo('off', 0), a, b, za: 0, zb: 0 };
      default: { const s = this.memo('style', 'thin'); return { cat: 'line', view: pane.viewId, a, b, ...(s === 'heavy' ? { heavy: true } : s === 'dash' ? { dash: true } : {}) }; }
    }
  }
  preview() { const { from, cur } = this; if (this.name !== 'beam') return; this.app.ghost = null; if (!from || !cur || dist(from, cur.p) < 0.05) { this.drop(); return; } this.app.ghost = new Set([this.live(() => this.doc.add(this.spec(from, cur.p)))]); }
  finish([a, b]) { this.app.ghost = null; this.drop(); this.last = this.app.edit(this.label, () => this.doc.add(this.spec(a, b))); if (this.name !== 'grid' && this.memo('chain', this.name !== 'beam')) this.pts = [b]; }
  fixed(id) { if (this.pts.length && this.doc.has(id)) this.pts = [this.doc.get(id).b]; }
  double(e) { this.up(e); this.cancel(); }
  key(k) { if (k === 'Enter' && this.from) { this.cancel(); return true; } return super.key(k); }
  draw(pen, pane) { this.drawLast(pen, pane); super.draw(pen, pane); }
}

export class RailingTool extends PointTool {
  constructor(app, o) { super(app, { name: 'railing', label: 'Railing', want: Infinity, band: true, ...o }); }
  prompt() { return this.pts.length > 1 ? 'Tap the next point, or Done' : this.from ? 'Tap the next point' : 'Tap where the railing starts'; }
  options() { return [this.typeOption('railing'), { kind: 'length', label: 'Raise', value: this.memo('off', 0), set: v => isFinite(v) && this.setMemo('off', v) }, ...this.lengthOption(), ...(this.pts.length > 1 ? [{ kind: 'button', label: 'Done', icon: 'check', primary: true, run: () => this.end() }] : [])]; }
  spec(pts, closed) { return { cat: 'railing', type: this.typeFor('railing').id, level: this.pane.level, off: this.memo('off', 0), pts, ...(closed ? { closed: true } : {}) }; }
  preview() { const { cur } = this; this.app.ghost = null; if (!this.from || !cur || dist(this.from, cur.p) < 0.05) { this.drop(); if (this.pts.length > 1) this.app.ghost = new Set([this.live(() => this.doc.add(this.spec(this.pts)))]); return; } this.app.ghost = new Set([this.live(() => this.doc.add(this.spec([...this.pts, cur.p])))]); }
  push(p) { if (this.pts.length > 2 && dist(p, this.pts[0]) < 0.05) { this.end(true); return; } super.push(p); }
  end(closed) { const pts = this.pts; this.pts = []; this.app.ghost = null; this.drop(); if (pts.length > 1) this.app.emit('made', this.app.edit('Railing', () => this.doc.add(this.spec(pts, closed)))); this.changed(); }
  double(e) { this.up(e); this.end(); }
  key(k) { if (k === 'Enter') { this.end(); return true; } if (k === 'Backspace' && this.pts.length) { this.pts.pop(); this.preview(); this.changed(); return true; } return super.key(k); }
}

export class SectionTool extends PointTool {
  constructor(app, o) { super(app, { name: 'section', label: 'Section', where: ['plan', 'ceiling'], band: 'dash', ...o }); }
  prompt() { return this.from ? 'Tap where the cut ends' : 'Tap where the cut starts. It looks to the left of the way you draw it'; }
  options() { return [{ kind: 'button', label: 'Look the other way', icon: 'flip', run: () => this.key(' ') }]; }
  key(k) { if (k === ' ') { this.flip = !this.flip; this.app.invalidate('ink'); return true; } return super.key(k); }
  finish([a, b]) {
    const { app, doc } = this, mark = E.nextLetter(doc), bx = app.main, far = bx ? Math.max(3, Math.hypot(bx[3] - bx[0], bx[4] - bx[1]) * 0.6) : 10;
    const id = app.edit('Section', () => doc.add({ cat: 'view', kind: 'section', name: 'Section ' + mark, mark, a, b, side: this.flip ? -1 : 1, far: Math.round(far), scale: imp(this) ? 48 : 50, detail: 'fine', style: 'shaded' }));
    app.setTool(null); app.select([id]);
    app.emit('note', `Section ${mark} added`, { label: 'Open', run: () => app.openView(id) });
  }
  draw(pen, pane) {
    super.draw(pen, pane);
    if (pane !== this.pane || !this.from || !this.cur) return;
    const a = pen.at(this.from), b = pen.at(this.cur.p), d = unit(sub(b, a)), n = left(d).map(v => v * (this.flip ? 1 : -1));
    for (const p of [a, b]) pen.line([mad(p, d, -6), mad(p, n, 16), mad(p, d, 6)], { close: true, fill: theme.accent, w: 0 });
  }
}

/** Tap where to stand, then what to look at: a 3D view of its own. */
export const EYE = imperial => (imperial ? 1.6764 : 1.65), ANGLES = [[35, 'Narrow, 35°'], [50, 'Normal, 50°'], [65, 'Wide, 65°'], [85, 'Very wide, 85°']];
export class CameraTool extends PointTool {
  constructor(app, o) { super(app, { name: 'camera', label: 'Camera', where: ['plan', 'ceiling'], ...o }); }
  prompt() { return this.from ? 'Tap what to look at' : 'Tap where to stand, or drag from there to what you want to see'; }
  /** No snapping: the ends of walls are no place to stand. */
  find(e) { const p = e.pane.pointAt(e.x, e.y); return p && { p: [p[0], p[1]], kind: null, guides: [] }; }
  eye() { return this.memo('eye', EYE(U.imperial(this.units))); }
  options() {
    return [{ kind: 'length', label: 'Eye height', value: this.eye(), set: v => isFinite(v) && this.setMemo('eye', v) }, { kind: 'length', label: 'Look at height', value: this.memo('aim', this.eye()), set: v => isFinite(v) && this.setMemo('aim', v) },
      { kind: 'select', label: 'View', value: this.memo('angle', 65), options: ANGLES, set: v => this.setMemo('angle', +v) }];
  }
  finish([a, b]) {
    const { app, doc } = this, eye = this.eye(), like = doc.first('view', v => v.kind === '3d' && !v.eye), level = this.pane.level;
    const id = app.edit('Camera', () => doc.add({ cat: 'view', kind: '3d', name: E.nextCamera(doc), level, eye: [...a, eye], look: [...b, this.memo('aim', eye)], angle: this.memo('angle', 65), scale: 100, detail: like?.detail || 'medium', style: like?.style || 'shaded', shadows: like?.shadows !== false }));
    app.setTool(null); app.openView(id);
    app.emit('note', `${doc.get(id).name} added. Drag to look around, pinch or scroll to walk`);
  }
  draw(pen, pane) {
    if (pane !== this.pane || !this.cur) return;
    const a = this.from || this.cur.p, b = this.from ? this.cur.p : [a[0], a[1] + 1], p = pen.at(a), q = pen.at(b);
    if (this.from && dist(a, b) > 0.01) { drawSight(pen, a, b, this.memo('angle', 65)); this.sayLength(pen, a, b); }
    drawCamera(pen, p, dist(p, q) > 1 ? unit(sub(q, p)) : [0, -1], theme.accent);
  }
}

export class LevelTool extends Tool {
  constructor(app, o) { super(app, { name: 'level', label: 'Level', where: ['elevation', 'section'], ...o }); }
  prompt() { return 'Tap the height for the new level'; }
  track(e) { this.pane = e.pane; const y = e.pane.cam.pageAt(e.x, e.y)[1], s = U.step(this.units, e.pane.cam.ppm); this.z = Math.round(y / s) * s; this.x = e.x; this.app.invalidate('ink'); }
  down(e) { this.track(e); } move(e) { this.track(e); }
  up(e) { this.track(e); addLevel(this.app, this.z); }
  leave() { this.pane = null; this.app.invalidate('ink'); }
  draw(pen, pane) {
    if (pane !== this.pane || this.z === undefined) return;
    const y = pen.at([0, this.z])[1], below = this.doc.levels().filter(l => l.z < this.z - 1e-3).pop();
    pen.line([[0, y], [pane.rect.w, y]], { color: theme.accent, w: 1.5, dash: [14, 4, 2, 4] });
    label(pen, [Math.max(60, Math.min(pane.rect.w - 60, this.x)), y - 18], (this.z >= 0 ? '+' : '') + U.length(this.z, this.units));
    if (below) { const q = pen.at([0, below.z])[1], x = Math.max(60, Math.min(pane.rect.w - 60, this.x)) + 70; pen.line([[x, y], [x, q]], { color: theme.accent, w: 1 }); if (Math.abs(q - y) > 30) label(pen, [x, (y + q) / 2], U.length(this.z - below.z, this.units), true); }
  }
}
/** A new level with a plan of its own. */
export function addLevel(app, z, name) {
  const { doc } = app;
  if (doc.levels().some(l => Math.abs(l.z - z) < 0.01)) { app.emit('note', 'There is already a level at that height'); return null; }
  let n = doc.count('level') + 1; while (doc.first('level', l => l.name === 'Level ' + n)) n++;
  const s = doc.first('view', v => v.kind === 'plan');
  return app.edit('Level', () => { const id = doc.add({ cat: 'level', name: name || 'Level ' + n, z }); doc.add({ cat: 'view', kind: 'plan', name: name || 'Level ' + n, level: id, scale: s?.scale || 100, detail: s?.detail || 'medium', style: 'lines' }); return id; });
}

// ---- Notes ----

export class TextTool extends Tool {
  constructor(app, o) { super(app, { name: 'text', label: 'Text', where: FLAT, ...o }); }
  prompt() { return 'Tap where the text goes'; }
  options() { return [{ kind: 'select', label: 'Size', value: this.memo('size', 2.5), options: [1.8, 2.5, 3.5, 5, 7].map(v => [v, v + ' mm']), set: v => this.setMemo('size', +v) }]; }
  up(e) {
    const { app } = this, p = e.pane.isPlan ? e.pane.pointAt(e.x, e.y).slice(0, 2) : e.pane.cam.pageAt(e.x, e.y), view = e.pane.viewId;
    app.ask({ x: e.X, y: e.Y, lines: true, label: 'Text', ok: s => { if (s.trim()) app.edit('Text', () => this.doc.add({ cat: 'text', view, at: p, text: s.trim(), size: this.memo('size', 2.5) })); } });
  }
}

export class DimTool extends Tool {
  constructor(app, o) { super(app, { name: 'dim', label: 'Dimension', where: FLAT, refs: [], ...o }); }
  prompt() {
    if (this.memo('mode', 'pick') === 'wall' && !this.refs.length) return 'Tap a wall to dimension it with its openings';
    return this.refs.length < 1 ? 'Tap the first thing to measure from' : this.refs.length < 2 ? 'Tap the next one, or tap clear of it for its length' : 'Tap more, or tap clear of them to place the line';
  }
  options() {
    return [{ kind: 'seg', label: 'By', value: this.memo('mode', 'pick'), options: [['pick', 'Each line'], ['wall', 'Whole wall']], set: v => { this.refs = []; this.setMemo('mode', v); } },
      { kind: 'seg', label: 'To', value: this.memo('to', 'faces'), options: [['faces', 'Faces'], ['centre', 'Centres']], set: v => this.setMemo('to', v) }, ...(this.refs.length ? [{ kind: 'button', label: 'Start again', icon: 'close', run: () => this.cancel() }] : [])];
  }
  lines(pane) { return linesIn(this.app, pane, { centres: this.memo('to', 'faces') === 'centre' }); }
  at(e) {
    const p = e.pane.isPlan ? e.pane.pointAt(e.x, e.y).slice(0, 2) : e.pane.cam.pageAt(e.x, e.y), ppm = e.pane.cam.ppm, reach = e.touch ? 20 : 9, d0 = this.dir;
    return { p, line: lineNear(this.lines(e.pane), p, ppm, reach, l => !d0 || Math.abs(dot(unit(sub(l.b, l.a)), d0)) < 0.02) };
  }
  /** Along which the first pick asks us to measure. */
  get dir() { return this.refs.length ? this.along : null; }
  move(e) { this.pane = e.pane; const { p, line } = this.at(e); this.p = p; this.line = line; if (e.touch) this.app.loupe = { x: e.X, y: e.Y }; this.app.invalidate('ink'); }
  down(e) { this.move(e); }
  abort() { this.app.loupe = null; }
  up(e) {
    this.move(e); this.app.loupe = null;
    const { line, p, refs, doc } = this, view = e.pane.viewId;
    if (this.memo('mode', 'pick') === 'wall' && !refs.length && e.pane.isPlan) {
      const w = line && doc.get(line.ref.el), host = w?.host ? doc.get(w.host) : w;
      if (host?.cat !== 'wall') return;
      this.along = unit(sub(host.b, host.a));
      const cen = this.memo('to', 'faces') === 'centre', hosted = this.model.hosted.get(host.id) || [];
      this.refs = [...this.ends(host, cen), ...hosted.flatMap(h => cen ? [{ el: h.id, k: 'c' }] : [{ el: h.id, k: 'j0' }, { el: h.id, k: 'j1' }])];
      this.changed(); return;
    }
    if (line) {
      const i = refs.findIndex(r => r.el === line.ref.el && r.k === line.ref.k);
      if (i >= 0) refs.splice(i, 1); else { if (!refs.length) this.along = left(unit(sub(line.b, line.a))); refs.push(line.ref); this.first = refs.length === 1 ? line : this.first; }
      this.changed(); return;
    }
    if (refs.length === 1) { // clear of a single wall: its own length
      const w = doc.get(refs[0].el);
      if (w?.cat !== 'wall') return;
      this.along = unit(sub(w.b, w.a)); this.refs = this.ends(w, this.memo('to', 'faces') === 'centre');
    }
    if (this.refs.length > 1) { const dim = { cat: 'dim', view, refs: this.refs, at: p, dir: Math.atan2(this.along[1], this.along[0]) }; this.app.edit('Dimension', () => doc.add(dim)); this.refs = []; this.changed(); }
  }
  /** What a wall runs between: the outer faces of walls at its ends, or their centres, or its own ends. */
  ends(w, cen) {
    const { model, doc } = this, u = unit(sub(w.b, w.a));
    return ['a', 'b'].map(k => {
      const n = doc.of('wall').find(o => o.id !== w.id && o.a && ['a', 'b'].some(j => dist(o[j], w[k]) < 0.013) && Math.abs(dot(unit(sub(o.b, o.a)), u)) < 0.1);
      if (!n) return { el: w.id, k };
      if (cen) return { el: n.id, k: 'line' };
      const f = model.feet.get(n.id), s = q => dot(sub(q, w.a), u), l = s(f.La), r = s(f.Ra);
      return { el: n.id, k: (k === 'a') === (l < r) ? 'L' : 'R' };
    });
  }
  cancel() { if (!this.refs.length) return false; this.refs = []; this.changed(); return true; }
  draw(pen, pane) {
    if (pane !== this.pane) return;
    const mark = (l, w) => pen.line([pen.at(l.a), pen.at(l.b)], { color: theme.accent, w });
    if (this.refs.length) for (const l of this.lines(pane)) if (this.refs.some(r => r.el === l.ref.el && r.k === l.ref.k)) mark(l, 2.5);
    if (this.line) mark(this.line, 4);
    if (this.refs.length > 1 && this.p && !this.line) drawDim(pen, { id: -1, refs: this.refs, at: this.p, dir: Math.atan2(this.along[1], this.along[0]) }, pane, this.app);
  }
}

export class MeasureTool extends PointTool {
  constructor(app, o) { super(app, { name: 'measure', label: 'Measure', where: ANY, want: Infinity, band: true, ...o }); }
  prompt() { return this.from ? 'Tap the next point. Nothing is added to the drawing' : 'Tap two points to measure between them'; }
  options() { return this.pts.length ? [{ kind: 'button', label: 'Start again', icon: 'close', run: () => this.cancel() }] : []; }
  draw(pen, pane) {
    if (pane !== this.pane) return;
    this.pts.forEach((p, i) => { if (!i) return; pen.line([pen.at(this.pts[i - 1]), pen.at(p)], { color: theme.accent, w: 2 }); this.sayLength(pen, this.pts[i - 1], p); });
    super.draw(pen, pane);
    if (this.pts.length > 1) { const L = this.pts.reduce((s, p, i) => i ? s + dist(p, this.pts[i - 1]) : 0, 0), q = pen.at(this.pts[this.pts.length - 1]); label(pen, [q[0] + 10, q[1] + 30], 'Total ' + U.length(L, this.units), true); }
  }
}
