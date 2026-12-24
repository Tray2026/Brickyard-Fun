// A family's shape is stored once, at the size of one of its types. The others,
// and whatever sizes people type in, are drawn by stretching that: its edges
// keep their size, so frames stay as wide as they were, and the middle gives.
// What stands in a wall also follows how thick the wall is.

/** A way from old places on an axis to new ones: straight between the knots [old, new], and level with the last of them beyond. */
function along(knots) {
  const n = knots.length - 1;
  if (knots.every(([a, b]) => Math.abs(a - b) < 1e-5)) return null;
  return v => {
    if (v <= knots[0][0]) return v + knots[0][1] - knots[0][0];
    if (v >= knots[n][0]) return v + knots[n][1] - knots[n][0];
    let i = 1;
    while (v > knots[i][0]) i++;
    const [a, p] = knots[i - 1], [b, q] = knots[i];
    return b - a < 1e-9 ? q : p + (v - a) / (b - a) * (q - p);
  };
}
/** From a…b to p…q, with the edges as wide as they were. */
function framed([a, b], p, q) {
  const k = Math.min(0.2, (b - a) / 4, (q - p) / 4);
  return along([[a, p], [a + k, p + k], [b - k, q - k], [b, q]]);
}
/** Through a wall: what reaches both its faces follows both, and what sits in it stays as thick as it is, by the face it was at. */
function through([a, b], T, unit) {
  const m = (a + b) / 2, p = m - T / 2, q = m + T / 2;
  if (!unit) return along([[a, p], [b, q]]);
  const [u, v, by] = unit, d = by < 0 ? p - a : by > 0 ? q - b : 0, knots = [[a, p], [Math.max(a, u), Math.max(a, u) + d], [Math.min(b, v), Math.min(b, v) + d], [b, q]];
  const l = knots.filter((k, i) => i === 0 || i === 3 || (k[0] > a + 1e-4 && k[0] < b - 1e-4));
  return along(l.every((k, i) => !i || k[1] >= l[i - 1][1]) ? l : [[a, p], [b, q]]);
}

/**
 * What to do to a shape kept as `fit` says, to make it `w` wide, `h` high and
 * `d` deep: a function for its solids and one for the lines a plan has for it,
 * or null if it is that size already. `fit` is {x, y, z}, each [from, to], and
 * for what stands in a wall, whose faces are then `y`, {wall, unit}. With `even`, all
 * of it gives alike, as is right for what has no frame.
 */
export function stretch({ x, y, z, wall, unit, even }, { w, h, d }) {
  const cx = (x[0] + x[1]) / 2, cy = (y[0] + y[1]) / 2, W = w || x[1] - x[0], H = h || z[1] - z[0], D = d || y[1] - y[0], fit = even ? ([a, b], p, q) => (b - a > 1e-9 ? along([[a, p], [b, q]]) : null) : framed;
  const f = [fit(x, cx - W / 2, cx + W / 2), wall ? through(y, D, unit) : fit(y, cy - D / 2, cy + D / 2), fit(z, z[0], z[0] + H)];
  if (!f.some(Boolean)) return null;
  const move = g => src => { const o = new Float32Array(src); for (let i = 0; i < o.length; i++) { const k = g[i % 3]; if (k) o[i] = k(o[i]); } return o; };
  if (even) return { solid: move(f), line: move(f) };
  // A door swings as far as it is wide, so that arcs stay round.
  const s = W / (x[1] - x[0]), side = v => (v > y[1] ? y[1] : v < y[0] ? y[0] : v), sy = v => { const b = side(v); return (f[1] ? f[1](b) : b) + (v - b) * s; };
  return { solid: move(f), line: move([v => cx + (v - cx) * s, wall ? sy : f[1], null]) };
}
