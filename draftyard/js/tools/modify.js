// Tools that change what is already there.
import * as E from '../edit.js';
import { angle, dist, dot, left, lineX, mad, mid, nearest, rotAbout, sub, unit } from '../geom.js';
import { lineNear, linesIn, parallel } from '../lines.js';
import { theme } from '../theme.js';
import * as U from '../units.js';
import { PointTool, Tool, drawGuides, drawSnap, label } from './base.js';

const ANY = ['plan', 'ceiling', '3d', 'section', 'elevation'], PLANS = ['plan', 'ceiling'];
const ENDED = new Set(['wall', 'beam', 'grid', 'line', 'separator']); // things with two ends
const onPage = e => e.pane.isPlan || !e.pane.flat ? e.pane.pointAt(e.x, e.y)?.slice(0, 2) : e.pane.cam.pageAt(e.x, e.y);
const ppmOf = e => e.pane.flat ? e.pane.cam.ppm : e.pane.cam.pxPerM(e.pane.pointAt(e.x, e.y) || undefined);

/** Works on the selection; with nothing selected the first tap makes one. */
class ActTool extends PointTool {
  constructor(app, o) { super(app, { where: ANY, ...o }); }
  get ready() { return this.app.sel.size > 0; }
  prompt() { return this.ready ? this.ask() : `Tap what to ${this.verb}`; }
  start() { this.ids = [...this.app.sel]; }
  hoverPick(e) { this.app.setHover(this.app.pointer.under(e)[0] ?? null); }
  down(e) { if (this.ready) super.down(e); else { this.picking = true; this.hoverPick(e); } }
  move(e) { if (this.ready && !this.picking) super.move(e); else this.hoverPick(e); }
  up(e) {
    if (!this.picking) { super.up(e); return; }
    this.picking = false;
    const id = this.app.pointer.under(e)[0];
    if (id !== undefined) { this.app.setHover(null); this.app.select([id]); this.start(); this.changed(); }
  }
  abort() { this.picking = false; super.abort(); }
  key(k) { return this.ready ? super.key(k) : false; }
}

export class MoveTool extends ActTool {
  constructor(app, o) { super(app, { name: 'move', label: 'Move', verb: 'move', band: 'dash', ...o }); }
  start() { super.start(); this.skip = this.copying ? null : new Set([...this.ids, ...this.ids.flatMap(id => (this.model.hosted.get(id) || []).map(h => h.id))]); }
  ask() { return this.from ? 'Tap where to, or type a distance' : `Tap a point to ${this.copying ? 'copy' : 'move'} from`; }
  options() { return [...(this.copying ? [{ kind: 'check', label: 'Keep copying', value: this.memo('many', false), set: v => this.setMemo('many', v) }] : [{ kind: 'check', label: 'Stretch joined walls', value: this.memo('join', true), set: v => this.setMemo('join', v) }]), ...this.lengthOption()]; }
  shift(v) {
    const { app, pane } = this, ids = this.copying ? E.copy(app, this.ids) : this.ids;
    if (pane.flat && !pane.isPlan && !ids.every(id => ['text', 'line', 'dim'].includes(this.doc.get(id)?.cat))) { const { R } = pane.cam; E.move(app, ids, [R[0] * v[0], R[1] * v[0]], { dz: v[1], join: !this.copying && this.memo('join', true) }); } else E.move(app, ids, v, { join: !this.copying && this.memo('join', true) });
    return ids;
  }
  preview() { if (!this.from || !this.cur) { this.drop(); return; } this.app.ghost = null; const ids = this.live(() => this.shift(sub(this.cur.p, this.from))); this.app.ghost = new Set(ids); }
  finish([a, b]) {
    this.app.ghost = null;
    const ids = this.live(() => this.shift(sub(b, a)));
    this.keep(this.label);
    if (this.copying && this.memo('many', false)) { this.pts = [a]; return; }
    this.app.setTool(null); this.app.select(ids);
  }
}
export class CopyTool extends MoveTool { constructor(app, o) { super(app, { name: 'copy', label: 'Copy', verb: 'copy', copying: true, ...o }); } }

export class RotateTool extends ActTool {
  constructor(app, o) { super(app, { name: 'rotate', label: 'Rotate', verb: 'rotate', where: [...PLANS, '3d'], ...o }); }
  start() { super.start(); this.c = E.centreOf(this.app, this.ids); this.skip = new Set(this.ids); if (!this.c) this.ids = []; }
  ask() { return this.setting ? 'Tap the point to turn about' : this.from ? 'Tap the new direction, or type an angle' : 'Drag round, or tap a starting direction'; }
  options() {
    return [{ kind: 'number', label: 'Angle', suffix: '°', value: null, empty: 'By eye', set: v => isFinite(v) && v && this.by(v * Math.PI / 180) }, { kind: 'button', label: 'Left 90°', icon: 'turnL', run: () => this.by(Math.PI / 2) }, { kind: 'button', label: 'Right 90°', icon: 'turnR', run: () => this.by(-Math.PI / 2) },
      { kind: 'button', label: 'Move centre', icon: 'target', on: this.setting, run: () => { this.setting = !this.setting; this.pts = []; this.changed(); } }, { kind: 'check', label: 'Copy', value: this.memo('copy', false), set: v => this.setMemo('copy', v) }];
  }
  turn(t) { const ids = this.memo('copy', false) ? E.copy(this.app, this.ids) : this.ids; E.rotate(this.app, ids, this.c, t); return ids; }
  by(t) { if (!this.ready) return; this.app.ghost = null; const ids = this.live(() => this.turn(t)); this.keep('Rotate'); this.app.select(ids); this.start(); this.pts = []; this.changed(); }
  find(e) {
    if (this.setting) return this.app.snap.find(e.pane, e.x, e.y, { touch: e.touch, free: e.alt });
    const p = onPage(e); if (!p) return null;
    const s = { p, kind: null, guides: [] };
    if (!this.from) return s;
    const a0 = angle(sub(this.from, this.c)); let t = angle(sub(p, this.c)) - a0; t = Math.atan2(Math.sin(t), Math.cos(t));
    const k = Math.PI / 12, one = Math.PI / 180;
    if (!e.alt) t = Math.abs(t - Math.round(t / k) * k) < 0.05 ? Math.round(t / k) * k : Math.round(t / one) * one;
    this.t = t; s.p = rotAbout(this.from, this.c, t);
    return s;
  }
  preview() { if (!this.from || !this.cur || this.setting) { this.drop(); return; } this.app.ghost = null; this.app.ghost = new Set(this.live(() => this.turn(this.t || 0))); }
  push(p) { if (this.setting) { this.c = p; this.setting = false; this.changed(); return; } if (this.from && Math.abs(this.t || 0) < 1e-4) return; super.push(p); }
  finish() { this.app.ghost = null; const ids = this.live(() => this.turn(this.t)); this.keep('Rotate'); this.app.setTool(null); this.app.select(ids); }
  key(k) {
    if (!this.ready || !/^[\d.-]$/.test(k)) return false;
    const c = this.app.active.cam.toScreen([...this.c, this.doc.z(this.app.active.level)]), r = this.app.active.rect;
    this.app.ask({ x: c[0] + r.x, y: c[1] + r.y - 34, centre: true, caret: true, value: k, label: 'Angle', ok: s => { const v = parseFloat(s); if (!isFinite(v)) return false; this.by(v * Math.PI / 180); } });
    return true;
  }
  draw(pen, pane) {
    if (!this.c || !this.ready || pane !== (this.pane || this.app.active)) return;
    const c = pen.at(this.c);
    pen.circle(c, 5, { color: theme.accent, w: 2, fill: theme.paper }); pen.circle(c, 11, { color: theme.accent, w: 1 });
    if (this.setting && this.cur) { drawGuides(pen, this.cur); drawSnap(pen, this.cur); return; }
    if (!this.from || !this.cur) return;
    const a = pen.at(this.from), b = pen.at(this.cur.p), r = 46;
    pen.line([a, c, b], { color: theme.accent, w: 1.3, dash: [5, 4] });
    const t0 = Math.atan2(a[1] - c[1], a[0] - c[0]), t1 = Math.atan2(b[1] - c[1], b[0] - c[0]);
    pen.c.beginPath(); pen.c.arc(c[0], c[1], r, t0, t1, (this.t || 0) > 0); pen.c.strokeStyle = theme.accent; pen.c.lineWidth = 1.5; pen.c.stroke();
    label(pen, mad(c, unit(sub(b, c)), r + 34), U.degrees(this.t || 0));
  }
}

export class MirrorTool extends ActTool {
  constructor(app, o) { super(app, { name: 'mirror', label: 'Mirror', verb: 'mirror', where: PLANS, band: 'dash', ...o }); }
  get draws() { return this.memo('mode', 'pick') === 'draw'; }
  ask() { return this.draws ? (this.from ? 'Tap the other end of the mirror line' : 'Tap one end of the mirror line') : 'Tap a wall, edge or grid line to mirror in'; }
  options() { return [{ kind: 'seg', label: 'Mirror line', value: this.memo('mode', 'pick'), options: [['pick', 'Pick'], ['draw', 'Draw']], set: v => { this.pts = []; this.drop(); this.setMemo('mode', v); } }, { kind: 'check', label: 'Copy', value: this.memo('copy', true), set: v => this.setMemo('copy', v) }]; }
  flip(a, b) { const ids = this.memo('copy', true) ? E.copy(this.app, this.ids) : this.ids; E.mirror(this.app, ids, a, b); return ids; }
  show(a, b) { this.app.ghost = null; this.app.ghost = new Set(this.live(() => this.flip(a, b))); }
  preview() { const { from, cur } = this; if (!from || !cur || dist(from, cur.p) < 0.05) { this.drop(); return; } this.show(from, cur.p); }
  end(a, b) { this.app.ghost = null; const ids = this.live(() => this.flip(a, b)); this.keep('Mirror'); this.app.setTool(null); this.app.select(ids); }
  finish([a, b]) { this.end(a, b); }
  axis(e) { this.pane = e.pane; const p = onPage(e), own = new Set(this.ids), l = lineNear(linesIn(this.app, e.pane, { centres: true, both: true }), p, ppmOf(e), e.touch ? 20 : 10, l => !own.has(l.ref.el)); if (l !== this.line && (l?.a[0] !== this.line?.a[0] || l?.b[1] !== this.line?.b[1])) { if (l) this.show(l.a, l.b); else this.drop(); } this.line = l; this.app.invalidate('ink'); }
  down(e) { if (this.ready && !this.draws) { this.press = [e.x, e.y]; this.axis(e); } else super.down(e); }
  move(e) { if (this.ready && !this.draws && !this.picking) this.axis(e); else super.move(e); }
  up(e) { if (this.ready && !this.draws && !this.picking) { this.axis(e); this.press = null; if (this.line) this.end(this.line.a, this.line.b); } else super.up(e); }
  draw(pen, pane) { if (this.draws) { super.draw(pen, pane); return; } if (pane === this.pane && this.line && this.ready) { const d = unit(sub(this.line.b, this.line.a)); pen.line([pen.at(mad(this.line.a, d, -2)), pen.at(mad(this.line.b, d, 2))], { color: theme.accent, w: 2, dash: [10, 4, 2, 4] }); } }
}

/** Makes one element line up with another. */
export class AlignTool extends Tool {
  constructor(app, o) { super(app, { name: 'align', label: 'Align', where: PLANS, ...o }); }
  prompt() { return this.ref ? 'Tap the edge to bring into line with it' : 'Tap the line to align to'; }
  options() { return this.ref ? [{ kind: 'button', label: 'Start again', icon: 'close', run: () => this.cancel() }] : []; }
  find(e) { this.pane = e.pane; const p = onPage(e); return lineNear(linesIn(this.app, e.pane, { both: true, centres: true, things: true }), p, ppmOf(e), e.touch ? 20 : 10, l => !this.ref || (l.ref.el !== this.ref.ref.el && parallel(l, this.ref))); }
  by(l) { const n = left(unit(sub(this.ref.b, this.ref.a))), k = dot(sub(this.ref.a, l.a), n); return [n[0] * k, n[1] * k]; }
  move(e) {
    if (this.doc.tx) this.drop();
    this.line = this.find(e);
    if (this.ref && this.line) { const { line } = this; this.app.ghost = new Set([line.ref.el]); this.live(() => E.move(this.app, [line.ref.el], this.by(line))); }
    this.app.invalidate('ink');
  }
  down(e) { this.move(e); }
  abort() { this.drop(); }
  up(e) {
    this.move(e);
    if (!this.line) return;
    if (!this.ref) { this.ref = this.line; this.line = null; } else { this.keep('Align'); this.line = null; const f = linesIn(this.app, e.pane, { both: true, centres: true, things: true }).find(l => l.ref.el === this.ref.ref.el && l.ref.k === this.ref.ref.k && parallel(l, this.ref)); if (f) this.ref = f; }
    this.changed();
  }
  cancel() { if (!this.ref) return false; this.ref = null; this.drop(); this.changed(); return true; }
  draw(pen, pane) {
    if (pane !== this.pane) return;
    if (this.ref) { const d = unit(sub(this.ref.b, this.ref.a)); pen.line([pen.at(mad(this.ref.a, d, -30)), pen.at(mad(this.ref.b, d, 30))], { color: theme.accent, w: 1.2, dash: [8, 5] }); pen.line([pen.at(this.ref.a), pen.at(this.ref.b)], { color: theme.accent, w: 3 }); }
    if (this.line && !this.doc.tx) pen.line([pen.at(this.line.a), pen.at(this.line.b)], { color: theme.accent, w: 4 });
  }
}

/** Tools that pick things with two ends, one after another. */
class EndsTool extends Tool {
  constructor(app, o) { super(app, { where: PLANS, ...o }); }
  find(e, not) {
    this.pane = e.pane;
    const p = onPage(e), ppm = ppmOf(e), reach = (e.touch ? 20 : 10) / ppm;
    let best = null, far = reach;
    for (const c of ENDED) for (const x of this.doc.of(c)) {
      if (!x.a || x.id === not || !(this.only ? this.only(x) : true) || (c === 'wall' ? !this.model.wallsAt(e.pane.level).some(w => w.id === x.id) : c === 'line' ? x.view !== e.pane.viewId : c !== 'grid' && x.level !== e.pane.level)) continue;
      const t = c === 'wall' ? Math.max(...Object.values(this.model.sides(x))) : 0, d = Math.max(0, nearest(p, x.a, x.b).d - t);
      if (d < far) { far = d; best = x; }
    }
    return best && { e: best, p };
  }
  mark(pen, x, w) { if (x) pen.line([pen.at(x.a), pen.at(x.b)], { color: theme.accent, w }); }
  down(e) { this.move(e); }
  abort() { this.drop(); }
  cancel() { if (!this.one) return false; this.one = null; this.drop(); this.changed(); return true; }
}

export class TrimTool extends EndsTool {
  constructor(app, o) { super(app, { name: 'trim', label: 'Trim to corner', ...o }); }
  prompt() { return this.one ? 'Tap the other wall, on the part to keep' : 'Tap a wall on the part to keep'; }
  move(e) {
    this.drop(); this.hit = this.find(e, this.one?.e.id);
    if (this.one && this.hit) { const { one, hit } = this; this.app.ghost = new Set([one.e.id, hit.e.id]); this.ok = this.live(() => E.trimCorner(this.app, one.e.id, one.p, hit.e.id, hit.p)); }
    this.app.invalidate('ink');
  }
  up(e) {
    this.move(e);
    if (!this.hit) return;
    if (!this.one) this.one = this.hit; else { if (this.ok) this.keep('Trim'); else { this.drop(); this.app.emit('note', 'Those run side by side, so they never meet'); } this.one = null; }
    this.hit = null; this.changed();
  }
  draw(pen, pane) { if (pane !== this.pane) return; this.mark(pen, this.one?.e, 3); if (!this.doc.tx) this.mark(pen, this.hit?.e, 3); }
}
export class ExtendTool extends EndsTool {
  constructor(app, o) { super(app, { name: 'extend', label: 'Trim or extend', ...o }); }
  prompt() { return this.one ? 'Tap each wall to bring to it, on the part to keep' : 'Tap the wall or line to trim or extend to'; }
  options() { return this.one ? [{ kind: 'button', label: 'Start again', icon: 'close', run: () => this.cancel() }] : []; }
  move(e) {
    this.drop(); this.hit = this.find(e, this.one?.e.id);
    if (this.one && this.hit) { const { one, hit } = this; this.app.ghost = new Set([hit.e.id]); this.ok = this.live(() => E.extendTo(this.app, hit.e.id, one.e.a, one.e.b, hit.p)); }
    this.app.invalidate('ink');
  }
  up(e) { this.move(e); if (!this.hit) return; if (!this.one) this.one = this.hit; else if (this.ok) this.keep('Trim or extend'); else this.drop(); this.hit = null; this.changed(); }
  draw(pen, pane) { if (pane !== this.pane) return; this.mark(pen, this.one?.e, 3); if (!this.doc.tx) this.mark(pen, this.hit?.e, 3); }
}

export class SplitTool extends EndsTool {
  constructor(app, o) { super(app, { name: 'split', label: 'Split wall', only: x => x.cat === 'wall', ...o }); }
  prompt() { return 'Tap a wall where it should be cut in two'; }
  move(e) {
    this.hit = this.find(e); this.at = null;
    if (this.hit) {
      const w = this.hit.e, L = dist(w.a, w.b), d = unit(sub(w.b, w.a)), s = this.app.snap.find(e.pane, e.x, e.y, { touch: e.touch }), q = s?.kind && s.kind !== 'on' ? s.p : this.hit.p;
      let t = dot(sub(q, w.a), d);
      if (!s?.kind || s.kind === 'on') { const k = U.step(this.units, ppmOf(e)); t = Math.round(t / k) * k; }
      this.at = Math.max(0, Math.min(L, t));
    }
    this.app.invalidate('ink');
  }
  up(e) { this.move(e); if (this.at === null) return; const id = this.app.edit('Split wall', () => E.split(this.app, this.hit.e.id, this.at)); if (!id) this.app.emit('note', 'Too close to the end of the wall'); this.hit = null; this.app.invalidate('ink'); }
  draw(pen, pane) {
    if (pane !== this.pane || !this.hit || this.at === null) return;
    const w = this.hit.e, d = unit(sub(w.b, w.a)), p = mad(w.a, d, this.at), n = left(d), L = dist(w.a, w.b);
    pen.line([mad(pen.at(p), [n[0], -n[1]], 18), mad(pen.at(p), [n[0], -n[1]], -18)], { color: theme.accent, w: 2.5 });
    for (const [a, b] of [[w.a, p], [p, w.b]]) if (dist(a, b) > 0.05 && dist(a, b) < L - 0.01) label(pen, mad(pen.at(mid(a, b)), [n[0], -n[1]], 24), U.length(dist(a, b), this.units), true);
  }
}

export class OffsetTool extends EndsTool {
  constructor(app, o) { super(app, { name: 'offset', label: 'Offset', ...o }); }
  prompt() { return 'Point to one side of a wall or line, then tap'; }
  get by() { return this.memo('by', U.imperial(this.units) ? 3 * 0.3048 : 1); }
  options() { return [{ kind: 'length', label: 'Distance', value: this.by, set: v => v > 0 && this.setMemo('by', v) }, { kind: 'check', label: 'Copy', value: this.memo('copy', true), set: v => this.setMemo('copy', v) }]; }
  go({ e, p }) {
    const n = left(unit(sub(e.b, e.a))), s = dot(sub(p, e.a), n) > 0 ? 1 : -1, v = [n[0] * s * this.by, n[1] * s * this.by];
    if (!this.memo('copy', true)) { E.move(this.app, [e.id], v); return e.id; }
    const c = { ...e, a: [e.a[0] + v[0], e.a[1] + v[1]], b: [e.b[0] + v[0], e.b[1] + v[1]] }; delete c.id; delete c.mesh;
    if (c.cat === 'grid') c.name = E.nextGrid(this.doc, Math.abs(c.b[1] - c.a[1]) > Math.abs(c.b[0] - c.a[0]));
    return this.doc.add(c);
  }
  move(e) { this.drop(); this.hit = this.find(e); if (this.hit) { const { hit } = this; const id = this.live(() => this.go(hit)); this.app.ghost = new Set([id]); } this.app.invalidate('ink'); }
  up(e) { this.move(e); if (this.hit) this.keep('Offset'); }
  draw(pen, pane) { if (pane !== this.pane || !this.hit || !this.app.ghost) return; const g = this.doc.get([...this.app.ghost][0]); if (g) { pen.line([pen.at(g.a), pen.at(g.b)], { color: theme.accent, w: 1.5, dash: [6, 4] }); const x = lineX(this.hit.p, left(unit(sub(g.b, g.a))), g.a, sub(g.b, g.a)); if (x) label(pen, pen.at(x.p), U.length(this.by, this.units)); } }
}

export class ArrayTool extends ActTool {
  constructor(app, o) { super(app, { name: 'array', label: 'Array', verb: 'repeat', where: PLANS, band: 'dash', ...o }); }
  ask() { return this.from ? (this.memo('to', 'next') === 'next' ? 'Tap where the second one goes' : 'Tap where the last one goes') : 'Tap a point to measure from'; }
  options() { return [{ kind: 'number', label: 'How many', value: this.memo('n', 3), min: 2, max: 200, set: v => v >= 2 && this.setMemo('n', Math.min(200, Math.round(v))) }, { kind: 'seg', label: 'Space to', value: this.memo('to', 'next'), options: [['next', 'Second'], ['last', 'Last']], set: v => this.setMemo('to', v) }, ...this.lengthOption()]; }
  go(v) { const n = this.memo('n', 3), k = this.memo('to', 'next') === 'next' ? 1 : 1 / (n - 1), out = [...this.ids]; for (let i = 1; i < n; i++) { const c = E.copy(this.app, this.ids); E.move(this.app, c, [v[0] * k * i, v[1] * k * i], { join: false }); out.push(...c); } return out; }
  preview() { if (!this.from || !this.cur) { this.drop(); return; } this.app.ghost = null; const ids = this.live(() => this.go(sub(this.cur.p, this.from))); this.app.ghost = new Set(ids); }
  finish([a, b]) { this.app.ghost = null; const ids = this.live(() => this.go(sub(b, a))); this.keep('Array'); this.app.setTool(null); this.app.select(ids); }
}

/** Give one thing's type to others. */
export class MatchTool extends Tool {
  constructor(app, o) { super(app, { name: 'match', label: 'Match type', where: ANY, ...o }); }
  start() { const l = this.app.picked; if (l.length === 1 && l[0].type) this.one = l[0]; }
  prompt() { return this.one ? `Tap others to make them “${this.doc.typeOf(this.one).name}”` : 'Tap the one whose type you want'; }
  options() { return this.one ? [{ kind: 'button', label: 'Start again', icon: 'close', run: () => this.cancel() }] : []; }
  at(e) { return this.app.pointer.under(e).map(id => this.doc.get(id)).find(x => x.type && (!this.one || (x.cat === this.one.cat && x.id !== this.one.id))); }
  move(e) { this.app.setHover(this.at(e)?.id ?? null); }
  down(e) { this.move(e); }
  up(e) { const x = this.at(e); if (!x) return; if (!this.one) this.one = x; else this.app.edit('Match type', () => this.doc.set(x.id, { type: this.one.type, mesh: undefined, w: undefined, h: x.cat === 'door' || x.cat === 'window' ? undefined : x.h })); this.changed(); }
  cancel() { if (!this.one) return false; this.one = null; this.changed(); return true; }
}

/** Sends the tops of walls up to a roof. */
export class AttachTool extends Tool {
  constructor(app, o) { super(app, { name: 'attach', label: 'Attach walls', where: ANY, ...o }); }
  start() { this.ids = this.app.picked.filter(e => e.cat === 'wall').map(e => e.id); }
  prompt() { return 'Tap the roof the walls should run up to'; }
  options() { return this.doc.of('roof').filter(r => r.poly).slice(0, 6).map(r => ({ kind: 'button', label: `${this.doc.typeOf(r).name}, ${this.doc.get(r.level)?.name}`, icon: 'roof', run: () => this.to(r.id) })); }
  at(e) { return this.app.pointer.under(e).map(id => this.doc.get(id)).find(x => x.cat === 'roof' && x.poly); }
  move(e) { this.app.setHover(this.at(e)?.id ?? null); }
  up(e) { const r = this.at(e); if (r) this.to(r.id); }
  to(id) { this.app.edit('Attach walls', () => { for (const w of this.ids) this.doc.set(w, E.shaped({ attach: id })); }); this.app.setTool(null); this.app.select(this.ids); }
}

/** Put down what was copied. */
export class PasteTool extends PointTool {
  constructor(app, o) { super(app, { name: 'paste', label: 'Paste', where: PLANS, want: 1, ...o }); }
  prompt() { return 'Tap where to put it'; }
  options() { return [{ kind: 'button', label: 'In the same place', icon: 'target', run: () => { const ids = this.live(() => pasteAt(this.app, [0, 0], this.app.active.level)); this.keep('Paste'); this.app.setTool(null); this.app.select(ids); } }]; }
  preview() { const { cur } = this; if (!cur) { this.drop(); return; } this.app.ghost = null; this.app.ghost = new Set(this.live(() => pasteAt(this.app, sub(cur.p, this.app.clip.at), this.pane.level))); }
  finish([p]) { this.app.ghost = null; const ids = this.live(() => pasteAt(this.app, sub(p, this.app.clip.at), this.pane.level)); this.keep('Paste'); this.app.setTool(null); this.app.select(ids); }
}

/** Remember a selection, with the doors and windows of its walls. */
export function clip(app, ids) {
  const { doc, model } = app, all = new Set(ids);
  for (const id of ids) for (const h of model.hosted.get(id) || []) all.add(h.id);
  const els = [...all].map(id => doc.get(id)).filter(e => e && !['level', 'view', 'dim', 'type', 'material', 'project'].includes(e.cat) && (!e.host || all.has(e.host)));
  app.clip = els.length ? { els, at: E.centreOf(app, els.map(e => e.id)) || [0, 0], level: els.find(e => e.level)?.level } : null;
  return els.length;
}
/** Add what was remembered, moved by v and carried to another level. Returns the new ids. */
export function pasteAt(app, v, level) {
  const { doc } = app, map = new Map(), { els, level: was } = app.clip, dz = doc.z(level) - doc.z(was);
  const carry = id => { if (!id || id === was) return id && level; const z = doc.z(id) + dz; return doc.levels().find(l => Math.abs(l.z - z) < 0.4)?.id; };
  for (const pass of [0, 1]) for (const e of els) {
    if (!!e.host !== !!pass) continue;
    const c = { ...e }; delete c.id; delete c.attach;
    if (!doc.has(c.type) && c.type) continue;
    if (c.host) c.host = map.get(e.host);
    if (c.level) c.level = carry(e.level) || level;
    if (c.top) { const h = app.model.topOf(e) - app.model.z(e), t = carry(e.top); if (t && doc.z(t) > doc.z(c.level) + 0.2) c.top = t; else { delete c.top; delete c.topOff; c.h = h; } }
    if (c.mark) c.mark = E.nextMark(doc, e.cat, e.mark);
    if (c.cat === 'room') c.number = E.nextNumber(doc);
    if (c.view) c.view = app.active.viewId;
    map.set(e.id, doc.add(c));
  }
  const top = [...map].filter(([id]) => !els.find(e => e.id === id).host).map(([, n]) => n);
  E.move(app, top, v, { join: false });
  if (dz) for (const id of map.values()) { const e = doc.get(id); if (e.mesh) doc.set(id, { mesh: { ...e.mesh, t: [e.mesh.t?.[0] || 0, e.mesh.t?.[1] || 0, (e.mesh.t?.[2] || 0) + dz] } }); }
  return top;
}
