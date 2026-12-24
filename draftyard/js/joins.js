// How walls meet. Each wall is {id, a, b, l, r, z0, z1, soft}: its location line
// from a to b, how far its faces lie to the left and right of that line, and
// whether it is a curtain wall, which gives way to solid ones.
import { Grid, add, bounds, clipConvex, cross, dist, dot, gaps, left, lerp, lineX, mad, mul, sub, unit } from './geom.js';

const TOL = 0.006; // ends this close (6 mm) are one corner

const overlaps = (u, v) => Math.min(u.z1, v.z1) - Math.max(u.z0, v.z0) > 0.05;
const flush = (u, v) => !u.bent && !v.bent && Math.abs(u.z0 - v.z0) < 1e-3 && Math.abs(u.z1 - v.z1) < 1e-3;
const box = (p, r) => [p[0] - r, p[1] - r, p[0] + r, p[1] + r];

/**
 * Each wall's footprint after its corners are mitred and its ends trimmed to
 * the walls they run into: Map id -> {ring, La, Ra, Lb, Rb, a, b}. `ring` is
 * counter-clockwise from the right side of a; `a` and `b` say how each end
 * finishes: 'free', 'corner' or 'tee', with `flush` when tops and bottoms line
 * up and `straight` when the two walls simply carry on.
 */
export function solveJoins(walls) {
  const ends = [], body = new Grid(2.5), nodes = new Grid(TOL * 4);
  for (const w of walls) {
    const d = unit(sub(w.b, w.a));
    w.d = d; w.len = dist(w.a, w.b);
    ends.push({ w, p: w.a, d, l: w.l, r: w.r }, { w, p: w.b, d: mul(d, -1), l: w.r, r: w.l });
    const g = Math.max(w.l, w.r) + TOL, [x0, y0, x1, y1] = bounds([w.a, w.b]);
    body.add([x0 - g, y0 - g, x1 + g, y1 + g], w);
  }
  ends.forEach((e, i) => { e.up = i; nodes.add(box(e.p, TOL), i); });
  const root = i => ends[i].up === i ? i : ends[i].up = root(ends[i].up);
  ends.forEach((e, i) => {
    for (const j of nodes.near(box(e.p, TOL))) {
      const f = ends[j];
      if (j > i && f.w !== e.w && dist(e.p, f.p) <= TOL && overlaps(e.w, f.w)) ends[root(j)].up = root(i);
    }
  });
  const groups = new Map();
  ends.forEach((e, i) => { const k = root(i); groups.has(k) ? groups.get(k).push(e) : groups.set(k, [e]); });

  for (const e of ends) {
    // Square end, unless something below shapes it.
    e.L = mad(e.p, left(e.d), e.l); e.R = mad(e.p, left(e.d), -e.r); e.how = 'free';
  }
  for (const group of groups.values()) {
    const through = e => {
      let best = null, near = Infinity;
      for (const w of body.near(box(e.p, TOL))) {
        if (group.some(g => g.w === w) || !overlaps(w, e.w)) continue;
        const q = sub(e.p, w.a), s = dot(q, w.d), h = dot(q, left(w.d));
        if (s < -TOL || s > w.len + TOL || h > w.l + TOL || h < -w.r - TOL) continue;
        if (Math.abs(cross(e.d, w.d)) < 0.1) continue;
        if (Math.abs(h) < near) { near = Math.abs(h); best = w; }
      }
      return best;
    };
    let teed = false;
    for (const e of group) {
      const w = through(e);
      if (!w) continue;
      const n = left(w.d), face = mad(w.a, n, dot(e.d, n) > 0 ? w.l : -w.r);
      const L = lineX(e.L, e.d, face, w.d), R = lineX(e.R, e.d, face, w.d);
      if (L && R && L.t < e.w.len && R.t < e.w.len) { e.L = L.p; e.R = R.p; e.how = 'tee'; e.on = w.id; e.flush = flush(e.w, w); teed = true; }
    }
    if (teed || group.length < 2) continue;
    const soft = group.filter(e => e.w.soft), hard = group.filter(e => !e.w.soft);
    if (soft.length && hard.length) {
      // Solid walls run past; curtain walls stop at their faces.
      for (const e of soft) {
        let at = null;
        for (const h of hard) {
          if (Math.abs(cross(e.d, h.d)) < 0.1) continue;
          const n = left(h.d), face = mad(h.p, n, dot(e.d, n) > 0 ? h.l : -h.r), x = lineX(e.p, e.d, face, h.d);
          if (x && (!at || x.t > at.t)) at = { t: x.t, face, d: h.d };
        }
        if (!at) continue;
        const L = lineX(e.L, e.d, at.face, at.d), R = lineX(e.R, e.d, at.face, at.d);
        if (L && R && L.t < e.w.len && R.t < e.w.len) { e.L = L.p; e.R = R.p; e.how = 'tee'; }
      }
      if (hard.length === 1) {
        const h = hard[0], e = soft.find(s => Math.abs(cross(s.d, h.d)) > 0.1);
        if (e) {
          const n = left(e.d), face = mad(e.p, n, dot(h.d, n) > 0 ? -e.r : e.l), L = lineX(h.L, h.d, face, e.d), R = lineX(h.R, h.d, face, e.d);
          if (L && R) { h.L = L.p; h.R = R.p; }
        }
        continue;
      }
    }
    if (soft.length && hard.length) group.splice(0, group.length, ...hard);
    group.sort((p, q) => Math.atan2(p.d[1], p.d[0]) - Math.atan2(q.d[1], q.d[0]));
    const node = mul(group.reduce((s, e) => add(s, e.p), [0, 0]), 1 / group.length);
    const cut = group.map((i, k) => {
      // The left face of one wall meets the right face of the next one round.
      const j = group[(k + 1) % group.length], A = i.L, B = j.R;
      if (Math.abs(cross(i.d, j.d)) > 0.02) {
        const x = lineX(A, i.d, B, j.d);
        if (x && dist(x.p, node) < 4 * Math.max(i.l + i.r, j.l + j.r)) return [x.p, x.p];
      }
      return [A, B];
    });
    group.forEach((e, k) => {
      e.L = cut[k][0]; e.R = cut[(k + group.length - 1) % group.length][1]; e.how = 'corner';
      if (group.length > 2) e.tip = node;
      e.flush = group.every(g => flush(g.w, e.w));
      const o = group.length === 2 && group[1 - k];
      e.straight = !!o && e.flush && Math.abs(cross(e.d, o.d)) < 0.02 && Math.abs(e.l - o.r) < 1e-4 && Math.abs(e.r - o.l) < 1e-4;
    });
  }

  const out = new Map();
  for (let i = 0; i < ends.length; i += 2) {
    const s = ends[i], t = ends[i + 1], w = s.w;
    const f = {
      La: s.L, Ra: s.R, Lb: t.R, Rb: t.L, a: s.how, b: t.how, onA: s.on, onB: t.on, tipA: s.tip, tipB: t.tip,
      flushA: s.flush, flushB: t.flush, straightA: s.straight, straightB: t.straight, id: w.id, z0: w.z0, z1: w.z1,
    };
    f.ring = [f.Ra, f.Rb, ...(t.tip ? [t.tip] : []), f.Lb, f.La, ...(s.tip ? [s.tip] : [])];
    out.set(w.id, f);
  }
  return out;
}

/** For each wall, or just those in `ids`, the footprints it touches. */
export function neighbours(feet, ids = feet.keys()) {
  const g = new Grid(2.5), out = new Map();
  const grown = f => { const [x0, y0, x1, y1] = bounds(f.ring); return [x0 - 0.01, y0 - 0.01, x1 + 0.01, y1 + 0.01]; };
  for (const [id, f] of feet) g.add(grown(f), id);
  for (const id of ids) {
    const near = [], b = grown(feet.get(id));
    for (const j of g.near(b)) {
      if (j === id) continue;
      const o = grown(feet.get(j));
      if (o[0] <= b[2] && o[2] >= b[0] && o[1] <= b[3] && o[3] >= b[1]) near.push(feet.get(j));
    }
    out.set(id, near);
  }
  return out;
}

/**
 * The parts of segment pq that no neighbouring footprint covers. That is one convex ring, or for a wall from a file
 * the triangles of it (tris) and the lines round it (lines: x, y, z of both ends). Triangles have sharp tips, where
 * any allowance would reach far out, so what runs along the edge of those is found by the lines.
 */
export function visible(p, q, near) {
  const spans = [], l = dist(p, q), u = sub(q, p), add = s => { if (s) spans.push(s); };
  for (const { ring, tris, lines } of near) {
    if (ring) { add(clipConvex(p, q, ring, 0.0006)); continue; }
    for (const t of tris) add(clipConvex(p, q, t));
    for (let i = 0; i < lines.length; i += 6) {
      const a = [lines[i] - p[0], lines[i + 1] - p[1]], b = [lines[i + 3] - p[0], lines[i + 4] - p[1]];
      if (Math.abs(cross(u, a)) > l * 0.0006 || Math.abs(cross(u, b)) > l * 0.0006) continue;
      const s = dot(a, u) / (l * l), t = dot(b, u) / (l * l), k0 = Math.max(0, Math.min(s, t)), k1 = Math.min(1, Math.max(s, t));
      if (k0 < k1) spans.push([k0, k1]);
    }
  }
  if (!spans.length) return [[p, q]];
  return gaps(spans).filter(([a, b]) => (b - a) * l > 0.0015).map(([a, b]) => [lerp(p, q, a), lerp(p, q, b)]);
}
