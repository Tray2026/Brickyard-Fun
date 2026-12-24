// One view on screen: its camera, what it shows, how it cuts the model and how
// it is styled. The document holds the view's settings; this makes them real.
import { FlatCam, OrbitCam, V3, rayPlane } from './camera.js';
import { CATEGORIES, UNCUT, categoryOf } from './catalog.js';
import { Seams, slice } from './cut.js';
import { whole } from './gl.js';
import { HOSTED } from './model.js';
import { theme } from './theme.js';

export const FACING = { n: [0, -1, 0], s: [0, 1, 0], e: [-1, 0, 0], w: [1, 0, 0] }; // which way an elevation looks
export const STYLES = { wire: 'Wireframe', lines: 'Hidden line', shaded: 'Shaded', colours: 'Flat colours' };
export const DETAILS = { coarse: 'Coarse', medium: 'Medium', fine: 'Fine' };
const Z = [0, 0, 1], EDGES_ONLY = new Set(['floor', 'roof', 'ceiling', 'site']);
const ORDER = { floor: 2, stair: 2, roof: 4, column: 5, beam: 5, door: 6, window: 6, opening: 6, ceiling: 1, site: 0 };

/** Where a camera view stands and looks, in space. Its heights are kept from its level, and go with it. */
export function sightOf(doc, v) { const z = doc.z(v.level), up = p => [p[0], p[1], p[2] + z]; return { eye: up(v.eye), at: up(v.look), wide: (v.angle || 65) * Math.PI / 180 }; }
/** The same for a view to keep, from where a 3D view is looking now. */
export function sightNow(doc, cam, level) {
  const z = doc.z(level), r = v => Math.round(v * 1e4) / 1e4, low = p => [r(p[0]), r(p[1]), r(p[2] - z)], tall = Math.tan(cam.fov / 2) * cam.w / cam.h;
  return { eye: low(cam.eye), look: low(cam.t), angle: cam.wide ? Math.round(cam.wide * 1800 / Math.PI) / 10 : Math.round(Math.max(20, Math.min(110, 2 * Math.atan(tall) * 180 / Math.PI))) };
}

export class Pane {
  constructor(app, viewId) { this.app = app; this.state = { rev: 0 }; this.cuts = new Map(); this.seams = new Seams(); this.rect = { x: 0, y: 0, w: 100, h: 100 }; this.show(viewId); }
  get view() { const v = this.app.doc.get(this.viewId) || this.lastView; return this.override ? { ...v, ...this.override } : v; }
  get kind() { return this.view.kind; }
  get flat() { return this.cam.flat; }
  get level() { const v = this.view; return v.level && this.app.doc.has(v.level) ? v.level : this.app.workLevel(); }
  get isPlan() { const k = this.view.kind; return k === 'plan' || k === 'ceiling'; }

  show(id) {
    const { app } = this;
    if (this.cam && this.view) app.cams.set(this.viewId, this.cam.save());
    this.viewId = id; this.lastView = app.doc.get(id);
    this.aimed = null; this.setup(); this.fresh = true;
    if (this.view.eye) { this.toFit = false; return; } // a camera view opens where its camera stands
    const saved = app.cams.get(id) || this.view.cam;
    if (saved && (this.flat ? saved.ppm : saved.t)) this.cam.load(saved); else this.toFit = true;
  }
  /** Set the camera up from the view's own numbers. */
  setup() {
    const { doc } = this.app, v = this.view, old = this.cam, box = this.app.main || [-5, -5, 0, 5, 5, 3];
    let cam;
    this.span = null; // how wide a section is; nothing else has an end to its sides
    if (v.kind === '3d') { cam = old instanceof OrbitCam && !old.wide === !v.eye ? old : new OrbitCam(); if (v.eye) this.aim(cam); }
    else {
      const z = doc.z(v.level);
      if (v.kind === 'plan') { this.cutAt = z + (v.cut ?? 1.2); this.far = this.cutAt - z + (v.depth ?? 0.35); cam = new FlatCam([1, 0, 0], [0, 1, 0], [0, 0, -1], [0, 0, this.cutAt]); }
      else if (v.kind === 'ceiling') { const up = doc.levels().find(l => l.z > z + 1.5); this.cutAt = z + (v.cut ?? 2.1); this.far = (up ? up.z - z : 3) - (v.cut ?? 2.1) + 0.05; cam = new FlatCam([1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, this.cutAt]); }
      else {
        let F, O;
        if (v.kind === 'elevation') {
          F = FACING[v.dir] || FACING.s;
          const c = [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2, 0], half = Math.abs(F[0]) * (box[3] - box[0]) / 2 + Math.abs(F[1]) * (box[4] - box[1]) / 2;
          O = V3.mad(c, F, -(half + (v.back ?? 1.5))); this.far = doc.project.main ? 2 * half + 12 : 1e6; // no further than the building, if other things stand beyond it
        } else {
          const d = V3.norm([v.b[0] - v.a[0], v.b[1] - v.a[1], 0]), s = v.side === -1 ? -1 : 1;
          F = [-d[1] * s, d[0] * s, 0]; O = [...v.a, 0]; this.far = v.far || 1e6;
        }
        const R = V3.cross(F, Z);
        this.cutAt = V3.dot(O, F); cam = new FlatCam(R, Z, F, O);
        if (v.kind === 'section') { const e = V3.dot([v.b[0] - v.a[0], v.b[1] - v.a[1], 0], R); this.span = [Math.min(0, e), Math.max(0, e)]; }
      }
      cam.near = 0; cam.far = Math.max(60, this.far > 1e5 ? 0 : this.far, Math.hypot(box[3] - box[0], box[4] - box[1], box[5] - box[2]) * 3 + 80);
      if (old instanceof FlatCam) cam.load(old.save());
    }
    cam.w = this.rect.w; cam.h = this.rect.h;
    this.cam = cam;
  }
  /** Put the camera where its view says, unless it has been moved since and the view is as it was. */
  aim(cam = this.cam, again) {
    const s = sightOf(this.app.doc, this.view), key = JSON.stringify(s);
    if (this.aimed === key && !again) return;
    this.aimed = key; cam.stand(s.eye, s.at, s.wide);
  }
  /** Whether one has walked or looked away from where the camera stands. */
  get strayed() {
    if (this.flat || !this.view.eye) return false;
    const c = new OrbitCam(), s = sightOf(this.app.doc, this.view); c.stand(s.eye, s.at, s.wide);
    return Math.hypot(...[0, 1, 2].map(i => c.eye[i] - this.cam.eye[i])) > 1e-3 || V3.dot(c.F, this.cam.F) < 1 - 1e-7;
  }
  resize(r) {
    const same = this.rect.w === r.w && this.rect.h === r.h, was = this.flat ? null : this.cam.save();
    this.rect = r; this.cam.w = r.w; this.cam.h = r.h;
    if (!same) { if (was) this.cam.load(was); this.app.invalidate(); }
    if (this.toFit && r.w > 40) this.fit();
  }

  /** The part of the model this view is about, in page coordinates. */
  extents(all) {
    const { model, doc } = this.app, b = all ? model.box : this.app.main;
    if (!b) return this.isPlan || !this.flat ? [-8, -6, 8, 6] : [-8, -1, 8, 7];
    const out = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) { const [x, y] = this.cam.page([b[(i & 1) * 3], b[(i >> 1 & 1) * 3 + 1], b[(i >> 2) * 3 + 2]]); out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], y); out[2] = Math.max(out[2], x); out[3] = Math.max(out[3], y); }
    if (this.isPlan && !this.view.crop) for (const g of doc.of('grid')) for (const p of [g.a, g.b]) { out[0] = Math.min(out[0], p[0]); out[1] = Math.min(out[1], p[1]); out[2] = Math.max(out[2], p[0]); out[3] = Math.max(out[3], p[1]); }
    else if (this.span) { out[0] = this.span[0]; out[2] = this.span[1]; }
    if (!this.isPlan) { const z = doc.levels(); if (z.length) { out[1] = Math.min(out[1], z[0].z); out[3] = Math.max(out[3], z[z.length - 1].z + 0.5); } const w = out[2] - out[0]; out[0] -= w * 0.03; out[2] += w * 0.1; }
    if (this.view.crop) return this.view.crop.slice();
    return out;
  }
  /** Fit to a box, or to the building. Asked for again, that takes in whatever stands far from it too. */
  fit(box, again) {
    this.toFit = false;
    if (this.view.eye && !box) { this.aim(this.cam, true); this.app.invalidate(); return; }
    const seen = () => JSON.stringify([this.cam.save(), this.cam.w, this.cam.h]), all = !!again && !!this.app.doc.project.main && this.fitted === seen();
    if (this.flat) {
      const b = box || this.extents(all);
      if (!box && !this.view.crop && this.app.doc.count('grid') && !this.hides('grid')) { b[3] += this.isPlan ? 0.8 : 2; if (this.isPlan) b[2] += 0.8; } // room for the bubbles
      this.cam.fit(b, 0.05);
    }
    else this.cam.fit(box || (all ? this.app.model.box : this.app.main) || [-6, -6, 0, 6, 6, 4], 1.12);
    this.fitted = box || all ? null : seen();
    this.app.invalidate();
  }

  // ---- What is seen ----

  hides(cat) { const v = this.view; return !!v.hide?.includes(cat) || (this.isPlan && v.kind === 'plan' && cat === 'ceiling'); }
  shows(e) { return !this.hides(categoryOf(e, this.app.doc)) && !this.view.hidden?.includes(e.id); }
  depthOf(box) {
    const { F } = this.cam;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 8; i++) { const d = F[0] * box[(i & 1) * 3] + F[1] * box[(i >> 1 & 1) * 3 + 1] + F[2] * box[(i >> 2) * 3 + 2]; if (d < lo) lo = d; if (d > hi) hi = d; }
    const c = V3.dot(this.cam.O, F);
    return [lo - c, hi - c];
  }
  refresh() {
    const { app } = this, { doc, model, sel, hover, temp, tones } = app, v = this.view, hidden = new Set(v.hidden || []), reveal = app.reveal === this, cats = new Map();
    const off = c => { let h = cats.get(c); if (h === undefined) cats.set(c, h = this.hides(c)); return h; };
    app.gl.setState(this.state, id => {
      const e = doc.get(id), g = model.geo.get(id);
      if (!e || !g) return 1;
      const c = categoryOf(e, doc);
      let f = 0;
      if (off(c) || hidden.has(id)) { if (!reveal) return 1; f |= 16; }
      if (temp && (temp.only ? !temp.only.has(id) && !(e.host && temp.only.has(e.host)) : temp.hide.has(id))) return 1;
      if (g.room && !v.fill && !sel.has(id) && hover !== id) return 1;
      if (sel.has(id)) f |= 2; else if (hover === id || app.ghost?.has(id)) f |= 4;
      if (temp?.fade && !temp.fade.has(id)) f |= 8;
      const tone = tones?.get(id);
      if (this.flat) {
        const [lo, hi] = this.depthOf(g.box);
        if (hi <= 1e-4 || (lo > this.far && !(e.cat === 'stair' && this.isPlan))) return 1;
        if (this.isPlan && EDGES_ONLY.has(c)) f |= 64;
        if (e.rough === 'veil') f |= 8;
        if ((UNCUT.has(c) || e.rough === 'veil') && lo < 0) return whole(f, lo, hi);
      }
      if (f & 16) return { f, c: REVEAL };
      if (tone) return { f: f | 16, c: tone };
      return f;
    });
    this.state.rev++;
  }
  /** Slice whatever the cut plane passes through; `ids` limits it to what changed. */
  recut(ids, gone = []) {
    const { app } = this, { doc, model } = app;
    if (!this.flat) return;
    if (!ids) { this.cuts.clear(); this.seams.clear(); ids = model.geo.keys(); }
    const { R, U, F } = this.cam, plan = this.isPlan, c = V3.dot(this.cam.O, F), skip = plan ? 1 : 2, coarse = this.view.detail === 'coarse';
    for (const id of gone) { this.cuts.delete(id); this.seams.drop(id); }
    for (const id of ids) {
      this.cuts.delete(id); this.seams.drop(id);
      const g = model.geo.get(id), e = doc.get(id);
      if (!g || !e || g.room) continue;
      const cat = categoryOf(e, doc);
      if (UNCUT.has(cat) || e.rough === 'veil') continue;
      const [lo, hi] = this.depthOf(g.box);
      if (lo >= 0 || hi <= 0) continue;
      const cut = slice(g, F, c + 1e-5, R, U, skip, model.beds(e, g));
      if (coarse) cut.thin = [];
      const t = doc.typeOf(e), one = { id, w: CATEGORIES[cat]?.w || 1.6, z: t.site ? 0 : e.cat === 'wall' ? (t.use === 'exterior' ? 3 : 1) : ORDER[cat] ?? 3, ...cut };
      this.cuts.set(id, one);
      if (e.cat === 'wall' && plan && !(g.came && t.kind === 'curtain')) this.seams.add(id, one, !g.came && model.footAt(e, this.cutAt)); // the frame of a glass front from a file stands in a wall, and is no part of it
    }
    this.seams.sew();
  }
  pushCuts() {
    const { doc, temp } = this.app, hidden = new Set(this.view.hidden || []);
    this.app.gl.setCuts(this.state, [...this.cuts.values()].filter(c => { const e = doc.get(c.id); return e && !this.hides(categoryOf(e, doc)) && !hidden.has(c.id) && !(temp && (temp.only ? !temp.only.has(c.id) && !(e.host && temp.only.has(e.host)) : temp.hide.has(c.id))); }));
  }

  look() {
    const { app } = this, v = this.view, { gl } = theme, c = { paper: gl.paper, ink: gl.ink, accent: gl.accent };
    c.mode = { wire: 3, lines: 2, shaded: 0, colours: 1 }[v.style] ?? 0;
    c.pattern = v.detail === 'fine' || (v.detail !== 'coarse' && c.mode !== 2);
    c.lineW = 1; c.edgeAlpha = c.mode === 2 ? 0.82 : 0.6;
    if (this.flat) {
      const { F, R } = this.cam;
      Object.assign(c, { cut: true, far: this.far, skip: (this.isPlan ? 1 : 2) | (v.fill && this.isPlan ? 0 : 4), hatch: v.detail === 'coarse' ? 0 : 0.0019 * (v.scale || 100), poche: v.detail === 'coarse' ? 0.62 : 0 });
      const z = this.cam.ppm; c.cutW = Math.max(0.45, Math.min(1, 0.32 + z / 90)); c.lineW = z < 14 ? 0.7 : 1;
      c.sun = this.isPlan ? V3.norm([-0.4, 0.5, 0.9 * -F[2]]) : V3.norm([-F[0] * 0.8 - R[0] * 0.35, -F[1] * 0.8 - R[1] * 0.35, 0.6]);
      if (!this.isPlan) c.fade = this.far > 1e5 ? Math.max(40, this.cam.far * 0.8) : this.far * 3.5;
      // Even an unselected room fill must be there to pick.
      if (this.isPlan && (app.sel.size || app.hover)) c.skip &= ~4;
      const crop = v.crop || (this.span && [this.span[0], v.z0 ?? -1e4, this.span[1], v.z1 ?? 1e4]);
      if (crop) c.crop = cam => { const a = (crop[0] - cam.x) * cam.ppm + cam.w / 2, b = cam.h / 2 - (crop[3] - cam.y) * cam.ppm, d = (crop[2] - cam.x) * cam.ppm + cam.w / 2, e = cam.h / 2 - (crop[1] - cam.y) * cam.ppm; return [a, Math.max(-9, b), d, Math.min(cam.h + 9, e)]; };
    } else {
      const all = app.world(), b = app.doc.project.main || all;
      Object.assign(c, { cut: false, far: 1e9, skip: 2 | 4, sun: app.sun(v), shadows: v.shadows !== false && c.mode === 0, bounds: b, box: v.box || null, sky: gl.sky, pattern: v.detail !== 'coarse' });
      const r = Math.hypot(b[3] - b[0], b[4] - b[1]) * 0.5 + 8, m = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2];
      if (c.mode === 0 && !v.box) c.ground = { rect: [m[0] - r * 3, m[1] - r * 3, m[0] + r * 3, m[1] + r * 3], z: b[2] - 0.004, c: m, r: r * 2.4, shade: 0.22, ink: [0, 0, 0] };
      this.cam.range([Math.min(all[0], m[0] - r), Math.min(all[1], m[1] - r), all[2], Math.max(all[3], m[0] + r), Math.max(all[4], m[1] + r), all[5]]);
    }
    return c;
  }
  draw() { this.lastLook = this.look(); this.app.gl.draw(this.rect, this.cam, this.lastLook, this.state); }

  // ---- Pointing ----

  /** Pixel → point on the plane we are working on: the floor in plan and 3D, the page elsewhere. */
  pointAt(sx, sy, z) {
    const ray = this.cam.ray(sx, sy);
    if (this.isPlan) return [...ray.o.slice(0, 2), z ?? this.app.doc.z(this.level)];
    if (this.flat) return ray.o;
    const hit = rayPlane(ray, Z, z ?? this.app.doc.z(this.level));
    if (!hit) return null;
    const ahead = V3.dot([hit[0] - ray.o[0], hit[1] - ray.o[1], hit[2] - ray.o[2]], ray.d);
    return ahead > 0 && ahead < 5000 ? hit : null;
  }
  pick(sx, sy, r) {
    const { app } = this, { doc } = app;
    if (!this.lastLook) return [];
    const hits = app.gl.pick(this.cam, { ...this.lastLook, crop: null }, this.state, sx, sy, r);
    // Doors and windows before the walls they sit in; then whatever is nearest.
    return hits.map(h => ({ ...h, e: doc.get(h.id) })).filter(h => h.e).sort((a, b) => (a.d + (HOSTED.has(a.e.cat) ? -3 : a.e.cat === 'room' ? 6 : 0)) - (b.d + (HOSTED.has(b.e.cat) ? -3 : b.e.cat === 'room' ? 6 : 0)));
  }
  /** The point on the model under a pixel, or on the working level if there is none. */
  hitPoint(sx, sy) {
    const m = this.memo;
    if (m && Math.hypot(m.x - sx, m.y - sy) < 6 && performance.now() - m.t < 400) { m.t = performance.now(); return m.p; }
    const ray = this.cam.ray(sx, sy), hit = this.pick(sx, sy, 2)[0];
    let p = null;
    if (hit) { const g = this.app.model.geo.get(hit.id), t = g && rayGeo(ray, g); if (t < Infinity) p = V3.mad(ray.o, ray.d, t); }
    if (!p && !this.flat) p = this.pointAt(sx, sy);
    this.memo = { x: sx, y: sy, p, t: performance.now(), id: hit?.id };
    return p;
  }
  close() { this.app.gl.freeState(this.state); }
}
const REVEAL = [208, 63, 122];

/** How far along a ray it meets an element's surface. */
export function rayGeo({ o, d }, geo) {
  let best = Infinity;
  for (const g of geo.parts) for (const idx of [g.idx, g.glass]) {
    const { pos } = g;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const e1x = pos[b] - pos[a], e1y = pos[b + 1] - pos[a + 1], e1z = pos[b + 2] - pos[a + 2], e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
      const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-12) continue;
      const k = 1 / det, tx = o[0] - pos[a], ty = o[1] - pos[a + 1], tz = o[2] - pos[a + 2], u = (tx * px + ty * py + tz * pz) * k;
      if (u < -1e-6 || u > 1 + 1e-6) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) * k;
      if (v < -1e-6 || u + v > 1 + 1e-6) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * k;
      if (t > 1e-4 && t < best) best = t;
    }
  }
  return best;
}
