// Plane geometry. Points are [x, y] in metres; polygons are arrays of points
// without a repeated last point; "left" is counter-clockwise from a direction.
import earcut from './lib/earcut.js';

export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const mad = (a, d, k) => [a[0] + d[0] * k, a[1] + d[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const len = a => Math.hypot(a[0], a[1]);
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const left = a => [-a[1], a[0]];
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const mid = (a, b) => lerp(a, b, 0.5);
export const unit = a => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0]; };
export const angle = a => Math.atan2(a[1], a[0]);
export const rot = (a, t) => { const c = Math.cos(t), s = Math.sin(t); return [a[0] * c - a[1] * s, a[0] * s + a[1] * c]; };
export const rotAbout = (p, c, t) => add(c, rot(sub(p, c), t));
export const same = (a, b, tol = 1e-6) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol;

/** Mirror p in the line through a and b. */
export function mirror(p, a, b) {
  const d = unit(sub(b, a)), r = sub(p, a), t = dot(r, d);
  return sub(mul(mad(a, d, t), 2), p);
}

/** Where line p+t·d meets line q+s·e, as {t, s, p}, or null when parallel. */
export function lineX(p, d, q, e) {
  const k = cross(d, e);
  if (Math.abs(k) < 1e-9 * (len(d) * len(e) || 1)) return null;
  const r = sub(q, p), t = cross(r, e) / k, s = cross(r, d) / k;
  return { t, s, p: mad(p, d, t) };
}

/** Nearest point on segment ab: {p, t (0..1), d}. */
export function nearest(p, a, b) {
  const d = sub(b, a), l2 = dot(d, d);
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
  const q = mad(a, d, t);
  return { p: q, t, d: dist(p, q) };
}

/** Signed area, positive when counter-clockwise. */
export function area(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += cross(poly[j], poly[i]);
  return s / 2;
}
export const ccw = poly => area(poly) < 0 ? poly.slice().reverse() : poly;

export function perimeter(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += dist(poly[j], poly[i]);
  return s;
}

export function centroid(poly) {
  let x = 0, y = 0, k = 0;
  const o = poly[0];
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = sub(poly[j], o), b = sub(poly[i], o), c = cross(a, b);
    x += (a[0] + b[0]) * c; y += (a[1] + b[1]) * c; k += c;
  }
  if (Math.abs(k) < 1e-12) return poly.reduce((s, p) => mad(s, p, 1 / poly.length), [0, 0]);
  return [o[0] + x / (3 * k), o[1] + y / (3 * k)];
}

export function inside(p, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** A point well inside the polygon: where a label reads best. */
export function pole(poly, holes = []) {
  const [x0, y0, x1, y1] = bounds(poly);
  const score = p => {
    const inn = inside(p, poly) && !holes.some(h => inside(p, h));
    let d = Infinity;
    for (const ring of [poly, ...holes])
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, nearest(p, ring[j], ring[i]).d);
    return inn ? d : -d;
  };
  let best = centroid(poly), s = score(best) * 1.05;
  let w = x1 - x0, h = y1 - y0, c = [(x0 + x1) / 2, (y0 + y1) / 2];
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
      const p = [c[0] + (i / 8 - 0.5) * w, c[1] + (j / 8 - 0.5) * h], k = score(p);
      if (k > s) { s = k; best = p; }
    }
    c = best; w /= 4; h /= 4;
  }
  return best;
}

export function bounds(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
  }
  return [x0, y0, x1, y1];
}

/** Without repeated points or points on a straight run. */
export function tidy(poly, tol = 1e-4) {
  let out = poly.filter((p, i) => !same(p, poly[(i + poly.length - 1) % poly.length], tol));
  for (let again = true; again && out.length > 3;) {
    again = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length];
      const d = sub(c, a), l = len(d);
      if (l < tol || Math.abs(cross(sub(b, a), d)) / l < tol) { out.splice(i, 1); again = true; break; }
    }
  }
  return out;
}

/**
 * Move each side of a polygon by its own distance, positive to the left of
 * its direction (inwards for a counter-clockwise ring).
 */
export function offset(poly, by) {
  const n = poly.length, o = i => typeof by === 'number' ? by : by[i], out = [];
  for (let i = 0; i < n; i++) {
    const h = (i + n - 1) % n, p = poly[i];
    const d1 = unit(sub(p, poly[h])), d2 = unit(sub(poly[(i + 1) % n], p));
    const a = mad(p, left(d1), o(h)), b = mad(p, left(d2), o(i));
    const x = Math.abs(cross(d1, d2)) > 1e-4 ? lineX(a, d1, b, d2) : null;
    if (x) out.push(x.p);
    else if (same(a, b, 1e-6)) out.push(a);
    else out.push(a, b);
  }
  return out;
}

/** Triangles over a polygon with holes: {pts, tri} with tri as index triples. */
export function triangulate(poly, holes = []) {
  const pts = poly.slice(), at = [], flat = [];
  for (const h of holes) { at.push(pts.length); pts.push(...h); }
  for (const p of pts) flat.push(p[0], p[1]);
  const tri = earcut(flat, at.length ? at : null, 2);
  // earcut keeps the ring's own turn; callers want counter-clockwise.
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [pts[tri[i]], pts[tri[i + 1]], pts[tri[i + 2]]];
    if (cross(sub(b, a), sub(c, a)) < 0) { const k = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = k; }
  }
  return { pts, tri };
}

/** The part of a flat, convex shape, in a plan or in space, on the side of a line or plane where n·p >= c. */
export function half(pts, [x, y, z = 0], c) {
  const h = p => x * p[0] + y * p[1] + (z && z * p[2]) - c, out = [];
  let p = pts[pts.length - 1], dp = p && h(p);
  for (const q of pts) {
    const dq = h(q);
    if (dp >= 0 !== dq >= 0) { const t = dp / (dp - dq), from = p; out.push(q.map((v, k) => from[k] + (v - from[k]) * t)); }
    if (dq >= 0) out.push(q);
    p = q; dp = dq;
  }
  return out;
}

/** The part of segment ab inside a convex ring grown by `grow`: [t0, t1] or null. */
export function clipConvex(a, b, ring, grow = 0) {
  let t0 = 0, t1 = 1;
  const d = sub(b, a);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const e = sub(ring[i], ring[j]), l = len(e);
    if (l < 1e-9) continue;
    const n = [e[1] / l, -e[0] / l]; // outwards of a counter-clockwise ring
    const da = dot(sub(a, ring[j]), n) - grow, k = dot(d, n);
    if (Math.abs(k) < 1e-12) { if (da > 0) return null; continue; }
    const t = -da / k;
    if (k > 0) t1 = Math.min(t1, t); else t0 = Math.max(t0, t);
    if (t0 >= t1) return null;
  }
  return [t0, t1];
}

/** 0..1 less the given spans. */
export function gaps(spans) {
  const out = [];
  let at = 0;
  for (const [a, b] of spans.slice().sort((p, q) => p[0] - q[0])) {
    if (a > at) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < 1) out.push([at, 1]);
  return out;
}

export function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = list => {
    const h = [];
    for (const q of list) {
      while (h.length > 1 && cross(sub(h[h.length - 1], h[h.length - 2]), sub(q, h[h.length - 2])) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return half(p).concat(half(p.slice().reverse()));
}

/** Buckets of boxes, to find neighbours without testing every pair. */
/** Numbers points in the plane, giving one number to all those within `tol` of each other. */
export function weld(tol = 5e-4) {
  const pts = [], cells = new Map(), at = (x, y) => x * 73856093 ^ y * 19349663;
  const id = p => {
    const x0 = Math.round((p[0] - tol) / tol / 4), x1 = Math.round((p[0] + tol) / tol / 4), y0 = Math.round((p[1] - tol) / tol / 4), y1 = Math.round((p[1] + tol) / tol / 4);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const n of cells.get(at(x, y)) || []) if (Math.abs(pts[n][0] - p[0]) < tol && Math.abs(pts[n][1] - p[1]) < tol) return n;
    const k = at(Math.round(p[0] / tol / 4), Math.round(p[1] / tol / 4)), l = cells.get(k);
    pts.push([p[0], p[1]]); l ? l.push(pts.length - 1) : cells.set(k, [pts.length - 1]);
    return pts.length - 1;
  };
  return { id, pts };
}

export class Grid {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  each([x0, y0, x1, y1], f) {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++)
      for (let j = Math.floor(y0 / c); j <= Math.floor(y1 / c); j++) f(i + ',' + j);
  }
  add(box, item) { this.each(box, k => { const l = this.map.get(k); l ? l.push(item) : this.map.set(k, [item]); }); }
  remove(box, item) { this.each(box, k => { const l = this.map.get(k), i = l ? l.indexOf(item) : -1; if (i >= 0) l.length > 1 ? l.splice(i, 1) : this.map.delete(k); }); }
  near(box) {
    const out = new Set();
    this.each(box, k => { for (const i of this.map.get(k) || []) out.add(i); });
    return out;
  }
}
