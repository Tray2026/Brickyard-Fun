// The pointer: select, move, pull grips, change temporary dimensions.
import { categoryOf } from '../catalog.js';
import { hitAt } from '../draw2d.js';
import * as E from '../edit.js';
import { dist, dot, left, mad, mid, nearest, sub, unit } from '../geom.js';
import { boxGrips, dimsFor, drawDims, drawGrips, gripAt, gripsFor, handleAt } from '../handles.js';
import { HOSTED } from '../model.js';
import { wallNear } from '../snap.js';
import { theme } from '../theme.js';
import * as U from '../units.js';
import { Tool, drawGuides, drawSnap } from './base.js';

const REACH = { mouse: 4, pen: 7, touch: 15 };
const key = g => g.shape + g.p.join() + (g.dx || 0);

export class SelectTool extends Tool {
  constructor(app) { super(app, { name: 'select', select: true, label: 'Move', press: null, act: null, grips: [], dims: [] }); }
  fits() { return true; }
  stop() { super.stop(); this.press = this.act = null; this.app.setHover(null); this.app.els.ink.style.cursor = ''; }
  prompt() {
    const { app } = this, n = app.sel.size;
    if (!app.doc) return '';
    if (!n) return app.active?.table ? 'Tap a row to select what it lists' : 'Tap something to select it';
    const e = app.picked[0];
    if (n > 1) return app.nameOf(app.sel) + ' selected';
    if (e.pin) return 'Pinned in place. Unpin it to move it';
    if (['floor', 'ceiling', 'roof'].includes(e.cat) && app.active?.isPlan) return 'Pull a corner or an edge. Double-tap an edge to add a corner, hold a corner to remove it';
    if (e.eye) return 'Drag the dots to move the camera or what it looks at. Double-tap it to open its view';
    if (e.cat === 'view') return 'Double-tap the mark to open this view';
    return app.active?.isPlan ? 'Drag to move, or tap a blue number to change it' : app.nameOf([e.id]) + ' selected';
  }

  /** Everything under a pixel, best guess first. */
  under(e) {
    const { app } = this, { pane } = e, r = REACH[e.type] || 5, note = hitAt(pane, e.x, e.y, r), out = [];
    const solid = pane.pick(e.x, e.y, r).map(h => h.e);
    if (note && note.d === 0) out.push(note.id);
    for (const s of solid) if (s.cat !== 'room') out.push(s.id);
    if (note) out.push(note.id);
    for (const s of solid) if (s.cat === 'room') out.push(s.id);
    return [...new Set(out)].filter(id => app.doc.has(id));
  }

  down(e) {
    this.pane = e.pane;
    const p = this.press = { x: e.x, y: e.y, e };
    if (this.shown !== e.pane) return;
    const reach = e.touch ? 17 : 5, h = handleAt(this.grips, this.dims, e.x, e.y, reach);
    if (h?.grip) p.grip = h.grip; else if (h) p.dim = h.dim;
  }
  move(e) {
    if (!this.press) { this.hoverAt(e); return; }
    const p = this.press;
    if (!this.act) { if (Math.hypot(e.x - p.x, e.y - p.y) <= e.slop) return; this.begin(e); if (!this.act) return; }
    this[this.act](e);
    this.app.invalidate('ink');
  }
  hoverAt(e) {
    const { app } = this, on = this.shown === e.pane && handleAt(this.grips, this.dims, e.x, e.y, 5);
    const hot = on?.grip ? key(on.grip) : null;
    if (hot !== this.hot) { this.hot = hot; app.invalidate('ink'); }
    if (on) { app.setHover(null); app.els.ink.style.cursor = 'pointer'; app.emit('tip', on.grip?.tip || ''); return; }
    if (this.slow > 60 && performance.now() - this.slowAt < 400) return; // a big model: don't pick on every move
    const t = performance.now();
    this.list = this.under(e); this.at = [e.x, e.y]; this.nth = 0;
    this.slow = performance.now() - t; this.slowAt = performance.now();
    app.setHover(this.list[0] ?? null);
    app.els.ink.style.cursor = this.list.length ? (app.sel.has(this.list[0]) && e.pane.flat ? 'move' : 'pointer') : '';
  }
  leave() { this.app.setHover(null); this.hot = null; }

  /** The pointer has moved far enough to be a drag: of what? */
  begin(e) {
    const { app } = this, p = this.press;
    if (p.grip) { if (p.grip.move || p.grip.slide) this.act = 'pull'; else this.press = null; return; }
    const hit = app.sel.size ? this.under(p.e).find(id => app.sel.has(id)) : null;
    if (hit && (e.pane.flat || !e.touch) && this.startMove(e)) return;
    if (e.touch) { this.press = null; e.nav(); return; }
    this.act = 'marquee'; app.setHover(null);
  }
  abort() { this.press = null; this.act = null; this.cur = null; this.app.loupe = null; this.drop(); this.app.invalidate('ink'); }

  up(e) {
    const { app } = this, p = this.press, act = this.act;
    this.press = this.act = this.cur = null; app.loupe = null;
    if (!p) return;
    if (act === 'marquee') { this.lasso(e, p); this.box = null; app.invalidate('ink'); return; }
    if (act) { this.keep(act === 'pull' ? 'Reshape ' + app.nameOf(app.sel).toLowerCase() : 'Move ' + app.nameOf(app.sel).toLowerCase()); return; }
    if (p.grip) { p.grip.tap?.(); return; }
    if (p.dim) { this.askDim(p.dim, e); return; }
    this.click(e);
  }
  click(e) {
    const { app } = this, add = e.ctrl || app.multi, list = this.under(e);
    let id = list[0];
    // Tapping the same place again goes one deeper.
    if (!add && !e.shift && app.sel.size === 1 && list.length > 1 && this.spot && dist(this.spot, [e.x, e.y]) < REACH[e.type] * 1.6) { const i = list.indexOf([...app.sel][0]); if (i >= 0) id = list[(i + 1) % list.length]; }
    if (this.nth && this.list?.[this.nth]) id = this.list[this.nth];
    this.spot = [e.x, e.y];
    if (id === undefined) { if (!add && !e.shift) app.select([]); return; }
    app.select([id], add ? 'toggle' : e.shift ? 'toggle' : 'only');
  }
  double(e) {
    const { app } = this, { doc } = app, g = this.shown === e.pane && gripAt(this.grips, e.x, e.y, e.touch ? 17 : 5);
    this.press = null;
    if (g?.grip.twice) { g.grip.twice(); return; }
    if (g) { g.grip.tap?.(); return; }
    const id = this.under(e)[0], el = doc.get(id);
    if (!el) return;
    if (el.cat === 'view') app.openView(id);
    else if (el.cat === 'level') { const v = doc.first('view', v => v.kind === 'plan' && v.level === id); if (v) app.openView(v.id); } else if (el.cat === 'wall') app.select(chainOf(app, id));
    else { app.select([id]); app.emit('open-item', el, e); }
  }
  hold(e) {
    const g = this.shown === e.pane && gripAt(this.grips, e.x, e.y, 17);
    if (g) { if (g.grip.hold) g.grip.hold(); return !!g.grip.hold; }
    this.menu(e); return true;
  }
  menu(e) {
    const { app } = this, id = this.under(e)[0];
    this.press = null;
    if (id !== undefined && !app.sel.has(id)) app.select([id]); else if (id === undefined) app.select([]);
    app.emit('menu', e);
  }
  cancel() { if (!this.act) return false; this.abort(); return true; }
  key(k) {
    const { app } = this;
    if (k === 'Tab' && this.list?.length > 1 && this.at) { this.nth = (this.nth + 1) % this.list.length; app.setHover(this.list[this.nth]); return true; }
    if (k === ' ' && app.sel.size) {
      const l = app.picked;
      app.edit('Flip', () => { for (const e of l) if (e.cat === 'wall') E.flipWall(app, e.id); else if (HOSTED.has(e.cat)) app.doc.set(e.id, E.shaped(e.flipX && !e.flipY ? { flipX: false, flipY: true } : e.flipX && e.flipY ? { flipX: false, flipY: false } : { flipX: true, flipY: !!e.flipY })); else if (['component', 'column', 'stair'].includes(e.cat)) E.rotate(app, [e.id], e.at || E.centreOf(app, [e.id]), Math.PI / 2); });
      return true;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[k];
    if (step && app.sel.size && app.active.isPlan) { const s = U.step(this.units, app.active.cam.ppm); app.edit('Nudge', () => E.move(app, [...app.sel], [step[0] * s, step[1] * s])); return true; }
    return false;
  }

  // ---- Drags ----

  pull(e) {
    const { app } = this, g = this.press.grip, { pane } = e;
    if (g.slide) {
      const a = pane.cam.toScreen(g.p), b = pane.cam.toScreen(g.p.map((v, i) => v + g.dir[i])), v = [b[0] - a[0], b[1] - a[1]], l2 = v[0] ** 2 + v[1] ** 2;
      if (l2 > 1) this.live(() => g.slide(((e.x - this.press.x) * v[0] + (e.y - this.press.y) * v[1]) / l2));
      return;
    }
    const s = app.snap.find(pane, e.x - (g.dx || 0), e.y - (g.dy || 0), { from: g.from, skip: g.skip || new Set(app.sel), touch: e.touch, free: e.alt || g.free, level: g.level });
    if (!s) return;
    this.cur = g.free ? null : s;
    if (e.touch && !g.free) app.loupe = { x: e.X, y: e.Y };
    this.live(() => g.move(s.p, e));
  }

  startMove(e) {
    const { app } = this, { doc, model } = app, { pane } = e, p = this.press, ids = [...app.sel].filter(id => !doc.get(id).pin), one = ids.length === 1 ? doc.get(ids[0]) : null;
    if (!ids.length) return false;
    const skip = new Set(ids); for (const id of ids) for (const h of model.hosted.get(id) || []) skip.add(h.id);
    const m = this.mv = { ids, one, skip };
    if (!pane.flat || pane.isPlan) {
      const at = pane.pointAt(p.x, p.y);
      if (!at) return false;
      m.base = [at[0], at[1]];
      const tol = 14 / (pane.flat ? pane.cam.ppm : pane.cam.pxPerM(at));
      let far = tol;
      for (const q of app.snap.index(pane.level).pts) if (skip.has(q.id)) { const k = dist(q.p, m.base); if (k < far) { far = k; m.grab = q.p; } }
      if (one?.cat === 'wall' && E.contacts(app, skip).some(c => c.kind !== 'tee')) m.n = left(unit(sub(one.b, one.a)));
    } else m.base = pane.cam.pageAt(p.x, p.y);
    this.act = 'shift';
    return true;
  }
  shift(e) {
    const { app } = this, { doc } = app, { pane } = e, m = this.mv, { one } = m;
    this.cur = null;
    if (pane.flat && !pane.isPlan) {
      const q = pane.cam.pageAt(e.x, e.y), s = U.step(this.units, pane.cam.ppm), r = v => e.alt ? v : Math.round(v / s) * s, { R } = pane.cam, dx = one?.cat === 'level' ? 0 : r(q[0] - m.base[0]), dz = r(q[1] - m.base[1]);
      this.live(() => { if (one?.cat === 'text' || one?.cat === 'line' || one?.cat === 'dim') E.move(app, m.ids, [dx, dz]); else E.move(app, m.ids, [R[0] * dx, R[1] * dx], { dz: Math.abs(dz) > Math.abs(dx) * 0.3 ? dz : 0 }); });
      return;
    }
    const at = pane.pointAt(e.x, e.y);
    if (!at) return;
    const p = [at[0], at[1]], ppm = pane.flat ? pane.cam.ppm : pane.cam.pxPerM(at), tol = (e.touch ? 16 : 9) / ppm;
    if (one && E.rides(one, doc)) { this.live(() => this.slide(one, p, tol, e)); return; }
    if (one?.cat === 'room') { this.live(() => { doc.set(one.id, { tag: [(one.tag || one.at)[0] + p[0] - m.base[0], (one.tag || one.at)[1] + p[1] - m.base[1]] }); }); return; }
    if (m.n) {
      let t = dot(sub(p, m.base), m.n);
      if (!e.alt) t = this.lineUp(one, m, t, tol, ppm);
      this.live(() => E.move(app, m.ids, [m.n[0] * t, m.n[1] * t]));
      return;
    }
    let v = sub(p, m.base);
    if (one?.cat === 'component' && !e.alt) { const k = this.settle(one, v, tol, pane.level); if (k) { this.live(() => E.move(app, m.ids, k)); return; } }
    if (!e.alt) {
      const g = m.grab || m.base, o = pane.flat ? [(g[0] - m.base[0]) * ppm, -(g[1] - m.base[1]) * ppm] : [0, 0], s = app.snap.find(pane, e.x + o[0], e.y + o[1], { from: g, skip: m.skip, touch: e.touch });
      if (s) { v = sub(s.p, g); this.cur = s; }
    }
    this.live(() => E.move(app, m.ids, v, { join: !e.alt }));
  }
  /** Slide a door or window, onto another wall if that is where the pointer has gone. */
  slide(o, p, tol, e) {
    const { app } = this, { doc } = app, near = wallNear(app, p, e.pane.level, 0.4), k = (o.w || doc.typeOf(o).w) / 2;
    let w = doc.get(o.host), d;
    const here = nearest(p, w.a, w.b);
    if (near && near.w.id !== w.id && here.d > Math.max(0.35, near.off * 2) && dist(near.w.a, near.w.b) > k * 2) { w = near.w; d = near.d; } else d = o.d + (w.id === o.host ? dot(sub(p, this.mv.base), unit(sub(w.b, w.a))) : 0);
    doc.set(o.id, { host: w.id, d: settleOnWall(app, w, d, k, tol, o.id, e.alt) });
  }
  /** Bring a wall into line with others parallel to it. */
  lineUp(w, m, t, tol, ppm) {
    const { app } = this, line = app.model.lines.get(w.id);
    let best = tol, to = null;
    for (const s of app.snap.index(w.level).segs) {
      if (m.skip.has(s.id) || !['centre', 'face', 'grid', 'edge'].includes(s.kind)) continue;
      const d = unit(sub(s.b, s.a));
      if (Math.abs(d[0] * m.n[0] + d[1] * m.n[1]) > 0.01) continue;
      const h = dot(sub(s.a, w.a), m.n);
      for (const k of [0, line.l, -line.r]) if (Math.abs(h - k - t) < best) { best = Math.abs(h - k - t); to = { t: h - k, s }; }
    }
    if (to) { const q = mad(mid(w.a, w.b), m.n, to.t), f = nearest(q, to.s.a, to.s.b).p; this.cur = { p: q, kind: null, guides: [[f, q]] }; return to.t; }
    const s = U.step(this.units, ppm); return Math.round(t / s) * s;
  }
  /** Rest furniture against walls and other furniture. */
  settle(o, v, tol, level) {
    const { app } = this, b = E.footprint(app, o);
    if (!b) return null;
    const c = [b.c[0] + v[0], b.c[1] + v[1]], ex = [Math.cos(b.r), Math.sin(b.r)], ey = left(ex), add = [0, 0];
    let any = false;
    const faces = app.snap.index(level).segs.filter(s => s.kind === 'face' && !this.mv.skip.has(s.id)).map(s => [s.a, s.b]);
    for (const e of app.doc.of('component')) if (e.id !== o.id && e.level === level) { const q = E.footprint(app, e); if (q && dist(q.c, c) < 4) { const x = [Math.cos(q.r) * q.w / 2, Math.sin(q.r) * q.w / 2], y = [-Math.sin(q.r) * q.d / 2, Math.cos(q.r) * q.d / 2], r = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [q.c[0] + x[0] * i + y[0] * j, q.c[1] + x[1] * i + y[1] * j]); r.forEach((a, i) => faces.push([a, r[(i + 1) % 4]])); } }
    for (const [ax, half, other, wide] of [[ex, b.w / 2, ey, b.d / 2], [ey, b.d / 2, ex, b.w / 2]]) {
      let best = tol;
      for (const [p, q] of faces) {
        const d = unit(sub(q, p));
        if (Math.abs(dot(d, ax)) > 0.02) continue;
        const h = dot(sub(p, c), ax), s0 = dot(sub(p, c), other), s1 = dot(sub(q, c), other);
        if (Math.max(s0, s1) < -wide - 0.3 || Math.min(s0, s1) > wide + 0.3) continue;
        for (const k of [half, -half]) if (Math.abs(h - k) < best) { best = Math.abs(h - k); add[ax === ex ? 0 : 1] = h - k; any = true; }
      }
    }
    return any ? [v[0] + ex[0] * add[0] + ey[0] * add[1], v[1] + ex[1] * add[0] + ey[1] * add[1]] : null;
  }

  marquee(e) { this.box = { x0: this.press.x, y0: this.press.y, x1: e.x, y1: e.y }; }
  /** Left to right takes what is wholly inside; right to left, whatever it touches. */
  lasso(e, p) {
    const { app } = this, whole = e.x >= p.x, b = [Math.min(e.x, p.x), Math.min(e.y, p.y), Math.max(e.x, p.x), Math.max(e.y, p.y)];
    const ids = within(app, e.pane, b, whole);
    app.select(ids, e.ctrl || app.multi ? 'add' : e.shift ? 'remove' : 'only');
  }

  askDim(dim, e) {
    const { app } = this, h = this.dims.find(h => h.dim === dim), r = this.pane.rect, at = h ? h.at : [e.x, e.y];
    app.ask({ x: at[0] + r.x, y: at[1] + r.y, centre: true, value: U.length(dim.v, this.units), label: 'Distance', ok: s => { const v = U.parseLength(s, this.units); if (!isFinite(v) || v < 0) return false; app.edit('Change dimension', () => dim.set(v)); } });
  }

  draw(pen, pane) {
    const { app } = this;
    if (pane !== app.active) return;
    this.shown = pane; this.grips = []; this.dims = [];
    const e = app.sel.size === 1 ? app.picked[0] : null;
    if (e && !e.pin && this.act !== 'marquee') {
      const grips = this.act === 'shift' ? [] : gripsFor(app, pane, e);
      if (!e.mesh || e.a || e.poly || e.at) this.dims = drawDims(pen, dimsFor(app, pane, e), this.units, grips);
      this.grips = drawGrips(pen, grips, this.hot);
    } else if (!app.sel.size && !pane.flat && pane.view.box) this.grips = drawGrips(pen, boxGrips(app, pane.view), this.hot);
    if (this.cur) { drawGuides(pen, this.cur); if (this.cur.kind) drawSnap(pen, this.cur); }
    if (this.box) {
      const { x0, y0, x1, y1 } = this.box, c = pen.c, whole = x1 >= x0;
      c.fillStyle = theme.accent; c.globalAlpha = 0.09; c.fillRect(x0, y0, x1 - x0, y1 - y0); c.globalAlpha = 1;
      pen.line([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], { close: true, color: theme.accent, w: 1.2, dash: whole ? null : [6, 4] });
    }
  }
}

/** Where along a wall something of half-width k comes to rest near d. */
export function settleOnWall(app, w, d, k, tol, not, free) {
  const spans = E.freeSpans(app, w, not).filter(([a, b]) => b - a > k * 2 - 1e-6);
  if (!spans.length) { const L = dist(w.a, w.b); return Math.max(k, Math.min(L - k, d)); }
  let s = spans[0], far = Infinity;
  for (const p of spans) { const g = d < p[0] + k ? p[0] + k - d : d > p[1] - k ? d - p[1] + k : 0; if (g < far) { far = g; s = p; } }
  d = Math.max(s[0] + k, Math.min(s[1] - k, d));
  if (free) return d;
  // Prefer the middle of the clear stretch between partitions, then round distances.
  const stops = [s[0], s[1]]; for (const [a, b] of E.teesOn(app, w)) stops.push(a, b);
  stops.sort((a, b) => a - b);
  const lo = Math.max(...stops.filter(v => v <= d)), hi = Math.min(...stops.filter(v => v >= d)), m = (lo + hi) / 2;
  if (Math.abs(m - d) < tol && m >= s[0] + k && m <= s[1] - k) return m;
  const step = U.step(app.doc.units, 8 / tol), v = lo + Math.round((d - k - lo) / step) * step + k;
  return Math.max(s[0] + k, Math.min(s[1] - k, v));
}

/** Walls joined end to end with this one. */
export function chainOf(app, id) {
  const { doc } = app, out = new Set([id]), todo = [id], walls = doc.of('wall').filter(w => w.a && w.level === doc.get(id).level);
  while (todo.length) { const w = doc.get(todo.pop()); for (const n of walls) if (!out.has(n.id) && ['a', 'b'].some(k => ['a', 'b'].some(j => dist(w[k], n[j]) < 0.013))) { out.add(n.id); todo.push(n.id); } }
  return [...out];
}

/** Ids of what a screen rectangle holds. */
export function within(app, pane, b, whole) {
  const { doc, model } = app, ids = new Set(), inn = p => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
  const cuts = (p, q) => {
    if (inn(p) || inn(q)) return true;
    let t0 = 0, t1 = 1; const d = [q[0] - p[0], q[1] - p[1]];
    for (const [k, lo, hi] of [[0, b[0], b[2]], [1, b[1], b[3]]]) { if (Math.abs(d[k]) < 1e-9) { if (p[k] < lo || p[k] > hi) return false; continue; } const a = (lo - p[k]) / d[k], c = (hi - p[k]) / d[k]; t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c)); if (t0 > t1) return false; }
    return true;
  };
  for (const [id, g] of model.geo) {
    const e = doc.get(id);
    if (!e || g.room || !pane.shows(e) || (app.temp?.only && !app.temp.only.has(id)) || app.temp?.hide?.has(id)) continue;
    if (pane.flat) { const [lo, hi] = pane.depthOf(g.box); if (hi <= 1e-4 || lo > pane.far) continue; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < 8; i++) { const p = pane.cam.toScreen([g.box[(i & 1) * 3], g.box[(i >> 1 & 1) * 3 + 1], g.box[(i >> 2) * 3 + 2]]); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    if (!(x1 >= b[0] && x0 <= b[2] && y1 >= b[1] && y0 <= b[3])) continue;
    if (x0 >= b[0] && x1 <= b[2] && y0 >= b[1] && y1 <= b[3]) { ids.add(id); continue; }
    if (whole) { if (g.parts.every(p => { for (let i = 0; i < p.pos.length; i += 3) if (!inn(pane.cam.toScreen([p.pos[i], p.pos[i + 1], p.pos[i + 2]]))) return false; return true; })) ids.add(id); continue; }
    if (g.parts.some(p => { for (let i = 0; i < p.edge.length; i += 6) if (cuts(pane.cam.toScreen([p.edge[i], p.edge[i + 1], p.edge[i + 2]]), pane.cam.toScreen([p.edge[i + 3], p.edge[i + 4], p.edge[i + 5]]))) return true; return false; })) ids.add(id);
  }
  const notes = new Map();
  for (const h of pane.hits || []) { const l = notes.get(h.id); l ? l.push(h) : notes.set(h.id, [h]); }
  for (const [id, l] of notes) {
    const e = doc.get(id);
    if (!e || e.cat === 'view' || e.cat === 'level' || model.geo.has(id) && e.cat !== 'room') continue;
    const t = h => h.a ? (whole ? inn(h.a) && inn(h.b) : cuts(h.a, h.b)) : inn(h.p);
    if (e.cat === 'room' ? whole && l.every(t) : whole ? l.every(t) : l.some(t)) ids.add(id);
  }
  return [...ids];
}
export { categoryOf };
