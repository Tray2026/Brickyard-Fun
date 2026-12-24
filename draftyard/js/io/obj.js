// Reads Wavefront OBJ files: a list of points and of faces between them, with
// the materials in a file of their own (.mtl). An OBJ says neither what it
// counts in nor which way is up, so the shape is kept as it is written here and
// turned and sized afterwards (see `placed`). Nothing here touches the page: it
// runs in a worker, and in tests.
import { cross as cross2, sub as sub2, triangulate } from '../geom.js';

const CREASE = Math.cos(35 * Math.PI / 180);

class List { // numbers without knowing how many there will be
  constructor(T, n = 1024) { this.a = new T(n); this.n = 0; }
  push(v) { if (this.n === this.a.length) { const b = new this.a.constructor(this.n * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; }
  get all() { return this.a.subarray(0, this.n); }
}

/** {v, vn, tri, norm, mat, names, libs, units, bad}: corners by number in `tri`, their normals (or -1) in `norm`, and a material for each triangle. */
export function parse(text, tell = () => {}) {
  const v = new List(Float64Array), vn = new List(Float64Array), tri = new List(Int32Array), norm = new List(Int32Array), mat = new List(Int32Array), names = [], known = new Map(), libs = [];
  let now = -1, units = null, bad = 0, at = 0, told = 0;
  while (at < text.length) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    let line = text.slice(at, end);
    at = end + 1;
    while (/\\\s*$/.test(line) && at < text.length) { let e = text.indexOf('\n', at); if (e < 0) e = text.length; line = line.replace(/\\\s*$/, ' ') + text.slice(at, e); at = e + 1; }
    if (at - told > 4e6) { told = at; tell(at / text.length); }
    line = line.trim();
    const c = line.charCodeAt(0), d = line.charCodeAt(1);
    if (c === 118 && (d === 32 || d === 9)) { const p = line.split(/\s+/); for (let k = 1; k < 4; k++) { const n = +p[k]; v.push(n); } } // v
    else if (c === 118 && d === 110) { const p = line.split(/\s+/); for (let k = 1; k < 4; k++) vn.push(+p[k] || 0); } // vn
    else if (c === 102 && (d === 32 || d === 9)) { // f
      const p = line.split(/\s+/), is = [], ns = [], nv = v.n / 3, nn = vn.n / 3;
      if (p.length < 4) continue; // a line
      let ok = true;
      for (let k = 1; k < p.length; k++) {
        const [a, , b] = p[k].split('/'), i = +a, j = b ? +b : 0, q = i < 0 ? nv + i : i - 1, r = j < 0 ? nn + j : j - 1;
        if (!Number.isInteger(q) || q < 0 || q >= nv || !isFinite(v.a[q * 3] + v.a[q * 3 + 1] + v.a[q * 3 + 2])) { ok = false; break; }
        is.push(q); ns.push(j && r >= 0 && r < nn ? r : -1);
      }
      if (!ok) { bad++; continue; }
      for (const t of is.length === 3 ? [[0, 1, 2]] : fill(v.a, is)) for (const k of t) { tri.push(is[k]); norm.push(ns[k]); }
      while (mat.n < tri.n / 3) mat.push(now);
    } else if (/^usemtl\b/.test(line)) { const n = line.slice(6).trim(); if (!known.has(n)) { known.set(n, names.length); names.push(n); } now = known.get(n); }
    else if (/^mtllib\b/.test(line)) libs.push(line.slice(6).trim());
    else if (c === 35 && !units) units = unitsIn(line); // a comment
  }
  return { v: v.all, vn: vn.all, tri: tri.all, norm: norm.all, mat: mat.all, names, libs, units, bad };
}

const WORDS = [[/millimet|\bmm\b/i, 0.001], [/centimet|\bcm\b/i, 0.01], [/\bmet(er|re)s?\b|\bm\b/i, 1], [/\binch|\bin\b/i, 0.0254], [/\bfeet\b|\bfoot\b|\bft\b/i, 0.3048]];
/** What a comment says it counts in, as some programs write there: "# File units = meters". */
function unitsIn(line) { const m = /units?\s*[:=]\s*(.*)/i.exec(line); return (m && WORDS.find(([re]) => re.test(m[1]))?.[1]) || null; }

const minus = (v, a, b) => [v[a * 3] - v[b * 3], v[a * 3 + 1] - v[b * 3 + 1], v[a * 3 + 2] - v[b * 3 + 2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Triangles for a face of four corners or more, turning the way it does. */
function fill(v, is) {
  let n = [0, 0, 0];
  for (let i = 1; i + 1 < is.length; i++) { const c = cross(minus(v, is[i], is[0]), minus(v, is[i + 1], is[0])); n = n.map((x, k) => x + c[k]); }
  const k = [0, 1, 2].sort((a, b) => Math.abs(n[b]) - Math.abs(n[a]))[0], x = (k + 1) % 3, y = (k + 2) % 3, s = n[k] < 0 ? -1 : 1, fan = is.slice(2).map((_, i) => [0, i + 1, i + 2]);
  if (!n[k]) return fan;
  const pts = is.map(i => [v[i * 3 + x] * s, v[i * 3 + y]]);
  if (pts.every((p, i) => cross2(sub2(pts[(i + 1) % pts.length], p), sub2(pts[(i + 2) % pts.length], p)) >= 0)) return fan; // no corner goes in
  const t = triangulate(pts), out = [];
  for (let i = 0; i < t.length; i += 3) out.push([t[i], t[i + 1], t[i + 2]]);
  return out.length ? out : fan;
}

/** The materials in an .mtl file, by name: {color, alpha, map}, `map` being the picture it is painted with. */
export function materials(text) {
  const out = new Map();
  let m = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(), [key, ...p] = line.split(/\s+/), n = p.map(Number);
    switch (key.toLowerCase()) {
      case 'newmtl': out.set(line.slice(6).trim(), m = { color: [0.8, 0.8, 0.8], alpha: 1 }); break;
      case 'kd': if (m && isFinite(n[0])) m.color = n.length > 2 ? n.slice(0, 3) : [n[0], n[0], n[0]]; break;
      case 'd': { const a = n.find(isFinite); if (m && a !== undefined) { m.alpha = a; m.d = true; } break; }
      case 'tr': if (m && !m.d && isFinite(n[0])) m.alpha = 1 - n[0]; break;
      case 'map_kd': if (m) m.map = fileIn(line.slice(6).trim()); break;
    }
  }
  return out;
}
/** The file named after a map's options, without its folder. Names may have spaces in them. */
function fileIn(s) {
  const w = s.split(/\s+/), many = { '-o': 3, '-s': 3, '-t': 3, '-mm': 2 };
  let i = 0;
  while (i < w.length - 1 && /^-[a-z]+$/i.test(w[i])) { const k = many[w[i]] || 1; i++; for (let j = 0; j < k && i < w.length - 1 && (many[w[i - 1 - j]] !== 3 || isFinite(+w[i])); j++) i++; }
  return w.slice(i).join(' ').split(/[\\/]/).pop();
}

/** For each point the first at the same place, near enough. */
function welded(v, tol) {
  const n = v.length / 3, as = new Int32Array(n), size = 1 << Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), q = k => Math.round(v[k] / tol);
  for (let i = 0; i < n; i++) {
    const a = q(i * 3), b = q(i * 3 + 1), c = q(i * 3 + 2);
    let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & size - 1;
    for (;;) { const j = table[h]; if (j < 0) { table[h] = i; as[i] = i; break; } if (q(j * 3) === a && q(j * 3 + 1) === b && q(j * 3 + 2) === c) { as[i] = j; break; } h = h + 1 & size - 1; }
  }
  return as;
}

/**
 * {pos, nrm, idx, edge, tops, parts, box, open, count}: the shape as Draftyard keeps
 * them, still counted and stood up as in the file, but about its own middle: some
 * are a long way from nought, where there'd be no digits left for the detail. A part is [first vertex,
 * vertices, first index, indices, first line end, line ends, material].
 */
export function build({ v, vn, tri, norm, mat }, tell = () => {}) {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const i of tri) for (let k = 0; k < 3; k++) { const x = v[i * 3 + k]; if (x < box[k]) box[k] = x; if (x > box[k + 3]) box[k + 3] = x; }
  const size = Math.max(box[3] - box[0], box[4] - box[1], box[5] - box[2]);
  if (!(size > 0)) return null;
  const at = welded(v, size * 2e-6), keep = [], face = new List(Float32Array);
  for (let t = 0; t < mat.length; t++) {
    const [a, b, c] = [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]];
    if (at[a] === at[b] || at[b] === at[c] || at[a] === at[c]) continue;
    const n = cross(minus(v, b, a), minus(v, c, a)), l = Math.hypot(...n);
    if (!(l > 0)) continue;
    keep.push(t); face.push(n[0] / l); face.push(n[1] / l); face.push(n[2] / l); face.push(l);
  }
  if (!keep.length) return null;
  tell(0.2);
  const F = face.a, T = (f, k) => at[tri[keep[f] * 3 + k]], count = keep.length, nv = v.length / 3;

  // ---- Edges: which two faces meet at each ----

  // Sorted by their two points, so that no table of millions of names is needed.
  const E = new Float64Array(count * 3), side = new Int32Array(count * 3);
  for (let i = 0; i < E.length; i++) { const f = i / 3 | 0, a = T(f, i % 3), b = T(f, (i + 1) % 3); E[i] = Math.min(a, b) * nv + Math.max(a, b); side[i] = i; }
  side.sort((a, b) => E[a] - E[b]);
  tell(0.5);
  const up = new Int32Array(nv).map((_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, torn = new Set(), rough = [], sharp = [], hinges = [], bent = [];
  for (let i = 0; i < side.length;) {
    let j = i + 1;
    while (j < side.length && E[side[j]] === E[side[i]]) j++;
    const s = side[i], f = s / 3 | 0, a = T(f, s % 3), b = T(f, (s + 1) % 3);
    up[root(a)] = root(b);
    const o = j === i + 2 ? side[i + 1] : -1, g = o / 3 | 0;
    if (o < 0 || T(g, o % 3) === a) { rough.push(a); sharp.push(s); } else {
      const k = F[f * 4] * F[g * 4] + F[f * 4 + 1] * F[g * 4 + 1] + F[f * 4 + 2] * F[g * 4 + 2];
      if (k < CREASE) { if (soft(s, o)) bent.push(s, o); else sharp.push(s); } else hinges.push(s, o);
      if (mat[keep[f]] !== mat[keep[g]] && k >= CREASE) sharp.push(s);
    }
    i = j;
  }
  /** Whether the file shades one face into the next though they meet at an angle. */
  function soft(s, o) {
    const n = i => norm[keep[i / 3 | 0] * 3 + i % 3], next = i => (i % 3 === 2 ? i - 2 : i + 1), same = (a, b) => { const p = n(a), q = n(b); return p >= 0 && q >= 0 && (p === q || dot(vn.subarray(p * 3, p * 3 + 3), vn.subarray(q * 3, q * 3 + 3)) > 0.999 * Math.hypot(vn[p * 3], vn[p * 3 + 1], vn[p * 3 + 2]) * Math.hypot(vn[q * 3], vn[q * 3 + 1], vn[q * 3 + 2])); };
    return same(s, next(o)) && same(next(s), o);
  }
  for (const a of rough) torn.add(root(a));

  // ---- Which way is out ----

  // Closed pieces wound inside out are turned over. A point in the middle keeps the sums small.
  const m = [0, 1, 2].map(k => (box[k] + box[k + 3]) / 2), vol = new Map();
  for (let f = 0; f < count; f++) { const r = root(T(f, 0)); if (torn.has(r)) continue; const a = T(f, 0); vol.set(r, (vol.get(r) || 0) + F[f * 4 + 3] * dot([F[f * 4], F[f * 4 + 1], F[f * 4 + 2]], [0, 1, 2].map(k => v[a * 3 + k] - m[k]))); }
  const over = f => vol.get(root(T(f, 0))) < 0;
  tell(0.65);

  // ---- Its outline from above ----

  // Something smooth has no edges to draw, so a plan gets the line where it turns under, for either way it may be stood up.
  const above = k => {
    const l = new List(Float32Array), faces = f => F[f * 4 + k] * (over(f) ? -1 : 1) > 1e-3;
    for (const e of [hinges, bent]) for (let i = 0; i < e.length; i += 2) if (faces(e[i] / 3 | 0) !== faces(e[i + 1] / 3 | 0)) for (const c of [e[i], e[i] % 3 === 2 ? e[i] - 2 : e[i] + 1]) { const p = T(c / 3 | 0, c % 3); for (let j = 0; j < 3; j++) l.push(v[p * 3 + j] - m[j]); }
    return l.a.slice(0, l.n);
  }, tops = { y: above(1), z: above(2) };

  // ---- How it is shaded ----

  // As the file says, or else round where faces meet nearly flat.
  const sum = new Float32Array(count * 9), corner = new Int32Array(count * 3).map((_, i) => i), head = i => { while (corner[i] !== i) i = corner[i] = corner[corner[i]]; return i; };
  for (let i = 0; i < hinges.length; i += 2) { const s = hinges[i], o = hinges[i + 1], next = k => (k % 3 === 2 ? k - 2 : k + 1); corner[head(s)] = head(next(o)); corner[head(next(s))] = head(o); }
  for (let i = 0; i < count * 3; i++) { const h = head(i), f = i / 3 | 0; for (let k = 0; k < 3; k++) sum[h * 3 + k] += F[f * 4 + k] * F[f * 4 + 3]; }

  // ---- One part for each material ----

  const groups = new Map(), lines = new Map();
  for (let f = 0; f < count; f++) { const g = mat[keep[f]]; groups.has(g) ? groups.get(g).push(f) : groups.set(g, [f]); }
  for (const s of sharp) { const g = mat[keep[s / 3 | 0]]; lines.has(g) ? lines.get(g).push(s) : lines.set(g, [s]); }
  const pos = new List(Float32Array), nrm = new List(Int8Array), idx = new List(Uint32Array), edge = new List(Float32Array), parts = [];
  for (const [g, fs] of groups) {
    const v0 = pos.n / 3, i0 = idx.n, e0 = edge.n / 3, seen = new Map();
    for (const f of fs) {
      const flip = over(f);
      for (const k of flip ? [0, 2, 1] : [0, 1, 2]) {
        const c = keep[f] * 3 + k, p = at[tri[c]], q = norm[c];
        let n = q >= 0 ? [vn[q * 3], vn[q * 3 + 1], vn[q * 3 + 2]] : null, l = n ? Math.hypot(...n) : 0;
        if (!(l > 0)) { const h = head(f * 3 + k) * 3; n = [sum[h], sum[h + 1], sum[h + 2]]; l = Math.hypot(...n) || 1; }
        // Shading that faces away from its own side is a mistake in the file, or was meant for the side now turned over.
        const away = (n[0] * F[f * 4] + n[1] * F[f * 4 + 1] + n[2] * F[f * 4 + 2] < 0 ? -1 : 1) * (flip ? -1 : 1), b = n.map(x => Math.round(x / l * 127 * away)), key = (((p * 256) + b[0] + 128) * 256 + b[1] + 128) * 256 + b[2] + 128;
        let i = seen.get(key);
        if (i === undefined) { seen.set(key, i = pos.n / 3 - v0); for (let j = 0; j < 3; j++) { pos.push(v[p * 3 + j] - m[j]); nrm.push(b[j]); } nrm.push(0); }
        idx.push(i);
      }
    }
    for (const s of lines.get(g) || []) for (const p of [T(s / 3 | 0, s % 3), T(s / 3 | 0, (s + 1) % 3)]) for (let j = 0; j < 3; j++) edge.push(v[p * 3 + j] - m[j]);
    parts.push([v0, pos.n / 3 - v0, i0, idx.n - i0, e0, edge.n / 3 - e0, g]);
  }
  tell(1);
  return { pos: pos.a.slice(0, pos.n), nrm: nrm.a.slice(0, nrm.n), idx: idx.a.slice(0, idx.n), edge: edge.a.slice(0, edge.n), tops, parts, box: box.map((x, k) => x - m[k % 3]), open: torn.size > 0, count };
}

/** What it most likely counts in: things put in buildings are rarely over twelve metres or under a few centimetres. */
export function guess(units, box) {
  const s = Math.max(...[0, 1, 2].map(k => box[k + 3] - box[k]));
  return units || (s <= 12 ? 1 : s <= 400 ? 0.01 : 0.001);
}

/** The shape sized, stood up and put on the floor over its own middle. `up` is the file's axis for it. */
export function placed({ pos, nrm, edge, tops, box }, k, up) {
  const y = up === 'y', b = y ? [box[0], -box[5], box[1], box[3], -box[2], box[4]] : box, m = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, b[2]];
  const put = (a, T, n, f) => { const o = new T(a); for (let i = 0; i < a.length; i += n) { if (y) { o[i + 1] = -a[i + 2]; o[i + 2] = a[i + 1]; } if (f) for (let j = 0; j < 3; j++) o[i + j] = (o[i + j] - m[j]) * k; } return o; };
  return { pos: put(pos, Float32Array, 3, true), nrm: put(nrm, Int8Array, 4), edge: put(edge, Float32Array, 3, true), top: put(tops[up], Float32Array, 3, true), size: [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(v => v * k) };
}
