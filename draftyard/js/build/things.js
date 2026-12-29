// Furniture, fittings, planting and people, drawn to whatever size their type
// says. Local axes: the middle of the footprint is the origin, backs face +y.
import { NOPLAN, PLANONLY, paint } from '../mesh.js';

const white = paint('#fbfbfa'), dark = paint('#2b2f33'), steel = paint('#c3c8cb'), screen = paint('#14171a'), water = paint('#a9d3df', 0, 0.55), cloth = paint('#e8e4da'), leafy = paint('#6f9558'), leafy2 = paint('#7fa467'), soil = paint('#5b4636'), tyre = paint('#2b2d30'), lampGlow = paint('#fff4d6');
const smooth = { edges: false };

const legs = (M, x, y, h, r, m, inset = 0.04) => { for (const a of [-1, 1]) for (const b of [-1, 1]) M.box(a * (x - inset) - r, b * (y - inset) - r, 0, a * (x - inset) + r, b * (y - inset) + r, h, m); };
/** A soft block: a box whose top edges are eased, for cushions. */
function pad(M, x0, y0, z0, x1, y1, z1, m, e = 0.03) {
  const a = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], b = [[x0 + e, y0 + e], [x1 - e, y0 + e], [x1 - e, y1 - e], [x0 + e, y1 - e]], zm = z1 - e;
  M.face([...a].reverse().map(p => [...p, z0]), m); M.face(b.map(p => [...p, z1]), m);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    M.face([[...a[i], z0], [...a[j], z0], [...a[j], zm], [...a[i], zm]], m); M.face([[...a[i], zm], [...a[j], zm], [...b[j], z1], [...b[i], z1]], m);
    M.line([...a[i], zm], [...a[j], zm]); M.line([...a[i], z0], [...a[j], z0]); M.line([...a[i], z0], [...a[i], zm]);
  }
}
function chairAt(M, x, y, turn, w, d, h, a, b) {
  const o = M.o.slice(), t = [M.cx, M.sn, M.sx, M.sy, M.flip], q = M.map([x, y, 0]), base = Math.atan2(M.sn, M.cx);
  M.at(q[0], q[1], o[2], M.flip ? base - turn * M.sx * M.sy * -1 : base + turn, M.sx, M.sy);
  chair(M, w, d, h, a, b);
  M.o = o; [M.cx, M.sn, M.sx, M.sy, M.flip] = t;
}
function chair(M, w, d, h, a, b) {
  const x = w / 2, y = d / 2, s = 0.45;
  legs(M, x, y, s - 0.05, 0.016, b);
  pad(M, -x, -y, s - 0.05, x, y - 0.03, s, a, 0.015);
  M.box(-x, y - 0.04, s, x, y, h, a);
}
const doors = (M, x0, x1, z0, z1, y, n, m, handle, at = 'mid') => {
  const s = (x1 - x0) / n;
  for (let i = 0; i < n; i++) {
    M.box(x0 + i * s + 0.002, y - 0.02, z0 + 0.002, x0 + (i + 1) * s - 0.002, y, z1 - 0.002, m);
    const left = n > 1 && i % 2 === 0, hx = left || n === 1 ? x0 + (i + 1) * s - 0.05 : x0 + i * s + 0.05, hz = at === 'top' ? z1 - 0.22 : at === 'low' ? z0 + 0.08 : (z0 + z1) / 2 - 0.07;
    M.box(hx - 0.006, y - 0.04, hz, hx + 0.006, y - 0.02, hz + 0.14, handle, smooth);
  }
};
/** A bowl let into a top at height z. */
function bowl(M, x0, y0, x1, y1, z, deep, m) {
  const i = 0.03;
  const a = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], b = [[x0 + i, y0 + i], [x1 - i, y0 + i], [x1 - i, y1 - i], [x0 + i, y1 - i]];
  for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; M.face([[...a[j], z], [...a[k], z], [...b[k], z - deep], [...b[j], z - deep]], m); }
  M.face(b.map(p => [...p, z - deep]), m);
  M.path(a.map(p => [...p, z]), true); M.path(b.map(p => [...p, z - deep]), true);
}
/** A slab with a rectangular opening, for worktops and rims. */
function rim(M, X0, Y0, X1, Y1, x0, y0, x1, y1, z0, z1, m) { M.prism([[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]], [[[x0, y0], [x0, y1], [x1, y1], [x1, y0]]], z0, z1, m); }
const tap = (M, x, y, z, m = steel) => { M.cyl(x, y, 0.014, z, z + 0.22, m, { n: 8, edges: false }); M.box(x - 0.011, y - 0.15, z + 0.2, x + 0.011, y, z + 0.222, m, smooth); };
const oval = (x, y, rx, ry, n = 24, from = 0) => Array.from({ length: n }, (_, i) => { const t = from + i / n * 2 * Math.PI; return [x + rx * Math.cos(t), y + ry * Math.sin(t)]; });
function wheel(M, x, y, r, w) {
  const n = 18, m = tyre, a = [], b = [];
  for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI; a.push([x - w / 2, y + r * Math.cos(t), r + r * Math.sin(t)]); b.push([x + w / 2, y + r * Math.cos(t), r + r * Math.sin(t)]); }
  M.face(b, m); M.face(a.slice().reverse(), m);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; M.face([a[i], a[j], b[j], b[i]], m); M.line(a[i], a[j]); M.line(b[i], b[j]); }
}

const SHAPES = {
  sofa(M, { w, d, h }, a, b) {
    const x = w / 2, y = d / 2, arm = Math.min(0.2, w * 0.17), n = Math.max(1, Math.round((w - 2 * arm) / 0.62)), s = (w - 2 * arm) / n;
    legs(M, x, y, 0.12, 0.02, b, 0.07);
    M.box(-x, -y + 0.02, 0.12, x, y, 0.28, a);
    for (const k of [-1, 1]) pad(M, k > 0 ? x - arm : -x, -y, 0.28, k > 0 ? x : -x + arm, y, h * 0.74, a);
    pad(M, -x + arm, y - 0.24, 0.28, x - arm, y, h, a);
    for (let i = 0; i < n; i++) { pad(M, -x + arm + i * s + 0.004, -y, 0.28, -x + arm + (i + 1) * s - 0.004, y - 0.24, 0.44, a); pad(M, -x + arm + i * s + 0.02, y - 0.4, 0.44, -x + arm + (i + 1) * s - 0.02, y - 0.24, h * 0.92, a, 0.05); }
  },
  table(M, { w, d, h }, a, b) { legs(M, w / 2, d / 2, h - 0.035, 0.02, b); M.box(-w / 2, -d / 2, h - 0.035, w / 2, d / 2, h, a); },
  tv(M, { w, d, h }, a, b) {
    const x = w / 2, y = d / 2; M.box(-x, -y + 0.02, 0.08, x, y, 0.5, a); doors(M, -x, x, 0.09, 0.49, -y + 0.02, 3, a, b); legs(M, x, y, 0.08, 0.02, dark, 0.08);
    const s = Math.min(w * 0.42, 0.75); M.box(-s, y - 0.16, 0.56, s, y - 0.12, Math.max(0.7, h), screen); M.box(-0.2, y - 0.24, 0.5, 0.2, y - 0.04, 0.515, dark); M.box(-0.03, y - 0.13, 0.515, 0.03, y - 0.11, 0.6, dark, smooth);
  },
  dining(M, t, a, b) {
    SHAPES.table(M, t, a, a);
    const n = Math.floor((t.chairs || 4) / 2), s = t.w / n, y = t.d / 2 + 0.12;
    for (let i = 0; i < n; i++) { const x = -t.w / 2 + s * (i + 0.5); chairAt(M, x, y, 0, 0.44, 0.48, 0.82, b, a); chairAt(M, x, -y, Math.PI, 0.44, 0.48, 0.82, b, a); }
  },
  roundtable(M, t, a, b) {
    M.cyl(0, 0, t.w / 2, t.h - 0.035, t.h, a, { n: 32 }); M.cyl(0, 0, 0.05, 0.03, t.h - 0.035, a, { n: 12, edges: false }); M.cyl(0, 0, t.w * 0.26, 0, 0.03, a, { n: 24 });
    const n = t.chairs || 4; for (let i = 0; i < n; i++) { const q = i / n * 2 * Math.PI; chairAt(M, -Math.sin(q) * (t.w / 2 + 0.12), Math.cos(q) * (t.w / 2 + 0.12), q, 0.44, 0.48, 0.82, b, a); }
  },
  chair(M, t, a, b) { chair(M, t.w, t.d, t.h, a, b); },
  desk(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2; M.box(-x, -y, h - 0.03, x, y, h, a); M.box(x - 0.42, -y + 0.04, 0.05, x - 0.02, y - 0.04, h - 0.03, a); for (let i = 0; i < 3; i++) M.box(x - 0.41, -y + 0.022, 0.07 + i * (h - 0.12) / 3, x - 0.03, -y + 0.04, 0.05 + (i + 1) * (h - 0.12) / 3, a); for (const k of [-1, 1]) M.box(-x + 0.04, k * (y - 0.06) - 0.02, 0, -x + 0.08, k * (y - 0.06) + 0.02, h - 0.03, b); },
  office(M, { w, d, h }, a, b) {
    const r = w * 0.42; for (let i = 0; i < 5; i++) { const q = i * 2 * Math.PI / 5; M.sweep([[-0.02, -0.03], [0.02, -0.03], [0.02, 0], [-0.02, 0]], [0, 0, 0.09], [r * Math.cos(q), r * Math.sin(q), 0.09], b); }
    M.cyl(0, 0, 0.025, 0.08, 0.42, b, { n: 10, edges: false }); pad(M, -w * 0.4, -d * 0.4, 0.42, w * 0.4, d * 0.4, 0.5, a); pad(M, -w * 0.36, d * 0.34, 0.58, w * 0.36, d * 0.44, h, a, 0.02); M.box(-0.03, d * 0.4, 0.45, 0.03, d * 0.44, 0.6, b, smooth);
  },
  bed(M, { w, d, h, pillows = 2 }, a, b) {
    const x = w / 2, y = d / 2; M.box(-x, y - 0.06, 0, x, y, h, a); M.box(-x, -y, 0.12, x, y - 0.06, 0.3, a); legs(M, x, y - 0.03, 0.12, 0.03, a, 0.06);
    pad(M, -x + 0.03, -y + 0.03, 0.3, x - 0.03, y - 0.06, 0.52, white, 0.04); pad(M, -x + 0.01, -y + 0.01, 0.4, x - 0.01, y - 0.75, 0.57, b, 0.04);
    const s = (w - 0.1) / pillows; for (let i = 0; i < pillows; i++) pad(M, -x + 0.05 + i * s + 0.04, y - 0.55, 0.52, -x + 0.05 + (i + 1) * s - 0.04, y - 0.12, 0.66, cloth, 0.05);
  },
  drawers(M, { w, d, h, rows = 3, cols = 1 }, a, b) {
    const x = w / 2, y = d / 2; M.box(-x, -y + 0.02, 0.06, x, y, h, a); legs(M, x, y, 0.06, 0.02, b, 0.05);
    const s = (h - 0.09) / rows, c = w / cols; for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) { M.box(-x + j * c + 0.008, -y, 0.07 + i * s, -x + (j + 1) * c - 0.008, -y + 0.02, 0.06 + (i + 1) * s, a); const u = -x + (j + 0.5) * c; M.box(u - 0.06, -y - 0.018, 0.07 + (i + 0.55) * s, u + 0.06, -y, 0.082 + (i + 0.55) * s, b, smooth); }
  },
  cupboard(M, { w, d, h, doors: n = 2 }, a, b) { M.box(-w / 2, -d / 2 + 0.02, 0, w / 2, d / 2, h, a); doors(M, -w / 2, w / 2, 0.08, h - 0.01, -d / 2 + 0.02, n, a, b); },
  shelves(M, { w, d, h, rows = 5 }, a) {
    const x = w / 2, y = d / 2, t = 0.022; M.box(-x, -y, 0, -x + t, y, h, a); M.box(x - t, -y, 0, x, y, h, a); M.box(-x + t, y - 0.01, 0.06, x - t, y, h - t, a, smooth);
    for (let i = 0; i <= rows; i++) { const z = i === rows ? h - t : 0.06 + i * (h - 0.06 - t) / rows; M.box(-x + t, -y, z, x - t, y - 0.01, z + t, a); }
    // A few books, so the scale reads.
    const c = [paint('#8c4a3c'), paint('#3f5a6b'), paint('#c9b078'), paint('#5d6b4a'), paint('#d8d2c4')];
    for (let i = 0; i < rows; i++) { let u = -x + t + 0.01, z = 0.06 + i * (h - 0.06 - t) / rows + t; const end = x - t - 0.05 - (i * 7 % 4) * w * 0.12; for (let k = 0; u < end; k++) { const q = 0.022 + (i * 13 + k * 7) % 5 * 0.006, v = Math.min((h - 0.06) / rows - 0.05, 0.19 + (i * 5 + k * 3) % 4 * 0.022); M.box(u, -y + 0.06, z, u + q, y - 0.03, z + v, c[(i * 3 + k) % 5], smooth); u += q + 0.001; } }
  },
  base(M, { w, d, h, doors: n = 1, sink }, a, b) {
    const x = w / 2, y = d / 2, t = 0.04, k = 0.1;
    M.box(-x, -y + 0.06, 0, x, y, k, dark); M.box(-x, -y + 0.03, k, x, y, h - t, a);
    if (sink) { doors(M, -x, x, k, h - t - 0.01, -y + 0.03, n, a, steel, 'top'); const q = Math.min(0.28, x - 0.1); rim(M, -x, -y, x, y, -q, -y + 0.1, q, y - 0.14, h - t, h, b); bowl(M, -q, -y + 0.1, q, y - 0.14, h, 0.18, steel); tap(M, 0, y - 0.08, h); } else {
      const dz = 0.15; for (let i = 0; i < n; i++) { const s = w / n; M.box(-x + i * s + 0.002, -y + 0.01, h - t - dz, -x + (i + 1) * s - 0.002, -y + 0.03, h - t - 0.008, a); M.box(-x + (i + 0.5) * s - 0.07, -y - 0.008, h - t - dz / 2 - 0.01, -x + (i + 0.5) * s + 0.07, -y + 0.01, h - t - dz / 2 + 0.002, steel, smooth); }
      doors(M, -x, x, k, h - t - dz, -y + 0.03, n, a, steel, 'top'); M.box(-x, -y, h - t, x, y, h, b);
    }
  },
  corner(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2, s = Math.min(0.6, w * 0.667), L = i => [[-x, y], [-x, -y + i], [-x + s - i, -y + i], [-x + s - i, y - s + i], [x, y - s + i], [x, y]].map(p => p); M.prism(L(0.06), [], 0, 0.1, dark); M.prism(L(0.02), [], 0.1, h - 0.04, a); M.prism(L(0), [], h - 0.04, h, b); },
  island(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2; M.box(-x + 0.05, -y + 0.05, 0, x - 0.05, y - 0.3, 0.1, dark); M.box(-x + 0.03, -y + 0.05, 0.1, x - 0.03, y - 0.28, h - 0.04, a); doors(M, -x + 0.03, x - 0.03, 0.1, h - 0.05, -y + 0.05, Math.max(2, Math.round(w / 0.6)), a, steel, 'top'); M.box(-x, -y, h - 0.04, x, y, h, b); },
  upper(M, { w, d, h, off = 1.45, doors: n = 1 }, a, b) {
    const f = M.flag; M.flag = f | NOPLAN; M.box(-w / 2, -d / 2 + 0.02, 0, w / 2, d / 2, h, a); doors(M, -w / 2, w / 2, 0, h, -d / 2 + 0.02, n, a, b, 'low');
    // Above the cut of a plan, so it is drawn there as a dashed outline.
    M.flag = f | PLANONLY; const z = 1.1 - off, c = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
    c.forEach((p, i) => { const q = c[(i + 1) % 4], L = Math.hypot(q[0] - p[0], q[1] - p[1]), k = Math.max(1, Math.round(L / 0.12)); for (let j = 0; j < k; j++) { const s = j / k, e = (j + 0.6) / k; M.line([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, z], [p[0] + (q[0] - p[0]) * e, p[1] + (q[1] - p[1]) * e, z]); } });
    M.flag = f;
  },
  cooker(M, { w, d, h }, a, b) {
    const x = w / 2, y = d / 2; M.box(-x, -y + 0.02, 0, x, y, h - 0.02, a); M.box(-x, -y + 0.01, h - 0.02, x, y, h, b); M.box(-x + 0.03, -y, 0.2, x - 0.03, -y + 0.02, h - 0.2, b); M.box(-x + 0.05, -y - 0.03, h - 0.23, x - 0.05, -y - 0.015, h - 0.215, a, smooth);
    for (const [u, v, r] of [[-0.25, -0.22, 0.09], [0.25, -0.22, 0.075], [-0.25, 0.22, 0.075], [0.25, 0.22, 0.095]]) { const o = oval(u * w, v * d, r, r, 20); M.path(o.map(p => [...p, h + 0.001]), true); M.path(oval(u * w, v * d, r * 0.55, r * 0.55, 16).map(p => [...p, h + 0.001]), true); }
  },
  fridge(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2, q = h * 0.38; M.box(-x, -y + 0.05, 0.03, x, y, h, a); for (const [z0, z1] of [[0.05, q - 0.004], [q + 0.004, h - 0.01]]) { M.box(-x + 0.003, -y, z0, x - 0.003, -y + 0.05, z1, a); M.box(-x + 0.05, -y - 0.03, z0 + 0.1, -x + 0.065, -y - 0.012, z1 - 0.1, b, smooth); } },
  washer(M, { w, d, h }, a, b) {
    const x = w / 2, y = d / 2, r = w * 0.3, n = 24, z = h * 0.48; M.box(-x, -y, 0, x, y, h, a);
    const c = k => Array.from({ length: n }, (_, i) => { const t = i / n * 2 * Math.PI; return [k * r * Math.cos(t), -y - 0.02, z + k * r * Math.sin(t)]; });
    M.face(c(1), steel); M.face(c(0.75).map(p => [p[0], p[1] - 0.004, p[2]]), b); M.path(c(1), true); M.path(c(0.75), true); M.line([-x, -y - 0.001, h - 0.12], [x, -y - 0.001, h - 0.12]);
  },
  toilet(M, { w, d, h }, a) {
    const y = d / 2, r = w / 2 * 0.95, L = d - 0.2, cy = y - 0.2 - L / 2 - 0.0;
    M.box(-w / 2, y - 0.19, 0.38, w / 2, y, h, a); M.box(-w / 2 - 0.01, y - 0.2, h, w / 2 + 0.01, y + 0.0, h + 0.03, a);
    const egg = (k, dz) => oval(0, cy, r * k, L / 2 * k, 26).map(p => [p[0], p[1] + (dz || 0)]);
    M.prism(egg(0.72, 0.03), [], 0, 0.36, a, { edges: false }); M.prism(egg(1), [egg(0.7).reverse()], 0.36, 0.42, a); M.prism(egg(0.7), [], 0.3, 0.34, water, smooth); M.box(-w * 0.28, y - 0.2 - 0.09, 0, w * 0.28, y - 0.02, 0.38, a, smooth);
  },
  vanity(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2, q = Math.min(0.24, x - 0.06); M.box(-x, -y + 0.02, 0.2, x, y, h - 0.05, a); doors(M, -x, x, 0.21, h - 0.05, -y + 0.02, w > 0.7 ? 2 : 1, a, steel, 'top'); rim(M, -x, -y, x, y, -q, -y + 0.06, q, y - 0.13, h - 0.05, h, b); bowl(M, -q, -y + 0.06, q, y - 0.13, h, 0.12, b); tap(M, 0, y - 0.07, h); },
  basin(M, { w, d, h }, a) { const x = w / 2, y = d / 2; rim(M, -x, -y, x, y, -x + 0.05, -y + 0.05, x - 0.05, y - 0.11, h - 0.06, h, a); bowl(M, -x + 0.05, -y + 0.05, x - 0.05, y - 0.11, h, 0.12, a); M.box(-x + 0.03, -y + 0.03, h - 0.14, x - 0.03, y, h - 0.06, a); M.box(-0.08, y - 0.2, 0, 0.08, y, h - 0.14, a); tap(M, 0, y - 0.05, h); },
  bath(M, { w, d, h }, a, b) { const x = w / 2, y = d / 2; M.box(-x, -y, 0, x, y, 0.1, a); rim(M, -x, -y, x, y, -x + 0.09, -y + 0.07, x - 0.09, y - 0.07, 0.1, h, a); bowl(M, -x + 0.09, -y + 0.07, x - 0.09, y - 0.07, h, h - 0.12, a); M.box(-x + 0.1, -0.012, h, -x + 0.05, 0.012, h + 0.001, b, smooth); M.cyl(-x + 0.045, 0, 0.018, h, h + 0.12, b, { n: 8, edges: false }); M.box(-x + 0.045, -0.012, h + 0.1, -x + 0.16, 0.012, h + 0.122, b, smooth); },
  shower(M, { w, d, h }, a, b) {
    const x = w / 2, y = d / 2; rim(M, -x, -y, x, y, -x + 0.05, -y + 0.05, x - 0.05, y - 0.05, 0, 0.05, a); M.box(-x + 0.05, -y + 0.05, 0, x - 0.05, y - 0.05, 0.03, a);
    M.box(-x, -y, 0.05, x, -y + 0.01, h, b, { edges: true }); M.box(-x, -y, 0.05, -x + 0.01, y, h, b, { edges: true });
    M.cyl(x * 0.5, y - 0.03, 0.012, 1, h, steel, { n: 8, edges: false }); M.cyl(x * 0.5, y - 0.2, 0.09, h - 0.02, h, steel, { n: 16 }); M.box(x * 0.5 - 0.01, y - 0.2, h, x * 0.5 + 0.01, y - 0.02, h + 0.015, steel, smooth); M.path(oval(0, 0, 0.045, 0.045, 12).map(p => [...p, 0.031]), true);
  },
  pendant(M, { w, h }, a, b) { M.cyl(0, 0, 0.05, h - 0.02, h, b, { n: 12 }); M.cyl(0, 0, 0.005, w * 0.7, h - 0.02, b, { n: 6, edges: false }); M.ball(0, 0, w * 0.36, w / 2, w / 2, w * 0.36, a, { n: 18, k: 9 }); },
  lamp(M, { w, h }, a, b) { M.cyl(0, 0, w * 0.35, 0, 0.02, b, { n: 20 }); M.cyl(0, 0, 0.012, 0.02, h - 0.1, b, { n: 8, edges: false }); M.cyl(0, 0, w / 2, h - 0.32, h, a, { n: 22 }); M.cyl(0, 0, 0.04, h - 0.25, h - 0.12, lampGlow, { n: 8, edges: false }); },
  tree(M, t, a, b) {
    const { w, h } = t, r = w / 2, f = M.flag; M.flag = f | NOPLAN;
    M.cyl(0, 0, Math.max(0.06, w * 0.03), 0, h * 0.5, b, { n: 9, edges: false }); M.ball(0, 0, h * 0.64, r * 0.92, r * 0.92, h * 0.34, a, { n: 14, k: 8, wobble: 0.07 }); M.ball(r * 0.35, r * 0.2, h * 0.5, r * 0.6, r * 0.6, h * 0.2, leafy2, { n: 11, k: 6, wobble: 0.08 }); M.ball(-r * 0.4, -r * 0.15, h * 0.56, r * 0.55, r * 0.55, h * 0.2, leafy, { n: 11, k: 6, wobble: 0.08 });
    M.flag = f | PLANONLY; treePlan(M, r); M.flag = f;
  },
  conifer(M, t, a, b) {
    const { w, h } = t, r = w / 2, f = M.flag; M.flag = f | NOPLAN; M.cyl(0, 0, 0.09, 0, h * 0.2, b, { n: 8, edges: false });
    for (let k = 0; k < 4; k++) { const z = h * (0.12 + k * 0.2), q = r * (1 - k * 0.22), n = 12, top = z + h * 0.32, ring = oval(0, 0, q, q, n, k), c = M.v([0, 0, Math.min(h, top)], a), e = ring.map(p => M.v([...p, z], a)); for (let i = 0; i < n; i++) M.tri(e[i], e[(i + 1) % n], c, a); M.face(ring.slice().reverse().map(p => [...p, z]), a); }
    M.flag = f | PLANONLY; const o = []; for (let i = 0; i < 32; i++) { const q = i / 32 * 2 * Math.PI, s = i % 2 ? r : r * 0.8; o.push([s * Math.cos(q), s * Math.sin(q), 0.05]); } M.path(o, true); M.path(oval(0, 0, 0.09, 0.09, 10).map(p => [...p, 0.05]), true); M.flag = f;
  },
  shrub(M, { w, h }, a) { const r = w / 2, f = M.flag; M.flag = f | NOPLAN; M.ball(0, 0, h * 0.48, r, r, h * 0.5, a, { n: 11, k: 6, wobble: 0.08 }); M.flag = f | PLANONLY; const o = []; for (let i = 0; i < 40; i++) { const q = i / 40 * 2 * Math.PI, s = r * (0.93 + 0.07 * Math.cos(q * 9)); o.push([s * Math.cos(q), s * Math.sin(q), 0.05]); } M.path(o, true); M.flag = f; },
  plant(M, { w, h }, a, b) {
    const r = w * 0.28; M.cyl(0, 0, r, 0, h * 0.28, b, { n: 18 }); M.cyl(0, 0, r * 0.9, h * 0.28, h * 0.285, soil, { n: 18, edges: false });
    for (let i = 0; i < 9; i++) { const q = i * 2.4, L = w * (0.3 + (i % 3) * 0.1), z = h * (0.62 + (i % 4) * 0.12), c = Math.cos(q), s = Math.sin(q), p0 = [0, 0, h * 0.28], p1 = [c * L * 0.55 - s * 0.05, s * L * 0.55 + c * 0.05, z], p2 = [c * L * 0.55 + s * 0.05, s * L * 0.55 - c * 0.05, z], p3 = [c * L, s * L, z - 0.03]; M.face([p0, p2, p3, p1], a); M.face([p1, p3, p2, p0], a); M.path([p0, p1, p3, p2], true); }
  },
  car(M, t, a, b) {
    const { w, d, h } = t, x = w / 2, y = d / 2, g = 0.17, r = h * 0.22, mid = h * 0.56;
    const side = [[-y, g + 0.1], [-y + 0.12, g], [y - 0.1, g], [y, g + 0.12], [y - 0.02, mid], [y * 0.62, mid + 0.06], [-y * 0.48, mid + 0.06], [-y + 0.1, mid - 0.1]];
    const cab = [[-y * 0.44, mid + 0.06], [y * 0.72, mid + 0.06], [y * 0.5, h - 0.02], [-y * 0.06, h - 0.02]];
    // Profiles run front (−y) to back; sweep them across the width.
    M.sweep(side, [x, 0, 0], [-x, 0, 0], a); M.sweep(cab, [x - 0.1, 0, 0], [-x + 0.1, 0, 0], b); M.box(-x + 0.13, -y * 0.05, h - 0.02, x - 0.13, y * 0.49, h, a);
    for (const u of [-1, 1]) for (const v of [-0.62, 0.6]) wheel(M, u * (x - 0.1), v * y, r, 0.22);
  },
  person(M, { h }, a, b) {
    const s = h / 1.75; for (const u of [-1, 1]) { M.cyl(u * 0.09 * s, 0, 0.07 * s, 0, 0.85 * s, dark, { n: 10, edges: false }); M.cyl(u * 0.23 * s, 0, 0.045 * s, 0.8 * s, 1.42 * s, a, { n: 8, edges: false }); }
    M.cyl(0, 0, 0.17 * s, 0.85 * s, 1.45 * s, a, { n: 14, ry: 0.11 * s, edges: false }); M.cyl(0, 0, 0.05 * s, 1.45 * s, 1.52 * s, b, { n: 8, edges: false }); M.ball(0, 0, 1.63 * s, 0.09 * s, 0.1 * s, 0.12 * s, b, { n: 12, k: 8 });
  },
  box(M, { w, d, h }, a) { M.box(-w / 2, -d / 2, 0, w / 2, d / 2, h, a); },
};
function treePlan(M, r) {
  const o = []; for (let i = 0; i < 48; i++) { const q = i / 48 * 2 * Math.PI, s = r * (0.95 + 0.05 * Math.cos(q * 11)); o.push([s * Math.cos(q), s * Math.sin(q), 0.05]); }
  M.path(o, true); M.path(oval(0, 0, 0.12, 0.12, 12).map(p => [...p, 0.05]), true);
  for (let i = 0; i < 9; i++) { const q = i / 9 * 2 * Math.PI + 0.2, e = r * (0.6 + (i % 3) * 0.13); M.line([0.12 * Math.cos(q), 0.12 * Math.sin(q), 0.05], [e * Math.cos(q), e * Math.sin(q), 0.05]); }
}

export function buildThing(M, t, P) { (SHAPES[t.shape] || SHAPES.box)(M, t, P(t.m), P(t.m2 || t.m)); }
export const shapes = Object.keys(SHAPES);
