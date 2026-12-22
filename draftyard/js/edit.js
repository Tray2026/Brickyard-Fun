// Changes to the building. Each keeps things that belong together together:
// joined walls stay joined, doors stay where they are, dimensions follow.
import { area, bounds, cross, dist, dot, left, lineX, mad, mirror as flipIn, nearest, rotAbout, same, sub, tidy, unit } from './geom.js';
import { HOSTED } from './model.js';

const near = (p, q) => dist(p, q) < 0.013;

/** An imported element that is being reshaped lets go of the mesh it came with. */
export const shaped = patch => ({ ...patch, mesh: undefined });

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
  if (e.at) p.at = f(e.at);
  if (e.tag) p.tag = f(e.tag);
  if (e.rot !== undefined || (e.at && ['component', 'column', 'stair'].includes(e.cat))) {
    const r = e.rot || 0;
    if (!flip) p.rot = r + turn;
    else if (e.cat === 'stair') { p.rot = ang(r, 0); p.flip = !e.flip; if (e.rails === 'left' || e.rails === 'right') p.rails = e.rails === 'left' ? 'right' : 'left'; }
    else { p.rot = ang(r, Math.PI / 2); p.flipX = !e.flipX; }
  }
  if (e.cat === 'dim') { p.at = f(e.at); p.dir = flip ? ang(e.dir, 0) : e.dir + turn; p.refs = e.refs.map(r => r.p ? { p: f(r.p) } : r); }
  if (e.mesh) {
    const m = e.mesh, t = m.t || [0, 0, 0], o = f([t[0], t[1]]);
    p.mesh = { ...m, t: [o[0], o[1], t[2] + dz], r: flip ? ang(m.r || 0, Math.PI / 2) : (m.r || 0) + turn, ...(flip ? { m: !m.m } : {}) };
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
    for (const k of ['a', 'b']) if (f[k] === 'tee' && !set.has(f[k === 'a' ? 'onA' : 'onB'])) out.push({ kind: 'slide', w: w.id, k, n: f[k === 'a' ? 'onA' : 'onB'] });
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
    if (HOSTED.has(e.cat)) { if (!set.has(e.host)) slideHosted(app, e, v, dz); continue; }
    if (e.cat === 'view' && e.kind !== 'section') { if (e.kind === 'elevation') doc.set(id, { mark: [0, 1].map(i => (e.mark || app.markAt(e))[i] + v[i]) }); continue; }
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
  const set = new Set(ids);
  for (const id of ids) { const e = app.doc.get(id); if (e && !e.pin && !(HOSTED.has(e.cat)) && !(e.cat === 'view' && e.kind !== 'section')) mapElement(app, e, p => rotAbout(p, c, t), t); }
  void set;
}
export function mirror(app, ids, a, b) { for (const id of ids) { const e = app.doc.get(id); if (e && !e.pin && !HOSTED.has(e.cat) && !(e.cat === 'view' && e.kind !== 'section')) mapElement(app, e, p => flipIn(p, a, b), 0, true); } }

/** Duplicate in place, doors with their walls. Returns the new ids. */
export function copy(app, ids) {
  const { doc } = app, map = new Map(), all = new Set(ids);
  for (const id of ids) if (doc.get(id)?.cat === 'wall') for (const h of app.model.hosted.get(id) || []) all.add(h.id);
  for (const pass of [0, 1]) for (const id of all) {
    const e = doc.get(id);
    if (!e || HOSTED.has(e.cat) !== !!pass || ['level', 'type', 'material', 'project'].includes(e.cat) || (e.cat === 'view' && e.kind !== 'section')) continue;
    const c = { ...e }; delete c.id; delete c.pin;
    if (pass) c.host = map.get(e.host) ?? e.host;
    if (c.mark) c.mark = nextMark(doc, e.cat, e.mark);
    if (c.cat === 'room') c.number = nextNumber(doc);
    if (c.cat === 'view') { c.mark = nextLetter(doc); c.name = 'Section ' + c.mark; }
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
