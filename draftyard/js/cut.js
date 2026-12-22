// What a plane shows of an element it slices: a filled face for each material,
// thick lines round the outside, thin ones between the layers.
import { area, inside, triangulate } from './geom.js';
import { visible } from './joins.js';
import { finishOf } from './mesh.js';

const Q = 2e4; // points this close (0.05 mm) are one

/**
 * Slice by the plane n·p = c. R and U are the page's axes on that plane.
 * Returns {thick, thin, caps}: runs of x,y,z pairs, and [{c, h, pos, tri}].
 * caps is null when the pieces don't close, as happens with open meshes.
 */
export function slice(geo, n, c, R, U, skip = 0) {
  const thick = [], thin = [], [nx, ny, nz] = n, groups = new Map();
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
        const k = clear ? 1 : tk ? tk[i / 3] : 0;
        if (k !== 2) (k === 1 ? thin : thick).push(p[0], p[1], p[2], q[0], q[1], q[2]);
        const col = oneCol ? g.col : g.col[idx[i]], key = col * 32 + finishOf(fl);
        let l = groups.get(key);
        if (!l) groups.set(key, l = { c: col, h: finishOf(fl), segs: [] });
        l.segs.push([p, q]);
      }
    }
  }
  let caps = [];
  for (const g of groups.values()) {
    const loops = chain(g.segs, R, U);
    if (!loops) { caps = null; break; }
    const outer = loops.filter(l => l.a > 0).sort((x, y) => x.a - y.a), holes = loops.filter(l => l.a < 0);
    for (const o of outer) o.holes = [];
    for (const h of holes) { const home = outer.find(o => o.a > -h.a && inside(h.flat[0], o.flat)); if (home) home.holes.push(h); }
    for (const o of outer) {
      const { tri } = triangulate(o.flat, o.holes.map(h => h.flat)), pts = [...o.pts, ...o.holes.flatMap(h => h.pts)];
      caps.push({ c: g.c, h: g.h, pos: pts.flat(), tri });
    }
  }
  return { thick, thin, caps };
}

/** Join directed pieces into loops, or null if they leave gaps. */
function chain(segs, R, U) {
  const key = p => Math.round(p[0] * Q) + ',' + Math.round(p[1] * Q) + ',' + Math.round(p[2] * Q), out = new Map(), pt = new Map();
  let live = 0;
  for (const [p, q] of segs) {
    const a = key(p), b = key(q);
    if (a === b) continue;
    pt.set(a, p); pt.set(b, q);
    // Two solids of one material side by side: the line between them cancels.
    const back = out.get(b), i = back ? back.indexOf(a) : -1;
    if (i >= 0) { back.splice(i, 1); live--; continue; }
    const l = out.get(a); l ? l.push(b) : out.set(a, [b]); live++;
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
      path.push(at); live--; from = at; at = to;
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

/** Drop the parts of a level cut that a joined wall covers. */
export function unseamed(run, near) {
  if (!near.length) return run;
  const out = [];
  for (let i = 0; i < run.length; i += 6) for (const [p, q] of visible([run[i], run[i + 1]], [run[i + 3], run[i + 4]], near)) out.push(p[0], p[1], run[i + 2], q[0], q[1], run[i + 5]);
  return out;
}
