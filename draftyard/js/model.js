// The building worked out from the document: how walls join, what each opening
// cuts, where roofs meet walls, what every room encloses, and each element's
// solid. When the document changes only what is affected is built again.
import { Grid, angle, area, bounds, ccw, dist, dot, half, inside, left, lerp, mad, perimeter, sub, unit } from './geom.js';
import { neighbours, solveJoins } from './joins.js';
import { network, outlines, regionAt, regions } from './regions.js';
import { stretch } from './stretch.js';
import { profileUnder, roofShape, underOf } from './roofs.js';
import { FILL, Mesh, PLANONLY, SHEET, paint, rgba, volumeOf } from './mesh.js';
import { buildWall } from './build/walls.js';
import { buildCurtain, buildDoor, buildOpening, buildWindow } from './build/openings.js';
import { buildRoof, buildSlab, gridLines } from './build/slabs.js';
import { buildBeam, buildColumn, buildStair, layStair, railRun } from './build/frame.js';
import { buildThing } from './build/things.js';
import { categoryOf } from './catalog.js';

const r4 = v => Math.round(v * 1e4), ring4 = r => r.map(p => r4(p[0]) + ',' + r4(p[1])).join(' ');
export const HOSTED = new Set(['door', 'window', 'opening']);
const BEDDED = new Set(['floor', 'ceiling', 'roof']);
const SOLID = new Set(['wall', 'door', 'window', 'opening', 'floor', 'ceiling', 'roof', 'column', 'beam', 'stair', 'railing', 'component', 'room']);

/** The move that takes something standing at `o` to where it stands `n`: [shift, turn, mirrored]. */
function pose(o, n) {
  const m = o[4] * n[4] * o[5] * n[5] < 0, r = (m ? n[3] + o[3] : n[3] - o[3]) + (o[5] * n[5] < 0 ? Math.PI : 0), c = Math.cos(r), s = Math.sin(r), x = m ? -o[0] : o[0];
  return [[n[0] - (x * c - o[1] * s), n[1] - (x * s + o[1] * c), n[2] - o[2]], r, m];
}

export class Model {
  constructor(doc) {
    this.doc = doc;
    this.subs = [];
    this.uids = new WeakMap(); this.uidN = 1;
    this.reset();
    this.off = doc.on(d => this.update(d));
  }
  close() { this.off(); }
  on(f) { this.subs.push(f); return () => { this.subs = this.subs.filter(g => g !== f); }; }

  /** Work everything out from nothing. */
  reset() {
    this.geo = new Map(); this.sig = new Map();
    this.feet = new Map(); this.near = new Map(); this.shapes = new Map(); this.stairs = new Map();
    this.nets = new Map(); this.regions = new Map(); this.paints = new Map(); this.boxCache = null;
    const all = new Map();
    for (const [id, e] of this.doc.els) all.set(id, [undefined, e]);
    this.update(all);
  }
  /** Elements never change in place, so an object stands for its own version. */
  uid(o) { let n = this.uids.get(o); if (!n) this.uids.set(o, n = this.uidN++); return n; }

  get P() {
    if (this._P) return this._P;
    const f = id => {
      let p = this.paints.get(id);
      if (!p) { const m = this.doc.get(id); this.paints.set(id, p = m ? paint(m.color, m.faint ? 15 : m.hatch || 0, m.alpha || 1) : paint('#c8c8c4')); }
      return p;
    };
    f.metal = paint('#a9b0b5');
    return this._P = f;
  }

  // ---- What elements mean ----

  z(e) { return this.doc.z(e.level) + (e.base ?? e.off ?? 0); }
  thickness(t) { return t.kind === 'curtain' ? t.deep : (t.layers || []).reduce((s, y) => s + y.t, 0) || 0.2; }
  /** How far a wall's faces lie to the left and right of its line. The outside face is on the left unless flipped. */
  sides(w) {
    const t = w.thick || this.thickness(this.doc.typeOf(w));
    if (w.loc === 'outer') return w.flip ? { l: t, r: 0 } : { l: 0, r: t };
    if (w.loc === 'inner') return w.flip ? { l: 0, r: t } : { l: t, r: 0 };
    return { l: t / 2, r: t / 2 };
  }
  topOf(e) { const z0 = this.z(e); return e.top && this.doc.get(e.top) ? Math.max(z0 + 0.05, this.doc.z(e.top) + (e.topOff || 0)) : z0 + (e.h || 3); }
  wallLine(w) { return { id: w.id, a: w.a, b: w.b, ...this.sides(w), z0: this.z(w), z1: this.topOf(w), bent: !!(w.attach && this.doc.get(w.attach)), soft: this.doc.typeOf(w).kind === 'curtain' }; }

  /** Work out how every wall meets the others. */
  joinAll() {
    const list = this.doc.of('wall').filter(drawn).sort((a, b) => a.id - b.id).map(w => this.wallLine(w)); // oldest first, whatever order undo left them in
    this.lines = new Map(list.map(w => [w.id, w]));
    this.feet = solveJoins(list); this.near = neighbours(this.feet);
    this.spots = new Grid(4); this.spans = new Map();
    for (const l of list) this.spot(l);
  }
  spot(l) { const g = Math.max(l.l, l.r) + 0.05, [x0, y0, x1, y1] = bounds([l.a, l.b]), b = [x0 - g, y0 - g, x1 + g, y1 + g]; this.spans.set(l.id, b); this.spots.add(b, l.id); }
  /**
   * The same after a few of them changed, looking no further than what they touch. Gives the walls
   * that may look different for it, and where the changed ones were and are: [box, line, level].
   */
  joinSome(ids, diff) {
    const places = [], about = boxes => { const out = new Set(); for (const b of boxes) for (const id of this.spots.near(b)) if (meet(this.spans.get(id), b)) out.add(id); return out; }, span = id => this.spans.get(id);
    for (const id of ids) {
      const was = span(id), w = this.doc.get(id);
      if (was) { places.push([was, this.lines.get(id), (diff.get(id)?.[0] || w).level]); this.spots.remove(was, id); for (const m of [this.spans, this.lines, this.feet, this.near]) m.delete(id); }
      if (w && drawn(w)) { const l = this.wallLine(w); this.lines.set(id, l); this.spot(l); places.push([span(id), l, w.level]); }
    }
    // How a wall ends depends on what it touches, and how it is drawn on how those end.
    const own = about(places.map(p => p[0])), next = about([...own].map(span)), far = about([...next].map(span));
    const feet = solveJoins([...next].sort((a, b) => a - b).map(id => this.lines.get(id)));
    for (const id of own) this.feet.set(id, feet.get(id));
    for (const [id, l] of neighbours(new Map([...far].map(id => [id, this.feet.get(id)])), next)) this.near.set(id, l);
    return { walls: next, places };
  }

  roofOf(e) {
    const key = this.uid(e) + '|' + this.uid(this.doc.typeOf(e)) + '|' + r4(this.z(e)), old = this.shapes.get(e.id);
    if (old?.key === key) return old.shape;
    if (!e.poly) { const g = this.asDrawn(e, []), shape = g && underOf(g.parts); this.shapes.set(e.id, { key, shape }); return shape; }
    const thickness = this.thickness(this.doc.typeOf(e));
    const shape = roofShape({ poly: e.poly, slope: e.slope || 0, overhang: e.overhang || 0, gables: e.gables || [], thickness, base: this.z(e), flat: e.form === 'flat' });
    this.shapes.set(e.id, { key, shape });
    return shape;
  }
  stairOf(e) {
    const t = this.doc.typeOf(e), h = Math.max(0.4, this.topOf(e) - this.z(e)), key = this.uid(e) + '|' + this.uid(t) + '|' + r4(h), old = this.stairs.get(e.id);
    if (old?.key === key) return old.lay;
    const lay = layStair(e, t, h), c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0), [x0, y0, x1, y1] = lay.box;
    lay.height = h;
    lay.ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [e.at[0] + x * c - y * s, e.at[1] + x * s + y * c]);
    this.stairs.set(e.id, { key, lay });
    return lay;
  }

  /** Where a hosted element sits: its middle, turn, and the thickness it goes through. */
  place(e) {
    const w = this.doc.get(e.host);
    if (!w || !w.a) return null;
    const d = unit(sub(w.b, w.a)), { l, r } = this.sides(w), n = left(d);
    return { at: mad(mad(w.a, d, e.d), n, (l - r) / 2), turn: angle(d) + (w.flip ? Math.PI : 0), T: l + r, z: this.doc.z(w.level) + (e.sill || 0), d, wall: w };
  }
  hostedBy(id) { const out = []; for (const c of HOSTED) for (const e of this.doc.of(c)) if (e.host === id) out.push(e); return out; }
  /** The holes through a wall, along it and up. An opening that reaches the end of the wall runs out through it, whatever the corner there is like. */
  openingsOf(w, hosted) {
    const z = this.doc.z(w.level), { l, r } = this.sides(w), L = dist(w.a, w.b), out = 3 * (l + r);
    return hosted.map(e => {
      const t = this.doc.typeOf(e), W = e.w || t.w, H = e.h || t.h, z0 = z + (e.sill || 0), s0 = e.d - W / 2, s1 = e.d + W / 2, free = e.cat === 'opening';
      return { s0: free && s0 < 1e-3 ? -out : s0, s1: free && s1 > L - 1e-3 ? L + out : s1, z0, z1: z0 + H, id: e.id };
    });
  }
  /** What a wall drawn here covers at a height: its footprint, less what openings take off its ends. */
  footAt(e, z) {
    const free = (this.hosted.get(e.id) || []).filter(h => h.cat === 'opening');
    let ring = this.feet.get(e.id)?.ring;
    if (!ring || !free.length) return ring;
    const d = unit(sub(e.b, e.a)), at = dot(e.a, d), L = dist(e.a, e.b);
    for (const o of this.openingsOf(e, free)) if (z > o.z0 && z < o.z1) {
      if (o.s0 < 0) ring = half(ring, d, at + o.s1);
      if (o.s1 > L) ring = half(ring, [-d[0], -d[1]], -at - o.s0);
    }
    return ring.length > 2 ? ring : undefined;
  }
  /** Floors are cut through where a stair comes up. */
  wells(floor) {
    const z = this.z(floor), out = [];
    for (const s of this.doc.of('stair')) {
      if (s.cut === false || s.mesh || Math.abs(this.topOf(s) - z) > 0.12) continue;
      const ring = this.stairOf(s).ring;
      if (ring.every(p => inside(mad(p, sub(centre(ring), p), 0.02), floor.poly))) out.push(ring);
    }
    return out;
  }

  // ---- Keeping up with changes ----

  update(diff) {
    const { doc } = this, touched = new Set(), gone = [], cats = new Set();
    let all = false;
    for (const [id, [was, now]] of diff) {
      for (const e of [was, now]) if (e) { cats.add(e.cat); if (e.cat === 'type' || e.cat === 'material' || e.cat === 'level') all = true; }
      if (now && SOLID.has(now.cat)) touched.add(id); else if (was && this.geo.has(id)) gone.push(id);
      for (const e of [was, now]) if (e && HOSTED.has(e.cat) && doc.has(e.host)) touched.add(e.host);
    }
    if (cats.has('material')) { this.paints.clear(); this.matRev = (this.matRev || 0) + 1; }
    if (all) for (const c of SOLID) for (const e of doc.of(c)) touched.add(e.id);

    // Which walls to join up again: all of them, or in a big building just the few that changed.
    let places = null, walls = all || cats.has('wall') || cats.has('roof');
    if (walls) {
      const roofs = cats.has('roof'), few = all || !this.lines ? null : new Set([...diff].filter(([, [was, now]]) => (now || was).cat === 'wall').map(([id]) => id));
      if (few && roofs) for (const w of doc.of('wall')) if (w.attach && diff.has(w.attach)) few.add(w.id);
      let look = null;
      if (few && (few.size < 40 || few.size * 8 < this.lines.size)) { const r = this.joinSome(few, diff); places = r.places; look = r.walls; for (const id of few) touched.add(id); for (const id of look) touched.add(id); if (!few.size) walls = false; } else { this.joinAll(); for (const w of doc.of('wall')) touched.add(w.id); }
      // Doors and windows ride on their walls.
      if (walls) for (const c of HOSTED) for (const e of doc.of(c)) if (!look || look.has(e.host)) touched.add(e.id);
    }
    if (cats.has('stair') || all) for (const f of doc.of('floor')) touched.add(f.id);
    for (const id of [...this.shapes.keys()]) if (!doc.has(id)) this.shapes.delete(id);
    for (const id of [...this.stairs.keys()]) if (!doc.has(id)) this.stairs.delete(id);

    const hosted = new Map();
    for (const c of HOSTED) for (const e of doc.of(c)) { const l = hosted.get(e.host); l ? l.push(e) : hosted.set(e.host, [e]); }
    this.hosted = hosted;

    const built = new Set();
    for (const id of touched) {
      const e = doc.get(id);
      if (!e || e.cat === 'room') continue;
      const sig = this.signature(e, hosted.get(id) || []);
      if (this.sig.get(id) === sig) continue;
      this.sig.set(id, sig);
      let g = null;
      try { g = this.build(e, hosted.get(id) || []); } catch (err) { console.warn('Could not build', e.cat, id, err); }
      if (g) this.geo.set(id, g); else this.geo.delete(id);
      built.add(id);
    }
    for (const id of gone) { this.geo.delete(id); this.sig.delete(id); this.regions.delete(id); }

    // Rooms follow the walls around them.
    if (walls || cats.has('separator') || cats.has('room')) {
      const lines = cats.has('separator');
      if (places && !lines) { for (const l of [...this.nets.keys()]) { const z = doc.z(l) + 0.5; if (places.some(([, w, lv]) => lv === l || (w.z0 < z && w.z1 > z))) this.nets.delete(l); } } else if (walls || lines) this.nets.clear();
      for (const e of doc.of('room')) {
        const had = this.regions.get(e.id);
        if (places && !lines && had && !diff.has(e.id)) { const [x0, y0, x1, y1] = had.box ||= bounds(had.poly); if (!places.some(([b]) => meet(b, [x0 - 1, y0 - 1, x1 + 1, y1 + 1]))) continue; }
        const region = this.regionOf(e), key = region ? r4(this.doc.z(e.level)) + '|' + [region.poly, ...region.holes].map(ring4).join('/') + '|' + e.level : 'none';
        this.regions.set(e.id, region);
        if (this.sig.get(e.id) === key) continue;
        this.sig.set(e.id, key);
        if (region) this.geo.set(e.id, this.roomMesh(e, region)); else this.geo.delete(e.id);
        built.add(e.id);
      }
    }
    if (built.size || gone.length) this.boxCache = null;
    for (const f of this.subs) f({ built, gone, diff });
  }

  signature(e, hosted) {
    const t = this.doc.typeOf(e);
    let s = this.uid(e) + '|' + this.uid(t) + '|' + (this.matRev || 0) + '|' + r4(this.doc.z(e.level));
    if (e.top) s += '|' + r4(this.doc.z(e.top));
    if (e.mesh && !HOSTED.has(e.cat)) {
      if (e.mesh.k === undefined ? !(e.cat === 'floor' && e.poly) || !this.wells(e).length : e.mesh.k === this.stamp(e, hosted)) return s + '|as drawn';
    }
    if (e.cat === 'wall') {
      const f = this.feet.get(e.id);
      if (!f) return s + '|none';
      s += '|' + ring4(f.ring) + '|' + r4(f.z0) + ',' + r4(f.z1) + ',' + [f.a, f.b, f.flushA, f.flushB, f.straightA, f.straightB].join();
      for (const h of hosted) s += '|' + this.uid(h) + ',' + this.uid(this.doc.typeOf(h));
      const roof = e.attach && this.doc.get(e.attach);
      if (roof) s += '|' + this.uid(roof) + ',' + this.uid(this.doc.typeOf(roof)) + ',' + r4(this.z(roof));
      for (const n of this.near.get(e.id) || []) if (Math.abs(n.z1 - f.z1) < 1e-3 || Math.abs(n.z0 - f.z0) < 1e-3) s += '|' + ring4(n.ring);
    } else if (HOSTED.has(e.cat)) {
      const w = this.doc.get(e.host);
      if (w) s += '|' + ring4([w.a, w.b]) + (w.flip ? 'f' : '') + (w.loc || '') + r4(this.doc.z(w.level)) + ',' + r4(w.thick || 0) + ',' + this.uid(this.doc.typeOf(w));
    } else if (e.cat === 'floor') for (const w of this.wells(e)) s += '|' + ring4(w);
    else if (e.cat === 'stair' && e.rail) s += '|' + this.uid(this.doc.get(e.rail) || e);
    return s;
  }

  layers(t) { return (t.layers || [{ t: 0.2 }]).map(y => ({ m: this.P(y.m), t: y.t })); }

  build(e, hosted) {
    const came = this.asDrawn(e, hosted);
    if (came) return came;
    const { doc, P } = this, t = doc.typeOf(e), M = new Mesh();
    switch (e.cat) {
      case 'wall': {
        const foot = this.feet.get(e.id), line = this.lines.get(e.id);
        if (!foot) return null;
        const d = unit(sub(e.b, e.a)), n = left(d), openings = this.openingsOf(e, hosted), shape = e.attach && doc.get(e.attach) && this.roofOf(doc.get(e.attach));
        let top = () => foot.z1, breaks = [];
        if (shape) {
          const at = (s, o) => Math.max(foot.z0 + 0.05, shape.z(mad(mad(e.a, d, s), n, o)) ?? foot.z1);
          top = at;
          for (const o of [line.l, -line.r]) breaks.push(...profileUnder(shape, mad(e.a, n, o), mad(e.b, n, o)).slice(1, -1).map(p => p[0]));
        }
        if (t.kind === 'curtain') {
          const S = p => dot(sub(p, e.a), d), s0 = Math.max(S(foot.La), S(foot.Ra)), s1 = Math.min(S(foot.Lb), S(foot.Rb));
          buildCurtain(M, { a: mad(e.a, n, (line.l - line.r) / 2), turn: angle(d), s0: Math.min(s0, s1 - 0.1), s1, z0: foot.z0, top: s => top(s, 0), openings }, t, P);
          break;
        }
        let layers = e.thick ? [{ m: P(t.layers?.[0]?.m), t: e.thick }] : this.layers(t);
        if (e.flip) layers = layers.reverse();
        buildWall(M, { a: e.a, d, l: line.l, r: line.r, foot, layers, openings, z0: foot.z0, z1: foot.z1, top, breaks, near: this.near.get(e.id), wrap: layers.length > 1 && (e.flip ? layers[layers.length - 1].m : layers[0].m) });
        break;
      }
      case 'door': case 'window': case 'opening': {
        const p = this.place(e);
        if (!p) return null;
        M.at(p.at[0], p.at[1], p.z, p.turn, e.flipX ? -1 : 1, e.flipY ? -1 : 1);
        const size = { ...t, w: e.w || t.w, h: e.h || t.h };
        if (e.cat === 'door') buildDoor(M, size, p.T, P); else if (e.cat === 'window') buildWindow(M, size, p.T, P); else buildOpening(M, size, p.T);
        break;
      }
      case 'floor': buildSlab(M, { poly: e.poly, holes: [...(e.holes || []), ...this.wells(e)], z: this.z(e), layers: this.layers(t), trim: P((t.layers?.find(y => y.role === 'structure') || t.layers?.[0])?.m) }); break;
      case 'ceiling': {
        const th = this.thickness(t), z = this.z(e);
        buildSlab(M, { poly: e.poly, holes: e.holes, z: z + th, layers: this.layers(t) });
        if (t.grid) gridLines(M, ccw(e.poly), z - 0.001, t.grid);
        break;
      }
      case 'roof': buildRoof(M, this.roofOf(e), this.layers(t), P(doc.first('material', m => m.name === 'White paint')?.id)); break;
      case 'column': M.at(e.at[0], e.at[1], 0, e.rot || 0); buildColumn(M, t, this.z(e), this.topOf(e), P); break;
      case 'beam': { const z = this.z(e); buildBeam(M, t, [...e.a, z + (e.za || 0)], [...e.b, z + (e.zb || 0)], P); break; }
      case 'stair': buildStair(M, e, t, this.stairOf(e), this.z(e), P, e.rail && doc.get(e.rail)); break;
      case 'railing': { const z = this.z(e); for (let i = 1; i < e.pts.length; i++) railRun(M, [...e.pts[i - 1], z], [...e.pts[i], z], t, P); if (e.closed && e.pts.length > 2) railRun(M, [...e.pts[e.pts.length - 1], z], [...e.pts[0], z], t, P); break; }
      case 'component': M.at(e.at[0], e.at[1], this.z(e) + (t.off || 0), e.rot || 0, e.flipX ? -1 : 1, 1); buildThing(M, t, P); break;
      default: return null;
    }
    const g = M.done();
    return g.box ? { parts: [g], box: g.box } : null;
  }

  roomMesh(e, region) {
    const M = new Mesh(), z = this.doc.z(e.level) + 0.006;
    M.flag = PLANONLY | FILL;
    M.prism(region.poly, region.holes.map(h => area(h) > 0 ? h.slice().reverse() : h), z, z + 0.001, paint('#ffffff'), { edges: false });
    const g = M.done();
    return { parts: [g], box: g.box, room: true };
  }

  // ---- Shapes that came from a file ----
  // An imported element carries `mesh`: {b, p} say which triangles, each part of p being
  // [first vertex, vertices, first index, indices, colour, first line end, line ends, material]. Then
  //   o        where the element stood (see stance), for things placed at a point
  //   z        its base height then, so it goes up and down with its level
  //   t, r, m  how far it has been moved, turned and mirrored since, for the rest
  //   k        what must stay the same for the shape still to be true (see stamp)
  //   open     its faces leave gaps, so it has no inside to fill or volume to give
  //   own      a wall whose outline is more than a rectangle, which it loses when it is built afresh
  // A type may have one too, `proto`, and new elements of it are drawn from that.

  /** Where something placed at a point is standing: x, y, z, turn, and which ways it is flipped. */
  stance(e) {
    const fx = e.flipX ? -1 : 1, fy = e.flipY ? -1 : 1;
    if (HOSTED.has(e.cat)) { const p = this.place(e); return p && [p.at[0], p.at[1], p.z, p.turn, fx, fy]; }
    return (e.cat === 'component' || e.cat === 'column') && e.at ? [e.at[0], e.at[1], this.z(e), e.rot || 0, fx, 1] : null;
  }
  /**
   * What an imported shape depends on: its type's make-up, its height and what is cut in it. When that no longer
   * says what it said at import, the shape is out of date and the element is built afresh.
   */
  stamp(e, hosted = this.hosted.get(e.id) || []) {
    const n = v => Math.round(v * 1e3) || 0, t = this.doc.typeOf(e), z = this.z(e);
    const s = t.layers ? t.layers.map(y => y.m + ':' + n(y.t)).join() : ['w', 'h', 'd', 'u', 'v', 'mull', 'deep'].map((k, i) => n((i < 2 && HOSTED.has(e.cat) && e[k]) || t[k] || 0)).join();
    if (e.cat === 'wall') {
      const roof = e.a && e.attach && this.doc.get(e.attach), up = roof && this.roofOf(roof); // it goes up and down with its roof
      return `${s}|${n(this.topOf(e) - z)}|${e.a ? this.openingsOf(e, hosted).map(o => [o.s0, o.s1, o.z0 - z, o.z1 - z].map(n).join()).sort().join(' ') : ''}${up ? '|' + [0, 0.5, 1].map(k => n((up.z(lerp(e.a, e.b, k)) ?? z) - z)).join() : ''}`;
    }
    return e.cat === 'column' ? `${s}|${n(this.topOf(e) - z)}` : s;
  }
  /** The shape an element came with, stood where it is now; null if it has none or it no longer fits. */
  asDrawn(e, hosted) {
    const t = this.doc.typeOf(e), g = e.mesh || t.proto;
    if (!g) return null;
    const now = this.stance(e);
    if ((!e.mesh && !now) || (g.k !== undefined && g.k !== this.stamp(e, hosted))) return null;
    if (e.cat === 'floor' && e.poly && this.wells(e).length) return null;
    if (now && g.o) return this.meshParts(g, ...pose(g.o, now), g.fit && stretch(g.fit, this.sizeOf(e, t)));
    const [x, y, z] = g.t || [0, 0, 0];
    return this.meshParts(g, [x, y, z + (g.z === undefined ? 0 : this.z(e) - g.z)], g.r || 0, !!g.m);
  }
  /** The shape a type came with, stood at the origin and facing as it was made. */
  protoOf(t) { return t.proto && this.meshParts(t.proto, ...pose(t.proto.o || [0, 0, 0, 0, 1, 1], [0, 0, 0, 0, 1, 1]), t.proto.fit && stretch(t.proto.fit, { w: t.w, h: t.h, d: t.d })); }
  /** How big something from a family is to be: what is in a wall is as deep as the wall, and a column as high as it has to be. */
  sizeOf(e, t) { return HOSTED.has(e.cat) ? { w: e.w || t.w, h: e.h || t.h, d: this.place(e).T } : { w: t.w, d: t.d, h: e.cat === 'column' ? this.topOf(e) - this.z(e) : t.h }; }
  /** Triangles from the file, moved by t after being mirrored (x) and turned by r. */
  meshParts({ b, p, open }, t = [0, 0, 0], r = 0, m = false, to = null) {
    const blob = this.doc.blobs.get(b);
    if (!blob) return null;
    const parts = [], box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], c = Math.cos(r), s = Math.sin(r), [tx, ty, tz] = t;
    const still = !m && Math.abs(s) < 1e-9 && c > 0 && Math.hypot(tx, ty, tz) < 1e-7;
    const move = still ? src => src : src => { const o = new Float32Array(src.length); for (let i = 0; i < src.length; i += 3) { const x = m ? -src[i] : src[i], y = src[i + 1]; o[i] = x * c - y * s + tx; o[i + 1] = x * s + y * c + ty; o[i + 2] = src[i + 2] + tz; } return o; };
    const turn = !m && Math.abs(s) < 1e-9 && c > 0 ? src => src : src => { const o = new Int8Array(src); for (let i = 0; i < o.length; i += 4) { const x = m ? -src[i] : src[i], y = src[i + 1]; o[i] = Math.round(x * c - y * s); o[i + 1] = Math.round(x * s + y * c); } return o; };
    for (const [v0, vn, i0, n, own, e0, en, mat, fl = 0] of p) {
      const as = to ? src => move((fl & PLANONLY ? to.line : to.solid)(src)) : move, pos = as(blob.pos.subarray(v0 * 3, (v0 + vn) * 3)), nrm = blob.nrm && turn(blob.nrm.subarray(v0 * 4, (v0 + vn) * 4)), idx = m ? turnOver(blob.idx.subarray(i0, i0 + n)) : blob.idx.subarray(i0, i0 + n);
      const { c: rgb, h: hatch, clear } = mat && this.doc.has(mat) ? this.P(mat) : { c: own, h: 0, clear: own >>> 24 < 250 };
      for (let i = 0; i < pos.length; i++) { const k = i % 3, v = pos[i]; if (v < box[k]) box[k] = v; if (v > box[k + 3]) box[k + 3] = v; }
      parts.push({ pos, nrm, col: rgb, fl: hatch << 3 | (open ? SHEET : 0) | fl, idx: clear ? NONE : idx, tk: null, glass: clear ? idx : NONE, edge: as(blob.edge.subarray(e0 * 3, (e0 + en) * 3)), ef: fl });
    }
    return parts.length && box[0] < Infinity ? { parts, box, came: true, open: !!open } : null;
  }

  /**
   * The layers of a wall, floor, ceiling or roof that came as one solid, to lay over it where it is cut: {t, m, main,
   * faces}, outside or top first. Each face has its plane (n, d), what plane that is (on), and upright planes round it
   * (walls) if there are more. A face counts if there is another as far behind it as the layers are thick; so a
   * skirting on a wall, or a slab made thicker in one place, keeps what it is mostly made of.
   */
  beds(e, g = this.geo.get(e.id)) {
    if (!g?.came || g.open) return null;
    if (g.beds !== undefined) return g.beds;
    const list = this.doc.typeOf(e).layers, wall = e.cat === 'wall', deep = this.thickness(this.doc.typeOf(e));
    g.beds = null;
    if (!(list?.length > 1) || (wall ? !e.a || e.thick : !BEDDED.has(e.cat))) return null;
    const out = wall && left(unit(sub(e.b, e.a))).map(v => (e.flip ? -v : v)), planes = [], tops = [];
    for (const { pos, idx, glass } of g.parts) for (const l of [idx, glass]) for (let i = 0; i < l.length; i += 3) {
      const [a, b, c] = [l[i] * 3, l[i + 1] * 3, l[i + 2] * 3].map(k => [pos[k], pos[k + 1], pos[k + 2]]), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], A = Math.hypot(...x);
      if (A < 1e-7) continue;
      const n = x.map(k => k / A), up = wall ? n[0] * out[0] + n[1] * out[1] : n[2];
      if (Math.abs(up) < (wall ? 0.9999 : 0.05)) continue;
      const d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2], near = p => Math.abs(p.d - d) < 5e-4 && p.n[0] * n[0] + p.n[1] * n[1] + p.n[2] * n[2] > 0.999999;
      let p = planes.find(near);
      if (!p) planes.push(p = { n, d, up: up > 0, area: 0 });
      p.area += A / 2;
      if (up > 0) tops.push([p, a, b, c]);
    }
    const backed = planes.filter(p => p.up && planes.some(q => !q.up && Math.abs(p.d + q.d - deep) < 2e-3 && p.n[0] * q.n[0] + p.n[1] * q.n[1] + p.n[2] * q.n[2] < -0.999999)).sort((a, b) => b.area - a.area);
    if (!backed.length) return null;
    const upright = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l, 0]; return [...n, n[0] * a[0] + n[1] * a[1]]; };
    const faces = wall || backed.length < 2 ? [{ ...backed[0], on: 0 }] : tops.filter(([p]) => backed.includes(p)).map(([p, a, b, c]) => ({ n: p.n, d: p.d, on: backed.indexOf(p), walls: [upright(a, b), upright(b, c), upright(c, a)] }));
    return g.beds = { t: list.map(y => y.t), m: list.map(y => this.P(y.m)), main: this.P((list.find(y => y.role === 'structure') || list[0]).m), faces };
  }

  // ---- Rooms and outlines ----

  wallsAt(level) {
    const z = this.doc.z(level) + 0.5;
    return [...(this.lines?.values() || [])].filter(w => (w.z0 < z && w.z1 > z) || this.doc.get(w.id).level === level).sort((a, b) => a.id - b.id);
  }
  net(level) {
    let n = this.nets.get(level);
    if (!n) this.nets.set(level, n = network(this.wallsAt(level).filter(w => this.doc.get(w.id).bounding !== false), this.doc.of('separator').filter(s => s.level === level)));
    return n;
  }
  regionOf(e) { return e.poly && e.fixed ? { poly: e.poly, holes: e.holes || [], area: Math.abs(area(e.poly)), perimeter: perimeter(e.poly) } : regionAt(e.at, this.net(e.level)) || (e.poly ? { poly: ccw(e.poly), holes: [], area: Math.abs(area(e.poly)), perimeter: perimeter(e.poly) } : null); }
  regionAt(p, level) { return regionAt(p, this.net(level)); }
  regionsOn(level) { return regions(this.net(level)); }
  /** The building's outlines on a level, to the outside faces of its walls, or along their middles. */
  outlinesOn(level, where = 'outside') {
    const walls = this.wallsAt(level).map(w => { const k = (w.l - w.r) / 2, n = left(unit(sub(w.b, w.a))); return where === 'centre' ? { ...w, a: mad(w.a, n, k), b: mad(w.b, n, k), l: 0, r: 0 } : w; });
    return outlines(network(walls, [], { prune: true }));
  }
  roomAt(p, level) { return this.doc.of('room').find(r => r.level === level && this.regions.get(r.id) && inside(p, this.regions.get(r.id).poly)); }

  // ---- Measuring ----

  volume(id) {
    const g = this.geo.get(id);
    if (!g || g.room || g.open) return 0;
    if (g.vol === undefined) g.vol = Math.abs(g.parts.reduce((s, p) => s + volumeOf(p), 0));
    return g.vol;
  }
  /** Length, area and the like, for the palette and schedules. */
  facts(e) {
    const f = {}, t = this.doc.typeOf(e);
    if (e.mesh?.q) return { ...e.mesh.q, volume: e.mesh.q.volume ?? this.volume(e.id), ...(t.layers && e.cat === 'wall' && !t.fixed ? { width: this.thickness(t) } : {}) };
    switch (e.cat) {
      case 'wall': { f.length = dist(e.a, e.b); f.volume = this.volume(e.id); f.width = e.thick || this.thickness(t); f.area = t.kind === 'curtain' ? f.length * (this.topOf(e) - this.z(e)) : f.volume / f.width; break; }
      case 'floor': case 'ceiling': { const holes = [...(e.holes || []), ...(e.cat === 'floor' ? this.wells(e) : [])]; f.area = Math.abs(area(e.poly)) - holes.reduce((s, h) => s + Math.abs(area(h)), 0); f.perimeter = perimeter(e.poly); f.width = this.thickness(t); f.volume = e.mesh ? this.volume(e.id) : f.area * f.width; break; }
      case 'roof': { if (!e.poly) { f.volume = this.volume(e.id); break; } const s = this.roofOf(e); f.area = Math.abs(area(s.eaves)) * (s.strips ? Math.sqrt(1 + s.slope ** 2) : 1); f.volume = Math.abs(area(s.eaves)) * s.up; f.width = this.thickness(t); break; }
      case 'room': { const r = this.regions.get(e.id); if (r) { f.area = r.area; f.perimeter = r.perimeter; f.volume = r.area * this.roomHeight(e); } break; }
      case 'beam': if (!e.a) break; f.length = Math.hypot(dist(e.a, e.b), (e.zb || 0) - (e.za || 0)); f.volume = this.volume(e.id); break;
      case 'column': f.length = this.topOf(e) - this.z(e); f.volume = this.volume(e.id); break;
      case 'stair': { if (!e.at) break; const s = this.stairOf(e); f.risers = s.n; f.riser = s.r; f.going = s.g; break; }
      case 'railing': if (e.pts) f.length = e.pts.reduce((s, p, i) => i ? s + dist(p, e.pts[i - 1]) : 0, 0); break;
      default: if (e.mesh) f.volume = this.volume(e.id);
    }
    return f;
  }
  roomHeight(e) {
    if (e.h) return e.h;
    const z = this.doc.z(e.level), c = this.doc.of('ceiling').find(c => c.level === e.level && c.poly && inside(e.at, c.poly));
    if (c) return this.z(c) - z;
    const up = this.doc.levels().find(l => l.z > z + 1.5);
    return up ? up.z - z : 3;
  }
  /** The rooms on each side of a door. */
  sidesOf(e) {
    const p = this.place(e);
    if (!p) return [];
    const n = left([Math.cos(p.turn), Math.sin(p.turn)]), k = p.T / 2 + 0.15, level = p.wall.level;
    return [this.roomAt(mad(p.at, n, k), level), this.roomAt(mad(p.at, n, -k), level)];
  }

  /** The box around everything solid. */
  get box() {
    if (this.boxCache) return this.boxCache;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const [id, g] of this.geo) {
      const e = this.doc.get(id);
      if (!e || g.room) continue;
      const c = categoryOf(e, this.doc);
      if (c === 'planting' || c === 'entourage' || c === 'site' || (e.cat === 'floor' && this.doc.typeOf(e).site)) continue;
      for (let k = 0; k < 3; k++) { if (g.box[k] < b[k]) b[k] = g.box[k]; if (g.box[k + 3] > b[k + 3]) b[k + 3] = g.box[k + 3]; }
    }
    if (b[0] === Infinity && this.geo.size) for (const g of this.geo.values()) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], g.box[k]); b[k + 3] = Math.max(b[k + 3], g.box[k + 3]); }
    return this.boxCache = b[0] === Infinity ? null : b;
  }
}
const NONE = new Uint32Array(0);
const drawn = w => w.a && dist(w.a, w.b) > 0.005;
const meet = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const turnOver = idx => { const o = idx.slice(); for (let i = 0; i < o.length; i += 3) { const t = o[i + 1]; o[i + 1] = o[i + 2]; o[i + 2] = t; } return o; };
const centre = r => { const [x0, y0, x1, y1] = bounds(r); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
export { rgba };
