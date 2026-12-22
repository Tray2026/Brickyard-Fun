// The lines where a plane slices an element: thick round the outside of what
// is cut, thin between the layers inside it.
import { visible } from './joins.js';

/** Plane n·p = c. Adds [x, y, z, x, y, z] runs to out.thick and out.thin. */
export function slice(geo, n, c, out) {
  const p = [0, 0, 0, 0, 0, 0], [nx, ny, nz] = n;
  for (const g of geo.parts) {
    const { pos } = g;
    for (const idx of [g.idx, g.glass]) {
      const tk = idx === g.idx ? g.tk : null, thin = idx === g.glass;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, d = idx[i + 2] * 3;
        const da = nx * pos[a] + ny * pos[a + 1] + nz * pos[a + 2] - c, db = nx * pos[b] + ny * pos[b + 1] + nz * pos[b + 2] - c, dd = nx * pos[d] + ny * pos[d + 1] + nz * pos[d + 2] - c;
        const sa = da >= 0, sb = db >= 0, sd = dd >= 0;
        if (sa === sb && sb === sd) continue;
        const k = tk ? tk[i / 3] : 0;
        if (k === 2 || (g.fl && typeof g.fl !== 'number' && g.fl[idx[i]] & out.skip)) continue;
        let o = 0;
        const mark = (u, v, du, dv) => { const t = du / (du - dv); p[o] = pos[u] + (pos[v] - pos[u]) * t; p[o + 1] = pos[u + 1] + (pos[v + 1] - pos[u + 1]) * t; p[o + 2] = pos[u + 2] + (pos[v + 2] - pos[u + 2]) * t; o += 3; };
        if (sa !== sb) mark(a, b, da, db);
        if (sb !== sd) mark(b, d, db, dd);
        if (sd !== sa) mark(d, a, dd, da);
        if (o === 6 && Math.abs(p[0] - p[3]) + Math.abs(p[1] - p[4]) + Math.abs(p[2] - p[5]) > 1e-5) (k === 1 || thin ? out.thin : out.thick).push(p[0], p[1], p[2], p[3], p[4], p[5]);
      }
    }
  }
  return out;
}

/** Drop the parts of a level cut that a joined wall covers. */
export function unseamed(run, near) {
  if (!near.length) return run;
  const out = [];
  for (let i = 0; i < run.length; i += 6) for (const [p, q] of visible([run[i], run[i + 1]], [run[i + 3], run[i + 4]], near)) out.push(p[0], p[1], run[i + 2], q[0], q[1], run[i + 5]);
  return out;
}
