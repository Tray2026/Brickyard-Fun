// Doors, windows and curtain walls. Local axes: x along the wall from the middle
// of the opening, y towards the outside face, z up from the sill.
import { INNER, NOPLAN, OUTER, PLANONLY } from '../mesh.js';

/** A picture frame standing in the x–z plane; t is [left, bottom, right, top] or one width. */
export function frame(M, x0, z0, x1, z1, t, y0, y1, m, edges = true) {
  const [l, b, r, u] = typeof t === 'number' ? [t, t, t, t] : t;
  const O = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], I = [[x0 + l, z0 + b], [x1 - r, z0 + b], [x1 - r, z1 - u], [x0 + l, z1 - u]];
  for (let i = b ? 0 : 1; i < 4; i++) {
    const j = (i + 1) % 4, P = (q, y) => [q[0], y, q[1]];
    M.face([P(O[i], y0), P(O[j], y0), P(I[j], y0), P(I[i], y0)], m);
    M.face([P(O[j], y1), P(O[i], y1), P(I[i], y1), P(I[j], y1)], m);
    M.face([P(O[i], y1), P(O[j], y1), P(O[j], y0), P(O[i], y0)], m);
    M.face([P(I[i], y0), P(I[j], y0), P(I[j], y1), P(I[i], y1)], m);
    if (edges) for (const y of [y0, y1]) { M.line(P(O[i], y), P(O[j], y)); M.line(P(I[i], y), P(I[j], y)); }
  }
  if (!b) for (const [p, q] of [[O[0], I[0]], [I[1], O[1]]]) {
    M.face([[p[0], y1, z0], [q[0], y1, z0], [q[0], y0, z0], [p[0], y0, z0]], m);
    if (edges) { M.line([p[0], y0, z0], [q[0], y0, z0]); M.line([p[0], y1, z0], [q[0], y1, z0]); M.line([p[0], y0, z0], [p[0], y1, z0]); M.line([q[0], y0, z0], [q[0], y1, z0]); }
  }
}
const pane = (M, x0, z0, x1, z1, y, g) => { const k = M.kind; M.kind = INNER; M.box(x0, y - 0.006, z0, x1, y + 0.006, z1, g, { edges: false }); M.kind = k; };

function leaf(M, x0, x1, z1, y0, y1, t, P) {
  const m = P(t.panel), z0 = 0.008;
  if (t.glazed) { frame(M, x0, z0, x1, z1, [0.07, 0.12, 0.07, 0.08], y0, y1, m); pane(M, x0 + 0.07, z0 + 0.12, x1 - 0.07, z1 - 0.08, (y0 + y1) / 2, P(t.glass)); }
  else if (t.lite) {
    const w = x1 - x0; frame(M, x0, z0, x1, z1, [w * 0.62, 0.35, w * 0.16, 0.25], y0, y1, m);
    pane(M, x0 + w * 0.62, z0 + 0.35, x1 - w * 0.16, z1 - 0.25, (y0 + y1) / 2, P(t.glass));
  } else {
    M.box(x0, y0, z0, x1, y1, z1, m);
    const w = x1 - x0;
    if (w > 0.4) for (const y of [y0 - 5e-4, y1 + 5e-4]) for (const [a, b] of [[0.18, z1 * 0.42], [z1 * 0.42 + 0.12, z1 - 0.15]]) M.path([[x0 + 0.12, y, a], [x1 - 0.12, y, a], [x1 - 0.12, y, b], [x0 + 0.12, y, b]], true);
  }
}
const arc = (M, x, y, r, a0, a1, z) => { const n = 20, p = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; p.push([x + r * Math.cos(a), y + r * Math.sin(a), z]); } M.path(p); };

/** T is the thickness of the wall it sits in. */
export function buildDoor(M, t, T, P) {
  const { w, h } = t, f = t.shape === 'cased' ? 0.02 : t.shape === 'garage' ? 0.06 : 0.04, y = T / 2, c = w / 2 - f, top = h - f, m = P(t.frame), keep = M.flag;
  frame(M, -w / 2, 0, w / 2, h, [f, 0, f, f], -y, y, m);
  if (t.shape !== 'garage') for (const s of [-1, 1]) { const a = s * y, b = s * (y + 0.014); frame(M, -w / 2 - 0.05, 0, w / 2 + 0.05, h + 0.05, [0.062, 0, 0.062, 0.062], Math.min(a, b), Math.max(a, b), m); }
  const k = 0.042, z = 0.02;
  const swing = (x0, x1) => { // hinged at x0
    const lo = Math.min(x0, x1), hi = Math.max(x0, x1), r = hi - lo, dir = Math.sign(x1 - x0);
    M.flag = keep | NOPLAN; leaf(M, lo + 0.003, hi - 0.003, top - 0.003, y - k - 0.004, y - 0.004, t, P);
    const hx = dir > 0 ? hi - 0.07 : lo + 0.07;
    for (const s of [y - 0.004, y - k - 0.054]) M.box(Math.min(hx, hx - dir * 0.11), s, 1, Math.max(hx, hx - dir * 0.11), s + 0.05, 1.02, P.metal, { edges: false });
    M.flag = keep | PLANONLY; M.box(Math.min(x0, x0 + dir * k), y, z, Math.max(x0, x0 + dir * k), y + r, top, P(t.panel));
    arc(M, x0, y, r, Math.PI / 2, dir > 0 ? 0 : Math.PI, z);
    M.flag = keep;
  };
  switch (t.shape) {
    case 'single': swing(-c, c); break;
    case 'double': swing(-c, 0); swing(c, 0); break;
    case 'sliding': {
      const n = w > 3.2 ? 4 : 2, s = 2 * c / n;
      for (let i = 0; i < n; i++) { const o = i % 2 ? 0.024 : -0.024; leaf(M, -c + i * s - (i ? 0.03 : 0), -c + (i + 1) * s + (i < n - 1 ? 0.03 : 0), top, o - 0.02, o + 0.02, t, P); }
      break;
    }
    case 'pocket':
      M.flag = keep | NOPLAN; leaf(M, -c, c, top, -k / 2, k / 2, t, P);
      M.flag = keep | PLANONLY; M.box(-c - c * 0.9, -k / 2, z, -c + c * 0.5, k / 2, top, P(t.panel)); M.flag = keep;
      break;
    case 'bifold': {
      const n = w > 1.2 ? 4 : 2, s = 2 * c / n;
      M.flag = keep | NOPLAN; for (let i = 0; i < n; i++) leaf(M, -c + i * s + 0.002, -c + (i + 1) * s - 0.002, top, y - 0.034, y - 0.004, t, P);
      M.flag = keep | PLANONLY;
      const v = s * Math.cos(1.2), u = s * Math.sin(1.2);
      for (const e of n > 2 ? [-1, 1] : [-1]) M.path([[e * c, y - 0.02, z], [e * (c - v), y - 0.02 + u, z], [e * (c - 2 * v), y - 0.02, z]]);
      M.flag = keep;
      break;
    }
    case 'garage': {
      const n = 4, s = top / n;
      for (let i = 0; i < n; i++) M.box(-c, y - 0.09, i * s + (i ? 0.004 : 0.01), c, y - 0.045, (i + 1) * s, P(t.panel));
      break;
    }
  }
}

export function buildWindow(M, t, T, P) {
  const { w, h } = t, m = P(t.frame), g = P(t.glass), y = T / 2, yc = T > 0.17 ? y - 0.1 : 0, f = 0.045, d = 0.036, x = w / 2;
  frame(M, -x, 0, x, h, f, yc - d, yc + d, m);
  const sash = (x0, z0, x1, z1, o, s = 0.038) => { frame(M, x0, z0, x1, z1, s, yc + o - 0.02, yc + o + 0.02, m); pane(M, x0 + s, z0 + s, x1 - s, z1 - s, yc + o, g); };
  const X = x - f, Z0 = f, Z1 = h - f;
  switch (t.shape) {
    case 'casement': { const n = w < 0.8 ? 1 : w < 1.5 ? 2 : Math.round(w / 0.65), s = 2 * X / n; for (let i = 0; i < n; i++) sash(-X + i * s, Z0, -X + (i + 1) * s, Z1, 0); break; }
    case 'hung': { const q = (Z0 + Z1) / 2; sash(-X, q - 0.02, X, Z1, 0.017); sash(-X, Z0, X, q + 0.02, -0.022); break; }
    case 'slider': sash(-X, Z0, 0.02, Z1, 0.017); sash(-0.02, Z0, X, Z1, -0.022); break;
    case 'awning': sash(-X, Z0, X, Z1, 0); break;
    default: pane(M, -X, Z0, X, Z1, yc, g);
  }
  // Reveal linings close the gap between frame and wall faces; then the sills.
  if (y - yc > d + 0.01) M.box(-x, yc + d, -0.03, x, y + 0.035, 0, P.metal);
  if (yc + y > d + 0.01) M.box(-x, -y - 0.03, -0.025, x, yc - d, 0, m);
  frame(M, -x - 0.05, -0.025, x + 0.05, h + 0.05, [0.05, 0.001, 0.05, 0.05], -y - 0.014, -y, m);
}

export function buildOpening(M, t, T) {
  const y = T / 2 + 0.001, x = t.w / 2;
  for (const s of [-y, y]) M.path([[-x, s, 0], [x, s, 0], [x, s, t.h], [-x, s, t.h]], true);
}

/** Rectangles of [s0, s1] × [z0, z1] left when openings are taken out. */
function remains(s0, s1, z0, z1, ops) {
  let list = [[s0, s1, z0, z1]];
  for (const o of ops) list = list.flatMap(([a, b, c, d]) => {
    if (o.s0 >= b - 1e-4 || o.s1 <= a + 1e-4 || o.z0 >= d - 1e-4 || o.z1 <= c + 1e-4) return [[a, b, c, d]];
    const out = [], p = Math.max(a, o.s0), q = Math.min(b, o.s1);
    if (p > a + 1e-3) out.push([a, p, c, d]);
    if (q < b - 1e-3) out.push([q, b, c, d]);
    if (o.z0 > c + 1e-3) out.push([p, q, c, o.z0]);
    if (o.z1 < d - 1e-3) out.push([p, q, o.z1, d]);
    return out;
  });
  return list;
}

/** w: a, turn, s0, s1 (its extent along the line), z0, top(s), openings. */
export function buildCurtain(M, w, t, P) {
  M.at(w.a[0], w.a[1], 0, w.turn);
  const { s0, s1, z0, top } = w, L = s1 - s0, m = P(t.frame), g = P(t.glass), k = t.mull / 2, dp = t.deep / 2;
  const nu = Math.max(1, Math.round(L / t.u)), H = Math.max(top(s0), top(s1), top((s0 + s1) / 2)) - z0, nv = t.v ? Math.max(1, Math.round(H / t.v)) : 1;
  const S = i => s0 + L * i / nu, zv = [];
  for (let j = 1; j < nv; j++) zv.push(z0 + H * j / nv);
  const post = (s, a, b) => { for (const [x0, x1, c, d] of remains(s - k, s + k, a, b, w.openings)) M.box(x0, -dp, c, x1, dp, d, m); };
  for (let i = 0; i <= nu; i++) post(i === 0 ? s0 + k : i === nu ? s1 - k : S(i), z0, top(S(i)));
  for (let i = 0; i < nu; i++) {
    const a = S(i) + (i ? k : 2 * k), b = S(i + 1) - (i < nu - 1 ? k : 2 * k), za = top(S(i)), zb = top(S(i + 1)), lo = Math.min(za, zb);
    const rows = [z0, ...zv.filter(z => z < lo - 3 * k)];
    const rail = (z, x) => { for (const [p, q, c, d] of remains(a, b, z, z + 2 * k, w.openings)) M.box(p, -dp * x, c, q, dp * x, d, m); };
    rail(z0, 1);
    for (const z of rows.slice(1)) rail(z - k, 0.8);
    if (Math.abs(za - zb) < 1e-3) rail(za - 2 * k, 1);
    else M.sweep([[-dp, -2 * k], [dp, -2 * k], [dp, 0], [-dp, 0]], [S(i), 0, za], [S(i + 1), 0, zb], m, { plumb: true });
    rows.forEach((z, j) => {
      const c = z + (j ? k : 2 * k), last = j === rows.length - 1;
      const d = last ? lo - 2 * k : rows[j + 1] - k;
      for (const [p, q, e, f] of remains(a, b, c, d, w.openings)) { M.kind = INNER; M.box(p, -0.012, e, q, 0.012, f, g, { edges: false }); M.kind = OUTER; }
      if (last && Math.abs(za - zb) > 1e-3) {
        const hi = za > zb ? [[a, lo - 2 * k], [b, lo - 2 * k], [a, za - 2 * k]] : [[a, lo - 2 * k], [b, lo - 2 * k], [b, zb - 2 * k]];
        for (const [s, y] of [[-1, -0.012], [1, 0.012]]) { const q = hi.map(p => [p[0], y, p[1]]); M.face(s < 0 ? q : q.reverse(), g); }
      }
    });
  }
}
