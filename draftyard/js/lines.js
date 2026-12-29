// The straight edges of what a view shows, for tools that measure to them,
// line things up with them or mirror in them.
import { layDim } from './dims.js';
import * as E from './edit.js';
import { dist, dot, left, mad, nearest, sub, unit } from './geom.js';
import { HOSTED } from './model.js';

/** [{ref: {el, k}, a, b, bias}], where bias (in pixels) makes the less likely ones harder to hit. */
export function linesIn(app, pane, { centres = false, both = false, things = false } = {}) {
  const { doc, model } = app, out = [];
  if (!pane.isPlan) {
    const w = pane.rect.w / pane.cam.ppm, h = pane.rect.h / pane.cam.ppm, { x, y } = pane.cam;
    for (const l of doc.of('level')) out.push({ ref: { el: l.id, k: 'line' }, a: [x - w, l.z], b: [x + w, l.z] });
    for (const g of doc.of('grid')) { const ref = { el: g.id, k: 'line' }, r = layDim({ refs: [ref, ref], at: [0, 0], dir: 0 }, app, pane); if (r) out.push({ ref, a: [r.ticks[0].on[0], y - h], b: [r.ticks[0].on[0], y + h] }); }
    return out;
  }
  const lv = pane.level;
  if (!pane.hides('wall')) for (const w of model.wallsAt(lv)) {
    const f = model.feet.get(w.id);
    if (!f) continue;
    out.push({ ref: { el: w.id, k: 'line' }, a: w.a, b: w.b, bias: centres ? 0 : 5 });
    if (!centres || both) out.push({ ref: { el: w.id, k: 'L' }, a: f.La, b: f.Lb }, { ref: { el: w.id, k: 'R' }, a: f.Ra, b: f.Rb });
  }
  for (const c of HOSTED) if (!pane.hides(c)) for (const e of doc.of(c)) {
    const pl = model.place(e);
    if (!pl || pl.wall.level !== lv) continue;
    const u = [Math.cos(pl.turn), Math.sin(pl.turn)], n = left(u), k = (e.w || doc.typeOf(e).w) / 2;
    for (const [t, q] of [...(centres || both ? [['c', 0]] : []), ...(!centres || both ? [['j0', -k], ['j1', k]] : [])]) { const m = mad(pl.at, u, q); out.push({ ref: { el: e.id, k: t }, a: mad(m, n, -pl.T / 2), b: mad(m, n, pl.T / 2), bias: -2 }); }
  }
  if (!pane.hides('grid')) for (const g of doc.of('grid')) out.push({ ref: { el: g.id, k: 'line' }, a: g.a, b: g.b, bias: 1 });
  for (const c of ['floor', 'roof', 'ceiling']) if (!pane.hides(c)) for (const e of doc.of(c)) if (e.poly && e.level === lv) e.poly.forEach((p, i) => out.push({ ref: { el: e.id, k: 'e' + i }, a: p, b: e.poly[(i + 1) % e.poly.length], bias: 4 }));
  if (things) for (const c of ['component', 'column', 'stair']) for (const e of doc.of(c)) {
    if (e.level !== lv || !pane.shows(e)) continue;
    const b = E.footprint(app, e);
    if (!b) continue;
    const x = [Math.cos(b.r) * b.w / 2, Math.sin(b.r) * b.w / 2], y = [-Math.sin(b.r) * b.d / 2, Math.cos(b.r) * b.d / 2], r = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [b.c[0] + x[0] * i + y[0] * j, b.c[1] + x[1] * i + y[1] * j]);
    r.forEach((p, i) => out.push({ ref: { el: e.id, k: 'box' }, a: p, b: r[(i + 1) % 4], bias: 1 }));
  }
  return out;
}

/** The line nearest a point, among those `ok` allows. */
export function lineNear(lines, p, ppm, reach, ok = () => true) {
  let best = null, far = reach;
  for (const l of lines) { if (!ok(l)) continue; const d = nearest(p, l.a, l.b).d * ppm + (l.bias || 0); if (d < far) { far = d; best = l; } }
  return best;
}
export const parallel = (a, b) => Math.abs(dot(left(unit(sub(a.b, a.a))), unit(sub(b.b, b.a)))) < 0.02;
export { dist };
