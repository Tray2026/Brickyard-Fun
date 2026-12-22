// The building worked out from the document: how walls join, what each opening
// cuts, where roofs meet walls, what every room encloses, and each element's
// solid. When the document changes only what is affected is built again.
import { angle, area, bounds, ccw, dist, dot, inside, left, mad, perimeter, sub, unit } from './geom.js';
import { neighbours, solveJoins } from './joins.js';
import { network, outlines, regionAt, regions } from './regions.js';
import { profileUnder, roofShape } from './roofs.js';
import { FILL, Mesh, PLANONLY, paint, rgba, volumeOf } from './mesh.js';
import { buildWall } from './build/walls.js';
import { buildCurtain, buildDoor, buildOpening, buildWindow } from './build/openings.js';
import { buildRoof, buildSlab, gridLines } from './build/slabs.js';
import { buildBeam, buildColumn, buildStair, layStair, railRun } from './build/frame.js';
import { buildThing } from './build/things.js';
import { categoryOf } from './catalog.js';

const r4 = v => Math.round(v * 1e4), ring4 = r => r.map(p => r4(p[0]) + ',' + r4(p[1])).join(' ');
export const HOSTED = new Set(['door', 'window', 'opening']);
const SOLID = new Set(['wall', 'door', 'window', 'opening', 'floor', 'ceiling', 'roof', 'column', 'beam', 'stair', 'railing', 'component', 'room']);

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
      if (!p) { const m = this.doc.get(id); this.paints.set(id, p = m ? paint(m.color, m.hatch || 0, m.alpha || 1) : paint('#c8c8c4')); }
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

  roofOf(e) {
    const key = this.uid(e) + '|' + this.uid(this.doc.typeOf(e)) + '|' + r4(this.z(e)), old = this.shapes.get(e.id);
    if (old?.key === key) return old.shape;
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
  openingsOf(w, hosted) {
    const z = this.doc.z(w.level);
    return hosted.map(e => { const t = this.doc.typeOf(e), W = e.w || t.w, H = e.h || t.h, s = z + (e.sill || 0); return { s0: e.d - W / 2, s1: e.d + W / 2, z0: s, z1: s + H, id: e.id }; });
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

    const walls = all || cats.has('wall');
    if (walls || cats.has('roof')) {
      const list = doc.of('wall').filter(w => w.a && dist(w.a, w.b) > 0.005).map(w => this.wallLine(w));
      this.lines = new Map(list.map(w => [w.id, w]));
      this.feet = solveJoins(list); this.near = neighbours(this.feet);
      for (const w of doc.of('wall')) { touched.add(w.id); }
      // Doors and windows ride on their walls.
      for (const c of HOSTED) for (const e of doc.of(c)) touched.add(e.id);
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
      if (walls || cats.has('separator')) this.nets.clear();
      for (const e of doc.of('room')) {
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
    if (e.mesh) return s;
    if (e.top) s += '|' + r4(this.doc.z(e.top));
    if (e.cat === 'wall') {
      const f = this.feet.get(e.id);
      if (!f) return s + '|none';
      s += '|' + ring4(f.ring) + '|' + r4(f.z0) + ',' + r4(f.z1) + ',' + [f.a, f.b, f.flushA, f.flushB, f.straightA, f.straightB].join();
      for (const h of hosted) s += '|' + this.uid(h) + ',' + this.uid(this.doc.typeOf(h));
      const roof = e.attach && this.doc.get(e.attach);
      if (roof?.poly) s += '|' + this.uid(roof) + ',' + this.uid(this.doc.typeOf(roof)) + ',' + r4(this.z(roof));
      for (const n of this.near.get(e.id) || []) if (Math.abs(n.z1 - f.z1) < 1e-3 || Math.abs(n.z0 - f.z0) < 1e-3) s += '|' + ring4(n.ring);
    } else if (HOSTED.has(e.cat)) {
      const w = this.doc.get(e.host);
      if (w) s += '|' + ring4([w.a, w.b]) + (w.flip ? 'f' : '') + (w.loc || '') + r4(this.doc.z(w.level)) + ',' + this.uid(this.doc.typeOf(w));
    } else if (e.cat === 'floor') for (const w of this.wells(e)) s += '|' + ring4(w);
    else if (e.cat === 'stair' && e.rail) s += '|' + this.uid(this.doc.get(e.rail) || e);
    return s;
  }

  layers(t) { return (t.layers || [{ t: 0.2 }]).map(y => ({ m: this.P(y.m), t: y.t })); }

  build(e, hosted) {
    if (e.mesh) return this.imported(e);
    const { doc, P } = this, t = doc.typeOf(e), M = new Mesh();
    switch (e.cat) {
      case 'wall': {
        const foot = this.feet.get(e.id), line = this.lines.get(e.id);
        if (!foot) return null;
        const d = unit(sub(e.b, e.a)), n = left(d), openings = this.openingsOf(e, hosted), roof = e.attach && doc.get(e.attach);
        let top = () => foot.z1, breaks = [];
        if (roof?.poly) {
          const shape = this.roofOf(roof);
          const at = (s, o) => Math.max(foot.z0 + 0.05, shape.z(mad(mad(e.a, d, s), n, o)));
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

  /** An imported element keeps the mesh it came with, moved and turned if need be. */
  imported(e) {
    const { b, p, t, r, m } = e.mesh, blob = this.doc.blobs.get(b);
    if (!blob) return null;
    const parts = [], box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const c = Math.cos(r || 0), s = Math.sin(r || 0), move = t || r || m ? src => { const o = new Float32Array(src.length), [tx, ty, tz] = t || [0, 0, 0]; for (let i = 0; i < src.length; i += 3) { const x = m ? -src[i] : src[i], y = src[i + 1]; o[i] = x * c - y * s + tx; o[i + 1] = x * s + y * c + ty; o[i + 2] = src[i + 2] + tz; } return o; } : src => src;
    for (const [v0, vn, i0, n, rgb, e0, en] of p) {
      const pos = move(blob.pos.subarray(v0 * 3, (v0 + vn) * 3)), idx = m ? turnOver(blob.idx.subarray(i0, i0 + n)) : blob.idx.subarray(i0, i0 + n), clear = rgb >>> 24 < 250;
      for (let i = 0; i < pos.length; i++) { const k = i % 3, v = pos[i]; if (v < box[k]) box[k] = v; if (v > box[k + 3]) box[k + 3] = v; }
      parts.push({ pos, col: rgb, fl: 0, idx: clear ? NONE : idx, tk: null, glass: clear ? idx : NONE, edge: move(blob.edge.subarray(e0 * 3, (e0 + en) * 3)), ef: 0 });
    }
    return parts.length && box[0] < Infinity ? { parts, box } : null;
  }

  // ---- Rooms and outlines ----

  wallsAt(level) {
    const z = this.doc.z(level) + 0.5;
    return [...(this.lines?.values() || [])].filter(w => (w.z0 < z && w.z1 > z) || this.doc.get(w.id).level === level);
  }
  net(level) {
    let n = this.nets.get(level);
    if (!n) this.nets.set(level, n = network(this.wallsAt(level).filter(w => this.doc.get(w.id).bounding !== false), this.doc.of('separator').filter(s => s.level === level)));
    return n;
  }
  regionOf(e) { return e.poly && e.mesh ? { poly: e.poly, holes: e.holes || [], area: Math.abs(area(e.poly)), perimeter: perimeter(e.poly) } : regionAt(e.at, this.net(e.level)) || (e.poly ? { poly: ccw(e.poly), holes: [], area: Math.abs(area(e.poly)), perimeter: perimeter(e.poly) } : null); }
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
    if (!g || g.room) return 0;
    if (g.vol === undefined) g.vol = Math.abs(g.parts.reduce((s, p) => s + volumeOf(p), 0));
    return g.vol;
  }
  /** Length, area and the like, for the palette and schedules. */
  facts(e) {
    const f = {}, t = this.doc.typeOf(e);
    switch (e.cat) {
      case 'wall': { f.length = dist(e.a, e.b); f.volume = this.volume(e.id); f.width = e.thick || this.thickness(t); f.area = t.kind === 'curtain' ? f.length * (this.topOf(e) - this.z(e)) : f.volume / f.width; break; }
      case 'floor': case 'ceiling': { const holes = [...(e.holes || []), ...(e.cat === 'floor' ? this.wells(e) : [])]; f.area = Math.abs(area(e.poly)) - holes.reduce((s, h) => s + Math.abs(area(h)), 0); f.perimeter = perimeter(e.poly); f.width = this.thickness(t); f.volume = e.mesh ? this.volume(e.id) : f.area * f.width; break; }
      case 'roof': { if (!e.poly) { f.volume = this.volume(e.id); break; } const s = this.roofOf(e); f.area = Math.abs(area(s.eaves)) * (s.strips ? Math.sqrt(1 + s.slope ** 2) : 1); f.volume = Math.abs(area(s.eaves)) * s.up; f.width = this.thickness(t); break; }
      case 'room': { const r = this.regions.get(e.id); if (r) { f.area = r.area; f.perimeter = r.perimeter; f.volume = r.area * this.roomHeight(e, r); } break; }
      case 'beam': f.length = Math.hypot(dist(e.a, e.b), (e.zb || 0) - (e.za || 0)); f.volume = this.volume(e.id); break;
      case 'column': f.length = this.topOf(e) - this.z(e); f.volume = this.volume(e.id); break;
      case 'stair': { if (e.mesh) break; const s = this.stairOf(e); f.risers = s.n; f.riser = s.r; f.going = s.g; break; }
      case 'railing': if (e.pts) f.length = e.pts.reduce((s, p, i) => i ? s + dist(p, e.pts[i - 1]) : 0, 0); break;
      default: if (e.mesh) f.volume = this.volume(e.id);
    }
    return f;
  }
  roomHeight(e, r) {
    if (e.h) return e.h;
    const z = this.doc.z(e.level), c = this.doc.of('ceiling').find(c => c.level === e.level && c.poly && inside(e.at, c.poly));
    if (c) return this.z(c) - z;
    void r;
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
const turnOver = idx => { const o = idx.slice(); for (let i = 0; i < o.length; i += 3) { const t = o[i + 1]; o[i + 1] = o[i + 2]; o[i + 2] = t; } return o; };
const centre = r => { const [x0, y0, x1, y1] = bounds(r); return [(x0 + x1) / 2, (y0 + y1) / 2]; };
export { rgba };
