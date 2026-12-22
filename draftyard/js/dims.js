// Dimensions hold on to what they measure: a wall face, a grid, a level. Each
// ref is {el, k} with k naming the feature, or {p} for a fixed point.
import { add, angle, bounds, cross, dist, dot, left, lineX, mad, mid, mul, nearest, sub, unit } from './geom.js';

/** A ref as {p, q}: the ends of the line measured to, or p alone for a point. */
export function resolve(ref, app, pane) {
  if (ref.p) return { p: ref.p };
  const { doc, model } = app, e = doc.get(ref.el);
  if (!e) return null;
  if (e.cat === 'level') return { p: [-1e4, e.z], q: [1e4, e.z] };
  if (e.cat === 'grid') {
    if (pane && !pane.isPlan) { const x = gridX(e, pane); return x === null ? null : { p: [x, -1e4], q: [x, 1e4] }; }
    return { p: e.a, q: e.b };
  }
  if (e.cat === 'wall') {
    const f = model.feet.get(e.id);
    switch (ref.k) {
      case 'L': return f && { p: f.La, q: f.Lb }; case 'R': return f && { p: f.Ra, q: f.Rb };
      case 'a': return { p: e.a }; case 'b': return { p: e.b };
      default: return { p: e.a, q: e.b };
    }
  }
  if (e.host) {
    const pl = model.place(e), t = doc.typeOf(e), d = [Math.cos(pl.turn), Math.sin(pl.turn)], n = left(d), w = (e.w || t.w) / 2, c = ref.k === 'j0' ? mad(pl.at, d, -w) : ref.k === 'j1' ? mad(pl.at, d, w) : pl.at;
    return { p: mad(c, n, -pl.T / 2), q: mad(c, n, pl.T / 2) };
  }
  if ((e.a && e.b)) return ref.k === 'a' ? { p: e.a } : ref.k === 'b' ? { p: e.b } : { p: e.a, q: e.b };
  if (e.poly) { const n = e.poly.length, i = +ref.k.slice(1); return ref.k[0] === 'e' ? { p: e.poly[i % n], q: e.poly[(i + 1) % n] } : { p: e.poly[i % n] }; }
  if (e.at) return { p: e.at };
  const g = model.geo.get(e.id);
  if (g) { const b = g.box; return { p: [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2] }; }
  return null;
}
/** Where a grid crosses a section or elevation's page, if it runs away from us. */
export function gridX(g, pane) {
  const { R, F, O } = pane.cam, d = unit(sub(g.b, g.a));
  if (Math.abs(d[0] * R[0] + d[1] * R[1]) > 0.05) return null;
  void F;
  return (g.a[0] - O[0]) * R[0] + (g.a[1] - O[1]) * R[1];
}

/** Turn a dim into points: the ticks on its line and where each witness line starts. */
export function layDim(dim, app, pane) {
  const d = [Math.cos(dim.dir), Math.sin(dim.dir)], n = left(d), out = [];
  for (const ref of dim.refs) {
    const r = resolve(ref, app, pane);
    if (!r) return null;
    let t, from;
    if (r.q) {
      const e = sub(r.q, r.p), x = lineX(dim.at, d, r.p, e);
      if (x && Math.abs(cross(d, unit(e))) > 0.05) { t = x.t; from = nearest(x.p, r.p, r.q).p; } else { const m = nearest(dim.at, r.p, r.q).p; t = dot(sub(m, dim.at), d); from = m; }
    } else { t = dot(sub(r.p, dim.at), d); from = r.p; }
    out.push({ t, from, on: mad(dim.at, d, t), ref });
  }
  out.sort((a, b) => a.t - b.t);
  return { d, n, ticks: out };
}
export { add, angle, bounds, dist, mid, mul };
