// What a plane shows of an element it slices: a filled face for each material,
// thick lines round the outside, thin ones between the layers. A shape from a file
// is one solid without layers in it; they are laid over its face here.
import { Grid, area, bounds, ccw, half, inside, triangulate } from './geom.js';
import { visible } from './joins.js';
import { INNER, JOINT, OUTER, SEAM, finishOf } from './mesh.js';

const Q = 2e4; // points this close (0.05 mm) are one

/**
 * Slice by the plane n·p = c. R and U are the page's axes on that plane.
 * Returns {thick, thin, joint, caps}: runs of x,y,z pairs, and [{c, h, pos, tri}]. `joint` is where walls should meet others
 * (see Seams). caps is null when the pieces don't close, as happens with open meshes.
 * `beds` are the layers to lay over it (see Model.beds), after the first `whole` of the caps.
 */
export function slice(geo, n, c, R, U, skip = 0, beds = null) {
  const thick = [], thin = [], joint = [], [nx, ny, nz] = n, groups = new Map();
  for (const g of geo.parts) {
    const { pos } = g, oneCol = typeof g.col === 'number', oneFl = typeof g.fl === 'number';
    for (const idx of [g.idx, g.glass]) {
      const tk = idx === g.idx ? g.tk : null, clear = idx === g.glass;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, d = idx[i + 2] * 3;
        const da = nx * pos[a] + ny * pos[a + 1] + nz * pos[a + 2] - c, db = nx * pos[b] + ny * pos[b + 1] + nz * pos[b + 2] - c, dd = nx * pos[d] + ny * pos[d + 1] + nz * pos[d + 2] - c;
        const sa = da >= 0, sb = db >= 0, sd = dd >= 0;
        if (sa === sb && sb === sd) continue;
        const fl = oneFl ? g.fl : g.fl[idx[i]];
        if (fl & skip) continue;
        // Leave by one side, come back by the other: every piece runs the same way round.
        let p = null, q = null;
        const mark = (u, v, du, dv, down) => { const t = du / (du - dv), x = [pos[u] + (pos[v] - pos[u]) * t, pos[u + 1] + (pos[v + 1] - pos[u + 1]) * t, pos[u + 2] + (pos[v + 2] - pos[u + 2]) * t]; if (down) p = x; else q = x; };
        if (sa !== sb) mark(a, b, da, db, sa);
        if (sb !== sd) mark(b, d, db, dd, sb);
        if (sd !== sa) mark(d, a, dd, da, sd);
        if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 1e-6) continue;
        const k = clear ? INNER : tk ? tk[i / 3] : OUTER;
        if (k !== SEAM) (k === INNER ? thin : k === JOINT ? joint : thick).push(p[0], p[1], p[2], q[0], q[1], q[2]);
        const col = oneCol ? g.col : g.col[idx[i]], key = col * 32 + finishOf(fl);
        let l = groups.get(key);
        if (!l) groups.set(key, l = { c: col, h: finishOf(fl), segs: [] });
        l.segs.push([p, q]);
      }
    }
  }
  const caps = [], left = [];
  const fill = (loops, c, h) => {
    const outer = loops.filter(l => l.a > 0).sort((x, y) => x.a - y.a), holes = loops.filter(l => l.a < 0);
    for (const o of outer) o.holes = [];
    for (const h of holes) { const home = outer.find(o => o.a > -h.a && inside(h.flat[0], o.flat)); if (home) home.holes.push(h); }
    for (const o of outer) {
      const { tri } = triangulate(o.flat, o.holes.map(h => h.flat)), pts = [...o.pts, ...o.holes.flatMap(h => h.pts)];
      caps.push({ c, h, pos: pts.flat(), tri });
    }
  };
  for (const g of groups.values()) { const loops = !beds && chain(g.segs, R, U); if (loops) fill(loops, g.c, g.h); else left.push(g); }
  if (left.length) {
    // One solid may have faces in several materials, and only closes with all of them. Most of it says what it is.
    const loops = (beds || left.length > 1) && chain(left.flatMap(g => g.segs), R, U), long = g => g.segs.reduce((s, [p, q]) => s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), 0);
    if (!loops) return { thick, thin, joint, caps: null };
    const main = beds?.main || left.map(g => [long(g), g]).sort((a, b) => b[0] - a[0])[0][1];
    fill(loops, main.c, main.h);
  }
  const whole = caps.length;
  if (beds) caps.push(...bedded(caps, beds, n, thin));
  return { thick, thin, joint, caps, whole };
}

/** Layers over filled faces, each going in from the face it starts at: more caps, and the lines between them on `thin`. */
function bedded(caps, { t, m, faces }, n, thin) {
  const made = m.map(({ c, h }) => ({ c, h, pos: [], tri: [] })), runs = new Map();
  for (const { pos, tri } of caps) for (let i = 0; i < tri.length; i += 3) {
    const whole = [0, 1, 2].map(k => { const o = tri[i + k] * 3; return [pos[o], pos[o + 1], pos[o + 2]]; });
    for (const f of faces) {
      const { n: N, d, walls } = f, down = [-N[0], -N[1], -N[2]];
      let part = whole;
      for (const w of walls || []) { part = half(part, w, w[3]); if (part.length < 3) break; }
      let deep = 0;
      for (let k = 0; k < t.length && part.length > 2; k++) {
        if (k) {
          // Where the layer above ends, along the line both planes share.
          const x = cross3(N, n), l = Math.hypot(...x);
          if (l > 1e-4) {
            const at = part.map(p => d - deep - N[0] * p[0] - N[1] * p[1] - N[2] * p[2]), on = [];
            part.forEach((p, j) => { const q = part[(j + 1) % part.length], a = at[j], b = at[(j + 1) % part.length]; if (a >= 0 !== b >= 0) { const s = a / (a - b); on.push([0, 1, 2].map(i => p[i] + (q[i] - p[i]) * s)); } });
            if (on.length === 2) {
              const key = f.on + '|' + k, u = x.map(v => v / l), s = on.map(p => p[0] * u[0] + p[1] * u[1] + p[2] * u[2]), r = runs.get(key) || { u, o: on[0].map((v, i) => v - s[0] * u[i]), list: [] };
              runs.set(key, r); r.list.push([Math.min(...s), Math.max(...s)]);
            }
          }
          part = half(part, down, deep - d);
        }
        deep += t[k];
        const bed = half(part, N, d - deep), o = made[k].pos.length / 3;
        if (bed.length < 3) continue;
        for (const p of bed) made[k].pos.push(...p);
        for (let j = 2; j < bed.length; j++) made[k].tri.push(o, o + j - 1, o + j);
      }
    }
  }
  for (const { u, o, list } of runs.values()) {
    const put = (a, b) => { if (b - a > 1e-4) thin.push(o[0] + u[0] * a, o[1] + u[1] * a, o[2] + u[2] * a, o[0] + u[0] * b, o[1] + u[1] * b, o[2] + u[2] * b); };
    let [a, b] = list.sort((x, y) => x[0] - y[0])[0];
    for (const [c, d] of list) if (c > b + 1e-4) { put(a, b); a = c; b = d; } else b = Math.max(b, d);
    put(a, b);
  }
  return made.filter(c => c.tri.length);
}
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Join directed pieces into loops, or null if they leave gaps. */
function chain(segs, R, U) {
  const key = p => Math.round(p[0] * Q) + ',' + Math.round(p[1] * Q) + ',' + Math.round(p[2] * Q), out = new Map(), pt = new Map();
  for (const [p, q] of segs) {
    const a = key(p), b = key(q);
    if (a === b) continue;
    pt.set(a, p); pt.set(b, q);
    // Two solids of one material side by side: the line between them cancels.
    const back = out.get(b), i = back ? back.indexOf(a) : -1;
    if (i >= 0) { back.splice(i, 1); continue; }
    const l = out.get(a); l ? l.push(b) : out.set(a, [b]);
  }
  const flat = p => [p[0] * R[0] + p[1] * R[1] + p[2] * R[2], p[0] * U[0] + p[1] * U[1] + p[2] * U[2]], loops = [];
  for (const [start, list] of out) while (list.length) {
    const path = [];
    let at = start, from = null;
    do {
      const next = out.get(at);
      if (!next?.length || path.length > segs.length) return null;
      let pick = 0;
      if (next.length > 1 && from) {
        // Several ways on: take the sharpest turn, which keeps loops simple.
        const o = flat(pt.get(at)), f = flat(pt.get(from)), base = Math.atan2(f[1] - o[1], f[0] - o[0]);
        let best = -1;
        next.forEach((k, i) => { const t = flat(pt.get(k)); let w = Math.atan2(t[1] - o[1], t[0] - o[0]) - base; while (w <= 1e-9) w += 2 * Math.PI; if (w > best) { best = w; pick = i; } });
      }
      const to = next.splice(pick, 1)[0];
      path.push(at); from = at; at = to;
    } while (at !== start);
    let pts = path.map(k => pt.get(k)), f = pts.map(flat);
    if (pts.length < 3) continue;
    const a = area(f);
    if (Math.abs(a) > 1e-8) loops.push({ pts, flat: f, a });
  }
  // The pieces run clockwise or not depending on which way the page faces.
  if (loops.length && loops.reduce((m, l) => Math.abs(l.a) > Math.abs(m.a) ? l : m).a < 0) for (const l of loops) { l.pts.reverse(); l.flat.reverse(); l.a = -l.a; }
  return loops;
}

/**
 * The walls a plan cuts, to leave out the lines between those that touch. Each covers its footprint: the one it was
 * built to, with its corners mitred, or if it came from a file what is cut of it there, whichever way they made it.
 */
export class Seams {
  constructor() { this.walls = new Map(); this.stale = []; }
  clear() { this.walls.clear(); this.stale = []; }
  drop(id) { const w = this.walls.get(id); if (w) { this.stale.push(w.box); this.walls.delete(id); } }
  add(id, cut, ring) {
    const tris = [];
    if (!ring) for (const c of (cut.caps || []).slice(0, cut.whole)) for (let i = 0; i < c.tri.length; i += 3) tris.push(ccw([0, 1, 2].map(k => { const o = c.tri[i + k] * 3; return [c.pos[o], c.pos[o + 1]]; })));
    if (!ring && !tris.length) return;
    const [x0, y0, x1, y1] = bounds(ring || tris.flat()), w = { cut, all: cut.joint?.length ? cut.thick.concat(cut.joint) : cut.thick, over: ring ? { ring } : { tris, lines: cut.thick }, box: [x0 - 0.01, y0 - 0.01, x1 + 0.01, y1 + 0.01] };
    this.walls.set(id, w); this.stale.push(w.box);
  }
  /** Settle the lines of every wall that has changed, or whose neighbour has. */
  sew() {
    const meet = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1], g = new Grid(2.5), go = new Set();
    if (!this.stale.length) return;
    for (const [id, w] of this.walls) g.add(w.box, id);
    for (const b of this.stale) for (const id of g.near(b)) if (!go.has(id) && meet(b, this.walls.get(id).box)) go.add(id);
    for (const id of go) { const w = this.walls.get(id); w.cut.thick = unseamed(w.all, [...g.near(w.box)].filter(o => o !== id && meet(this.walls.get(o).box, w.box)).map(o => this.walls.get(o).over)); }
    this.stale = [];
  }
}

/** Drop the parts of a level cut that a joined wall covers. */
export function unseamed(run, near) {
  if (!near.length) return run;
  const out = [];
  for (let i = 0; i < run.length; i += 6) for (const [p, q] of visible([run[i], run[i + 1]], [run[i + 3], run[i + 4]], near)) out.push(p[0], p[1], run[i + 2], q[0], q[1], run[i + 5]);
  return out;
}
