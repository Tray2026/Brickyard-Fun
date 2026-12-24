// Changes to the building. Each keeps things that belong together together:
// joined walls stay joined, doors stay where they are, dimensions follow.
import { area, bounds, cross, dist, dot, left, lineX, mad, mirror as flipIn, nearest, rotAbout, same, sub, tidy, unit } from './geom.js';
import { HOSTED } from './model.js';

const near = (p, q) => dist(p, q) < 0.013;

// Changes that only say where a thing is. Anything else changes its shape.
const PLACING = new Set(['at', 'rot', 'flipX', 'flipY', 'd', 'sill', 'host', 'level', 'off', 'base', 'mark', 'note', 'tag', 'pin', 'bounding']);
/** An imported element that is being reshaped lets go of the mesh it came with. One that is only moved keeps it. */
export const shaped = patch => Object.keys(patch).every(k => PLACING.has(k)) ? patch : { ...patch, mesh: undefined, rough: undefined };
/** Whether something goes wherever its wall goes. */
export const rides = (e, doc) => HOSTED.has(e.cat) && !!doc.get(e.host)?.a;

/** Views that have no place of their own to be moved from. */
const still = e => e.cat === 'view' && e.kind !== 'section' && !e.eye;

/** Move one end of a wall, keeping its doors where they are. */
export function setEnd(app, id, k, p) {
  const { doc } = app, w = doc.get(id);
  if (!w || same(w[k], p, 1e-7)) return;
  const L0 = dist(w.a, w.b), next = { ...w, [k]: p }, L1 = dist(next.a, next.b);
  if (L1 < 0.02) return;
  doc.set(id, shaped({ [k]: p }));
  if (k === 'a') for (const h of app.model.hosted.get(id) || []) if (doc.has(h.id)) doc.set(h.id, { d: L1 - (L0 - h.d) });
}

/** The general move: `f` maps points, `turn` is added to angles, `flip` says it is a mirror image. */
export function mapElement(app, e, f, turn = 0, flip = false, dz = 0) {
  const { doc } = app, id = e.id, p = {};
  const ringOf = r => flip ? r.map(f).reverse() : r.map(f);
  const ang = (r, base) => { const o = f([0, 0]), q = f([Math.cos(r + base), Math.sin(r + base)]); return Math.atan2(q[1] - o[1], q[0] - o[0]) - base; };
  if (e.a && e.b) { p.a = f(e.a); p.b = f(e.b); if (flip && e.cat === 'wall') p.flip = !e.flip; if (flip && e.cat === 'view') p.side = e.side === -1 ? 1 : -1; }
  if (e.poly) { p.poly = ringOf(e.poly); if (e.holes) p.holes = e.holes.map(ringOf); if (flip && e.gables) p.gables = e.gables.map(i => (2 * e.poly.length - 2 - i) % e.poly.length); }
  if (e.pts) p.pts = e.pts.map(f);
  if (e.eye) for (const k of ['eye', 'look']) p[k] = [...f(e[k]), e[k][2]];
  if (e.at) p.at = f(e.at);
  if (e.tag) p.tag = f(e.tag);
  if (e.rot !== undefined || (e.at && ['component', 'column', 'stair'].includes(e.cat))) {
    const r = e.rot || 0;
    if (!flip) p.rot = r + turn;
    else if (e.cat === 'stair') { p.rot = ang(r, 0); p.flip = !e.flip; if (e.rails === 'left' || e.rails === 'right') p.rails = e.rails === 'left' ? 'right' : 'left'; }
    else { p.rot = ang(r, Math.PI / 2); p.flipX = !e.flipX; }
  }
  if (e.cat === 'dim') { p.at = f(e.at); p.dir = flip ? ang(e.dir, 0) : e.dir + turn; p.refs = e.refs.map(r => r.p ? { p: f(r.p) } : r); }
  if (e.mesh && !app.model.stance(e)) { // the rest follow from where they now stand
    const m = e.mesh, t = m.t || [0, 0, 0], o = f([t[0], t[1]]);
    p.mesh = { ...m, t: [o[0], o[1], t[2] + (m.z === undefined ? dz : 0)], r: flip ? ang(m.r || 0, Math.PI / 2) : (m.r || 0) + turn, ...(flip ? { m: !m.m } : {}) };
  }
  if (dz) { if (e.cat === 'level') p.z = e.z + dz; else if (['floor', 'ceiling', 'roof', 'beam', 'component', 'railing'].includes(e.cat)) p.off = (e.off || 0) + dz; else if (e.level) { p.base = (e.base || 0) + dz; if (e.top) p.topOff = (e.topOff || 0) + dz; } }
  doc.set(id, p);
  if (flip && e.cat === 'wall') for (const h of app.model.hosted.get(id) || []) doc.set(h.id, { flipX: !h.flipX });
}

/** Who meets whom at the edges of a set of walls. */
export function contacts(app, set) {
  const { doc, model } = app, out = [], walls = [...set].map(i => doc.get(i)).filter(e => e?.cat === 'wall' && e.a);
  const lone = doc.of('wall').filter(w => w.a && !set.has(w.id));
  for (const w of walls) {
    const f = model.feet.get(w.id);
    if (!f) continue;
    for (const n of lone) {
      const g = model.feet.get(n.id);
      if (!g || Math.min(f.z1, g.z1) - Math.max(f.z0, g.z0) < 0.05) continue;
      for (const j of ['a', 'b']) {
        const at = ['a', 'b'].find(k => near(w[k], n[j]));
        if (at) out.push({ kind: 'corner', w: w.id, k: at, n: n.id, j });
        else if (g[j] === 'tee' && g[j === 'a' ? 'onA' : 'onB'] === w.id) out.push({ kind: 'tee', w: w.id, n: n.id, j });
      }
    }
    for (const k of ['a', 'b']) { const n = f[k === 'a' ? 'onA' : 'onB']; if (n && f[k] === 'tee' && !set.has(n)) out.push({ kind: 'slide', w: w.id, k, n }); } // a curtain wall can stop at a corner, on no wall in particular
  }
  return out;
}

/** Slide elements by v (and dz), stretching the walls they meet to suit. */
export function move(app, ids, v, { dz = 0, join = true } = {}) {
  const { doc } = app, set = new Set(ids), meets = join && (v[0] || v[1]) ? contacts(app, set) : [];
  const was = new Map(); for (const m of meets) for (const i of [m.w, m.n]) was.set(i, doc.get(i));
  for (const id of ids) {
    const e = doc.get(id);
    if (!e || e.pin) continue;
    if (rides(e, doc)) { if (!set.has(e.host)) slideHosted(app, e, v, dz); continue; }
    if (still(e)) { if (e.kind === 'elevation') doc.set(id, { mark: [0, 1].map(i => (e.mark || app.markAt(e))[i] + v[i]) }); continue; }
    mapElement(app, e, p => [p[0] + v[0], p[1] + v[1]], 0, false, dz);
  }
  for (const m of meets) {
    const w = doc.get(m.w), n = doc.get(m.n), dw = sub(w.b, w.a), dn = sub(was.get(m.n).b, was.get(m.n).a);
    if (Math.abs(cross(unit(dw), unit(dn))) < 0.05) { if (m.kind === 'corner') setEnd(app, m.n, m.j, w[m.k]); continue; }
    const x = lineX(w.a, dw, n.a, dn);
    if (!x) continue;
    if (m.kind === 'corner') { setEnd(app, m.n, m.j, x.p); setEnd(app, m.w, m.k, x.p); }
    else if (m.kind === 'tee') { if (x.t > -0.02 && x.t < 1.02) setEnd(app, m.n, m.j, x.p); }
    else if (x.s > -0.02 && x.s < 1.02) setEnd(app, m.w, m.k, x.p);
  }
}
export function slideHosted(app, e, v, dz = 0) {
  const { doc } = app, w = doc.get(e.host), d = unit(sub(w.b, w.a)), t = doc.typeOf(e), k = (e.w || t.w) / 2, L = dist(w.a, w.b);
  doc.set(e.id, { d: Math.max(k, Math.min(L - k, e.d + dot(v, d))), ...(dz ? { sill: Math.max(0, (e.sill || 0) + dz) } : {}) });
}

/** Turn a set about c. */
export function rotate(app, ids, c, t) {
  for (const id of ids) { const e = app.doc.get(id); if (e && !e.pin && !rides(e, app.doc) && !still(e)) mapElement(app, e, p => rotAbout(p, c, t), t); }
}
export function mirror(app, ids, a, b) { for (const id of ids) { const e = app.doc.get(id); if (e && !e.pin && !rides(e, app.doc) && !still(e)) mapElement(app, e, p => flipIn(p, a, b), 0, true); } }

/** Duplicate in place, doors with their walls. Returns the new ids. */
export function copy(app, ids) {
  const { doc } = app, map = new Map(), all = new Set(ids);
  for (const id of ids) if (doc.get(id)?.cat === 'wall') for (const h of app.model.hosted.get(id) || []) all.add(h.id);
  for (const pass of [0, 1]) for (const id of all) {
    const e = doc.get(id);
    if (!e || HOSTED.has(e.cat) !== !!pass || ['level', 'type', 'material', 'project'].includes(e.cat) || still(e)) continue;
    const c = { ...e }; delete c.id; delete c.pin;
    if (pass) c.host = map.get(e.host) ?? e.host;
    if (c.mark) c.mark = nextMark(doc, e.cat, e.mark);
    if (c.cat === 'room') c.number = nextNumber(doc);
    if (c.eye) c.name = nextCamera(doc);
    else if (c.cat === 'view') { c.mark = nextLetter(doc); c.name = 'Section ' + c.mark; }
    if (c.cat === 'dim') c.refs = c.refs.map(r => r.el !== undefined && map.has(r.el) ? { ...r, el: map.get(r.el) } : r);
    map.set(id, doc.add(c));
  }
  return [...map].filter(([id]) => ids.includes(id)).map(([, n]) => n);
}
export function nextMark(doc, cat, like) {
  const pre = /^\D*/.exec(like || (cat === 'door' ? 'D' : 'W'))[0], used = new Set(doc.of(cat).map(e => e.mark));
  for (let i = 1; ; i++) { const m = pre + String(i).padStart(2, '0'); if (!used.has(m)) return m; }
}
export function nextNumber(doc) { const used = new Set(doc.of('room').map(r => r.number)); for (let i = 1; ; i++) { const n = String(i).padStart(2, '0'); if (!used.has(n)) return n; } }
export function nextCamera(doc) { const used = new Set(doc.of('view').map(v => v.name)); for (let i = 1; ; i++) if (!used.has('Camera ' + i)) return 'Camera ' + i; }
export function nextLetter(doc) { const used = new Set(doc.of('view').map(v => v.mark)); for (let i = 0; ; i++) { const n = String.fromCharCode(65 + i % 26) + (i > 25 ? Math.floor(i / 26) : ''); if (!used.has(n)) return n; } }
export function nextGrid(doc, vertical) {
  const used = new Set(doc.of('grid').map(g => g.name));
  if (vertical) for (let i = 1; ; i++) if (!used.has(String(i))) return String(i);
  for (let i = 0; ; i++) { const n = String.fromCharCode(65 + i % 26) + (i > 25 ? Math.floor(i / 26) : ''); if (!used.has(n) && n !== 'I' && n !== 'O') return n; }
}

/** Delete, with whatever can't stand on its own. Returns how many went. */
export function erase(app, ids) {
  const { doc } = app, go = new Set(ids.filter(i => { const e = doc.get(i); return e && !e.pin && !['type', 'material', 'project'].includes(e.cat); }));
  for (const e of doc.els.values()) {
    if (e.host && go.has(e.host)) go.add(e.id);
    if (e.level && go.has(e.level) && doc.get(e.level)?.cat === 'level') go.add(e.id);
  }
  for (const e of doc.els.values()) {
    if (e.host && go.has(e.host)) go.add(e.id);
    if (e.view && go.has(e.view)) go.add(e.id);
    if (e.cat === 'dim' && !go.has(e.id)) { const refs = e.refs.filter(r => !go.has(r.el)); if (refs.length < 2) go.add(e.id); else if (refs.length < e.refs.length) doc.set(e.id, { refs }); }
    if (e.top && go.has(e.top) && !go.has(e.id)) doc.set(e.id, { top: null, h: Math.max(0.3, app.model.topOf(e) - app.model.z(e)) });
    if (e.attach && go.has(e.attach)) doc.set(e.id, { attach: undefined });
  }
  for (const id of go) doc.remove(id);
  return go.size;
}

/** Turn a wall inside out; its doors stay as they are. */
export function flipWall(app, id) {
  const { doc } = app, w = doc.get(id);
  doc.set(id, shaped({ flip: !w.flip }));
  for (const h of app.model.hosted.get(id) || []) doc.set(h.id, { flipX: !h.flipX, flipY: !h.flipY });
}

/** Cut a wall in two at distance d along it. */
export function split(app, id, d) {
  const { doc } = app, w = doc.get(id), L = dist(w.a, w.b);
  if (!w || d < 0.05 || d > L - 0.05) return null;
  const p = mad(w.a, unit(sub(w.b, w.a)), d), rest = { ...w }; delete rest.id;
  const hosted = app.model.hosted.get(id) || [];
  const n = doc.add({ ...shaped(rest), a: p, b: w.b }); doc.set(n, { mesh: undefined });
  doc.set(id, shaped({ b: p }));
  for (const h of hosted) if (h.d > d) doc.set(h.id, { host: n, d: h.d - d });
  return n;
}

/** Bring two walls to a corner, keeping the parts near the points picked. */
export function trimCorner(app, i, pi, j, pj) {
  const { doc } = app, u = doc.get(i), v = doc.get(j), x = lineX(u.a, sub(u.b, u.a), v.a, sub(v.b, v.a));
  if (!x || Math.abs(cross(unit(sub(u.b, u.a)), unit(sub(v.b, v.a)))) < 0.02) return false;
  for (const [e, q] of [[u, pi], [v, pj]]) { const d = unit(sub(e.b, e.a)); setEnd(app, e.id, dot(sub(q, x.p), d) > 0 ? 'a' : 'b', x.p); }
  return true;
}
/** Run a wall's nearer end to a line. */
export function extendTo(app, id, a, b, q) {
  const { doc } = app, w = doc.get(id), x = lineX(w.a, sub(w.b, w.a), a, sub(b, a));
  if (!x) return false;
  const inside = x.t > 0.001 && x.t < 0.999, d = unit(sub(w.b, w.a));
  setEnd(app, id, inside ? (dot(sub(q, x.p), d) > 0 ? 'a' : 'b') : x.t <= 0.001 ? 'a' : 'b', x.p);
  return true;
}

/** Drop repeated or doubled-back points, and give up on slivers. */
export function cleanRing(r) { const p = tidy(r, 1e-3); return p.length > 2 && Math.abs(area(p)) > 0.02 ? (area(p) < 0 ? p.reverse() : p) : null; }

/** The middle of a set, for turning about. */
export function centreOf(app, ids) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const id of ids) {
    const e = app.doc.get(id), g = app.model.geo.get(id), q = g && !g.room ? [[g.box[0], g.box[1]], [g.box[3], g.box[4]]] : e?.a ? [e.a, e.b] : e?.poly || e?.pts || (e?.at ? [e.at] : []);
    if (e?.cat === 'wall' && e.a) q.splice(0, q.length, e.a, e.b);
    for (const p of q) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
  }
  return b[0] === Infinity ? null : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}
export { bounds, left, nearest };

/** Drag one end of a wall. Walls sharing that corner come too, unless `alone`. */
export function dragEnd(app, id, k, p, alone) {
  const { doc, model } = app, w = doc.get(id), o = w[k], z = [model.z(w), model.topOf(w)], moved = [id];
  const shares = n => n.id !== id && n.a && Math.min(z[1], model.topOf(n)) - Math.max(z[0], model.z(n)) > 0.05;
  const ends = alone ? [] : doc.of('wall').filter(shares).flatMap(n => ['a', 'b'].filter(j => near(n[j], o)).map(j => [n.id, j]));
  const tees = [];
  for (const m of [id, ...ends.map(e => e[0])]) for (const [n, f] of model.feet) for (const j of ['a', 'b']) if (f[j] === 'tee' && f[j === 'a' ? 'onA' : 'onB'] === m && n !== m) tees.push([n, j, m]);
  setEnd(app, id, k, p);
  for (const [n, j] of ends) { setEnd(app, n, j, p); moved.push(n); }
  for (const [n, j, m] of tees) {
    const t = doc.get(n), h = doc.get(m), x = lineX(t.a, sub(t.b, t.a), h.a, sub(h.b, h.a));
    if (x && x.s > -0.02 && x.s < 1.02) setEnd(app, n, j, x.p);
  }
  return moved;
}

/** Shift side i of a ring by k outwards, its neighbours keeping their directions. */
export function pushSide(ring, i, k) {
  const n = ring.length, h = (i + n - 1) % n, j = (i + 1) % n, m = (i + 2) % n, d = unit(sub(ring[j], ring[i])), o = mad(ring[i], left(d), -k), out = ring.slice();
  for (const [at, from] of [[i, h], [j, m]]) {
    const e = sub(ring[at], ring[from]), x = Math.abs(cross(unit(e), d)) > 0.05 ? lineX(ring[from], e, o, d) : null;
    out[at] = x ? x.p : mad(ring[at], left(d), -k);
  }
  return out;
}

/** The clear stretches of a wall, as [from, to] along it, leaving out `not`. */
export function freeSpans(app, w, not) {
  const { doc, model } = app, f = model.feet.get(w.id), L = dist(w.a, w.b), d = unit(sub(w.b, w.a)), S = p => dot(sub(p, w.a), d);
  let at = f ? Math.max(0, Math.min(L, Math.max(S(f.La), S(f.Ra)))) : 0;
  const end = f ? Math.max(0, Math.min(L, Math.min(S(f.Lb), S(f.Rb)))) : L, out = [];
  const taken = (model.hosted.get(w.id) || []).filter(h => h.id !== not && !app.ghost?.has(h.id)).map(h => { const k = (h.w || doc.typeOf(h).w) / 2; return [h.d - k, h.d + k]; }).sort((a, b) => a[0] - b[0]);
  for (const [a, b] of taken) { if (a > at + 1e-6) out.push([at, a]); at = Math.max(at, b); }
  if (end > at + 1e-6) out.push([at, end]);
  return out;
}
/** Where partitions run into a wall, as [from, to] along it. */
export function teesOn(app, w) {
  const d = unit(sub(w.b, w.a)), S = p => dot(sub(p, w.a), d), out = [];
  for (const f of app.model.feet.values()) for (const [k, L, R] of [['a', 'La', 'Ra'], ['b', 'Lb', 'Rb']]) if (f[k] === 'tee' && f[k === 'a' ? 'onA' : 'onB'] === w.id) { const p = S(f[L]), q = S(f[R]); out.push([Math.min(p, q), Math.max(p, q)]); }
  return out;
}

/** The plan outline of something placed by its middle: {c, r, w, d}. */
export function footprint(app, e) {
  const { doc, model } = app, t = doc.typeOf(e);
  if (e.cat === 'stair') { if (e.mesh) return null; const { ring } = model.stairOf(e), [a, b, c] = ring; return { c: [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], r: Math.atan2(b[1] - a[1], b[0] - a[0]), w: dist(a, b), d: dist(b, c) }; }
  if (!e.at || !t.w) return null;
  const [w, d] = e.size || [t.w, t.d || t.w];
  return { c: e.at, r: e.rot || 0, w, d };
}

/** Set something's back against the nearest wall face, and its sides against what is there. */
export function hug(app, p, size, level, reach, { not, tol = 0.12 } = {}) {
  const { doc, model } = app;
  let best = null, far = reach + size.d / 2;
  for (const w of model.wallsAt(level)) {
    const d = unit(sub(w.b, w.a)), n = left(d), h = dot(sub(p, w.a), n), s = dot(sub(p, w.a), d), L = dist(w.a, w.b), gap = h > 0 ? h - w.l : -h - w.r;
    if (s < 0 || s > L || gap < -Math.max(w.l + w.r, 0.05) || gap > far) continue;
    far = gap; best = { w, d, n: h > 0 ? n : [-n[0], -n[1]], face: h > 0 ? w.l : w.r, s, L };
  }
  if (!best) return null;
  const { w, d, n, face, L } = best, rot = Math.atan2(-n[1], -n[0]) - Math.PI / 2, edges = [], f = model.feet.get(w.id), S = q => dot(sub(q, w.a), d);
  if (f) edges.push(...(dot(n, left(d)) > 0 ? [S(f.La), S(f.Lb)] : [S(f.Ra), S(f.Rb)]));
  for (const [a, b] of teesOn(app, w)) edges.push(a, b);
  for (const e of doc.of('component')) if (e.level === level && e.id !== not && !app.ghost?.has(e.id)) {
    const b = footprint(app, e);
    if (!b || Math.abs(dot(sub(b.c, w.a), n) - face) > size.d + b.d) continue;
    const k = Math.abs(Math.cos(b.r - Math.atan2(d[1], d[0]))) * b.w / 2 + Math.abs(Math.sin(b.r - Math.atan2(d[1], d[0]))) * b.d / 2, m = S(b.c);
    edges.push(m - k, m + k);
  }
  let { s } = best, off = tol;
  for (const e of edges) for (const k of [-size.w / 2, size.w / 2]) if (Math.abs(best.s + k - e) < off) { off = Math.abs(best.s + k - e); s = e - k; }
  s = Math.max(Math.min(size.w / 2, L / 2), Math.min(L - Math.min(size.w / 2, L / 2), s));
  return { at: mad(mad(w.a, d, s), n, face + size.d / 2), rot };
}
