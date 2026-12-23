// Floors, ceilings and roofs: layers stacked down from a face.
import { ccw, cross, dot, gaps, mad, sub, unit } from '../geom.js';
import { INNER, OUTER } from '../mesh.js';

const BOARD = 0.02, SKIN = 0.003; // metres: how thick the boards round a pitched roof are, and the skin round a flat one

/** Flat layers, `z` being the top of the first. */
export function buildSlab(M, { poly, holes = [], z, layers, trim }) {
  const ring = ccw(poly), cut = holes.map(h => ccw(h).slice().reverse());
  let top = z;
  layers.forEach((y, i) => {
    const last = i === layers.length - 1;
    M.prism(ring, cut, top - y.t, top, y.m, { edges: false, kind: { top: i ? INNER : OUTER, bottom: last ? OUTER : INNER, side: OUTER } });
    top -= y.t;
  });
  // A thin skin hides the layers from outside; they still show where cut. The lines are on it.
  const skin = trim && layers.length > 1 ? grown(ring, SKIN) : ring;
  if (skin !== ring) ring.forEach((p, i) => { const j = (i + 1) % ring.length; board(M, p, ring[j], top, top, z - top - layers[0].t, unit(sub(ring[j], p)), trim, SKIN, v => skin[v === p ? i : j]); });
  for (const r of [ring, ...cut]) {
    const f = r === ring ? skin : r;
    M.path(r.map(p => [p[0], p[1], z]), true); M.path(f.map(p => [p[0], p[1], top]), true);
    r.forEach((p, i) => { const o = r[(i + r.length - 1) % r.length], q = r[(i + 1) % r.length]; if (Math.abs(cross(unit(sub(p, o)), unit(sub(q, p)))) > 0.3) M.line([...f[i], top], [...f[i], z]); });
  }
  return top;
}

/** A thin board on the outside of the upright face from p to q, `up` tall. `turn` gives its outside where it meets another at a corner. */
function board(M, p, q, zp, zq, up, d, m, t, turn = () => null) {
  if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.01) return;
  const n = [d[1] * t, -d[0] * t], P = [p, q].map(v => turn(v) || [v[0] + n[0], v[1] + n[1]]);
  const c = [[...p, zp], [...q, zq], [...q, zq + up], [...p, zp + up]], o = [[...P[0], zp], [...P[1], zq], [...P[1], zq + up], [...P[0], zp + up]];
  M.face(o, m); M.face(c.slice().reverse(), m);
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; M.face([o[j], o[i], c[i], c[j]], m); }
  return o;
}

/** The corners of an outline moved `t` outwards. */
const grown = (ring, t) => ring.map((p, i) => {
  const a = unit(sub(p, ring[(i + ring.length - 1) % ring.length])), b = unit(sub(ring[(i + 1) % ring.length], p)), k = t / Math.max(0.2, 1 + dot(a, b));
  return [p[0] + (a[1] + b[1]) * k, p[1] - (a[0] + b[0]) * k];
});

/** A pattern of lines over a polygon, `gap` apart both ways: ceiling tiles. */
export function gridLines(M, ring, z, gap) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  for (const k of [0, 1]) {
    const [lo, hi] = k ? [y0, y1] : [x0, x1], n = Math.floor((hi - lo) / gap), pad = (hi - lo - n * gap) / 2;
    for (let i = 0; i <= n; i++) {
      const c = lo + pad + i * gap, hits = [];
      if (c <= lo + 1e-4 || c >= hi - 1e-4) continue;
      ring.forEach((p, j) => { const q = ring[(j + 1) % ring.length], u = k ? [p[1], p[0]] : p, v = k ? [q[1], q[0]] : q; if (u[0] > c !== v[0] > c) hits.push(u[1] + (v[1] - u[1]) * (c - u[0]) / (v[0] - u[0])); });
      hits.sort((p, q) => p - q);
      for (let j = 0; j + 1 < hits.length; j += 2) M.line(k ? [hits[j], c, z] : [c, hits[j], z], k ? [hits[j + 1], c, z] : [c, hits[j + 1], z]);
    }
  }
}

/** A pitched roof from roofShape(), or a flat one. */
export function buildRoof(M, shape, layers, trim) {
  if (!shape.strips) {
    const t = layers.reduce((s, y) => s + y.t, 0);
    buildSlab(M, { poly: shape.eaves, z: shape.bottom + t, layers, trim });
    return;
  }
  const T = layers.reduce((s, y) => s + y.t, 0), k = shape.up / T, strips = shape.strips;
  let hi = shape.up;
  const at = (p, z) => [p[0], p[1], z];
  // The parts of each strip's upper edge where its own side doesn't carry on above.
  for (const s of strips) {
    const v = sub(s.b1, s.a1), L = dot(v, v), t = p => dot(sub(p, s.a1), v) / L;
    s.crest = L < 1e-8 ? [] : gaps(strips.filter(q => q.side === s.side && q !== s && Math.abs(q.z0 - s.z1) < 1e-5).map(q => [t(q.a0), t(q.b0)].sort((a, b) => a - b)).filter(([a, b]) => b > 1e-4 && a < 1 - 1e-4))
      .filter(([a, b]) => b - a > 1e-3).map(([a, b]) => [mad(s.a1, v, a), mad(s.a1, v, b)]);
  }
  layers.forEach((y, i) => {
    const h1 = hi, h0 = i === layers.length - 1 ? 0 : hi - y.t * k;
    hi = h0;
    for (const s of strips) {
      if (s.gable) {
        // The slab's edge up each rake, and along the top of a shed roof.
        for (const [p, q, zp, zq] of [[s.a0, s.a1, s.z0, s.z1], [s.b1, s.b0, s.z1, s.z0], ...s.crest.map(([a, b]) => [a, b, s.z1, s.z1])])
          if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5) M.face([at(p, zp + h0), at(q, zq + h0), at(q, zq + h1), at(p, zp + h1)], y.m);
        continue;
      }
      M.kind = i ? INNER : OUTER; M.face([at(s.a0, s.z0 + h1), at(s.b0, s.z0 + h1), at(s.b1, s.z1 + h1), at(s.a1, s.z1 + h1)], y.m);
      M.kind = h0 ? INNER : OUTER; M.face([at(s.a1, s.z1 + h0), at(s.b1, s.z1 + h0), at(s.b0, s.z0 + h0), at(s.a0, s.z0 + h0)], y.m);
      M.kind = OUTER;
      if (Math.abs(s.z0 - shape.bottom) < 1e-6) M.face([at(s.a0, s.z0 + h0), at(s.b0, s.z0 + h0), at(s.b0, s.z0 + h1), at(s.a0, s.z0 + h1)], y.m);
    }
  });
  // Strips share their sides, so each line is drawn once.
  const drawn = new Set(), key = (p, q) => [p, q].map(v => v.map(c => c.toFixed(4)).join()).sort().join(' '), line = (p, q) => { const k = key(p, q); if (!drawn.has(k)) { drawn.add(k); M.line(p, q); } };
  let foot = 0, corners = shape.eaves;
  if (trim) {
    // Boards along the eaves and up the gables, a little proud of the slab. Its lower edge is hidden behind them, so theirs is drawn.
    foot = shape.up - layers[0].t * k; corners = grown(shape.eaves, BOARD);
    const turn = v => corners[shape.eaves.findIndex(p => Math.hypot(p[0] - v[0], p[1] - v[1]) < 1e-5)];
    const put = (p, q, zp, zq, d) => { const o = board(M, p, q, zp, zq, foot, d, trim, BOARD, turn); if (o) line(o[0], o[1]); drawn.add(key(at(p, zp), at(q, zq))); };
    for (const s of strips) {
      const d = unit(sub(s.b0, s.a0));
      if (s.gable) { put(s.a0, s.a1, s.z0, s.z1, d); put(s.b1, s.b0, s.z1, s.z0, d); for (const [a, b] of s.crest) put(a, b, s.z1, s.z1, d); }
      else if (Math.abs(s.z0 - shape.bottom) < 1e-6) put(s.a0, s.b0, s.z0, s.z0, d);
    }
  }
  for (const h of [0, shape.up]) for (const s of strips) {
    if (Math.hypot(s.a1[0] - s.a0[0], s.a1[1] - s.a0[1]) > 1e-4) line(at(s.a0, s.z0 + h), at(s.a1, s.z1 + h));
    if (Math.hypot(s.b1[0] - s.b0[0], s.b1[1] - s.b0[1]) > 1e-4) line(at(s.b0, s.z0 + h), at(s.b1, s.z1 + h));
    for (const [p, q] of s.crest) line(at(p, s.z1 + h), at(q, s.z1 + h));
    if (!s.gable && Math.abs(s.z0 - shape.bottom) < 1e-6) line(at(s.a0, s.z0 + h), at(s.b0, s.z0 + h));
  }
  shape.eaves.forEach((p, i) => { if (foot) M.line(at(corners[i], shape.bottom), at(corners[i], shape.bottom + foot)); M.line(at(p, shape.bottom + foot), at(p, shape.bottom + shape.up)); });
}
