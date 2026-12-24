// The regions walls enclose: rooms, and the outline of the building.
import { Grid, area, bounds, cross, dist, dot, inside, left, lineX, mad, offset, perimeter, sub, tidy, unit } from './geom.js';

const TOL = 0.012;

/**
 * A map of wall lines. `walls` as for solveJoins, `lines` are separators
 * {a, b} with no thickness. A wall that stops at another wall's face is
 * carried on to its line, so regions close.
 */
export function network(walls, lines = [], { prune = false } = {}) {
  const segs = [...walls.map(w => ({ a: w.a, b: w.b, l: w.l, r: w.r })), ...lines.map(s => ({ a: s.a, b: s.b, l: 0, r: 0 }))]
    .filter(s => dist(s.a, s.b) > TOL);
  const grid = new Grid(3), box = (s, g) => { const [x0, y0, x1, y1] = bounds([s.a, s.b]); return [x0 - g, y0 - g, x1 + g, y1 + g]; };
  segs.forEach((s, i) => grid.add(box(s, 0.05), i));
  segs.forEach((s, i) => {
    const d = unit(sub(s.b, s.a));
    for (const k of ['a', 'b']) {
      let best = null;
      for (const j of grid.near([s[k][0] - 0.6, s[k][1] - 0.6, s[k][0] + 0.6, s[k][1] + 0.6])) {
        const o = segs[j];
        if (j === i) continue;
        const e = unit(sub(o.b, o.a)), h = dot(sub(s[k], o.a), left(e)), u = dot(sub(s[k], o.a), e), L = dist(o.a, o.b);
        if (Math.abs(cross(d, e)) < 0.1 || h > o.l + TOL || h < -o.r - TOL || u < -Math.max(o.l, o.r) - TOL || u > L + Math.max(o.l, o.r) + TOL) continue;
        const x = lineX(s[k], d, o.a, e);
        if (x && (!best || Math.abs(x.t) < Math.abs(best.t))) best = x;
      }
      if (best && Math.abs(best.t) > 1e-6) s[k + 2] = best.p;
    }
  });
  for (const s of segs) { s.a = s.a2 || s.a; s.b = s.b2 || s.b; s.cuts = [0, 1]; }

  const again = new Grid(3);
  segs.forEach((s, i) => again.add(box(s, 0.05), i));
  segs.forEach((s, i) => {
    const d = sub(s.b, s.a), L = dist(s.a, s.b);
    for (const j of again.near(box(s, 0.05))) {
      if (j === i) continue;
      const o = segs[j], e = sub(o.b, o.a), M = dist(o.a, o.b), x = lineX(s.a, d, o.a, e);
      if (x && Math.abs(cross(d, e)) > 1e-3 * L * M) {
        if (x.t > -TOL / L && x.t < 1 + TOL / L && x.s > -TOL / M && x.s < 1 + TOL / M) s.cuts.push(Math.max(0, Math.min(1, x.t)));
      } else for (const p of [o.a, o.b]) {
        const t = dot(sub(p, s.a), d) / (L * L);
        if (t > 0 && t < 1 && dist(p, mad(s.a, d, t)) < TOL) s.cuts.push(t);
      }
    }
  });

  const nodes = [], cells = new Grid(TOL * 3);
  const node = p => {
    for (const i of cells.near([p[0] - TOL, p[1] - TOL, p[0] + TOL, p[1] + TOL])) if (dist(nodes[i].p, p) < TOL) return i;
    nodes.push({ p, out: [] });
    cells.add([p[0], p[1], p[0], p[1]], nodes.length - 1);
    return nodes.length - 1;
  };
  const edges = new Map();
  for (const s of segs) {
    const d = sub(s.b, s.a), t = s.cuts.sort((x, y) => x - y);
    let prev = node(s.a);
    for (let i = 1; i < t.length; i++) {
      const n = node(mad(s.a, d, t[i]));
      if (n === prev) continue;
      const k = prev < n ? prev + ',' + n : n + ',' + prev, old = edges.get(k);
      const e = prev < n ? { i: prev, j: n, l: s.l, r: s.r } : { i: n, j: prev, l: s.r, r: s.l };
      if (!old || old.l + old.r < e.l + e.r) edges.set(k, e);
      prev = n;
    }
  }
  if (prune) for (let again = true; again;) {
    again = false;
    const deg = new Map();
    for (const e of edges.values()) for (const n of [e.i, e.j]) deg.set(n, (deg.get(n) || 0) + 1);
    for (const [k, e] of edges) if (deg.get(e.i) === 1 || deg.get(e.j) === 1) { edges.delete(k); again = true; }
  }

  // Walk every side of every edge, keeping the region on the left.
  const half = [];
  for (const e of edges.values()) {
    const u = { from: e.i, to: e.j, off: e.l }, v = { from: e.j, to: e.i, off: e.r };
    u.twin = v; v.twin = u; half.push(u, v);
    nodes[e.i].out.push(u); nodes[e.j].out.push(v);
  }
  for (const n of nodes) {
    for (const h of n.out) { const d = sub(nodes[h.to].p, n.p); h.at = Math.atan2(d[1], d[0]); }
    n.out.sort((p, q) => p.at - q.at);
    n.out.forEach((h, i) => { h.i = i; });
  }
  const faces = [];
  for (const h of half) {
    if (h.face !== undefined) continue;
    const ring = [], off = [];
    let e = h;
    do {
      e.face = faces.length;
      ring.push(nodes[e.from].p); off.push(e.off);
      const o = nodes[e.to].out;
      e = o[(e.twin.i + o.length - 1) % o.length];
    } while (e !== h);
    faces.push({ ring, off, area: area(ring), box: bounds(ring) });
  }
  const all = bounds(nodes.map(n => n.p)), near = new Grid(Math.max(6, (all[2] - all[0]) / 40 || 0, (all[3] - all[1]) / 40 || 0));
  for (const f of faces) near.add(f.box, f);
  faces.near = near;
  return faces;
}

const shrink = f => tidy(offset(f.ring, f.off));

function withHoles(face, faces) {
  const holes = [];
  const [x0, y0, x1, y1] = face.box;
  for (const f of faces.near.near(face.box)) {
    if (f.area >= 0 || f.box[0] > x1 || f.box[2] < x0 || f.box[1] > y1 || f.box[3] < y0 || !f.ring.some(p => inside(p, face.ring)) || f.ring.some(p => face.ring.includes(p))) continue;
    const home = [...faces.near.near([...f.ring[0], ...f.ring[0]])].filter(g => g.area > 0 && !g.ring.some(p => f.ring.includes(p)) && inside(f.ring[0], g.ring)).sort((a, b) => a.area - b.area)[0];
    if (home === face) holes.push(shrink(f).reverse());
  }
  const poly = shrink(face);
  return { poly, holes, area: area(poly) - holes.reduce((s, h) => s + Math.abs(area(h)), 0), perimeter: perimeter(poly) + holes.reduce((s, h) => s + perimeter(h), 0) };
}

/** The room around a point, to the faces of its walls, or null in the open. */
export function regionAt(p, faces) {
  const f = [...faces.near.near([p[0], p[1], p[0], p[1]])].filter(f => f.area > 0.05 && inside(p, f.ring)).sort((a, b) => a.area - b.area)[0];
  if (!f) return null;
  const r = withHoles(f, faces);
  return r.poly.length > 2 && r.area > 0.05 ? r : null;
}

/** Every enclosed region. */
export const regions = faces => faces.filter(f => f.area > 0.05).map(f => withHoles(f, faces)).filter(r => r.poly.length > 2 && r.area > 0.2);

/** Outlines around whole groups of joined walls, to their outer faces, largest first. */
export function outlines(faces) {
  return faces.filter(f => f.area < -0.5).map(f => shrink(f).reverse()).filter(p => p.length > 2).sort((a, b) => area(b) - area(a));
}
