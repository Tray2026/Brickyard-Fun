// What appears around a selected element: grips to pull, arrows to flip, and
// temporary dimensions whose numbers can be tapped and changed.
import { categoryOf } from './catalog.js';
import { area, dist, dot, left, lineX, mad, mid, nearest, sub, unit } from './geom.js';
import { HOSTED } from './model.js';
import { theme } from './theme.js';
import * as E from './edit.js';
import * as U from './units.js';

const cross = (a, b) => a[0] * b[1] - a[1] * b[0];

// ---- Temporary dimensions ----

/** [{p, q, off, v, set}]: from p to q, drawn `off` pixels to the left; set(v) makes it so. */
export function dimsFor(app, pane, e) {
  const { doc, model } = app, out = [];
  if (!pane.flat) return out;
  if (!pane.isPlan) {
    if (e.cat === 'level') {
      const l = doc.levels(), i = l.findIndex(o => o.id === e.id), x = pane.cam.x + (pane.rect.w * 0.5 - 150) / pane.cam.ppm;
      if (l[i + 1]) out.push({ p: [x, e.z], q: [x, l[i + 1].z], off: 0, v: l[i + 1].z - e.z, set: v => doc.set(e.id, { z: l[i + 1].z - v }) });
      if (l[i - 1]) out.push({ p: [x, l[i - 1].z], q: [x, e.z], off: 0, v: e.z - l[i - 1].z, set: v => doc.set(e.id, { z: l[i - 1].z + v }) });
    } else if (e.cat === 'window' || e.cat === 'opening') {
      const pl = model.place(e), t = doc.typeOf(e);
      if (pl && (e.sill || 0) > 0.01) { const s = pane.cam.page([...pl.at, pl.z]), z = doc.z(pl.wall.level), k = (e.w || t.w) / 2 + 0.15; out.push({ p: [s[0] + k, z], q: [s[0] + k, pl.z], off: 0, v: e.sill, set: v => doc.set(e.id, { sill: Math.max(0, v) }) }); }
    }
    return out;
  }
  if (e.cat === 'wall' && e.a) {
    const w = model.lines.get(e.id);
    if (!w) return out;
    const d = unit(sub(e.b, e.a)), n = left(d), L = dist(e.a, e.b), T = Math.max(w.l, w.r) * pane.cam.ppm;
    out.push({ p: e.a, q: e.b, off: (T + 26) * (e.flip ? 1 : -1), v: L, set: v => stretch(app, e, v) }); // on the inside: the flip arrow has the outside
    const best = [null, null];
    for (const o of model.wallsAt(e.level)) {
      if (o.id === e.id) continue;
      const od = unit(sub(o.b, o.a));
      if (Math.abs(cross(d, od)) > 0.01) continue;
      const s = [dot(sub(o.a, e.a), d), dot(sub(o.b, e.a), d)].sort((x, y) => x - y), a = Math.max(0, s[0]), b = Math.min(L, s[1]);
      if (b - a < 0.2) continue;
      const h = dot(sub(o.a, e.a), n), facing = dot(left(od), n) > 0 ? (h > 0 ? o.r : o.l) : (h > 0 ? o.l : o.r), gap = h > 0 ? h - facing - w.l : -h - facing - w.r, k = h > 0 ? 0 : 1;
      if (gap > 0.01 && (!best[k] || gap < best[k].gap)) best[k] = { gap, at: a + (b - a) * (k ? 0.36 : 0.64) };
    }
    best.forEach((g, k) => { if (!g) return; const s = k ? -1 : 1, p = mad(mad(e.a, d, g.at), n, s * (k ? w.r : w.l)); out.push({ p, q: mad(p, n, s * g.gap), off: 0, v: g.gap, set: v => E.move(app, [e.id], [n[0] * s * (g.gap - v), n[1] * s * (g.gap - v)]) }); });
  } else if (HOSTED.has(e.cat)) {
    const w = doc.get(e.host), t = doc.typeOf(e), f = w && model.feet.get(w.id);
    if (!f) return out;
    const d = unit(sub(w.b, w.a)), n = left(d), k = (e.w || t.w) / 2, S = p => dot(sub(p, w.a), d), line = model.lines.get(w.id), stops = [];
    stops.push(Math.max(S(f.La), S(f.Ra)), Math.min(S(f.Lb), S(f.Rb)));
    for (const s of E.teesOn(app, w)) stops.push(...s);
    for (const h of model.hosted.get(w.id) || []) if (h.id !== e.id) { const m = (h.w || doc.typeOf(h).w) / 2; stops.push(h.d - m, h.d + m); }
    const lo = Math.max(...stops.filter(s => s <= e.d - k + 1e-4), -Infinity), hi = Math.min(...stops.filter(s => s >= e.d + k - 1e-4), Infinity), side = line.r;
    const P = s => mad(mad(w.a, d, s), n, -side);
    if (lo > -Infinity) out.push({ p: P(lo), q: P(e.d - k), off: -24, v: e.d - k - lo, set: v => doc.set(e.id, { d: lo + v + k }) });
    if (hi < Infinity) out.push({ p: P(e.d + k), q: P(hi), off: -24, v: hi - e.d - k, set: v => doc.set(e.id, { d: hi - v - k }) });
  } else if (e.cat === 'component' || e.cat === 'column' || e.cat === 'stair') {
    const b = E.footprint(app, e);
    if (!b) return out;
    const ex = [Math.cos(b.r), Math.sin(b.r)], ey = left(ex), faces = app.snap.index(pane.level).segs.filter(s => s.kind === 'face');
    for (const [ax, half] of [[ex, b.w / 2], [ey, b.d / 2]]) {
      let best = null;
      for (const s of [1, -1]) {
        const p = mad(b.c, ax, half * s), v = [ax[0] * s, ax[1] * s];
        for (const f of faces) { const x = lineX(p, v, f.a, sub(f.b, f.a)); if (x && x.t > 0.004 && x.t < 9 && x.s > 0 && x.s < 1 && (!best || x.t < best.v)) best = { p, q: x.p, v: x.t, dir: v }; }
      }
      if (best) out.push({ p: best.p, q: best.q, off: 0, v: best.v, set: v => E.move(app, [e.id], [best.dir[0] * (best.v - v), best.dir[1] * (best.v - v)]) });
    }
  } else if (e.cat === 'grid') {
    const d = unit(sub(e.b, e.a)), n = left(d), best = [null, null], c = mid(e.a, e.b);
    for (const g of doc.of('grid')) { if (g.id === e.id || Math.abs(cross(d, unit(sub(g.b, g.a)))) > 0.01) continue; const h = dot(sub(g.a, e.a), n), k = h > 0 ? 0 : 1; if (Math.abs(h) > 0.01 && (!best[k] || Math.abs(h) < Math.abs(best[k]))) best[k] = h; }
    for (const h of best) if (h) out.push({ p: c, q: mad(c, n, h), off: 0, v: Math.abs(h), set: v => { const m = h - Math.sign(h) * v; E.move(app, [e.id], [n[0] * m, n[1] * m]); } });
  } else if ((e.cat === 'beam' || e.cat === 'separator' || e.cat === 'line') && e.a) out.push({ p: e.a, q: e.b, off: 26, v: dist(e.a, e.b), set: v => doc.set(e.id, E.shaped({ b: mad(e.a, unit(sub(e.b, e.a)), v) })) });
  return out;
}

/** Give a wall a length by moving whichever end is loose, or else its far end. */
export function stretch(app, e, L) {
  if (!(L > 0.02)) return;
  const d = unit(sub(e.b, e.a)), loose = k => app.model.feet.get(e.id)?.[k] === 'free';
  if (!loose('b') && loose('a')) E.dragEnd(app, e.id, 'a', mad(e.b, d, -L)); else E.dragEnd(app, e.id, 'b', mad(e.a, d, L));
}

/** Draw them; returns where each number sits so it can be tapped. Numbers slide along their line to keep off the grips and each other. */
export function drawDims(pen, dims, units, grips = []) {
  const hits = [], { c } = pen, busy = grips.map(g => gripAtPx(pen, g));
  const clear = (at, w) => busy.every(b => Math.abs(b[0] - at[0]) > w / 2 + 15 || Math.abs(b[1] - at[1]) > 27) && hits.every(h => Math.abs(h.at[0] - at[0]) > (h.w + w) / 2 || Math.abs(h.at[1] - at[1]) > 24);
  for (const m of dims) {
    const a = pen.at(m.p), b = pen.at(m.q), L = dist(a, b);
    if (L < 3 || !isFinite(L)) continue;
    const d = unit(sub(b, a)), n = [d[1], -d[0]], p = mad(a, n, m.off), q = mad(b, n, m.off), o = { color: theme.accent, w: 1 };
    if (m.off) { const s = Math.sign(m.off); pen.line([mad(a, n, s * 4), mad(p, n, s * 5)], o); pen.line([mad(b, n, s * 4), mad(q, n, s * 5)], o); }
    pen.line([p, q], o);
    for (const x of [p, q]) { const t = unit([d[0] + n[0], d[1] + n[1]]); pen.line([mad(x, t, -4), mad(x, t, 4)], { color: theme.accent, w: 1.6 }); }
    const s = U.length(m.v, units); pen.font(13, 600);
    const w = c.measureText(s).width, tight = L < (Math.abs(d[0]) > 0.7 ? w + 14 : 26), base = mad(mid(p, q), n, tight ? (Math.abs(d[0]) > 0.7 ? 15 : w / 2 + 12) * (m.off < 0 ? -1 : 1) : 0);
    let at = base;
    if (!clear(base, w)) for (let k = 1; k < 9; k++) { const t = (k + 1 >> 1) * 13 * (k & 1 ? 1 : -1), side = tight ? 0 : Math.abs(t) > L / 2 - 8 ? (Math.abs(d[0]) > 0.7 ? 15 : w / 2 + 12) : 0, v = mad(mad(base, d, t), n, side); if (clear(v, w)) { at = v; break; } }
    c.fillStyle = theme.paper; c.globalAlpha = 0.9; c.beginPath(); c.roundRect(at[0] - w / 2 - 5, at[1] - 10, w + 10, 20, 4); c.fill(); c.globalAlpha = 1;
    pen.text(s, at, 13, { weight: 600, color: theme.accent });
    hits.push({ dim: m, at, w: Math.max(44, w + 14), h: 30 });
  }
  return hits;
}
export const dimAt = (hits, x, y) => hits.find(h => Math.abs(x - h.at[0]) < h.w / 2 && Math.abs(y - h.at[1]) < h.h / 2);

// ---- Grips ----

/**
 * {p, dx, dy, shape, tip, move(p, ev), tap(), twice(), hold(), from, skip}: p is
 * where it sits, dx and dy pixels away from that. move() runs inside a preview.
 */
export function gripsFor(app, pane, e) {
  const { doc, model } = app, g = [], plan = pane.isPlan, own = new Set([e.id]);
  const off = (p, v, px) => ({ p, dx: v[0] * px, dy: -v[1] * px });
  if (!plan && pane.flat) return upright(app, pane, e);
  if (!plan) return e.cat === 'wall' && e.a ? wallEnds(app, e, model.z(e)) : [];
  switch (e.cat) {
    case 'wall': {
      if (!e.a) break;
      g.push(...wallEnds(app, e));
      const d = unit(sub(e.b, e.a)), n = left(d), w = model.lines.get(e.id), s = e.flip ? -1 : 1;
      if (w) g.push({ ...off(mad(mid(e.a, e.b), n, s * (e.flip ? w.r : w.l)), [n[0] * s, n[1] * s], 20), shape: 'flip', turn: Math.atan2(-n[1], n[0]), tip: 'Turn inside out', tap: () => app.edit('Flip wall', () => E.flipWall(app, e.id)) });
      break;
    }
    case 'door': case 'window': case 'opening': {
      const pl = model.place(e), t = doc.typeOf(e);
      if (!pl || e.cat === 'opening') break;
      const u = [Math.cos(pl.turn), Math.sin(pl.turn)], n = left(u), s = e.flipY ? -1 : 1, deep = e.cat === 'door' && ['single', 'double'].includes(t.shape) ? (e.w || t.w) / (t.shape === 'double' ? 2 : 1) : 0.1;
      g.push({ ...off(mad(pl.at, n, s * (pl.T / 2 + deep)), [n[0] * s, n[1] * s], 22), shape: 'flip', turn: Math.atan2(-n[1], n[0]), tip: 'Flip in and out', tap: () => app.edit('Flip', () => doc.set(e.id, E.shaped({ flipY: !e.flipY }))) });
      if (e.cat === 'door') g.push({ ...off(mad(mad(pl.at, u, 0), n, -s * pl.T / 2), [-n[0] * s, -n[1] * s], 22), shape: 'flip', turn: Math.atan2(-u[1], u[0]), tip: 'Swap the hinge side', tap: () => app.edit('Flip', () => doc.set(e.id, E.shaped({ flipX: !e.flipX }))) });
      break;
    }
    case 'floor': case 'ceiling': case 'roof': {
      if (!e.poly || e.poly.length > 60) break;
      const out = area(e.poly) > 0 ? -1 : 1, rings = [e.poly, ...(e.holes || [])], put = (r, ring) => doc.set(e.id, E.shaped(r ? { holes: e.holes.map((h, i) => i === r - 1 ? ring : h) } : { poly: ring }));
      rings.forEach((ring, r) => ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length], m = mid(p, q), n = left(unit(sub(q, p))), prev = ring[(i + ring.length - 1) % ring.length];
        g.push({ p, shape: 'square', tip: 'Corner', skip: own, from: prev, move: v => put(r, ring.map((o, j) => j === i ? v : o)), hold: ring.length > 3 ? () => app.edit('Remove corner', () => { put(r, ring.filter((_, j) => j !== i)); if (e.gables && !r) doc.set(e.id, { gables: e.gables.filter(k => k !== i).map(k => k > i ? k - 1 : k) }); }) : null });
        if (dist(p, q) * pane.cam.ppm > 46) g.push({ p: m, shape: 'edge', turn: Math.atan2(-(q[1] - p[1]), q[0] - p[0]), tip: 'Edge', skip: own, move: v => put(r, E.pushSide(ring, i, -dot(sub(v, m), n))), twice: () => app.edit('Add corner', () => { put(r, [...ring.slice(0, i + 1), m, ...ring.slice(i + 1)]); if (e.gables && !r) doc.set(e.id, { gables: e.gables.flatMap(k => k === i ? [k, k + 1] : k > i ? [k + 1] : [k]) }); }) });
        if (e.cat === 'roof' && !r && e.form !== 'flat') { const on = !(e.gables || []).includes(i); g.push({ ...off(m, [n[0] * out, n[1] * out], 24), shape: on ? 'slope' : 'gable', turn: Math.atan2(-n[1] * out, n[0] * out), tip: on ? 'Slopes from this edge' : 'Gable end', tap: () => app.edit('Roof edge', () => { const s = new Set(e.gables || []); s.has(i) ? s.delete(i) : s.add(i); doc.set(e.id, E.shaped({ gables: [...s], form: 'custom' })); }) }); }
      }));
      break;
    }
    case 'grid': {
      const d = unit(sub(e.b, e.a)), mates = k => doc.of('grid').filter(o => o.id !== e.id && Math.abs(cross(d, unit(sub(o.b, o.a)))) < 0.01).flatMap(o => ['a', 'b'].filter(j => Math.abs(dot(sub(o[j], e[k]), d)) < 0.02).map(j => [o, j]));
      for (const k of ['a', 'b']) {
        const m = mates(k), bit = k === 'a' ? 1 : 2, ends = e.ends ?? 2, r = Math.max(9, Math.min(17, (pane.view.scale || 100) / 1000 * pane.cam.ppm * 4.2)), o = k === 'a' ? -1 : 1;
        g.push({ p: e[k], shape: 'dot', tip: 'End', move: v => { const t = dot(sub(v, e[k]), d); doc.set(e.id, { [k]: mad(e[k], d, t) }); for (const [q, j] of m) doc.set(q.id, { [j]: mad(q[j], d, t) }); } });
        g.push({ ...off(e[k], [d[0] * o, d[1] * o], ends & bit ? r * 2 + 16 : 18), shape: ends & bit ? 'on' : 'off', tip: 'Show the bubble at this end', tap: () => app.edit('Grid bubble', () => doc.set(e.id, { ends: ends ^ bit })) });
      }
      break;
    }
    case 'view': {
      if (e.eye) for (const [k, o, tip] of [['eye', 'look', 'Where it stands'], ['look', 'eye', 'What it looks at']]) g.push({ p: e[k].slice(0, 2), shape: 'dot', tip, free: true, move: v => dist(v, e[o]) > 0.3 && doc.set(e.id, { [k]: [v[0], v[1], e[k][2]] }) });
      if (e.kind !== 'section') break;
      const d = unit(sub(e.b, e.a)), n = left(d), s = e.side === -1 ? -1 : 1, m = mid(e.a, e.b);
      for (const k of ['a', 'b']) g.push({ p: e[k], shape: 'dot', tip: 'End', from: e[k === 'a' ? 'b' : 'a'], move: v => dist(v, e[k === 'a' ? 'b' : 'a']) > 0.3 && doc.set(e.id, { [k]: v }) });
      g.push({ ...off(m, [-n[0] * s, -n[1] * s], 22), shape: 'flip', turn: Math.atan2(-n[1], n[0]), tip: 'Look the other way', tap: () => app.edit('Flip section', () => doc.set(e.id, { side: -s })) });
      g.push({ p: mad(m, n, s * (e.far || 10)), shape: 'edge', turn: Math.atan2(-d[1], d[0]), far: [mad(e.a, n, s * (e.far || 10)), mad(e.b, n, s * (e.far || 10)), e.a, e.b], tip: 'How far it sees', move: v => doc.set(e.id, { far: Math.max(0.5, dot(sub(v, m), n) * s) }) });
      break;
    }
    case 'railing': (e.pts || []).forEach((p, i) => g.push({ p, shape: 'square', tip: 'Corner', skip: own, from: e.pts[i - 1], move: v => doc.set(e.id, E.shaped({ pts: e.pts.map((o, j) => j === i ? v : o) })), hold: e.pts.length > 2 ? () => app.edit('Remove corner', () => doc.set(e.id, { pts: e.pts.filter((_, j) => j !== i) })) : null })); break;
    case 'separator': case 'line': case 'beam': if (e.a) for (const k of ['a', 'b']) g.push({ p: e[k], shape: 'dot', tip: 'End', skip: own, from: e[k === 'a' ? 'b' : 'a'], move: v => dist(v, e[k === 'a' ? 'b' : 'a']) > 0.02 && doc.set(e.id, E.shaped({ [k]: v })) }); break;
    case 'component': case 'column': case 'stair': {
      const b = E.footprint(app, e);
      if (!b) break;
      const ey = [-Math.sin(b.r), Math.cos(b.r)];
      g.push({ ...off(mad(b.c, ey, b.d / 2), ey, 26), shape: 'turn', tip: 'Turn', free: true, move: (v, ev) => { const a = Math.atan2(v[1] - b.c[1], v[0] - b.c[0]) - Math.PI / 2 - b.r, k = ev.alt ? 0 : Math.PI / 12, r = k ? Math.round((b.r + a) / k) * k - b.r : a; E.rotate(app, [e.id], b.c, r); }, tap: () => app.edit('Turn', () => E.rotate(app, [e.id], b.c, Math.PI / 2)) });
      break;
    }
    case 'room': { const r = model.regions.get(e.id); if (r && e.tag) g.push({ p: e.tag, dy: -26, dx: 0, shape: 'off', tip: 'Put the label back', tap: () => app.edit('Label', () => doc.set(e.id, { tag: undefined })) }); break; }
  }
  return g;
}

function wallEnds(app, e, z) {
  return ['a', 'b'].map(k => ({ p: z === undefined ? e[k] : [...e[k], z], shape: 'dot', tip: 'End', skip: new Set([e.id]), from: e[k === 'a' ? 'b' : 'a'], level: e.level, move: (v, ev) => { if (dist(v, e[k === 'a' ? 'b' : 'a']) > 0.05) E.dragEnd(app, e.id, k, v, ev.alt); } }));
}

function upright(app, pane, e) {
  const { doc, model } = app, g = [];
  if (e.cat === 'wall' && e.a && !e.attach) {
    const c = pane.cam.page([...mid(e.a, e.b), 0])[0], z0 = model.z(e), z1 = model.topOf(e), lift = v => { const l = doc.levels().find(l => Math.abs(l.z - v) < 0.02); return l && l.z > z0 + 0.2 ? { top: l.id, topOff: 0 } : { top: null, h: Math.max(0.1, v - z0) }; };
    g.push({ p: [c, z1], shape: 'tri', turn: -Math.PI / 2, tip: 'Top', move: v => v[1] > z0 + 0.1 && doc.set(e.id, E.shaped(lift(v[1]))) });
    g.push({ p: [c, z0], shape: 'tri', turn: Math.PI / 2, tip: 'Base', move: v => v[1] < z1 - 0.1 && doc.set(e.id, E.shaped({ base: v[1] - doc.z(e.level) })) });
  }
  return g;
}

/** Handles for a 3D view's section box. */
export function boxGrips(app, view) {
  const b = view.box, g = [], c = [0, 1, 2].map(i => (b[i] + b[i + 3]) / 2);
  for (let k = 0; k < 3; k++) for (const s of [0, 3]) { const p = c.slice(); p[k] = b[k + s]; const dir = [0, 0, 0]; dir[k] = s ? 1 : -1; g.push({ p, shape: 'tri', dir, tip: 'Pull to cut away', slide: v => { const n = b.slice(); n[k + s] = s ? Math.max(b[k] + 0.2, b[k + 3] + v) : Math.min(b[k + 3] - 0.2, b[k] - v); app.doc.set(view.id, { box: n }); } }); }
  return g;
}

export const gripAtPx = (pen, g) => { const p = pen.at(g.p); return [p[0] + (g.dx || 0), p[1] + (g.dy || 0)]; };
export function drawGrips(pen, grips, hot) {
  const { c } = pen, hits = [];
  for (const g of grips) if (g.far) { const [a, b, p, q] = g.far.map(p => pen.at(p)); pen.line([p, a, b, q], { color: theme.accent, w: 1, dash: [6, 4] }); }
  for (const g of grips) {
    const p = gripAtPx(pen, g);
    if (!isFinite(p[0])) continue;
    const on = hot === g.shape + g.p.join() + (g.dx || 0), fill = on ? theme.accent : theme.paper, line = on ? theme.paper : theme.accent;
    let t = g.turn || 0;
    if (g.dir) { const q = pen.at([g.p[0] + g.dir[0], g.p[1] + g.dir[1], g.p[2] + g.dir[2]]), o = pen.at(g.p); t = Math.atan2(q[1] - o[1], q[0] - o[0]); }
    c.save(); c.translate(p[0], p[1]); c.lineWidth = 1.6; c.strokeStyle = theme.accent; c.fillStyle = fill;
    c.beginPath();
    switch (g.shape) {
      case 'dot': c.arc(0, 0, 5.5, 0, 7); c.fill(); c.stroke(); break;
      case 'square': c.rect(-5, -5, 10, 10); c.fill(); c.stroke(); break;
      case 'edge': c.rotate(t); c.roundRect(-9, -3.5, 18, 7, 3.5); c.fill(); c.stroke(); break;
      case 'on': case 'off': c.rect(-5.5, -5.5, 11, 11); c.fill(); c.stroke(); if (g.shape === 'on') { c.beginPath(); c.moveTo(-3, 0); c.lineTo(-1, 2.5); c.lineTo(3.2, -2.6); c.strokeStyle = line; c.stroke(); } break;
      case 'tri': c.rotate(t); c.moveTo(9, 0); c.lineTo(-4, 7); c.lineTo(-4, -7); c.closePath(); c.fill(); c.stroke(); break;
      case 'slope': case 'gable': c.rotate(t + Math.PI / 2); c.moveTo(0, -7); c.lineTo(7, 5); c.lineTo(-7, 5); c.closePath(); if (g.shape === 'slope') c.fillStyle = theme.accent; else c.setLineDash([2.5, 2]); c.fill(); c.stroke(); c.setLineDash([]); break;
      case 'flip': c.arc(0, 0, 11, 0, 7); c.fill(); c.lineWidth = 1.2; c.stroke(); c.rotate(t); c.strokeStyle = line; c.lineWidth = 1.7; c.beginPath(); for (const [y, s] of [[-2.8, 1], [2.8, -1]]) { c.moveTo(-6 * s, y); c.lineTo(6 * s, y); c.lineTo(2.8 * s, y - 2.6 * s); } c.stroke(); break;
      case 'turn': c.arc(0, 0, 11, 0, 7); c.fill(); c.lineWidth = 1.2; c.stroke(); c.strokeStyle = line; c.lineWidth = 1.7; c.beginPath(); c.arc(0, 0, 5.4, -2.5, 1.7); c.stroke(); c.beginPath(); c.moveTo(-7.4, -4.6); c.lineTo(-4.2, -3.2); c.lineTo(-3.4, -6.8); c.stroke(); break;
    }
    c.restore();
    hits.push({ grip: g, at: p, r: g.tap ? 12 : 8 });
  }
  return hits;
}
/** What a press lands on: a grip or a number. Where they crowd, a number wins unless the press is on the grip itself. */
export function handleAt(grips, dims, x, y, r) {
  const g = gripAt(grips, x, y, r), d = dimAt(dims, x, y);
  return g && d ? (dist([x, y], g.at) <= g.r ? g : d) : g || d || null;
}
export const gripAt = (hits, x, y, r) => { let best = null, d = Infinity; for (const h of hits) { const k = dist([x, y], h.at) - h.r; if (k < r && k < d) { d = k; best = h; } } return best; };
export { categoryOf, nearest };
