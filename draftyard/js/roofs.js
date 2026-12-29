// Roof shapes over any footprint. The footprint's sides move inwards as height
// rises, each at its own rate; what they sweep out is the roof.
import { Grid, add, area, bounds, ccw, cross, dist, dot, inside, left, lineX, mad, mul, nearest, same, sub, tidy, unit } from './geom.js';

const EPS = 1e-5;

/** A corner's drift per unit of height, between side e and the next side f. */
function drift(e, f) {
  const n = left(e.d), m = left(f.d), k = cross(e.d, f.d);
  if (Math.abs(k) < 1e-6) return mul(n, (e.v + f.v) / 2);
  // The point where both moved lines meet: q·n = e.v, q·m = f.v.
  return [(e.v * m[1] - f.v * n[1]) / k, (f.v * n[0] - e.v * m[0]) / k];
}

/** Drop vanished sides and cut the ring where it touches itself. */
function settle(ring) {
  const queue = [ring], done = [];
  for (let guard = 0; queue.length && guard < 400; guard++) {
    let r = queue.pop();
    r = r.filter((s, i) => dist(s.p, r[(i + 1) % r.length].p) > EPS * 4);
    const n = r.length;
    if (n < 3 || Math.abs(area(r.map(s => s.p))) < 1e-7) continue;
    let cut = null;
    for (let i = 0; i < n && !cut; i++) for (let j = 0; j < n; j++) {
      if (j === i || (j + 1) % n === i) continue;
      const a = r[j].p, b = r[(j + 1) % n].p, q = nearest(r[i].p, a, b);
      if (q.d < EPS * 4) { cut = [i, j, same(q.p, a, EPS * 4) ? 0 : same(q.p, b, EPS * 4) ? 1 : 0.5]; break; }
    }
    if (!cut) { done.push(r); continue; }
    // Corner i lies on side j: one ring runs i..j, the other j..i.
    const [i, j, end] = cut, walk = (from, to) => { const o = []; for (let k = from; ; k = (k + 1) % n) { o.push({ ...r[k] }); if (k === to) return o; } };
    if (end === 0.5) {
      queue.push(walk(i, j), [{ ...r[j], p: r[i].p }, ...walk((j + 1) % n, (i + n - 1) % n)]);
    } else {
      const m = end ? (j + 1) % n : j;
      if (m === i) { done.push(r); continue; }
      queue.push(walk(i, (m + n - 1) % n), walk(m, (i + n - 1) % n));
    }
  }
  return done;
}

/**
 * Sweep a footprint. `slopes` gives each side's rise over run; 0 leaves that
 * side upright (a gable). Returns {side, a0, b0, b1, a1, z0, z1} strips, z
 * measured from the footprint, or null when the shape can't be worked out.
 */
export function sweep(poly, slopes) {
  const n = poly.length;
  let rings = [poly.map((p, i) => ({ p, d: unit(sub(poly[(i + 1) % n], p)), v: slopes[i] > 1e-6 ? 1 / slopes[i] : 0, side: i }))];
  if (!rings[0].some(s => s.v)) return null;
  const strips = [];
  let z = 0;
  for (let guard = 0; rings.length && guard < 60 + n * 12; guard++) {
    let step = Infinity;
    for (const r of rings) {
      const m = r.length;
      r.forEach((s, i) => { s.m = drift(r[(i + m - 1) % m], s); });
      r.forEach((s, i) => {
        const t = r[(i + 1) % m], L = dist(s.p, t.p), k = dot(sub(t.m, s.m), s.d);
        if (k < -1e-9) step = Math.min(step, -L / k);
        const prev = r[(i + m - 1) % m];
        if (cross(prev.d, s.d) > -1e-9) return; // only a reflex corner can split the ring
        r.forEach((o, j) => {
          if (j === i || o === prev) return;
          const nn = left(o.d), h = dot(sub(s.p, o.p), nn), q = dot(s.m, nn) - o.v;
          if (h < -EPS || q > -1e-9) return;
          const at = h / -q;
          if (at > step) return;
          const u = r[(j + 1) % m], A = mad(o.p, o.m, at), B = mad(u.p, u.m, at), P = mad(s.p, s.m, at);
          const x = dot(sub(P, A), o.d);
          if (x > -EPS * 4 && x < dot(sub(B, A), o.d) + EPS * 4) step = at;
        });
      });
    }
    if (!isFinite(step) || step > 1e4) return null;
    step = Math.max(step, 0);
    const next = [];
    for (const r of rings) {
      const moved = r.map(s => ({ ...s, p: mad(s.p, s.m, step) }));
      if (step > 1e-9) r.forEach((s, i) => {
        const k = (i + 1) % r.length;
        strips.push({ side: s.side, a0: s.p, b0: r[k].p, b1: moved[k].p, a1: moved[i].p, z0: z, z1: z + step });
      });
      next.push(...settle(moved));
    }
    z += step;
    rings = next;
  }
  return rings.length ? null : strips;
}

/**
 * A roof from its outline at the wall line. Returns its eaves outline, strips
 * lifted so the underside meets `base` at the wall line, the thickness
 * measured straight up, and `z(p)`, the height of the underside at a point.
 */
export function roofShape({ poly, slope = 0.5, overhang = 0, gables = [], thickness = 0.25, base = 0, flat = false }) {
  const src = ccw(poly), turned = src !== poly;
  const gable = i => gables.includes(turned ? poly.length - 2 - i < 0 ? poly.length - 1 : poly.length - 2 - i : i);
  const n = src.length;
  const eaves = overhang ? src.map((p, i) => {
    const d1 = unit(sub(p, src[(i + n - 1) % n])), d2 = unit(sub(src[(i + 1) % n], p));
    const x = lineX(mad(p, left(d1), -overhang), d1, mad(p, left(d2), -overhang), d2);
    return x ? x.p : mad(p, left(d1), -overhang);
  }) : src;
  const flatShape = () => ({ eaves, strips: null, up: thickness, bottom: base, z: () => base });
  if (flat || slope < 1e-4) return flatShape();
  const strips = sweep(eaves, eaves.map((_, i) => gable(i) ? 0 : slope));
  if (!strips) return flatShape();
  const bottom = base - overhang * slope;
  for (const s of strips) { s.z0 += bottom; s.z1 += bottom; s.gable = gable(s.side); }
  const planes = strips.filter(s => !s.gable).map(s => ({ s, q: [s.a0, s.b0, s.b1, s.a1], n: left(unit(sub(s.b0, s.a0))) }));
  const z = p => {
    let best = null, d = Infinity;
    for (const k of planes) {
      let e = 0;
      if (!inside(p, k.q)) for (let i = 0, j = 3; i < 4; j = i++) e = Math.min(e || Infinity, nearest(p, k.q[j], k.q[i]).d);
      if (e < d) { d = e; best = k; if (!e) break; }
    }
    if (!best) return bottom;
    const { s } = best, h = dot(sub(p, s.a0), best.n) * slope;
    return Math.max(s.z0, Math.min(s.z1, s.z0 + h));
  };
  return { eaves, strips, up: thickness * Math.sqrt(1 + slope * slope), bottom, z, slope };
}

/**
 * The same for a roof known only by its triangles, as one from a file is: `z(p)`
 * is the height of its underside, or undefined where it isn't overhead.
 */
export function underOf(parts) {
  const grid = new Grid(1.5);
  for (const { pos, idx } of parts) for (let i = 0; i < idx.length; i += 3) {
    const q = [0, 1, 2].map(k => { const o = idx[i + k] * 3; return [pos[o], pos[o + 1], pos[o + 2]]; }), [a, b, c] = q;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(z) < Math.hypot(x, y, z) * 0.05 || Math.abs(z) < 1e-9) continue; // upright, or no size
    if (z < 0) q.reverse();
    grid.add(bounds(q), { q, at: p => a[2] - (x * (p[0] - a[0]) + y * (p[1] - a[1])) / z });
  }
  const over = (p, q) => { for (let i = 0; i < 3; i++) { const a = q[i], b = q[(i + 1) % 3], d = sub(b, a); if (cross(d, sub(p, a)) < -1e-4 * Math.hypot(d[0], d[1])) return false; } return true; };
  const z = p => { let low; for (const t of grid.near([p[0], p[1], p[0], p[1]])) if (over(p, t.q)) { const h = t.at(p); if (low === undefined || h < low) low = h; } return low; };
  const profile = (a, b) => {
    const L = dist(a, b), d = unit(sub(b, a)), at = [];
    for (const t of grid.near(bounds([a, b]))) for (let i = 0; i < 3; i++) { const e = sub(t.q[(i + 1) % 3], t.q[i]), x = lineX(a, d, t.q[i], e); if (x && x.s > -1e-6 && x.s < 1 + 1e-6 && x.t > 2e-3 && x.t < L - 2e-3) at.push(x.t); }
    at.sort((p, q) => p - q);
    // Where the roof starts or stops overhead, or steps, there is a point on either side.
    const pts = [[0, z(a)]], put = t => pts.push([t, z(mad(a, d, t))]);
    let last = 0;
    for (const t of at) { if (t - last < 2e-3) continue; last = t; const p = z(mad(a, d, t - 6e-4)), q = z(mad(a, d, t + 6e-4)); if (p === undefined ? q !== undefined : q === undefined || Math.abs(p - q) > 4e-3) { put(t - 6e-4); put(t + 6e-4); } else put(t); }
    pts.push([L, z(b)]);
    return pts;
  };
  return { z, profile };
}

/** Where the line from a to b changes pitch under a roof: [[distance, z]...]. */
export function profileUnder(shape, a, b) {
  if (shape.profile) return straight(shape.profile(a, b));
  const L = dist(a, b), d = unit(sub(b, a)), at = [0, L];
  if (shape.strips) for (const s of shape.strips) {
    const q = [s.a0, s.b0, s.b1, s.a1];
    for (let i = 0, j = 3; i < 4; j = i++) {
      const e = sub(q[i], q[j]), x = lineX(a, d, q[j], e);
      if (x && x.s > -1e-6 && x.s < 1 + 1e-6 && x.t > 1e-3 && x.t < L - 1e-3) at.push(x.t);
    }
  }
  at.sort((p, q) => p - q);
  const pts = [];
  for (const t of at) if (!pts.length || t - pts[pts.length - 1][0] > 1e-3) pts.push([t, shape.z(mad(a, d, t))]);
  return straight(pts);
}
/** Drop the points that lie on a straight run. */
function straight(pts) {
  const out = [];
  pts.forEach((p, i) => {
    const u = out[out.length - 1], v = pts[i + 1];
    if (u && v && (u[1] === undefined ? p[1] === undefined && v[1] === undefined : Math.abs(u[1] + (v[1] - u[1]) * (p[0] - u[0]) / (v[0] - u[0]) - p[1]) <= 1e-3)) return;
    out.push(p);
  });
  return out;
}

/**
 * Whether the top of a roof given as triangles, [[x, y, z]...] each, is one pitch over a plain outline, as
 * roofShape() makes: {poly, slope, gables, eave}, where `eave` is the height of its top along the eaves. Null if not.
 */
export function pitchOf(tops, outline) {
  const poly = tidy(outline, 2e-3), n = poly.length, faces = tops.map(q => { const [a, b, c] = q, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], z = u[0] * v[1] - u[1] * v[0]; return { q, g: [-(u[1] * v[2] - u[2] * v[1]) / z, -(u[2] * v[0] - u[0] * v[2]) / z] }; });
  if (n < 3 || n > 60) return null;
  const at = p => faces.find(f => inside(p, f.q)), height = (f, p) => f.q[0][2] + dot(f.g, sub(p, f.q[0]));
  let slope = 0, eave = null, eaves = 0;
  const gables = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], d = unit(sub(b, a)), m = left(d), f = at(mad(mad(a, d, dist(a, b) * 0.31), m, 0.01)), k = f && Math.hypot(...f.g);
    if (!f) return null;
    const up = k > 1e-3 ? dot(f.g, m) / k : 0;
    if (up < 0.999) { gables.push(i); continue; }
    const h = height(f, a);
    if (eave === null) { slope = k; eave = h; }
    if (Math.abs(k - slope) > slope * 0.02 || Math.abs(h - eave) > 0.01) return null;
    eaves++;
  }
  if (!eaves || slope < 5e-3) return null;
  const shape = roofShape({ poly, slope, gables, thickness: 0.1, base: 0 });
  if (!shape.strips) return null;
  for (const f of faces) { const c = [0, 1].map(k => (f.q[0][k] + f.q[1][k] + f.q[2][k]) / 3); for (const v of [c, ...f.q]) { const p = v === c ? c : [v[0] + (c[0] - v[0]) * 0.02, v[1] + (c[1] - v[1]) * 0.02]; if (Math.abs(shape.z(p) + eave - height(f, p)) > 0.015) return null; } }
  return { poly, slope, gables, eave };
}

/** Sides that make sense as gables: the ends of the footprint's wings. */
export function gableEnds(poly) {
  const p = ccw(poly), turned = p !== poly, n = p.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], e = p[(i + 2) % n];
    const d0 = unit(sub(b, a)), d1 = unit(sub(c, b)), d2 = unit(sub(e, c)), w = dist(b, c);
    if (cross(d0, d1) > 0.7 && cross(d1, d2) > 0.7 && w <= Math.min(dist(a, b), dist(c, e)) + 1e-6) out.push(i);
  }
  // A square would gable every side: keep two that face each other.
  const keep = out.length === n ? out.filter(i => i % 2) : out;
  return turned ? keep.map(i => (2 * n - 2 - i) % n) : keep;
}
export { tidy, add };
