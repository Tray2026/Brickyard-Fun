// Everything on a drawing that isn't solid: grids, levels, dimensions, labels,
// marks. Drawn on a canvas over the model, and noted down so it can be picked.
import { categoryOf } from './catalog.js';
import { gridX, layDim } from './dims.js';
import { dist, dot, left, mad, mid, mul, nearest, pole, sub, unit } from './geom.js';
import { FACING } from './pane.js';
import { theme } from './theme.js';
import * as U from './units.js';

const TAU = Math.PI * 2;

export class Pen {
  constructor(ctx, pane) { this.c = ctx; this.pane = pane; this.app = pane.app; this.hits = pane.hits = []; this.k = (pane.view.scale || 100) / 1000 * (pane.flat ? pane.cam.ppm : 40); }
  /** Millimetres on paper → pixels. */
  mm(v) { return v * this.k; }
  at(p) { return this.pane.flat ? (p.length > 2 ? this.pane.cam.toScreen(p) : [(p[0] - this.pane.cam.x) * this.pane.cam.ppm + this.pane.rect.w / 2, this.pane.rect.h / 2 - (p[1] - this.pane.cam.y) * this.pane.cam.ppm]) : this.pane.cam.toScreen(p.length > 2 ? p : [...p, this.app.doc.z(this.pane.level)]); }
  color(id, base = theme.ink) { const { sel, hover } = this.app; return sel.has(id) || hover === id ? theme.accent : base; }
  line(pts, { color = theme.ink, w = 1, dash, close, id, fill } = {}) {
    const { c } = this;
    c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); if (close) c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (w) { c.strokeStyle = color; c.lineWidth = w; c.setLineDash(dash || []); c.stroke(); if (dash) c.setLineDash([]); }
    if (id !== undefined) for (let i = close ? 0 : 1; i < pts.length; i++) this.hits.push({ id, a: pts[(i || pts.length) - 1], b: pts[i] });
  }
  circle(p, r, { color = theme.ink, w = 1, fill, id } = {}) { const { c } = this; c.beginPath(); c.arc(p[0], p[1], r, 0, TAU); if (fill) { c.fillStyle = fill; c.fill(); } if (w) { c.strokeStyle = color; c.lineWidth = w; c.stroke(); } if (id !== undefined) this.hits.push({ id, p, r }); }
  font(px, weight = 400) { this.c.font = `${weight} ${px.toFixed(1)}px ${theme.font}`; }
  wide(s, px, weight) { this.font(px, weight); return this.c.measureText(s).width; }
  /** Text centred on a point, optionally turned, on a plate of paper so lines don't run through it. */
  text(s, p, px, { color = theme.ink, weight = 400, turn = 0, plate = false, align = 'center', id, base = 'middle' } = {}) {
    if (px < 4.5) return;
    const { c } = this;
    this.font(px, weight); c.textAlign = align; c.textBaseline = base;
    c.save(); c.translate(p[0], p[1]); if (turn) c.rotate(turn);
    const w = c.measureText(s).width, x = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
    if (plate) { c.fillStyle = theme.paper; c.globalAlpha = 0.82; c.fillRect(x - 2, -px * 0.62, w + 4, px * 1.24); c.globalAlpha = 1; }
    c.fillStyle = color; c.fillText(s, 0, 0.04 * px); c.restore();
    if (id !== undefined) this.hits.push({ id, p: turn ? p : [p[0] + x + w / 2, p[1]], r: turn ? Math.max(px, w / 2) : 0, box: turn ? null : [p[0] + x - 3, p[1] - px * 0.7, p[0] + x + w + 3, p[1] + px * 0.7] });
    return w;
  }
}
export const clampPx = (v, lo, hi) => v < 4.5 ? v : Math.max(lo, Math.min(hi, v));

/** The nearest annotation within `r` of a pixel. */
export function hitAt(pane, x, y, r) {
  let best = null, d = r;
  for (const h of pane.hits || []) {
    const k = h.box ? (x >= h.box[0] && x <= h.box[2] && y >= h.box[1] && y <= h.box[3] ? 0 : Infinity) : h.a ? nearest([x, y], h.a, h.b).d : Math.max(0, dist([x, y], h.p) - h.r);
    if (k < d || (k === 0 && d === 0)) { d = k; best = h; }
  }
  return best && { ...best, d };
}

const labels = new WeakMap(); // region → where its name goes
export const labelPoint = region => { let p = labels.get(region); if (!p) labels.set(region, p = pole(region.poly, region.holes)); return p; };

export function drawNotes(ctx, pane) {
  const pen = new Pen(ctx, pane), { app } = pane;
  if (!pane.flat) return pen;
  if (pane.isPlan) plan(pen, pane, app); else upright(pen, pane, app);
  const { doc } = app, v = pane.view;
  for (const e of doc.of('line')) if (e.view === v.id && pane.shows(e)) pen.line([pen.at(e.a), pen.at(e.b)], { color: pen.color(e.id), w: e.heavy ? 2 : 1, dash: e.dash ? [6, 4] : null, id: e.id });
  for (const e of doc.of('dim')) if (e.view === v.id && pane.shows(e)) drawDim(pen, e, pane, app);
  for (const e of doc.of('text')) if (e.view === v.id && pane.shows(e)) {
    const px = pen.mm(e.size || 3), [x, y] = pen.at(e.at);
    if (px < 3) continue;
    e.text.split('\n').forEach((s, i) => pen.text(s || ' ', [x, y + i * px * 1.3], Math.max(px, 6), { align: 'left', color: pen.color(e.id), id: e.id }));
  }
  return pen;
}

function plan(pen, pane, app) {
  const { doc, model } = app, v = pane.view, { rect } = pane, lv = v.level;
  if (!pane.hides('separator')) for (const s of doc.of('separator')) if (s.level === lv) pen.line([pen.at(s.a), pen.at(s.b)], { color: pen.color(s.id, theme.guide), w: 1.2, dash: [5, 4], id: s.id });
  if (!pane.hides('grid')) for (const g of doc.of('grid')) if (pane.shows(g)) {
    const a = pen.at(g.a), b = pen.at(g.b), c = pen.color(g.id, theme.note), r = Math.max(9, Math.min(17, pen.mm(4.2))), d = unit(sub(b, a));
    pen.line([a, b], { color: c, w: 1, dash: [14, 4, 2, 4], id: g.id });
    for (const [p, k, on] of [[a, -1, (g.ends ?? 2) & 1], [b, 1, (g.ends ?? 2) & 2]]) if (on) bubble(pen, mad(p, d, r * k), r, g.name, c, g.id);
  }
  if (!pane.hides('stair')) for (const s of doc.of('stair')) if (!s.mesh && pane.shows(s)) stairMark(pen, pane, s, model, doc);
  const taken = []; // where names are already, biggest rooms first, so that none runs into another
  if (!pane.hides('room')) for (const { r, region } of doc.of('room').filter(r => r.level === lv && pane.shows(r)).map(r => ({ r, region: model.regions.get(r.id) })).sort((a, b) => (b.region?.area || 0) - (a.region?.area || 0))) {
    const p = pen.at(r.tag || (region ? labelPoint(region) : r.at));
    if (p[0] < -200 || p[1] < -200 || p[0] > rect.w + 200 || p[1] > rect.h + 200) continue;
    const px = clampPx(pen.mm(3), 9.5, 17), c = pen.color(r.id), area = region ? U.area(region.area, doc.units) : 'Not enclosed';
    const room = region ? Math.sqrt(region.area) * pane.cam.ppm : 80;
    if (px < 5 || room < 26) continue;
    const s = Math.min(px, room / 5.2), name = r.name || 'Room', more = (r.number ? r.number + '  ·  ' : '') + area, big = Math.max(6, s), small = Math.max(5.5, s * 0.82), w = pen.wide(name, big, 600) / 2;
    const free = (w, up, down) => { const b = [p[0] - w, p[1] - up, p[0] + w, p[1] + down]; if (c === theme.ink && taken.some(t => t[0] < b[2] && t[2] > b[0] && t[1] < b[3] && t[3] > b[1])) return false; taken.push(b); return true; };
    const both = room > 44 && free(Math.max(w, pen.wide(more, small, 400) / 2), s * 1.24, s * 1.24);
    if (!both && !free(w, s * 0.62, s * 0.62)) continue;
    pen.text(name, [p[0], p[1] - (both ? s * 0.62 : 0)], big, { weight: 600, color: c, plate: !v.fill, id: r.id });
    if (both) pen.text(more, [p[0], p[1] + s * 0.62], small, { color: region ? c === theme.ink ? theme.faint : c : theme.red, plate: !v.fill, id: r.id });
  }
  if (v.tags !== false && !pane.hides('tag')) for (const cat of ['door', 'window']) if (!pane.hides(cat)) {
    const px = clampPx(pen.mm(2), 8, 12);
    if (px < 6.5) continue;
    for (const e of doc.of(cat)) {
      if (!e.mark || v.hidden?.includes(e.id)) continue;
      const pl = model.place(e) || (e.at && { at: e.at, turn: e.rot || 0, T: 0.1, wall: e }); // one with no wall stands by itself
      if (!pl || pl.wall.level !== lv) continue;
      const n = left([Math.cos(pl.turn), Math.sin(pl.turn)]), out = cat === 'window' ? 1 : e.flipY ? 1 : -1, q = pen.at(mad(pl.at, n, out * (pl.T / 2))), dir = [n[0] * out, -n[1] * out];
      const c = pen.color(e.id, theme.faint), r = px * 1.25, at = mad(q, dir, r + 4);
      if (cat === 'window') { const s = r * 1.05; pen.line([[at[0] - s, at[1]], [at[0] - s / 2, at[1] - s * 0.8], [at[0] + s / 2, at[1] - s * 0.8], [at[0] + s, at[1]], [at[0] + s / 2, at[1] + s * 0.8], [at[0] - s / 2, at[1] + s * 0.8]], { close: true, color: c, w: 0.9, fill: theme.paper }); pen.hits.push({ id: e.id, p: at, r: s }); } else pen.circle(at, r, { color: c, w: 0.9, fill: theme.paper, id: e.id });
      pen.text(e.mark, at, px * 0.86, { color: c === theme.faint ? theme.ink : c });
    }
  }
  if (!pane.hides('mark')) {
    for (const s of doc.of('view')) if (s.kind === 'section') sectionMark(pen, s); else if (s.eye && s.level === lv && pane.shows(s)) cameraMark(pen, s, app.sel.has(s.id));
    elevationMarks(pen, pane, app);
  }
}

function bubble(pen, p, r, name, color, id) {
  pen.circle(p, r, { color, w: 1.2, fill: theme.paper, id });
  pen.text(name, p, Math.min(r * 1.05, r * 2.6 / Math.max(1.6, String(name).length * 0.62)), { weight: 600, color: color === theme.note ? theme.ink : color });
}

function stairMark(pen, pane, s, model, doc) {
  const lay = model.stairOf(s), z = model.z(s), cut = pane.cutAt, here = z < cut - 0.05 && z > cut - 1.6, above = Math.abs(z + lay.height - doc.z(pane.view.level)) < 0.3;
  if (!here && !above) return;
  const c = Math.cos(s.rot || 0), sn = Math.sin(s.rot || 0), W = (f, x, y) => { const a = Math.cos(f.turn), b = Math.sin(f.turn), u = f.o[0] + x * a - y * b, v = f.o[1] + x * b + y * a; return pen.at([s.at[0] + u * c - v * sn, s.at[1] + u * sn + v * c]); };
  const color = pen.color(s.id), pts = [];
  for (const f of lay.flights) {
    const L = (f.n - 1) * lay.g, end = here ? Math.min(L, Math.max(0, (cut - z - f.z) / lay.r * lay.g)) : L;
    if (here && f.z >= cut - z) break;
    pts.push(W(f, 0, 0), W(f, end - (here && end < L ? lay.g * 0.6 : 0), 0));
    if (here && end < L) { const y = lay.w / 2; pen.line([W(f, end - 0.12, -y - 0.05), W(f, end + 0.02, -0.06), W(f, end - 0.16, 0.0), W(f, end - 0.02, 0.06), W(f, end + 0.12, y + 0.05)], { color, w: 1 }); break; }
  }
  if (pts.length < 2) return;
  if (!here) pts.reverse();
  pen.line(pts, { color, w: 1 });
  const a = pts[pts.length - 2], b = pts[pts.length - 1], d = unit(sub(b, a)), n = left(d), q = Math.max(5, Math.min(9, pen.mm(2)));
  pen.line([mad(mad(b, d, -q * 1.4), n, q * 0.55), b, mad(mad(b, d, -q * 1.4), n, -q * 0.55)], { color, w: 1, fill: color, close: true });
  pen.circle(pts[0], 2, { fill: color, w: 0 });
  const px = clampPx(pen.mm(2.2), 8.5, 13), e = unit(sub(pts[1], pts[0]));
  pen.text(here ? 'UP' : 'DN', mad(pts[0], e, -px * 1.1), px, { weight: 600, color, id: s.id });
}

function sectionMark(pen, s) {
  const a = pen.at(s.a), b = pen.at(s.b), d = unit(sub(b, a)), k = s.side === -1 ? 1 : -1, n = mul(left(d), k), c = pen.color(s.id, theme.note), r = Math.max(9, Math.min(15, pen.mm(4)));
  pen.line([a, b], { color: c, w: 1.4, dash: [16, 4, 3, 4], id: s.id });
  for (const [p, q] of [[a, -1], [b, 1]]) {
    const o = mad(p, d, r * q);
    pen.line([mad(o, d, -r * 1.42), mad(o, n, r * 1.75), mad(o, d, r * 1.42)], { w: 0, fill: c, close: true });
    pen.circle(o, r, { color: c, w: 1.3, fill: theme.paper, id: s.id });
    pen.text(s.mark || '?', o, r * 1.05, { weight: 700, color: c === theme.note ? theme.ink : c });
  }
}
/** A camera, and while it is selected how much it takes in. */
function cameraMark(pen, s, on) {
  const p = pen.at(s.eye.slice(0, 2)), q = pen.at(s.look.slice(0, 2)), d = dist(p, q) > 1 ? unit(sub(q, p)) : [0, -1];
  if (on) drawSight(pen, s.eye, s.look, s.angle);
  drawCamera(pen, p, d, pen.color(s.id, theme.note), s.id);
}
export function drawCamera(pen, p, d, color, id) {
  const r = Math.max(8, Math.min(12, pen.mm(3))), n = left(d);
  pen.line([mad(p, d, r * 0.5), mad(mad(p, d, r * 1.75), n, r * 0.85), mad(mad(p, d, r * 1.75), n, -r * 0.85)], { w: 0, fill: color, close: true, id });
  pen.circle(p, r, { color, w: 1.3, fill: theme.paper, id });
  pen.circle(p, r * 0.38, { w: 0, fill: color });
}
/** What a camera at one point looking at another takes in from side to side. */
export function drawSight(pen, eye, look, angle = 65) {
  const v = [look[0] - eye[0], look[1] - eye[1]], t = Math.tan(angle * Math.PI / 360), side = k => pen.at([look[0] - v[1] * t * k, look[1] + v[0] * t * k]), p = pen.at([eye[0], eye[1]]);
  pen.line([p, side(1), side(-1)], { close: true, color: theme.accent, w: 1.2 });
  pen.line([p, pen.at([look[0], look[1]])], { color: theme.accent, w: 1, dash: [6, 4] });
}
function elevationMarks(pen, pane, app) {
  const b = app.main;
  if (!b) return;
  for (const v of app.doc.of('view')) {
    if (v.kind !== 'elevation' || !FACING[v.dir]) continue;
    const F = FACING[v.dir], m = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2], half = [(b[3] - b[0]) / 2 + 4, (b[4] - b[1]) / 2 + 4], w = v.mark || [m[0] - F[0] * half[0], m[1] - F[1] * half[1]];
    const p = pen.at(w), r = Math.max(7, Math.min(12, pen.mm(3))), c = pen.color(v.id, theme.note), d = [F[0], -F[1]], n = left(d);
    pen.line([mad(p, n, r * 1.35), mad(p, d, r * 1.7), mad(p, n, -r * 1.35)], { w: 0, fill: c, close: true });
    pen.circle(p, r, { color: c, w: 1.3, fill: theme.paper, id: v.id });
    pen.text(v.name[0], p, r * 1.05, { weight: 700, color: c === theme.note ? theme.ink : c });
  }
}

function upright(pen, pane, app) {
  const { doc } = app, { rect } = pane, ext = pane.extents(), units = doc.units;
  if (!pane.hides('level')) for (const l of doc.levels()) if (pane.shows(l)) {
    const x0 = ext[0], x1 = ext[2], a = pen.at([x0, l.z]), b = pen.at([x1, l.z]), c = pen.color(l.id, theme.note), px = clampPx(pen.mm(2.6), 10, 14);
    pen.line([a, b], { color: c, w: 1, dash: [14, 4, 2, 4], id: l.id });
    const r = 6, q = [Math.min(b[0], rect.w - 96), b[1]];
    pen.line([[q[0] - r, q[1] - r * 1.5], [q[0] + r, q[1] - r * 1.5], [q[0], q[1]]], { close: true, w: 1.2, color: c, fill: theme.paper });
    const ink = c === theme.note ? theme.ink : c;
    pen.text(l.name, [q[0] + 12, q[1] - px * 0.75], px, { align: 'left', weight: 600, color: ink, plate: true, id: l.id });
    pen.text((Math.abs(l.z) < 5e-4 ? '±' : l.z > 0 ? '+' : '') + U.length(l.z, units), [q[0] + 12, q[1] + px * 0.62], px * 0.9, { align: 'left', color: ink === theme.ink ? theme.faint : ink, plate: true, id: l.id });
  }
  if (!pane.hides('grid')) for (const g of doc.of('grid')) if (pane.shows(g)) {
    const x = gridX(g, pane);
    if (x === null || (pane.span && (x < pane.span[0] - 0.01 || x > pane.span[1] + 0.01))) continue;
    const levels = doc.levels(), hi = Math.max(ext[3], levels.length ? levels[levels.length - 1].z : 0) + 1.2, lo = Math.min(ext[1], levels[0]?.z ?? 0) - 0.6, a = pen.at([x, lo]), b = pen.at([x, hi]), c = pen.color(g.id, theme.note), r = Math.max(9, Math.min(15, pen.mm(4)));
    pen.line([a, b], { color: c, w: 1, dash: [14, 4, 2, 4], id: g.id });
    bubble(pen, [b[0], b[1] - r], r, g.name, c, g.id);
  }
}

export function drawDim(pen, e, pane, app) {
  const lay = layDim(e, app, pane);
  if (!lay || lay.ticks.length < 2) return;
  const c = pen.color(e.id, theme.ink), on = lay.ticks.map(t => pen.at(t.on)), d = unit(sub(on[on.length - 1], on[0])), n = left(d), px = clampPx(pen.mm(2.4), 9.5, 14), gap = Math.min(8, pen.mm(1.2)), over = Math.min(9, pen.mm(1.6)), tick = Math.min(6, Math.max(2.5, pen.mm(1.1)));
  if (dist(on[0], on[on.length - 1]) < 3) return;
  pen.line([mad(on[0], d, -over * 0.6), mad(on[on.length - 1], d, over * 0.6)], { color: c, w: 1, id: e.id });
  lay.ticks.forEach((t, i) => {
    const f = pen.at(t.from), v = sub(on[i], f), L = Math.hypot(...v);
    if (L > gap + 2) { const u = mul(v, 1 / L); pen.line([mad(f, u, gap), mad(on[i], u, over)], { color: c === theme.ink ? theme.faint : c, w: 0.8 }); }
    const s = unit([d[0] + n[0], d[1] + n[1]]); pen.line([mad(on[i], s, -tick), mad(on[i], s, tick)], { color: c, w: 1.7 });
  });
  let turn = Math.atan2(d[1], d[0]); if (turn > Math.PI / 2 + 0.01) turn -= Math.PI; if (turn <= -Math.PI / 2 + 0.01) turn += Math.PI;
  const up = [Math.sin(turn), -Math.cos(turn)];
  for (let i = 1; i < on.length; i++) {
    const m = mid(on[i - 1], on[i]), s = U.length(lay.ticks[i].t - lay.ticks[i - 1].t, app.doc.units);
    pen.font(px); const w = pen.c.measureText(s).width, room = dist(on[i - 1], on[i]);
    if (room > w + 2) pen.text(s, mad(m, up, px * 0.72), px, { turn, color: c, id: e.id });
    else if (px >= 6) pen.text(s, mad(m, up, px * (1.5 + (i % 2) * 0.9)), px * 0.92, { turn, color: c, id: e.id });
  }
}
export { categoryOf, dot };
