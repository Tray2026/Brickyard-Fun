// Pictures of types: a slice through the layers of walls and slabs, a small
// 3D view of everything else, drawn by a tiny software renderer.
import { buildCurtain, buildDoor, buildWindow } from '../build/openings.js';
import { buildBeam, buildColumn, buildStair, layStair, railRun } from '../build/frame.js';
import { buildThing } from '../build/things.js';
import { Mesh, PLANONLY } from '../mesh.js';
import { theme } from '../theme.js';

const cache = new WeakMap();

/** A canvas showing a type, `w` by `h` css pixels. */
export function thumb(app, type, w = 56, h = 56) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), out = document.createElement('canvas');
  out.width = w * dpr; out.height = h * dpr; out.style.width = w + 'px'; out.style.height = h + 'px'; out.className = 'thumb';
  if (!type) return out;
  const key = w + 'x' + h + (theme.dark ? 'd' : 'l') + (app.model?.matRev || 0);
  let all = cache.get(type); if (!all) cache.set(type, all = {});
  let pic = all[key];
  if (!pic) { pic = all[key] = document.createElement('canvas'); pic.width = out.width; pic.height = out.height; try { paintType(app, type, pic, dpr); } catch (e) { console.warn('No picture for', type.name, e); } }
  out.getContext('2d').drawImage(pic, 0, 0);
  return out;
}

function paintType(app, t, cv, dpr) {
  const c = cv.getContext('2d'), P = app.model.P;
  if (t.layers) { layersPicture(app, t, c, cv.width, cv.height, dpr); return; }
  if (t.proto) {
    const g = app.model.protoOf(t), box = g?.box, flat = t.of === 'door' || t.of === 'window';
    if (g) { raster(together(g.parts.filter(p => p.ef !== PLANONLY)), c, cv.width, cv.height, flat ? -0.35 : box[5] - box[2] < 0.12 ? 0.5 : -0.6, flat ? 0.16 : 0.42); return; }
  }
  const M = new Mesh(); M.at(0, 0, 0, 0);
  let yaw = -0.62, pitch = 0.36;
  switch (t.of) {
    case 'door': buildDoor(M, t, 0.12, P); yaw = -0.35; pitch = 0.16; break;
    case 'window': buildWindow(M, t, 0.12, P); yaw = -0.35; pitch = 0.16; break;
    case 'column': buildColumn(M, t, 0, Math.max(1.2, (t.w || 0.3) * 5), P); break;
    case 'beam': buildBeam(M, t, [0, 0, 0], [Math.max(1, (t.h || 0.3) * 3.4), 0, 0], P); yaw = -0.9; break;
    case 'stair': { const e = { at: [0, 0], rot: Math.PI / 2, shape: 'straight', w: t.w }; buildStair(M, e, t, layStair(e, t, 1.9), 0, P, null); yaw = 0.7; pitch = 0.4; break; }
    case 'railing': railRun(M, [0, 0, 0], [1.9, 0, 0], t, P); yaw = -0.4; pitch = 0.14; break;
    case 'component': buildThing(M, t, P); yaw = ['car'].includes(t.shape) ? 2.4 : 2.55; pitch = 0.42; break;
    case 'wall': buildCurtain(M, { a: [0, 0], turn: 0, s0: 0, s1: (t.u || 1.5) * 2, z0: 0, top: () => (t.v || 1.5) * 2, openings: [] }, t, P); yaw = -0.4; pitch = 0.16; break;
    default: return;
  }
  raster(M.done(), c, cv.width, cv.height, yaw, pitch);
}

/** Any shape made of parts, drawn as a type is. */
export function shapePicture(parts, w, h) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), cv = document.createElement('canvas');
  cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px'; cv.className = 'thumb';
  raster(together(parts), cv.getContext('2d'), cv.width, cv.height, -0.6, 0.42);
  return cv;
}

/** A shape's parts as one mesh, which is what raster takes. */
function together(parts) {
  const n = k => parts.reduce((s, p) => s + p[k].length, 0), g = { pos: new Float32Array(n('pos')), col: new Uint32Array(n('pos') / 3), fl: 0, idx: new Uint32Array(n('idx')), glass: new Uint32Array(n('glass')), edge: new Float32Array(n('edge')), ef: 0 };
  let v = 0, i = 0, q = 0, e = 0;
  for (const p of parts) {
    g.pos.set(p.pos, v * 3); g.col.fill(p.col, v, v + p.pos.length / 3); g.edge.set(p.edge, e); e += p.edge.length;
    for (const k of p.idx) g.idx[i++] = k + v;
    for (const k of p.glass) g.glass[q++] = k + v;
    v += p.pos.length / 3;
  }
  return g;
}

/** Draw one mesh with a depth buffer. */
export function raster(g, ctx, W, H, yaw, pitch, pad = 0.07) {
  const S = 2, w = W * S, h = H * S, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), F = [-sy * cp, cy * cp, -sp], R = [cy, sy, 0], U = [-sy * sp, cy * sp, cp];
  const { pos } = g, n = pos.length / 3, X = new Float32Array(n), Y = new Float32Array(n), D = new Float32Array(n), one = typeof g.fl === 'number', col = typeof g.col === 'number';
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { const a = pos[i * 3], b = pos[i * 3 + 1], c = pos[i * 3 + 2]; X[i] = a * R[0] + b * R[1]; Y[i] = a * U[0] + b * U[1] + c * U[2]; D[i] = a * F[0] + b * F[1] + c * F[2]; if ((one ? g.fl : g.fl[i]) & 2) continue; if (X[i] < x0) x0 = X[i]; if (X[i] > x1) x1 = X[i]; if (Y[i] < y0) y0 = Y[i]; if (Y[i] > y1) y1 = Y[i]; }
  if (!(x1 > x0) || !(y1 > y0)) return;
  const k = Math.min(w * (1 - pad * 2) / (x1 - x0), h * (1 - pad * 2) / (y1 - y0)), ox = w / 2 - (x0 + x1) / 2 * k, oy = h / 2 + (y0 + y1) / 2 * k;
  for (let i = 0; i < n; i++) { X[i] = X[i] * k + ox; Y[i] = oy - Y[i] * k; }
  const z = new Float32Array(w * h).fill(Infinity), img = new ImageData(w, h), px = img.data, L = [-0.42, -0.52, 0.74];
  const tri = (idx, clear) => {
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      if ((one ? g.fl : g.fl[a]) & 2) continue;
      const ar = (X[b] - X[a]) * (Y[c] - Y[a]) - (X[c] - X[a]) * (Y[b] - Y[a]);
      if (Math.abs(ar) < 1e-6) continue;
      const p = q => [pos[q * 3], pos[q * 3 + 1], pos[q * 3 + 2]], A = p(a), B = p(b), C = p(c), e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      let nx = e[1] * f[2] - e[2] * f[1], ny = e[2] * f[0] - e[0] * f[2], nz = e[0] * f[1] - e[1] * f[0]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      if (nx * F[0] + ny * F[1] + nz * F[2] > 0) { nx = -nx; ny = -ny; nz = -nz; }
      const sh = 0.6 + 0.28 * Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]) + 0.14 * nz, v = col ? g.col : g.col[a], r = Math.min(255, (v & 255) * sh), gr = Math.min(255, (v >> 8 & 255) * sh), bl = Math.min(255, (v >> 16 & 255) * sh), al = clear ? 0.45 : 1;
      const mx = Math.max(0, Math.floor(Math.min(X[a], X[b], X[c]))), Mx = Math.min(w - 1, Math.ceil(Math.max(X[a], X[b], X[c]))), my = Math.max(0, Math.floor(Math.min(Y[a], Y[b], Y[c]))), My = Math.min(h - 1, Math.ceil(Math.max(Y[a], Y[b], Y[c])));
      for (let y = my; y <= My; y++) for (let x = mx; x <= Mx; x++) {
        const w0 = ((X[b] - x) * (Y[c] - y) - (X[c] - x) * (Y[b] - y)) / ar, w1 = ((X[c] - x) * (Y[a] - y) - (X[a] - x) * (Y[c] - y)) / ar, w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w0 * D[a] + w1 * D[b] + w2 * D[c], o = y * w + x;
        if (d >= z[o]) continue;
        if (!clear) z[o] = d;
        const q = o * 4, was = px[q + 3] / 255, A2 = al + was * (1 - al);
        px[q] = (r * al + px[q] * was * (1 - al)) / A2; px[q + 1] = (gr * al + px[q + 1] * was * (1 - al)) / A2; px[q + 2] = (bl * al + px[q + 2] * was * (1 - al)) / A2; px[q + 3] = A2 * 255;
      }
    }
  };
  tri(g.idx, false); tri(g.glass, true);
  // Edges, where nothing is in front of them.
  const E = g.edge, ef = typeof g.ef === 'number', bias = (x1 - x0) * 0.012 + 0.004, ink = theme.dark ? 12 : 30;
  for (let i = 0; i < E.length; i += 6) {
    if ((ef ? g.ef : g.ef[i / 6]) & 2) continue;
    const pr = j => { const a = E[j], b = E[j + 1], c = E[j + 2]; return [(a * R[0] + b * R[1]) * k + ox, oy - (a * U[0] + b * U[1] + c * U[2]) * k, a * F[0] + b * F[1] + c * F[2]]; }, a = pr(i), b = pr(i + 3), m = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))) || 1;
    for (let s = 0; s <= m; s++) { const t = s / m, x = Math.round(a[0] + (b[0] - a[0]) * t), y = Math.round(a[1] + (b[1] - a[1]) * t); if (x < 0 || y < 0 || x >= w || y >= h) continue; const o = y * w + x; if (a[2] + (b[2] - a[2]) * t > z[o] + bias) continue; const q = o * 4, f = 0.55; px[q] = px[q] * (1 - f) + ink * f; px[q + 1] = px[q + 1] * (1 - f) + ink * f; px[q + 2] = px[q + 2] * (1 - f) + (ink + 6) * f; px[q + 3] = Math.max(px[q + 3], 170); }
  }
  const big = document.createElement('canvas'); big.width = w; big.height = h; big.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(big, 0, 0, W, H);
}

/** Layers in section: upright for walls, flat for everything else. */
export function layersPicture(app, t, c, W, H, dpr) {
  const total = t.layers.reduce((s, y) => s + y.t, 0) || 1, wall = t.of === 'wall', pad = Math.round(4 * dpr), span = (wall ? W : H) - pad * 2, body = Math.min(span, Math.max(span * 0.34, span * Math.min(1, total / 0.42)));
  let at = ((wall ? W : H) - body) / 2;
  c.save();
  for (const y of t.layers) {
    const m = app.doc.get(y.m), k = y.t / total * body, r = wall ? [at, pad, k, H - pad * 2] : [pad, at, W - pad * 2, k];
    c.save(); c.beginPath(); c.rect(...r); c.clip(); swatch(c, r, m, dpr); c.restore();
    at += k;
    c.fillStyle = theme.ink; c.globalAlpha = 0.45; if (y !== t.layers[t.layers.length - 1]) wall ? c.fillRect(at - dpr * 0.4, pad, dpr * 0.8, H - pad * 2) : c.fillRect(pad, at - dpr * 0.4, W - pad * 2, dpr * 0.8); c.globalAlpha = 1;
  }
  const o = ((wall ? W : H) - body) / 2;
  c.strokeStyle = theme.ink; c.lineWidth = dpr * 1.2; c.strokeRect(...(wall ? [o, pad, body, H - pad * 2] : [pad, o, W - pad * 2, body]));
  c.restore();
}
/** A rectangle filled with a material as it looks where cut. */
export function swatch(c, [x, y, w, h], m, dpr = 1) {
  c.fillStyle = m?.color || '#c8c8c4'; c.fillRect(x, y, w, h);
  c.strokeStyle = 'rgba(30,34,42,.5)'; c.fillStyle = c.strokeStyle; c.lineWidth = dpr * 0.9;
  const s = 6 * dpr, line = (...p) => { c.beginPath(); p.forEach((v, i) => i ? c.lineTo(...v) : c.moveTo(...v)); c.stroke(); };
  switch (m?.hatch) {
    case 1: case 5: case 7: case 9: for (let i = -h; i < w; i += s * (m.hatch === 1 ? 0.9 : 1.6)) line([x + i, y + h], [x + i + h, y]); break;
    case 2: for (let i = -h; i < w; i += s * 1.3) { line([x + i, y + h], [x + i + h, y]); line([x + i, y], [x + i + h, y + h]); } break;
    case 3: { const tall = h > w, L = tall ? h : w, B = tall ? w : h, st = Math.max(3 * dpr, Math.min(s, B * 0.7)), p = []; for (let i = 0; i * st < L + st; i++) { const a = i * st, b = i % 2 ? B * 0.1 : B * 0.9; p.push(tall ? [x + b, y + a] : [x + a, y + b]); } line(...p); break; }
    case 4: for (let i = 0; i < w * h / (26 * dpr * dpr); i++) { const a = Math.abs(Math.sin(i * 12.9898) * 43758.5) % 1, b = Math.abs(Math.sin(i * 78.233) * 12543.1) % 1; c.beginPath(); c.arc(x + a * w, y + b * h, dpr * (i % 5 ? 0.5 : 1), 0, 7); c.fill(); } break;
    case 6: for (let i = 0; i < w * h / (90 * dpr * dpr); i++) { const a = x + (i * 0.618 % 1) * w, b = y + (i * 0.367 % 1) * h; line([a, b + s * 0.5], [a + s * 0.5, b]); } break;
    case 12: for (let j = 0, r = 0; j < h; j += s, r++) { line([x, y + j], [x + w, y + j]); for (let i = r % 2 ? s : 0; i < w; i += s * 2) line([x + i, y + j], [x + i, y + j + s]); } break;
  }
}
