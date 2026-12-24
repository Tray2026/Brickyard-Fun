// Looking at the model. A flat camera serves plans, elevations and sections;
// a perspective one serves 3D. Both answer the same questions: where does this
// point land on screen, and what line in space lies under this pixel?

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mad3 = (a, d, k) => [a[0] + d[0] * k, a[1] + d[1] * k, a[2] + d[2] * k];
export const V3 = { dot: dot3, cross: cross3, norm: norm3, mad: mad3 };

export class FlatCam {
  /** R and U are the page's right and up; F looks into it; O is a point on the page. */
  constructor(R, U, F, O) {
    Object.assign(this, { R, U, F, O, flat: true, x: 0, y: 0, ppm: 40, w: 100, h: 100, near: 0, far: 200 });
    this.mirror = dot3(cross3(R, U), F) > 0; // looking up at a ceiling, but drawn as if from above
  }
  /** Page coordinates in metres of a point, and the point for a page position. */
  page(p) { const v = [p[0] - this.O[0], p[1] - this.O[1], (p[2] || 0) - this.O[2]]; return [dot3(v, this.R), dot3(v, this.U), dot3(v, this.F)]; }
  world(x, y, d = 0) { return [0, 1, 2].map(i => this.O[i] + this.R[i] * x + this.U[i] * y + this.F[i] * d); }
  toScreen(p) { const q = this.page(p); return [(q[0] - this.x) * this.ppm + this.w / 2, this.h / 2 - (q[1] - this.y) * this.ppm, q[2]]; }
  pageAt(sx, sy) { return [this.x + (sx - this.w / 2) / this.ppm, this.y - (sy - this.h / 2) / this.ppm]; }
  ray(sx, sy) { const [x, y] = this.pageAt(sx, sy); return { o: this.world(x, y), d: this.F }; }
  pan(dx, dy) { this.x -= dx / this.ppm; this.y += dy / this.ppm; }
  zoom(k, sx = this.w / 2, sy = this.h / 2) {
    const [a, b] = this.pageAt(sx, sy);
    this.ppm = Math.min(6000, Math.max(0.2, this.ppm * k));
    const [c, d] = this.pageAt(sx, sy);
    this.x += a - c; this.y += b - d;
  }
  fit([x0, y0, x1, y1], margin = 0.12) {
    const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
    this.x = (x0 + x1) / 2; this.y = (y0 + y1) / 2;
    this.ppm = Math.min(400, Math.min(this.w / w, this.h / h) * (1 - 2 * margin));
  }
  pxPerM() { return this.ppm; }
  matrix() {
    const sx = 2 * this.ppm / this.w, sy = 2 * this.ppm / this.h, sz = 2 / (this.far - this.near), { R, U, F, O } = this;
    const tx = -dot3(O, R) - this.x, ty = -dot3(O, U) - this.y, tz = -dot3(O, F) - this.near;
    return new Float32Array([R[0] * sx, U[0] * sy, F[0] * sz, 0, R[1] * sx, U[1] * sy, F[1] * sz, 0, R[2] * sx, U[2] * sy, F[2] * sz, 0, tx * sx, ty * sy, tz * sz - 1, 1]);
  }
  get eye() { return mad3(this.world(this.x, this.y), this.F, -1000); }
  save() { return { x: this.x, y: this.y, ppm: this.ppm }; }
  load(s) { if (s) Object.assign(this, { x: s.x, y: s.y, ppm: s.ppm }); }
}

const HIGHEST = 100 * Math.PI / 180, clampPitch = v => Math.max(-1.5, Math.min(1.5, v));

export class OrbitCam {
  constructor() { Object.assign(this, { t: [0, 0, 1], yaw: Math.PI / 4, pitch: 0.5, dist: 25, wide: null, ortho: false, w: 100, h: 100, near: 0.05, far: 500, mirror: false }); this.aim(); }
  /** yaw turns about z (0 looks north); pitch is how far down it looks. */
  aim() {
    const c = Math.cos(this.pitch), s = Math.sin(this.pitch);
    this.F = [-Math.sin(this.yaw) * c, Math.cos(this.yaw) * c, -s];
    this.R = [Math.cos(this.yaw), Math.sin(this.yaw), 0];
    this.U = cross3(this.R, this.F);
    this.eye = mad3(this.t, this.F, -this.dist);
  }
  /** From top to bottom, as an angle. One that stands somewhere, as in a camera view, has an angle from side to side, `wide`, which stays as it is however the window is shaped. */
  get fov() { return this.wide ? 2 * Math.atan(Math.min(Math.tan(HIGHEST / 2), Math.tan(this.wide / 2) * this.h / this.w)) : 40 * Math.PI / 180; }
  /** Stand at `eye` and look at `at`. */
  stand(eye, at, wide) {
    const d = [0, 1, 2].map(i => at[i] - eye[i]), l = Math.hypot(...d), flat = Math.hypot(d[0], d[1]);
    Object.assign(this, { wide, ortho: false, dist: Math.max(0.3, l), pitch: l > 1e-6 ? clampPitch(Math.atan2(-d[2], flat)) : 0 });
    if (flat > 1e-6) this.yaw = Math.atan2(-d[0], d[1]);
    this.from(eye);
  }
  from(eye) { this.aim(); this.t = mad3(eye, this.F, this.dist); this.aim(); }
  /** Turn one's head: what is under the finger goes with it. */
  look(dx, dy) { const { eye } = this; this.yaw += dx / this.k; this.pitch = clampPitch(this.pitch - dy / this.k); this.from(eye); }
  /** Walk towards a pixel, or back from it, at the same height. */
  walk(k, sx, sy, at) {
    const { d } = this.ray(sx, sy), l = Math.hypot(d[0], d[1]), far = at ? Math.hypot(...[0, 1, 2].map(i => at[i] - this.eye[i])) : this.dist, s = Math.log(k) * Math.max(1.2, Math.min(8, far));
    this.from(l > 0.2 ? [this.eye[0] + d[0] / l * s, this.eye[1] + d[1] / l * s, this.eye[2]] : mad3(this.eye, d, s));
  }
  get k() { return this.h / 2 / Math.tan(this.fov / 2); }
  pxPerM(p = this.t) { const d = this.ortho ? this.dist : Math.max(0.05, dot3([p[0] - this.eye[0], p[1] - this.eye[1], p[2] - this.eye[2]], this.F)); return this.k / d; }
  toScreen(p) {
    const v = [p[0] - this.eye[0], p[1] - this.eye[1], (p[2] || 0) - this.eye[2]], z = dot3(v, this.F), d = this.ortho ? this.dist : z;
    if (!this.ortho && z < 0.02) return [NaN, NaN, z];
    return [this.w / 2 + dot3(v, this.R) / d * this.k, this.h / 2 - dot3(v, this.U) / d * this.k, z];
  }
  ray(sx, sy) {
    const a = (sx - this.w / 2) / this.k, b = (this.h / 2 - sy) / this.k;
    if (this.ortho) return { o: mad3(mad3(mad3(this.eye, this.R, a * this.dist), this.U, b * this.dist), this.F, -500), d: this.F };
    return { o: this.eye, d: norm3(mad3(mad3(this.F, this.R, a), this.U, b)) };
  }
  orbit(dx, dy, about) {
    if (about && !this.ortho) {
      // Turn about the point under the finger: keep it where it is on screen.
      const before = this.toScreen(about);
      this.yaw -= dx; this.pitch = Math.max(-1.5, Math.min(1.5707, this.pitch + dy)); this.aim();
      const after = this.toScreen(about);
      if (isFinite(before[0]) && isFinite(after[0])) { const s = 1 / this.pxPerM(about); this.t = mad3(mad3(this.t, this.R, (after[0] - before[0]) * s), this.U, -(after[1] - before[1]) * s); }
    } else { this.yaw -= dx; this.pitch = Math.max(-1.5, Math.min(1.5707, this.pitch + dy)); }
    this.aim();
  }
  pan(dx, dy, at) { const s = 1 / this.pxPerM(at); this.t = mad3(mad3(this.t, this.R, -dx * s), this.U, dy * s); this.aim(); }
  zoom(k, sx = this.w / 2, sy = this.h / 2, at) {
    if (this.wide) { this.walk(k, sx, sy, at); return; }
    const d = Math.min(20000, Math.max(0.3, this.dist / k)), f = d / this.dist;
    // Move towards what is under the pointer.
    const { o, d: dir } = this.ray(sx, sy), z = at ? dot3([at[0] - o[0], at[1] - o[1], at[2] - o[2]], this.F) / dot3(dir, this.F) : this.dist / dot3(dir, this.F), p = mad3(o, dir, z);
    this.t = [0, 1, 2].map(i => p[i] + (this.t[i] - p[i]) * f);
    this.dist = d; this.aim();
  }
  fit(box, margin = 1.1) {
    this.t = [0, 1, 2].map(i => (box[i] + box[i + 3]) / 2);
    let need = 1;
    this.aim();
    const tx = Math.tan(this.fov / 2) * Math.min(4, this.w / this.h), ty = Math.tan(this.fov / 2);
    for (let i = 0; i < 8; i++) {
      const v = [0, 1, 2].map(k => box[(i >> k & 1) * 3 + k] - this.t[k]), z = dot3(v, this.F);
      need = Math.max(need, Math.abs(dot3(v, this.R)) / tx - (this.ortho ? 0 : z), Math.abs(dot3(v, this.U)) / ty - (this.ortho ? 0 : z));
    }
    this.dist = need * margin; this.aim();
  }
  range(box) {
    let n = Infinity, f = 1;
    for (let i = 0; i < 8; i++) { const z = dot3([0, 1, 2].map(k => box[(i >> k & 1) * 3 + k] - this.eye[k]), this.F); n = Math.min(n, z); f = Math.max(f, z); }
    this.far = f * 1.05 + 5; this.near = this.ortho ? Math.min(n - 5, 0) : Math.max(0.05, Math.min(n * 0.9, this.dist), this.far / 20000);
  }
  matrix() {
    const { R, U, F, eye } = this, ty = Math.tan(this.fov / 2), tx = ty * this.w / this.h, n = this.near, f = this.far, e = [-dot3(eye, R), -dot3(eye, U), -dot3(eye, F)];
    if (this.ortho) { const a = 1 / (tx * this.dist), b = 1 / (ty * this.dist), c = 2 / (f - n); return new Float32Array([R[0] * a, U[0] * b, F[0] * c, 0, R[1] * a, U[1] * b, F[1] * c, 0, R[2] * a, U[2] * b, F[2] * c, 0, e[0] * a, e[1] * b, (e[2] - n) * c - 1, 1]); }
    const a = 1 / tx, b = 1 / ty, c = (f + n) / (f - n), d = -2 * f * n / (f - n);
    return new Float32Array([R[0] * a, U[0] * b, F[0] * c, F[0], R[1] * a, U[1] * b, F[1] * c, F[1], R[2] * a, U[2] * b, F[2] * c, F[2], e[0] * a, e[1] * b, e[2] * c + d, e[2]]);
  }
  /** How much further back it stands in an upright window, so that the sides aren't lost. */
  get back() { return this.wide ? 1 : 1 / Math.max(0.2, Math.min(1, this.w / this.h / 1.25 || 1)); }
  save() { return { t: this.t.slice(), yaw: this.yaw, pitch: this.pitch, dist: this.dist / this.back, ortho: this.ortho }; }
  load(s) { if (s) { Object.assign(this, { t: s.t.slice(), yaw: s.yaw, pitch: s.pitch, dist: s.dist * this.back, ortho: !!s.ortho }); this.aim(); } }
}

/** Where a ray meets the plane n·p = c, or null. */
export function rayPlane({ o, d }, n, c) { const k = dot3(d, n); if (Math.abs(k) < 1e-9) return null; const t = (c - dot3(o, n)) / k; return mad3(o, d, t); }
