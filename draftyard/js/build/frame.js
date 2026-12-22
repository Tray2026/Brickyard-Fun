// Columns, beams, stairs and railings.
import { NOPLAN, PLANONLY } from '../mesh.js';

const iShape = (w, d, web, fl) => { const x = w / 2, y = d / 2, e = web / 2; return [[-x, -y], [x, -y], [x, -y + fl], [e, -y + fl], [e, y - fl], [x, y - fl], [x, y], [-x, y], [-x, y - fl], [-e, y - fl], [-e, -y + fl], [-x, -y + fl]]; };

export function buildColumn(M, t, z0, z1, P) {
  const m = P(t.m), x = t.w / 2, y = (t.d || t.w) / 2;
  if (t.shape === 'round') M.cyl(0, 0, x, z0, z1, m, { n: 28 });
  else M.prism(t.shape === 'i' ? iShape(t.w, t.d, t.web, t.flange) : [[-x, -y], [x, -y], [x, y], [-x, y]], [], z0, z1, m);
}

/** From p to q in space; the line runs along the middle of the beam's top. */
export function buildBeam(M, t, p, q, P) {
  const x = t.w / 2, prof = t.shape === 'i' ? iShape(t.w, t.h, t.web, t.flange).map(([a, b]) => [a, b - t.h / 2]) : t.shape === 'round' ? Array.from({ length: 16 }, (_, i) => [x * Math.cos(i * Math.PI / 8), x * Math.sin(i * Math.PI / 8) - x]) : [[-x, -t.h], [x, -t.h], [x, 0], [-x, 0]];
  M.sweep(prof, p, q, P(t.m), { edges: t.shape !== 'round' });
}

/** Risers, goings and the pieces a stair is made of, in its own axes: x up the first flight. */
export function layStair(e, t, height) {
  const n = Math.max(2, e.risers || Math.ceil(height / t.rise - 1e-6)), r = height / n, g = e.going || t.going, w = e.w || t.w, s = e.flip ? -1 : 1, gap = 0.1;
  const flights = [], landings = [];
  if (e.shape === 'L') {
    const a = Math.min(n - 2, Math.max(2, e.split || Math.round(n / 2))), x = (a - 1) * g;
    flights.push({ o: [0, 0], turn: 0, n: a, z: 0 });
    landings.push({ x0: x, y0: -w / 2, x1: x + w, y1: w / 2, z: a * r });
    flights.push({ o: [x + w / 2, s * w / 2], turn: s * Math.PI / 2, n: n - a, z: a * r });
  } else if (e.shape === 'U') {
    const a = Math.min(n - 2, Math.max(2, e.split || Math.round(n / 2))), x = (a - 1) * g, y = s * (w + gap);
    flights.push({ o: [0, 0], turn: 0, n: a, z: 0 });
    landings.push({ x0: x, y0: Math.min(-w / 2, y - w / 2), x1: x + w, y1: Math.max(w / 2, y + w / 2), z: a * r });
    flights.push({ o: [x, y], turn: Math.PI, n: n - a, z: a * r });
  } else flights.push({ o: [0, 0], turn: 0, n, z: 0 });
  // Footprint, for the opening it needs in the floor above.
  const box = [Infinity, Infinity, -Infinity, -Infinity], grow = (x, y) => { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
  for (const f of flights) { const c = Math.round(Math.cos(f.turn)), sn = Math.round(Math.sin(f.turn)), L = (f.n - 1) * g; for (const [a, b] of [[0, -w / 2], [0, w / 2], [L, -w / 2], [L, w / 2]]) grow(f.o[0] + a * c - b * sn, f.o[1] + a * sn + b * c); }
  for (const l of landings) { grow(l.x0, l.y0); grow(l.x1, l.y1); }
  return { n, r, g, w, flights, landings, box };
}

export function buildStair(M, e, t, lay, z, P, rail) {
  const [ox, oy] = e.at, { r, g, w } = lay, m = P(t.m), side = P(t.side), keep = M.flag, c = Math.cos(e.rot || 0), s = Math.sin(e.rot || 0);
  const flight = f => M.at(ox + f.o[0] * c - f.o[1] * s, oy + f.o[0] * s + f.o[1] * c, z + f.z, (e.rot || 0) + f.turn);
  const T = 0.04, nose = t.open ? 0 : 0.02, last = lay.flights.length - 1;
  lay.flights.forEach((f, k) => {
    flight(f);
    M.flag = keep | NOPLAN;
    const N = f.n - 1, y = w / 2, slope = r / g;
    for (let i = 0; i < N; i++) M.box(i * g - nose, -y, (i + 1) * r - T, (i + 1) * g + (t.open ? 0.02 : 0), y, (i + 1) * r, m);
    const deep = 0.22;
    if (t.open) {
      const x = f.z ? 0 : (deep - 0.02 - r * 0.6) / slope; // stringers start where they clear the floor
      for (const q of [-y, y - 0.05]) M.sweep([[-0.025, -deep + 0.02], [0.025, -deep + 0.02], [0.025, 0.02], [-0.025, 0.02]], [x, q + 0.025, r * 0.6 + x * slope], [N * g, q + 0.025, r * 0.6 + N * r], side, { plumb: true });
    }
    else {
      // The body below the treads: a sawtooth top and a raking underside.
      const p = [];
      const back = Math.min(deep / slope, N * g);
      p.push([0, 0]);
      if (f.z > 0) { p.length = 0; p.push([0, r - T - deep]); }
      else p.push([back, 0]);
      const end = f.n * r - T, x = N * g;
      p.push([x, end - deep]);
      p.push([x, N * r - T]);
      for (let i = N - 1; i >= 0; i--) { p.push([i * g, (i + 1) * r - T]); if (i) p.push([i * g, i * r - T]); }
      M.sweep(p.filter((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 1e-6), [0, -y, 0], [0, y, 0], side);
    }
    M.flag = keep | PLANONLY;
    for (let i = 0; i <= N; i++) M.line([i * g, -y, i * r + 0.01], [i * g, y, i * r + 0.01]);
    for (const q of [-y, y]) M.line([0, q, 0.01], [N * g, q, N * r + 0.01]);
    M.flag = keep;
    if (rail) for (const [q, on] of [[-y + 0.05, e.rails !== 'left'], [y - 0.05, e.rails !== 'right']]) {
      if (!on || e.rails === 'none') continue;
      railRun(M, [0.05, q, r], [N * g - (k === last ? 0 : 0.05), q, r + (N * g - 0.05) * slope], rail, P, g / 2);
    }
  });
  for (const l of lay.landings) {
    M.at(ox, oy, z, e.rot || 0);
    M.flag = keep | NOPLAN; M.box(l.x0, l.y0, l.z - 0.2, l.x1, l.y1, l.z, m);
    M.flag = keep | PLANONLY; M.path([[l.x0, l.y0, l.z], [l.x1, l.y0, l.z], [l.x1, l.y1, l.z], [l.x0, l.y1, l.z]], true);
    M.flag = keep;
  }
}

/** One straight length of railing between two points on the walking line. */
export function railRun(M, p, q, t, P, gap = 0.11) {
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), m = P(t.m), rail = P(t.rail), H = t.h, keep = M.flag;
  if (L < 0.05) return;
  const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], k = (q[2] - p[2]) / L, at = s => [p[0] + u[0] * s, p[1] + u[1] * s, p[2] + k * s];
  M.sweep([[-0.025, H - 0.04], [0.025, H - 0.04], [0.025, H], [-0.025, H]], p, q, rail, { plumb: true });
  const post = (s, r, lo, hi, m) => { const c = at(s); M.prism([[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r]], [], c[2] + lo, c[2] + hi, m, { edges: r > 0.012 }); };
  const n = Math.max(1, Math.ceil(L / 1.25));
  for (let i = 0; i <= n; i++) post(Math.min(L - 0.02, Math.max(0.02, L * i / n)), 0.02, k ? -0.12 : 0, H - 0.04, m);
  M.flag = keep | NOPLAN;
  if (t.infill === 'balusters') {
    M.sweep([[-0.015, 0.08], [0.015, 0.08], [0.015, 0.11], [-0.015, 0.11]], p, q, m, { plumb: true });
    const b = Math.max(1, Math.round(L / Math.min(gap, 0.12)));
    for (let i = 1; i < b; i++) post(L * i / b, 0.008, 0.11, H - 0.04, m);
  } else if (t.infill === 'glass') {
    for (let i = 0; i < n; i++) M.sweep([[-0.006, 0.08], [0.006, 0.08], [0.006, H - 0.08], [-0.006, H - 0.08]], at(L * i / n + 0.05), at(L * (i + 1) / n - 0.05), P(t.glass), { plumb: true });
  } else for (let h = 0.12; h < H - 0.1; h += 0.12) M.sweep([[-0.003, h], [0.003, h], [0.003, h + 0.006], [-0.003, h + 0.006]], p, q, m, { plumb: true, edges: false });
  M.flag = keep;
}
