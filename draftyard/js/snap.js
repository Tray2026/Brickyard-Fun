// Finding the point someone means: ends, corners, middles and crossings first,
// then lines, then right angles and lining up with what is already there.
import { Grid, add, bounds, cross, dist, dot, left, lineX, mad, mid, nearest, same, sub, unit } from './geom.js';
import { gridX } from './dims.js';
import { step } from './units.js';

const BONUS = { end: 5, corner: 4, cross: 4, vertex: 3, centre: 1, mid: 2, jamb: 1 };
export const SNAP_NAMES = { end: 'End', corner: 'Corner', cross: 'Crossing', vertex: 'Corner', centre: 'Centre', mid: 'Middle', jamb: 'Jamb', on: 'On line', perp: 'Square to line', level: 'Level' };

export class Snap {
  constructor(app) { this.app = app; this.cache = new Map(); }
  dirty() { this.cache.clear(); }

  /** Everything on a level worth snapping to. */
  index(level) {
    let ix = this.cache.get(level);
    if (ix) return ix;
    const { doc, model } = this.app, pts = [], segs = [], P = (p, kind, id) => pts.push({ p, kind, id }), L = (a, b, kind, id) => { if (dist(a, b) > 1e-4) segs.push({ a, b, kind, id }); };
    const z = doc.z(level);
    for (const w of model.wallsAt(level)) {
      const f = model.feet.get(w.id);
      P(w.a, 'end', w.id); P(w.b, 'end', w.id); P(mid(w.a, w.b), 'mid', w.id); L(w.a, w.b, 'centre', w.id);
      if (f) { for (const k of ['La', 'Ra', 'Lb', 'Rb']) P(f[k], 'corner', w.id); L(f.La, f.Lb, 'face', w.id); L(f.Ra, f.Rb, 'face', w.id); }
      for (const h of model.hostedBy(w.id)) { const t = doc.typeOf(h), d = unit(sub(w.b, w.a)), k = (h.w || t.w) / 2; P(mad(w.a, d, h.d), 'centre', h.id); P(mad(w.a, d, h.d - k), 'jamb', h.id); P(mad(w.a, d, h.d + k), 'jamb', h.id); }
    }
    const grids = doc.of('grid');
    grids.forEach((g, i) => { L(g.a, g.b, 'grid', g.id); for (const h of grids.slice(i + 1)) { const x = lineX(g.a, sub(g.b, g.a), h.a, sub(h.b, h.a)); if (x && x.t > 0 && x.t < 1 && x.s > 0 && x.s < 1) P(x.p, 'cross', g.id); } });
    for (const c of ['floor', 'ceiling', 'roof']) for (const e of doc.of(c)) if (e.poly && (e.level === level || Math.abs(model.z(e) - z) < 0.6)) for (const r of [e.poly, ...(e.holes || [])]) r.forEach((p, i) => { P(p, 'vertex', e.id); L(p, r[(i + 1) % r.length], 'edge', e.id); });
    for (const c of ['separator', 'line', 'beam']) for (const e of doc.of(c)) if (e.a && (e.level === level || c === 'line')) { P(e.a, 'end', e.id); P(e.b, 'end', e.id); L(e.a, e.b, 'line', e.id); }
    for (const e of doc.of('column')) if (e.at && Math.abs(doc.z(e.level) - z) < 0.6) P(e.at, 'centre', e.id);
    for (const e of doc.of('stair')) if (!e.mesh && e.level === level) model.stairOf(e).ring.forEach((p, i, r) => { P(p, 'vertex', e.id); L(p, r[(i + 1) % 4], 'edge', e.id); });
    // Where wall and grid lines cross.
    const g = new Grid(4), gp = new Grid(4);
    segs.forEach(s => { const [x0, y0, x1, y1] = bounds([s.a, s.b]); g.add([x0, y0, x1, y1], s); });
    pts.forEach(p => gp.add([p.p[0], p.p[1], p.p[0], p.p[1]], p));
    this.cache.set(level, ix = { pts, segs, g, gp });
    return ix;
  }

  /**
   * from: where the line being drawn starts. skip: ids to ignore. Returns
   * {p, kind, id, guides: [[p, q]...]} with p always filled in.
   */
  find(pane, sx, sy, { from = null, skip, touch, free, dirs = [], level = pane.level } = {}) {
    const { app } = this, raw = pane.pointAt(sx, sy, app.doc.z(level));
    skip = skip || app.ghost;
    if (!raw) return null;
    if (!pane.isPlan && pane.flat) return this.upright(pane, sx, sy, { from });
    const c = [raw[0], raw[1]], ppm = pane.flat ? pane.cam.ppm : pane.cam.pxPerM(raw), tol = (touch ? 20 : 11) / ppm, out = { p: c, kind: null, guides: [] };
    if (free || !app.prefs.snap) { if (from) out.p = this.round(from, c, ppm); return out; }
    const ix = this.index(level), box = [c[0] - tol, c[1] - tol, c[0] + tol, c[1] + tol], use = o => !skip || !skip.has(o.id);

    let best = null, score = Infinity;
    for (const q of ix.gp.near(box)) if (use(q)) { const d = dist(q.p, c); if (d < tol) { const s = d * ppm - BONUS[q.kind]; if (s < score) { score = s; best = q; } } }
    const near = [...ix.g.near(box)].filter(use).map(s => ({ s, n: nearest(c, s.a, s.b) })).filter(o => o.n.d < tol).sort((a, b) => a.n.d - b.n.d);
    if (!best) for (let i = 0; i < Math.min(4, near.length) && !best; i++) for (let j = i + 1; j < Math.min(5, near.length); j++) {
      const a = near[i].s, b = near[j].s, x = lineX(a.a, sub(a.b, a.a), b.a, sub(b.b, b.a));
      if (x && x.t > -1e-6 && x.t < 1 + 1e-6 && x.s > -1e-6 && x.s < 1 + 1e-6 && dist(x.p, c) < tol) { best = { p: x.p, kind: 'cross', id: a.id }; break; }
    }
    if (best) return { p: best.p, kind: best.kind, id: best.id, guides: [] };

    // The direction being drawn, pulled to right angles and to existing walls.
    let ray = null;
    if (from && dist(from, c) > 1e-6) {
      const v = sub(c, from), t = Math.atan2(v[1], v[0]);
      const tryDir = (a, w) => { let d = Math.abs(t - a) % Math.PI; d = Math.min(d, Math.PI - d); if (d < w && (!ray || d / w < ray.d)) ray = { d: d / w, dir: [Math.cos(a), Math.sin(a)] }; };
      for (let k = 0; k < 24; k++) { const a = k * Math.PI / 12; tryDir(a, k % 6 === 0 ? 0.1 : k % 3 === 0 ? 0.06 : 0.028); }
      for (const d of dirs) for (const q of [0, Math.PI / 2]) tryDir(Math.atan2(d[1], d[0]) + q, 0.09);
    }
    if (ray) {
      const along = mad(from, ray.dir, dot(sub(c, from), ray.dir));
      for (const { s } of near) { const x = lineX(from, ray.dir, s.a, sub(s.b, s.a)); if (x && x.s > -1e-6 && x.s < 1 + 1e-6 && dist(x.p, c) < tol * 1.6) return { p: x.p, kind: 'on', id: s.id, guides: [[from, x.p]], seg: s }; }
      // Line up with something already drawn.
      const k = this.track(ix, along, tol, use, ray.dir);
      if (k) return { p: k.p, kind: null, guides: [[k.from, k.p], [from, k.p]] };
      return { p: this.round(from, along, ppm), kind: null, guides: [[from, along]], ray: true };
    }
    if (near.length) {
      const { s, n } = near[0];
      if (from) { const f = nearest(from, s.a, s.b); if (f.t > 0 && f.t < 1 && dist(f.p, c) < tol) return { p: f.p, kind: 'perp', id: s.id, guides: [[from, f.p]], seg: s }; }
      return { p: n.p, kind: 'on', id: s.id, guides: [], seg: s };
    }
    if (!from) { const kx = this.align(ix, c, tol, use); if (kx) return kx; }
    if (from) out.p = this.round(from, c, ppm);
    else { const s = step(app.doc.units, ppm); out.p = [Math.round(c[0] / s) * s, Math.round(c[1] / s) * s]; }
    return out;
  }
  round(from, p, ppm) { const s = step(this.app.doc.units, ppm), L = dist(from, p); if (L < 1e-9) return p; const k = Math.max(s, Math.round(L / s) * s); return mad(from, unit(sub(p, from)), k); }
  /** A point on the ray level with, or square to, some other point. */
  track(ix, p, tol, use, dir) {
    let best = null, d = tol * 0.7;
    const n = left(dir);
    for (const q of ix.pts) if (use(q) && q.kind !== 'mid' && q.kind !== 'jamb') { const k = Math.abs(dot(sub(q.p, p), dir)); if (k < d && Math.abs(dot(sub(q.p, p), n)) < 40) { d = k; best = q; } }
    return best && { p: mad(p, dir, dot(sub(best.p, p), dir)), from: best.p };
  }
  align(ix, c, tol, use) {
    let bx = null, by = null, dx = tol * 0.7, dy = tol * 0.7;
    for (const q of ix.pts) if (use(q) && q.kind !== 'mid' && q.kind !== 'jamb') { const a = Math.abs(q.p[0] - c[0]), b = Math.abs(q.p[1] - c[1]); if (a < dx && b < 40) { dx = a; bx = q; } if (b < dy && a < 40) { dy = b; by = q; } }
    if (!bx && !by) return null;
    const p = [bx ? bx.p[0] : c[0], by ? by.p[1] : c[1]];
    return { p, kind: null, guides: [...(bx ? [[bx.p, p]] : []), ...(by ? [[by.p, p]] : [])] };
  }
  /** In an elevation or section, points are [across, height]. */
  upright(pane, sx, sy, { from }) {
    const { doc } = this.app, c = pane.cam.pageAt(sx, sy), tol = 10 / pane.cam.ppm, out = { p: c.slice(), kind: null, guides: [], page: true };
    for (const l of doc.levels()) if (Math.abs(l.z - c[1]) < tol) { out.p[1] = l.z; out.kind = 'level'; out.id = l.id; }
    for (const g of doc.of('grid')) { const x = gridX(g, pane); if (x !== null && Math.abs(x - c[0]) < tol) { out.p[0] = x; out.kind = out.kind || 'on'; } }
    if (from) { if (Math.abs(c[0] - from[0]) < tol) out.p[0] = from[0]; if (Math.abs(c[1] - from[1]) < tol) out.p[1] = from[1]; }
    if (!out.kind) { const s = step(doc.units, pane.cam.ppm); out.p[1] = Math.round(out.p[1] / s) * s; }
    return out;
  }
}

/** The wall nearest a point on a level: {w, d (along it), side (+1 outside), off}. */
export function wallNear(app, p, level, reach) {
  const { model, doc } = app;
  let best = null, far = reach;
  for (const w of model.wallsAt(level)) {
    const n = nearest(p, w.a, w.b), dir = unit(sub(w.b, w.a)), h = dot(sub(p, w.a), left(dir)), gap = Math.max(0, h > 0 ? h - w.l : -h - w.r, n.d - Math.max(w.l, w.r));
    if (gap < far || (gap === 0 && far === 0 && best && n.d < best.off)) { far = gap; best = { w: doc.get(w.id), d: n.t * dist(w.a, w.b), off: n.d, h, dir }; }
  }
  if (best) best.side = (best.h - (best.w.loc === 'center' || !best.w.loc ? 0 : 0)) * (best.w.flip ? -1 : 1) >= 0 ? 1 : -1;
  return best;
}
export { add, cross, same };
