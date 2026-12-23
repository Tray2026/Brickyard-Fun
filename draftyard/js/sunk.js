// Lines that can't be seen because of a roof, a floor or a wall. A wall often runs
// up into the roof and ends a finger's breadth under its top, or it ends where the
// roof begins. From across the street a pixel is wider than that, so nothing the
// renderer can measure says that the line is under the roof and not on it, and it
// shows through. It is worked out here from the solids themselves. What lies inside
// one is left out while that is shown, but for the lines where two things meet: the
// foot of a wall a little way into the floor. What is close under one is left out
// while that is shown and looked at from above.
import { categoryOf } from './catalog.js';
import { Grid } from './geom.js';
import { PLANONLY, finishOf } from './mesh.js';

const DEEP = 0.002; // metres: anything less far inside than this is on the surface
const STEP = 0.1, MOST = 100; // metres between the places where a line is looked at, and how many of them at most
const CRUMB = 0.01; // metres: a piece shorter than this goes with the one beside it
const SEAM = 0.1, SIX = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]; // metres from where two things meet to a line that marks it, at most
const UNDER = 0.6, CLOSE = 0.1; // metres under a roof or a floor that count as close to it, and as right under it
const SOLIDS = new Set(['roof', 'floor', 'wall']), LIDS = new Set(['roof', 'floor']), VEIL = 15; // the finish of a shape nobody knows

/** Which side of the line from p to q a point is on. From q to p gives exactly the opposite, so of two faces that share an edge one has the point. */
function side(px, py, qx, qy, x, y) {
  return px < qx || (px === qx && py < qy) ? ((qx - px) * (y - py) - (qy - py) * (x - px) >= 0 ? 1 : -1) : ((px - qx) * (y - qy) - (py - qy) * (x - qx) >= 0 ? -1 : 1);
}

/**
 * The inside of a solid: what is above a point, counted as in or out, says whether the point is in it. One that is
 * `torn`, with faces missing, has an inside only where as many of its faces look up as down.
 */
export class Body {
  constructor(parts, torn = false) {
    this.torn = torn;
    // Of each face that isn't upright: its corners seen from above, its plane as z = a·x + b·y + c, and 1 if it looks up or -1 if down.
    const t = [];
    for (const { pos, idx, fl } of parts) for (let i = 0; i < idx.length; i += 3) {
      if ((typeof fl === 'number' ? fl : fl?.[idx[i]]) & PLANONLY) continue;
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3, x = pos[a], y = pos[a + 1], z = pos[a + 2];
      const ux = pos[b] - x, uy = pos[b + 1] - y, uz = pos[b + 2] - z, vx = pos[c] - x, vy = pos[c + 1] - y, vz = pos[c + 2] - z, k = ux * vy - uy * vx;
      if (Math.abs(k) < 1e-9) continue;
      const p = (uz * vy - uy * vz) / k, q = (ux * vz - uz * vx) / k;
      t.push(x, y, pos[b], pos[b + 1], pos[c], pos[c + 1], p, q, z - p * x - q * y, k > 0 ? 1 : -1);
    }
    this.t = new Float64Array(t);
    const n = t.length / 10, box = this.box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i += 10) for (let k = 0; k < 6; k++) { const e = k & 1, v = t[i + k]; if (v < box[e]) box[e] = v; if (v > box[e + 2]) box[e + 2] = v; }
    // A chequerboard over it says which faces are above each field.
    const w = Math.max(1e-3, box[2] - box[0]), h = Math.max(1e-3, box[3] - box[1]), c = Math.sqrt(w * h / Math.max(1, n / 2));
    this.nx = Math.min(128, Math.max(1, Math.ceil(w / c))); this.ny = Math.min(128, Math.max(1, Math.ceil(h / c)));
    this.sx = this.nx / w; this.sy = this.ny / h;
    this.cells = Array.from({ length: this.nx * this.ny }, () => []);
    const at = (v, k) => Math.min((k ? this.ny : this.nx) - 1, Math.max(0, Math.floor((v - box[k]) * (k ? this.sy : this.sx))));
    for (let i = 0; i < t.length; i += 10) {
      const x1 = at(Math.max(t[i], t[i + 2], t[i + 4]), 0), y1 = at(Math.max(t[i + 1], t[i + 3], t[i + 5]), 1);
      for (let y = at(Math.min(t[i + 1], t[i + 3], t[i + 5]), 1); y <= y1; y++) for (let x = at(Math.min(t[i], t[i + 2], t[i + 4]), 0); x <= x1; x++) this.cells[y * this.nx + x].push(i);
    }
  }
  has(x, y, z) {
    const { t, box, torn } = this;
    if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) return false;
    let n = 0, all = 0;
    for (const i of this.cells[Math.min(this.ny - 1, Math.floor((y - box[1]) * this.sy)) * this.nx + Math.min(this.nx - 1, Math.floor((x - box[0]) * this.sx))]) {
      const above = t[i + 6] * x + t[i + 7] * y + t[i + 8] > z, up = t[i + 9];
      if (!above && !torn) continue;
      if (side(t[i], t[i + 1], t[i + 2], t[i + 3], x, y) === up && side(t[i + 2], t[i + 3], t[i + 4], t[i + 5], x, y) === up && side(t[i + 4], t[i + 5], t[i], t[i + 1], x, y) === up) { all += up; if (above) n += up; }
    }
    return n > 0 && (!torn || !all);
  }
  /** How far above a point the body begins, or Infinity if it doesn't, or if the point is in it. */
  above(x, y, z) {
    const { t, box } = this;
    if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) return Infinity;
    let first = Infinity, up = 1;
    for (const i of this.cells[Math.min(this.ny - 1, Math.floor((y - box[1]) * this.sy)) * this.nx + Math.min(this.nx - 1, Math.floor((x - box[0]) * this.sx))]) {
      const h = t[i + 6] * x + t[i + 7] * y + t[i + 8] - z, d = t[i + 9];
      if (h < -DEEP || h >= first) continue;
      if (side(t[i], t[i + 1], t[i + 2], t[i + 3], x, y) === d && side(t[i + 2], t[i + 3], t[i + 4], t[i + 5], x, y) === d && side(t[i + 4], t[i + 5], t[i], t[i + 1], x, y) === d) { first = h; up = d; }
    }
    return up < 0 ? Math.max(0, first) : Infinity;
  }
  /** Where its underside ends, seen from above, and how steep that is at most: {rim: [x0, y0, x1, y1…], tilt}. */
  get below() {
    if (this.lid) return this.lid;
    const { t } = this, sides = new Map(), rim = []; let tilt = 0;
    for (let i = 0; i < t.length; i += 10) {
      if (t[i + 9] > 0) continue;
      const [a, b, c] = [0, 2, 4].map(k => { const x = t[i + k], y = t[i + k + 1]; return [x, y, Math.round(x * 1e4) + ',' + Math.round(y * 1e4) + ',' + Math.round((t[i + 6] * x + t[i + 7] * y + t[i + 8]) * 1e3)]; });
      tilt = Math.max(tilt, Math.hypot(t[i + 6], t[i + 7]));
      for (const [p, q] of [[a, b], [b, c], [c, a]]) { const back = q[2] + '|' + p[2]; if (sides.has(back)) sides.delete(back); else sides.set(p[2] + '|' + q[2], [p[0], p[1], q[0], q[1]]); }
    }
    for (const s of sides.values()) rim.push(...s);
    return this.lid = { rim, tilt };
  }
  /** Whether a point is well inside, not on the surface. */
  deep(x, y, z) { const d = DEEP; return this.has(x, y, z + d) && this.has(x, y, z - d) && this.has(x + d, y, z) && this.has(x - d, y, z) && this.has(x, y + d, z) && this.has(x, y - d, z); }
}

/** The stretches of the line from a to b that lie inside a body, as shares of its length. `box` is the body's. */
export function stretches(body, box, a, b) {
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...v);
  // No need to look where it is outside the box.
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(v[k]) < 1e-9) { if (a[k] < box[k] || a[k] > box[k + 3]) return []; continue; }
    const p = (box[k] - a[k]) / v[k], q = (box[k + 3] - a[k]) / v[k];
    t0 = Math.max(t0, Math.min(p, q)); t1 = Math.min(t1, Math.max(p, q));
  }
  if (t1 < t0 || L < 1e-6) return [];
  const at = t => body.deep(a[0] + v[0] * t, a[1] + v[1] * t, a[2] + v[2] * t), n = Math.min(MOST, Math.max(2, Math.ceil((t1 - t0) * L / STEP))), out = [];
  let was = at(t0), from = t0;
  for (let i = 1; i <= n; i++) {
    const t = t0 + (t1 - t0) * i / n, now = at(t);
    if (now === was) continue;
    let lo = t0 + (t1 - t0) * (i - 1) / n, hi = t;
    while ((hi - lo) * L > 5e-4) { const m = (lo + hi) / 2; if (at(m) === was) lo = m; else hi = m; }
    if (now) from = hi; else out.push([from, lo]);
    was = now;
  }
  if (was) out.push([from, t1]);
  // Crumbs go with what is beside them.
  const c = CRUMB / L, all = [];
  for (const s of out) { if (s[0] < c) s[0] = 0; if (s[1] > 1 - c) s[1] = 1; const l = all[all.length - 1]; if (l && s[0] - l[1] < c) l[1] = s[1]; else all.push(s); }
  return all.filter(s => s[1] - s[0] >= Math.min(1, c));
}

/**
 * Whether a line inside a body runs along where its own element comes out of that: at this point of it the nearest way
 * out to a side, if it is near, ends at the element. `v` is the line's direction, at any length.
 */
function seam(body, own, v, [x, y, z]) {
  let far = SEAM, way = null;
  for (const d of SIX) {
    if (Math.abs(d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) > 0.7 * Math.hypot(...v)) continue; // along the line itself: that is where it goes in
    if (body.has(x + d[0] * far, y + d[1] * far, z + d[2] * far)) continue;
    let lo = 0, hi = far;
    for (let i = 0; i < 7; i++) { const m = (lo + hi) / 2; if (body.has(x + d[0] * m, y + d[1] * m, z + d[2] * m)) lo = m; else hi = m; }
    far = hi; way = d;
  }
  if (!way) return false;
  const e = 2 * DEEP, k = far + e, [p, q, r] = [x + way[0] * k, y + way[1] * k, z + way[2] * k];
  return SIX.some(d => own.has(p + d[0] * e, q + d[1] * e, r + d[2] * e));
}

/** How near two lines come to each other in plan, squared; 0 if they cross. */
function gap(ax, ay, bx, by, cx, cy, dx, dy) {
  const turn = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  if (turn(ax, ay, bx, by, cx, cy) * turn(ax, ay, bx, by, dx, dy) < 0 && turn(cx, cy, dx, dy, ax, ay) * turn(cx, cy, dx, dy, bx, by) < 0) return 0;
  const off = (px, py, qx, qy, rx, ry) => { const ux = qx - px, uy = qy - py, l = ux * ux + uy * uy, t = l ? Math.min(1, Math.max(0, ((rx - px) * ux + (ry - py) * uy) / l)) : 0, x = px + ux * t - rx, y = py + uy * t - ry; return x * x + y * y; };
  return Math.min(off(cx, cy, dx, dy, ax, ay), off(cx, cy, dx, dy, bx, by), off(ax, ay, bx, by, cx, cy), off(ax, ay, bx, by, dx, dy));
}
/**
 * From how steep above a body hides the line from a to b that lies under it: 1 from anywhere above, 255 from straight
 * above, and 0 if it doesn't. The way from the line to the eye must meet the body before it is out past its edge.
 */
export function under(body, a, b) {
  const m = [0, 1, 2].map(k => (a[k] + b[k]) / 2), up = Math.max(body.above(...m), body.above(...a), body.above(...b));
  if (up > UNDER) return 0;
  const { rim, tilt } = body.below, far = 3; let near = far * far;
  for (let i = 0; i < rim.length; i += 4) near = Math.min(near, gap(a[0], a[1], b[0], b[1], rim[i], rim[i + 1], rim[i + 2], rim[i + 3]));
  if (near < 2.5e-5) return 0; // on its edge, where it can be seen
  const steep = (up < 2 * DEEP ? 0 : (up + tilt * Math.hypot(b[0] - a[0], b[1] - a[1]) / 4) / Math.sqrt(near)) + (tilt < 0.01 ? 0 : tilt);
  const k = 1 + Math.ceil(254 * steep / Math.hypot(1, steep));
  return k > 253 ? 0 : k;
}

/** The stretches of the line from a to b, between two shares of its length, that keep at least r from an edge, seen from above. */
function clear(rim, a, b, r, t0, t1) {
  const vx = b[0] - a[0], vy = b[1] - a[1], vv = vx * vx + vy * vy, near = [], out = [];
  for (let i = 0; i < rim.length; i += 4) {
    const cx = rim[i] - a[0], cy = rim[i + 1] - a[1], ex = rim[i + 2] - a[0], ey = rim[i + 3] - a[1], dx = ex - cx, dy = ey - cy, l = Math.hypot(dx, dy) || 1e-9;
    if (Math.min(cx, ex) > Math.max(0, vx) + r || Math.max(cx, ex) < Math.min(0, vx) - r || Math.min(cy, ey) > Math.max(0, vy) + r || Math.max(cy, ey) < Math.min(0, vy) - r) continue;
    // What is within r of a piece of the edge is one stretch: round its ends, and alongside it.
    let lo = Infinity, hi = -Infinity, s0 = -Infinity, s1 = Infinity;
    for (const [x, y] of [[cx, cy], [ex, ey]]) { const m = (x * vx + y * vy) / vv, h = r * r - (x - m * vx) ** 2 - (y - m * vy) ** 2; if (h >= 0) { const w = Math.sqrt(h / vv); lo = Math.min(lo, m - w); hi = Math.max(hi, m + w); } }
    for (const [p, q, from, to] of [[(vx * dx + vy * dy) / l, (cx * dx + cy * dy) / l, 0, l], [(vx * dy - vy * dx) / l, (cx * dy - cy * dx) / l, -r, r]]) {
      if (Math.abs(p) < 1e-9) { if (-q < from || -q > to) s1 = -Infinity; continue; }
      const g = (from + q) / p, h = (to + q) / p; s0 = Math.max(s0, Math.min(g, h)); s1 = Math.min(s1, Math.max(g, h));
    }
    if (s1 >= s0) { lo = Math.min(lo, s0); hi = Math.max(hi, s1); }
    if (hi > t0 && lo < t1) near.push([lo, hi]);
  }
  let t = t0;
  for (const [lo, hi] of near.sort((p, q) => p[0] - q[0])) { if (lo > t) out.push([t, Math.min(lo, t1)]); t = Math.max(t, hi); }
  if (t < t1) out.push([t, t1]);
  return out;
}
/** The stretches of a line that lies under a body here and there, without what is near its edge: [[from, to, steep]], the last as `under` has it. */
export function beneath(body, a, b) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), at = t => a.map((v, k) => v + (b[k] - v) * t), whole = under(body, a, b), out = [];
  if (whole === 1 || L < 5 * CRUMB) return whole ? [[0, 1, whole]] : [];
  const { rim } = body.below;
  for (const [s, e] of clear(rim, a, b, CRUMB, 0, 1)) {
    const up = body.above(...at((s + e) / 2));
    if (up > UNDER) continue;
    for (const [u, v] of up < 2 * DEEP ? [[s, e]] : clear(rim, a, b, Math.max(CRUMB, 2.5 * up), s, e)) { const k = (v - u) * L > CRUMB && under(body, at(u), at(v)); if (k) out.push([u, v, k]); }
  }
  return out.length || !whole ? out : [[0, 1, whole]];
}

const flat = b => [b[0], b[1], b[3], b[4]];
const meet = (a, b, d = 0) => a[0] < b[3] - d && b[0] < a[3] - d && a[1] < b[4] - d && b[1] < a[4] - d && a[2] < b[5] - d && b[2] < a[5] - d;

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Keeps track of which lines of a model lie inside other things. */
export class Sunk {
  constructor(model) { this.model = model; this.solids = new Map(); this.near = new Grid(5); this.last = new Map(); }

  /** What of an element others can lie in, or null. */
  solid(id) {
    const { doc, geo } = this.model, e = doc.get(id), g = geo.get(id);
    if (!e || !g || !g.box || g.room || e.rough || !SOLIDS.has(categoryOf(e, doc))) return null;
    const parts = g.parts.filter(p => p.idx.length && finishOf(typeof p.fl === 'number' ? p.fl : p.fl[p.idx[0]]) !== VEIL);
    if (!parts.length) return null;
    const [x0, y0, z0, ...top] = g.box, lid = LIDS.has(categoryOf(e, doc));
    return { box: g.box, reach: lid ? [x0, y0, z0 - UNDER, ...top] : g.box, lid, parts, torn: !!g.open, body: null };
  }

  /**
   * Look again at what was built or has gone, and at what is around it. Gives [[id, lines]] for all that was built and
   * for whatever else has other lines to draw now: per part {edge, ef, over, from}, or null where its own will do.
   */
  update(built, gone = []) {
    const { geo } = this.model, look = new Set(built), about = [], out = [];
    const drop = id => { const s = this.solids.get(id); if (s) { this.solids.delete(id); this.near.remove(flat(s.box), id); about.push(s.reach); } };
    for (const id of gone) { drop(id); this.last.delete(id); }
    for (const id of look) {
      drop(id);
      const s = this.solid(id);
      if (s) { this.solids.set(id, s); this.near.add(flat(s.box), id); about.push(s.reach); }
    }
    const tell = (id, g, always) => {
      const was = this.last.get(id), now = g && this.lines(id, g);
      if (now) this.last.set(id, now); else this.last.delete(id);
      if (always || (was || now) && !(was && now && now.every((p, k) => p === was[k] || (p.over && was[k].over && same(p.over, was[k].over) && same(p.from, was[k].from) && same(p.edge, was[k].edge))))) out.push([id, now || null]);
    };
    for (const id of look) tell(id, geo.get(id), true);
    if (look.size < geo.size && about.length) for (const [id, g] of geo) if (!look.has(id) && g.box && about.some(b => meet(b, g.box))) tell(id, g, false);
    return out;
  }

  /**
   * The lines of an element, cut where they enter or leave something: per part {edge, ef, over, from}. `over` names what
   * hides each, or is 0; `from` says from how steep above it does, as `under` has it, or 0 for from anywhere.
   */
  lines(id, g) {
    if (g.room || !g.box) return null;
    const by = [...this.near.near(flat(g.box))].filter(o => o !== id && meet(this.solids.get(o).reach, g.box, DEEP)).sort((a, b) => a - b).map(o => [o, this.solids.get(o)]);
    if (!by.length) return null;
    const mine = this.solids.get(id) || { parts: g.parts, torn: !!g.open, body: null };
    let any = false;
    const parts = g.parts.map(p => {
      const n = p.edge.length / 6, cut = new Map();
      for (const pass of ['in', 'under']) for (const [o, s] of by) {
        if (pass === 'under' ? !s.lid : !meet(s.box, g.box, DEEP)) continue;
        const B = pass === 'in' ? s.box : s.reach, body = s.body ||= new Body(s.parts, s.torn);
        for (let i = 0; i < n; i++) {
          if ((typeof p.ef === 'number' ? p.ef : p.ef[i]) & PLANONLY) continue; // a sign on a plan, not a thing
          const k = i * 6, x0 = p.edge[k], y0 = p.edge[k + 1], z0 = p.edge[k + 2], x1 = p.edge[k + 3], y1 = p.edge[k + 4], z1 = p.edge[k + 5];
          if ((x0 < B[0] && x1 < B[0]) || (x0 > B[3] && x1 > B[3]) || (y0 < B[1] && y1 < B[1]) || (y0 > B[4] && y1 > B[4]) || (z0 < B[2] && z1 < B[2]) || (z0 > B[5] && z1 > B[5])) continue;
          const p0 = [x0, y0, z0], p1 = [x1, y1, z1];
          const at = t => p0.map((v, k) => v + (p1[k] - v) * t), tall = Math.abs(z1 - z0);
          if (pass === 'in') { for (const [u, v] of stretches(body, B, p0, p1)) if ([1, 3, 5].filter(k => seam(body, mine.body ||= new Body(mine.parts, mine.torn), [x1 - x0, y1 - y0, z1 - z0], at(u + (v - u) * k / 6))).length < 2) lay(cut, i, u, v, o, 0); continue; }
          // An upright line has only its top close under it.
          if (tall > CLOSE && Math.hypot(x1 - x0, y1 - y0) < 1e-3) {
            const up = body.above(x0, y0, Math.max(z0, z1)), share = d => { const t = Math.min(1, Math.max(0, (d - up) / tall)); return z1 > z0 ? 1 - t : t; };
            for (const [d, e] of up < UNDER ? [[up, CLOSE], [CLOSE, UNDER]] : []) { const [u, v] = [share(d), share(e)].sort((a, b) => a - b), k = v - u > 1e-6 && under(body, at(u), at(v)); if (k) lay(cut, i, u, v, o, k); }
          } else for (const [u, v, k] of beneath(body, p0, p1)) lay(cut, i, u, v, o, k);
        }
      }
      if (!cut.size) return p;
      any = true;
      const m = n + [...cut.values()].reduce((s, l) => s + l.length - 1, 0), edge = new Float32Array(m * 6), over = new Uint32Array(m), from = new Uint8Array(m), same = typeof p.ef === 'number', ef = same ? p.ef : new Uint8Array(m);
      let j = 0;
      for (let i = 0; i < n; i++) for (const [a, b, who, steep] of cut.get(i) || WHOLE) {
        for (let k = 0; k < 3; k++) { const s = p.edge[i * 6 + k], v = p.edge[i * 6 + 3 + k] - s; edge[j * 6 + k] = s + v * a; edge[j * 6 + 3 + k] = b === 1 ? p.edge[i * 6 + 3 + k] : s + v * b; }
        over[j] = who; from[j] = steep; if (!same) ef[j] = p.ef[i];
        j++;
      }
      return { edge, ef, over, from };
    });
    return any ? parts : null;
  }
}
const WHOLE = [[0, 1, 0, 0]];
/** Note that a stretch of line `i` is hidden by `o`, where nothing else hides it already. */
function lay(cut, i, from, to, o, steep) {
  const next = [];
  for (const [a, b, who, was] of cut.get(i) || WHOLE) {
    const u = Math.max(a, from), v = Math.min(b, to);
    if (who || v <= u) { next.push([a, b, who, was]); continue; }
    if (u > a) next.push([a, u, 0, 0]);
    next.push([u, v, o, steep]);
    if (v < b) next.push([v, b, 0, 0]);
  }
  cut.set(i, next);
}
