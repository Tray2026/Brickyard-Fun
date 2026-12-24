// A wall's solid: one closed shape per layer, its ends cut to its joins, with
// openings through it and a top that may follow a roof.
import { dot, left, sub } from '../geom.js';
import { visible } from '../joins.js';
import { INNER, JOINT, OUTER, SEAM } from '../mesh.js';

const EPS = 1e-5;

/** What stays solid between two stations: [bottom, top] pairs, top null for the wall's own, which is at `hi` where it is highest. */
function solids(s0, s1, z0, openings, hi) {
  let list = [[z0, null]];
  for (const o of openings) {
    if (o.s0 > s0 + EPS || o.s1 < s1 - EPS || o.z0 > hi - EPS) continue;
    const out = [];
    for (const [b, t] of list) {
      if (o.z1 <= b + EPS || (t !== null && o.z0 >= t - EPS)) { out.push([b, t]); continue; }
      if (o.z0 > b + EPS) out.push([b, o.z0]);
      if (o.z1 < (t ?? hi) - EPS) out.push([o.z1, t]);
    }
    list = out;
  }
  return list;
}
/** Parts of the first list that the second leaves open. */
function less(a, b) {
  let list = a.map(r => r.slice());
  for (const [q0, q1] of b) {
    const out = [];
    for (const [p0, p1] of list) {
      if ((q1 !== null && q1 <= p0 + EPS) || (p1 !== null && q0 >= p1 - EPS)) { out.push([p0, p1]); continue; }
      if (q0 > p0 + EPS) out.push([p0, q0]);
      if (q1 !== null && (p1 === null || q1 < p1 - EPS)) out.push([q1, p1]);
    }
    list = out;
  }
  return list;
}

/**
 * w: a, d (direction), l, r (faces left and right of the line), foot (from
 * solveJoins), layers [{m, t}] from left to right, openings [{s0, s1, z0, z1}],
 * z0, top(s, o) and the stations where it bends, near (footprints it touches).
 */
export function buildWall(M, w) {
  const { a, d, foot, z0, top } = w, n = left(d), S = p => dot(sub(p, a), d), O = p => dot(sub(p, a), n);
  const end = (R, L, tip) => {
    const pts = [[O(R), S(R)], ...(tip ? [[O(tip), S(tip)]] : []), [O(L), S(L)]];
    return o => {
      for (let i = 1; i < pts.length; i++) if (o <= pts[i][0] + EPS || i === pts.length - 1) {
        const [o0, s0] = pts[i - 1], [o1, s1] = pts[i];
        return Math.abs(o1 - o0) < EPS ? s1 : s0 + (s1 - s0) * (o - o0) / (o1 - o0);
      }
    };
  };
  const tipB = foot.tipB, tipA = foot.tipA;
  const start = end(foot.Ra, foot.La, tipA), stop = end(foot.Rb, foot.Lb, tipB);

  // Layer boundaries, left to right, split where a joined end has a kink.
  const slabs = [];
  let o = w.l;
  w.layers.forEach((y, i) => {
    const o2 = i === w.layers.length - 1 ? -w.r : o - y.t, cuts = [o];
    for (const t of [tipA, tipB]) if (t && O(t) < o - 1e-4 && O(t) > o2 + 1e-4 && !cuts.some(c => Math.abs(c - O(t)) < 1e-4)) cuts.push(O(t));
    cuts.sort((p, q) => q - p); cuts.push(o2);
    for (let k = 1; k < cuts.length; k++) slabs.push({ m: y.m, o1: cuts[k - 1], o2: cuts[k], k1: k > 1 ? SEAM : i ? INNER : OUTER, k2: k < cuts.length - 1 ? SEAM : i < w.layers.length - 1 ? INNER : OUTER });
    o = o2;
  });

  const inner = [...new Set([...w.openings.flatMap(q => [q.s0, q.s1]), ...(w.breaks || [])].map(s => Math.round(s * 1e5) / 1e5))].sort((p, q) => p - q);
  const lo = Math.min(S(foot.Ra), S(foot.La)), hi = Math.max(S(foot.Rb), S(foot.Lb));
  const brk = inner.filter(s => s > lo + EPS && s < hi - EPS), N = brk.length + 1;
  const mids = [lo, ...brk, hi];
  const strips = [];
  const at = (k, o) => k === 0 ? start(o) : k === N ? stop(o) : Math.min(stop(o), Math.max(start(o), brk[k - 1]));
  const P = (s, o, z) => [a[0] + d[0] * s + n[0] * o, a[1] + d[1] * s + n[1] * o, z];
  // Nothing goes higher than the wall, nor lower than the foot of its piece, where its top slopes through an opening.
  const Z = (z, s, o, b = -Infinity) => Math.max(b, z === null ? top(s, o) : Math.min(z, top(s, o)));
  for (let i = 0; i < N; i++) strips.push(solids(mids[i], mids[i + 1], z0, w.openings, Math.max(...[w.l, -w.r].flatMap(o => [top(at(i, o), o), top(at(i + 1, o), o)]))));

  for (const y of slabs) {
    // The two faces, stitched so that every opening corner is a shared point.
    for (const [o, kind, side] of [[y.o1, y.k1, 1], [y.o2, y.k2, -1]]) {
      M.kind = kind;
      for (let i = 0; i < N; i++) {
        const s0 = at(i, o), s1 = at(i + 1, o);
        if (s1 - s0 < EPS) continue;
        for (const [b, t] of strips[i]) {
          const chain = (s, other) => {
            const z1 = Z(t, s, o, b), z = [b, z1];
            for (const [p, q] of other || []) for (const v of [p, q]) if (v !== null && v > b + EPS && v < z1 - EPS) z.push(v);
            return z.sort((p, q) => p - q);
          };
          const A = chain(s0, strips[i - 1]), B = chain(s1, strips[i + 1]);
          if (A[A.length - 1] <= b + EPS && B[B.length - 1] <= b + EPS) continue;
          const ia = A.map(z => M.v(P(s0, o, z), y.m)), ib = B.map(z => M.v(P(s1, o, z), y.m));
          for (let p = 0, q = 0; p < A.length - 1 || q < B.length - 1;) {
            const upA = q === B.length - 1 || (p < A.length - 1 && A[p + 1] <= B[q + 1]);
            const tri = upA ? [ia[p], ib[q], ia[p + 1]] : [ia[p], ib[q], ib[q + 1]];
            if (side > 0) M.tri(tri[0], tri[2], tri[1], y.m); else M.tri(...tri, y.m);
            upA ? p++ : q++;
          }
        }
      }
    }
    // Tops, bottoms, sills and heads.
    M.kind = OUTER;
    for (let i = 0; i < N; i++) for (const [b, t] of strips[i]) {
      const c = [[at(i, y.o1), y.o1], [at(i, y.o2), y.o2], [at(i + 1, y.o2), y.o2], [at(i + 1, y.o1), y.o1]];
      if (c[3][0] - c[0][0] < EPS && c[2][0] - c[1][0] < EPS) continue;
      M.face(c.map(([s, o]) => P(s, o, Z(t, s, o, b))), y.m);
      M.face(c.slice().reverse().map(([s, o]) => P(s, o, b)), y.m);
    }
    // Ends and the sides of openings.
    const cap = (k, list, dir) => {
      const s1 = at(k, y.o1), s2 = at(k, y.o2);
      for (const [b, t] of list) {
        const q = [P(s1, y.o1, b), P(s2, y.o2, b), P(s2, y.o2, Z(t, s2, y.o2, b)), P(s1, y.o1, Z(t, s1, y.o1, b))];
        M.face(dir < 0 ? q : q.reverse(), y.m);
      }
    };
    M.kind = foot.a === 'free' ? OUTER : JOINT; cap(0, strips[0], -1);
    M.kind = foot.b === 'free' ? OUTER : JOINT; cap(N, strips[N - 1], 1);
    M.kind = OUTER;
    for (let k = 1; k < N; k++) { cap(k, less(strips[k - 1], strips[k]), 1); cap(k, less(strips[k], strips[k - 1]), -1); }
  }

  if (w.wrap) for (const [k, how, dir, list] of [[0, foot.a, -1, strips[0]], [N, foot.b, 1, strips[N - 1]]]) {
    if (how !== 'free') continue;
    M.kind = SEAM;
    const s1 = at(k, w.l), s2 = at(k, -w.r), t = 0.003 * dir;
    for (const [b, u] of list) {
      const z1 = Z(u, s1, w.l, b), z2 = Z(u, s2, -w.r, b), c = [P(s1, w.l, b), P(s2, -w.r, b), P(s2, -w.r, z2), P(s1, w.l, z1)], o = [P(s1 + t, w.l, b), P(s2 + t, -w.r, b), P(s2 + t, -w.r, z2), P(s1 + t, w.l, z1)];
      const f = q => M.face(dir < 0 ? q : q.slice().reverse(), w.wrap);
      f(o); f(c.slice().reverse());
      for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; f([o[j], o[i], c[i], c[j]]); }
    }
    M.kind = OUTER;
  }

  // Lines, left out where a joined wall carries on flush.
  const flat = !w.breaks?.length;
  const near = w.near || [], flushT = flat ? near.filter(f => Math.abs(f.z1 - w.z1) < 1e-3) : [], flushB = near.filter(f => Math.abs(f.z0 - z0) < 1e-3);
  const edge = (p, q, hide) => {
    if (!hide.length) { M.line(p, q); return; }
    for (const [u, v] of visible(p, q, hide)) {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, zu = p[2] + (q[2] - p[2]) * Math.hypot(u[0] - p[0], u[1] - p[1]) / L, zv = p[2] + (q[2] - p[2]) * Math.hypot(v[0] - p[0], v[1] - p[1]) / L;
      M.line([u[0], u[1], zu], [v[0], v[1], zv]);
    }
  };
  for (const o of [w.l, -w.r]) {
    for (let i = 0; i < N; i++) {
      const s0 = at(i, o), s1 = at(i + 1, o);
      if (s1 - s0 < EPS) continue;
      for (const [b, t] of strips[i]) {
        edge(P(s0, o, b), P(s1, o, b), b === z0 ? flushB : []);
        edge(P(s0, o, Z(t, s0, o, b)), P(s1, o, Z(t, s1, o, b)), t === null ? flushT : []);
      }
    }
    const upright = (k, list) => { const s = at(k, o); for (const [b, t] of list) { const z = Z(t, s, o); if (z > b + EPS) M.line(P(s, o, b), P(s, o, z)); } };
    if (!foot.straightA) upright(0, strips[0]);
    if (!foot.straightB) upright(N, strips[N - 1]);
    for (let k = 1; k < N; k++) upright(k, [...less(strips[k - 1], strips[k]), ...less(strips[k], strips[k - 1])]);
  }
  const across = (k, z, tip) => {
    const p = P(at(k, w.l), w.l, Z(z, at(k, w.l), w.l)), q = P(at(k, -w.r), -w.r, Z(z, at(k, -w.r), -w.r));
    if (tip) { const s = S(tip), o = O(tip), m = P(s, o, Z(z, s, o)); M.line(p, m); M.line(m, q); } else M.line(p, q);
  };
  for (const [k, how, flush, tip, list] of [[0, foot.a, foot.flushA, tipA, strips[0]], [N, foot.b, foot.flushB, tipB, strips[N - 1]]]) {
    if (how !== 'free' && flush) continue;
    for (const [b, t] of list) { across(k, b, tip); across(k, t, tip); }
  }
  for (let k = 1; k < N; k++) for (const [b, t] of [...less(strips[k - 1], strips[k]), ...less(strips[k], strips[k - 1])]) { across(k, b); across(k, t); }
  M.kind = OUTER;
}
