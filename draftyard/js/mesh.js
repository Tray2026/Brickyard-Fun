// Building solids: triangles, the edges drawn over them, and the few marks that
// say how each part behaves in a cut. Outward faces turn counter-clockwise.
import { area, cross, sub, triangulate, unit } from './geom.js';

// Per vertex and per line. A face's finish sits in the four bits between FILL and
// SHEET, which marks faces with no solid behind them.
export const NOPLAN = 1, PLANONLY = 2, FILL = 4, SHEET = 128, finishOf = fl => fl >> 3 & 15;
export const OUTER = 0, INNER = 1, SEAM = 2, JOINT = 3; // per triangle: thick, thin or no line where cut, or one only if nothing meets it there after all

export function rgba(hex, alpha = 1) {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16 & 255) | (n & 0xff00) | (n & 255) << 16 | Math.round(alpha * 255) << 24) >>> 0;
}
export const paint = (hex, hatch = 0, alpha = 1) => ({ c: rgba(hex, alpha), h: hatch, clear: alpha < 1 });

export class Mesh {
  constructor() {
    this.pos = []; this.col = []; this.fl = []; this.idx = []; this.tk = []; this.glass = [];
    this.edge = []; this.ef = [];
    this.flag = 0; this.kind = OUTER;
    this.at(0, 0, 0);
  }
  /** Work in a local frame: origin, turn about z, and mirrored axes if asked. */
  at(x, y, z = 0, turn = 0, sx = 1, sy = 1) {
    this.o = [x, y, z]; this.cx = Math.cos(turn); this.sn = Math.sin(turn);
    this.sx = sx; this.sy = sy; this.flip = sx * sy < 0;
    return this;
  }
  map([x, y, z]) {
    const u = x * this.sx, v = y * this.sy;
    return [this.o[0] + u * this.cx - v * this.sn, this.o[1] + u * this.sn + v * this.cx, this.o[2] + z];
  }
  v(p, m) {
    const q = this.map(p);
    this.pos.push(q[0], q[1], q[2]); this.col.push(m.c); this.fl.push(this.flag | (m.h || 0) << 3);
    return this.col.length - 1;
  }
  tri(a, b, c, m) {
    if (this.flip) { const t = b; b = c; c = t; }
    if (m.clear) this.glass.push(a, b, c);
    else { this.idx.push(a, b, c); this.tk.push(this.kind); }
  }
  /** A flat convex face, its points counter-clockwise seen from outside. */
  face(pts, m) {
    const i = pts.map(p => this.v(p, m));
    for (let k = 2; k < i.length; k++) this.tri(i[0], i[k - 1], i[k], m);
  }
  line(a, b) {
    const p = this.map(a), q = this.map(b);
    this.edge.push(p[0], p[1], p[2], q[0], q[1], q[2]); this.ef.push(this.flag);
  }
  path(pts, close) { for (let i = close ? 0 : 1, j = close ? pts.length - 1 : 0; i < pts.length; j = i++) this.line(pts[j], pts[i]); }

  /** A ring (counter-clockwise) stood up from z0 to z1, with holes through it. */
  prism(ring, holes, z0, z1, m, { edges = true, top = m, bottom = m, kind } = {}) {
    const { pts, tri } = triangulate(ring, holes), keep = this.kind;
    const up = pts.map(p => this.v([p[0], p[1], z1], top)), dn = pts.map(p => this.v([p[0], p[1], z0], bottom));
    if (kind) this.kind = kind.top ?? keep;
    for (let i = 0; i < tri.length; i += 3) this.tri(up[tri[i]], up[tri[i + 1]], up[tri[i + 2]], top);
    if (kind) this.kind = kind.bottom ?? keep;
    for (let i = 0; i < tri.length; i += 3) this.tri(dn[tri[i]], dn[tri[i + 2]], dn[tri[i + 1]], bottom);
    this.kind = kind?.side ?? keep;
    [ring, ...holes].forEach((r, k) => {
      const turn = k ? (area(r) > 0 ? -1 : 1) : 1, n = r.length;
      for (let i = 0; i < n; i++) {
        const p = r[i], q = r[(i + 1) % n], [a, b] = turn > 0 ? [p, q] : [q, p];
        this.face([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]], m);
        if (!edges) continue;
        this.line([p[0], p[1], z1], [q[0], q[1], z1]); this.line([p[0], p[1], z0], [q[0], q[1], z0]);
        const o = r[(i + n - 1) % n];
        if (Math.abs(cross(unit(sub(p, o)), unit(sub(q, p)))) > 0.45) this.line([p[0], p[1], z0], [p[0], p[1], z1]);
      }
    });
    this.kind = keep;
  }
  box(x0, y0, z0, x1, y1, z1, m, opt) { this.prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], [], z0, z1, m, opt); }
  cyl(x, y, r, z0, z1, m, { n = 20, ry = r, ...opt } = {}) {
    const ring = [];
    for (let i = 0; i < n; i++) { const t = i / n * 2 * Math.PI; ring.push([x + r * Math.cos(t), y + ry * Math.sin(t)]); }
    this.prism(ring, [], z0, z1, m, opt);
  }
  /** A profile [[side, up]...] (counter-clockwise looking along the run) carried from p to q. */
  sweep(profile, p, q, m, { edges = true, plumb = false } = {}) {
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]), H = Math.hypot(L, q[2] - p[2]);
    if (H < 1e-6) return;
    const s = L > 1e-9 ? [-(q[1] - p[1]) / L, (q[0] - p[0]) / L] : [0, 1];
    const k = plumb || L < 1e-9 ? 0 : (q[2] - p[2]) / H, c = Math.sqrt(1 - k * k);
    const u = L > 1e-9 ? [-(q[0] - p[0]) / L * k, -(q[1] - p[1]) / L * k, c] : [1, 0, 0];
    const at = (o, [a, b]) => [o[0] - s[0] * a + u[0] * b, o[1] - s[1] * a + u[1] * b, o[2] + u[2] * b];
    const A = profile.map(f => at(p, f)), B = profile.map(f => at(q, f)), n = profile.length;
    const { tri } = triangulate(profile), ia = A.map(v => this.v(v, m)), ib = B.map(v => this.v(v, m));
    for (let i = 0; i < tri.length; i += 3) { this.tri(ia[tri[i]], ia[tri[i + 1]], ia[tri[i + 2]], m); this.tri(ib[tri[i]], ib[tri[i + 2]], ib[tri[i + 1]], m); }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.face([A[j], A[i], B[i], B[j]], m);
      if (edges) { this.line(A[i], B[i]); this.line(A[i], A[j]); this.line(B[i], B[j]); }
    }
  }
  /** A squashed ball for foliage and lampshades. */
  ball(x, y, z, rx, ry, rz, m, { n = 10, k = 6, wobble = 0 } = {}) {
    const rows = [], w = (i, j) => wobble ? 1 + wobble * Math.sin(i * 12.9898 + j * 78.233) : 1;
    for (let j = 0; j <= k; j++) {
      const t = j / k * Math.PI, r = Math.sin(t), row = [];
      for (let i = 0; i < n; i++) { const a = (i + (j % 2) / 2) / n * 2 * Math.PI, s = j && j < k ? w(i, j) : 1; row.push(this.v([x + rx * r * Math.cos(a) * s, y + ry * r * Math.sin(a) * s, z - rz * Math.cos(t) * s], m)); }
      rows.push(row);
    }
    for (let j = 0; j < k; j++) for (let i = 0; i < n; i++) {
      const i2 = (i + 1) % n, a = rows[j][i], b = rows[j][i2], c = rows[j + 1][i], d = rows[j + 1][i2];
      if (j % 2) { this.tri(a, b, d, m); this.tri(a, d, c, m); } else { this.tri(a, b, c, m); this.tri(b, d, c, m); }
    }
  }

  done() {
    const n = this.pos.length, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const a of [this.pos, this.edge]) for (let i = 0; i < a.length; i++) { const k = i % 3, v = a[i]; if (v < box[k]) box[k] = v; if (v > box[k + 3]) box[k + 3] = v; }
    return {
      pos: new Float32Array(this.pos), col: new Uint32Array(this.col), fl: new Uint8Array(this.fl), idx: new Uint32Array(this.idx), tk: new Uint8Array(this.tk),
      glass: new Uint32Array(this.glass), edge: new Float32Array(this.edge), ef: new Uint8Array(this.ef), box: n || this.edge.length ? box : null,
    };
  }
}

/** Volume enclosed by a mesh's faces; also what the tests use to prove solids are closed. */
export function volumeOf(geo) {
  let v = 0;
  const p = geo.pos;
  for (const idx of [geo.idx, geo.glass || []]) for (let i = 0; i < idx.length; i += 3) {
    if ((typeof geo.fl === 'number' ? geo.fl : geo.fl[idx[i]]) & PLANONLY) continue;
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
