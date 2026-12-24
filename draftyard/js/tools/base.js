// What every tool has in common, and the one most build on: placing points.
import { angle, dist, dot, left, mad, mid, sub, unit } from '../geom.js';
import { SNAP_NAMES } from '../snap.js';
import { theme } from '../theme.js';
import * as U from '../units.js';

export class Tool {
  constructor(app, o = {}) { this.app = app; this.label = 'Edit'; this.where = ['plan', 'ceiling', '3d']; Object.assign(this, o); }
  get doc() { return this.app.doc; }
  get model() { return this.app.model; }
  get units() { return this.app.doc.units; }
  fits(pane) { return !pane.table && this.where.includes(pane.kind); }
  start() {}
  stop() { this.drop(); this.app.loupe = null; }
  down() {} move() {} up() {} abort() {}
  double(e) { this.up(e); }
  /** Whether there was a step to go back from. */
  cancel() { return false; }
  key() { return false; }
  prompt() { return ''; }
  options() { return []; }
  draw() {}
  changed() { this.app.emit('tool'); this.app.invalidate('ink'); }
  /** Show a change as it would be, without keeping it. */
  live(f) {
    const { doc } = this;
    if (doc.tx) doc.rollback(); else doc.begin(this.label);
    let r;
    try { r = f(); } catch (e) { doc.cancel(); throw e; }
    doc.flush();
    return r;
  }
  keep(label) { this.app.ghost = null; if (this.doc.tx) this.doc.commit(label); this.app.snap.dirty(); }
  drop() { this.app.ghost = null; if (this.app.doc?.tx) this.doc.cancel(); }
  /** Settings a tool remembers between uses. */
  memo(k, d) { const m = this.app.memo[this.name] || (this.app.memo[this.name] = {}); return m[k] ?? d; }
  setMemo(k, v) { (this.app.memo[this.name] || (this.app.memo[this.name] = {}))[k] = v; this.changed(); }
  /** The type new things of this kind get. */
  typeFor(of, f = () => true) {
    const { app, doc } = this, id = app.types[of], t = id && doc.get(id);
    if (t && t.of === of && f(t)) return t;
    return doc.types(of).find(f) || doc.types(of)[0];
  }
  setType(of, id) { this.app.types[of] = id; this.changed(); }
  typeOption(of, f) { return { kind: 'type', of, value: this.typeFor(of, f)?.id, filter: f, set: id => this.setType(of, id) }; }
}

/** Collects points: tap each one, or press and drag the first to the second. */
export class PointTool extends Tool {
  constructor(app, o) { super(app, { want: 2, pts: [], cur: null, press: null, lock: null, ...o }); }
  get from() { return this.pts[this.pts.length - 1] || null; }
  find(e) { return this.app.snap.find(e.pane, e.x, e.y, { from: this.from, touch: e.touch, free: e.alt, skip: this.skip, dirs: this.dirs?.() || [] }); }
  track(e) {
    this.pane = e.pane;
    const s = this.find(e);
    if (s && this.lock && this.from && dist(this.from, s.p) > 1e-6) { s.p = mad(this.from, unit(sub(s.p, this.from)), this.lock); s.kind = null; }
    this.cur = s; this.at = [e.x, e.y];
    if (e.touch && this.press) this.app.loupe = { x: e.X, y: e.Y };
    this.preview(e);
    this.app.invalidate('ink');
  }
  preview() {}
  down(e) { this.press = [e.x, e.y]; this.first = null; this.track(e); if (!this.pts.length && this.want > 1) this.first = this.cur; }
  move(e) {
    if (this.press && this.first && Math.hypot(e.x - this.press[0], e.y - this.press[1]) > e.slop * 1.8) { const f = this.first; this.first = null; this.strung = true; this.push(f.p, f); }
    this.track(e);
  }
  up(e) {
    if (!this.press) return;
    this.track(e);
    this.press = null; this.first = null; this.app.loupe = null;
    const c = this.cur, strung = this.strung;
    this.strung = false;
    if (!c) return;
    // Barely moved after all: that was a tap on the first point.
    if (strung && this.pts.length === 1 && dist(c.p, this.pts[0]) < 0.02) { this.changed(); return; }
    this.push(c.p, c);
  }
  abort() { this.press = null; this.first = null; this.app.loupe = null; if (this.strung) { this.pts.pop(); this.strung = false; } this.drop(); }
  leave() { if (!this.press) { this.cur = null; this.drop(); this.app.invalidate('ink'); } }
  push(p, snap) {
    if (this.from && dist(this.from, p) < 0.01) return;
    this.pts.push(p); this.lock = null;
    if (this.pts.length >= this.want) { const pts = this.pts; this.pts = []; this.finish(pts, snap); }
    this.changed();
  }
  finish() {}
  cancel() {
    if (!this.pts.length) return false;
    this.pts = []; this.lock = null; this.drop(); this.changed();
    return true;
  }
  /** Type a length while drawing. */
  key(k) {
    if (!this.from || !/^[\d.='"-]$/.test(k)) return false;
    this.askLength(k);
    return true;
  }
  askLength(text = '') {
    const { from, cur } = this;
    if (!from) return;
    const dir = cur && dist(from, cur.p) > 1e-6 ? unit(sub(cur.p, from)) : [1, 0], r = this.pane.rect, at = this.at || [r.w / 2, r.h / 2];
    this.app.ask({ x: at[0] + r.x + 18, y: at[1] + r.y + 14, value: text, label: 'Length', caret: true, ok: s => { const v = U.parseLength(s, this.units); if (!(v > 0)) return false; const p = mad(from, dir, v); this.cur = { p, guides: [] }; this.preview({}); this.push(p, this.cur); } });
  }
  lengthOption() { return this.from ? [{ kind: 'length', label: 'Length', value: this.lock, empty: 'Free', set: v => { this.lock = v > 0 ? v : null; this.changed(); } }] : []; }

  draw(pen, pane) {
    if (pane !== this.pane || !this.cur) return;
    drawGuides(pen, this.cur);
    if (this.from && this.band !== false) { const a = pen.at(this.from), b = pen.at(this.cur.p); if (this.band) pen.line([a, b], { color: theme.accent, w: 1.4, dash: this.band === 'dash' ? [6, 4] : null }); this.sayLength(pen, this.from, this.cur.p); }
    drawSnap(pen, this.cur);
  }
  sayLength(pen, a, b) {
    const L = dist(a, b);
    if (L < 1e-3) return;
    const p = pen.at(a), q = pen.at(b), n = left(unit(sub(q, p))), up = n[1] > 0 ? [-n[0], -n[1]] : n, m = mad(mid(p, q), up, 22), t = (angle(sub(b, a)) * 180 / Math.PI + 360) % 180;
    label(pen, m, U.length(L, this.units));
    if (dist(p, q) > 90 && t > 0.05 && Math.abs(t - 90) > 0.05 && t < 179.95) label(pen, mad(p, unit(sub(q, p)), 34), U.degrees(angle(sub(b, a)) % Math.PI), true);
  }
}

/** Words on a plate, for things that follow the pointer. */
export function label(pen, p, s, quiet) {
  const { c } = pen;
  pen.font(13, 600);
  const w = c.measureText(s).width + 12;
  c.beginPath(); c.roundRect(p[0] - w / 2, p[1] - 11, w, 22, 5);
  c.fillStyle = quiet ? theme.paper : theme.accent; c.globalAlpha = quiet ? 0.85 : 1; c.fill(); c.globalAlpha = 1;
  pen.text(s, p, 13, { weight: 600, color: quiet ? theme.accent : theme['accent-ink'] });
}
export function drawGuides(pen, cur) { for (const [a, b] of cur.guides || []) { const p = pen.at(a), q = pen.at(b); if (isFinite(p[0]) && isFinite(q[0])) pen.line([p, q], { color: theme.guide, w: 1, dash: [3, 4] }); } }
/** A mark for the kind of point found, with its name. */
export function drawSnap(pen, cur) {
  const p = pen.at(cur.p), { c } = pen, r = 6;
  if (!isFinite(p[0])) return;
  c.strokeStyle = theme.guide; c.lineWidth = 2;
  c.beginPath();
  switch (cur.kind) {
    case 'end': case 'corner': case 'vertex': c.rect(p[0] - r + 0.5, p[1] - r + 0.5, r * 2 - 1, r * 2 - 1); break;
    case 'mid': c.moveTo(p[0] - r, p[1] + r * 0.8); c.lineTo(p[0] + r, p[1] + r * 0.8); c.lineTo(p[0], p[1] - r); c.closePath(); break;
    case 'cross': c.moveTo(p[0] - r, p[1] - r); c.lineTo(p[0] + r, p[1] + r); c.moveTo(p[0] + r, p[1] - r); c.lineTo(p[0] - r, p[1] + r); break;
    case 'centre': case 'jamb': c.arc(p[0], p[1], r, 0, 7); break;
    case 'perp': c.moveTo(p[0] - r, p[1] - r); c.lineTo(p[0] - r, p[1] + r); c.lineTo(p[0] + r, p[1] + r); c.moveTo(p[0] - r, p[1]); c.lineTo(p[0], p[1]); c.lineTo(p[0], p[1] + r); break;
    case 'on': case 'level': c.moveTo(p[0] - r, p[1] - r); c.lineTo(p[0] + r, p[1] - r); c.lineTo(p[0] - r, p[1] + r); c.lineTo(p[0] + r, p[1] + r); c.closePath(); break;
    default: c.strokeStyle = theme.accent; c.lineWidth = 1.5; c.moveTo(p[0] - 8, p[1]); c.lineTo(p[0] + 8, p[1]); c.moveTo(p[0], p[1] - 8); c.lineTo(p[0], p[1] + 8);
  }
  c.stroke();
  if (cur.kind && SNAP_NAMES[cur.kind]) pen.text(SNAP_NAMES[cur.kind], [p[0] + 12, p[1] + 15], 13, { align: 'left', color: theme.guide, weight: 500, plate: true });
}
export { angle, dist, dot, left, mad, mid, sub, unit };
