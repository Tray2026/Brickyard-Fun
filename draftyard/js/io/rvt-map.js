// Turns what the Revit reader found into a Draftyard project. A wall arrives as a
// wall, a door as a door in it and a room as a room, so they can be measured,
// scheduled and changed, while each is still drawn with the shape the file gave
// it (see "Shapes that came from a file" in model.js). What can't be made sense
// of keeps its shape and its name. The file counts in feet, Draftyard in metres.
// Nothing here touches the page: it runs in a worker, and in tests.
import { categoryOf, seed } from '../catalog.js';
import { Doc } from '../doc.js';
import { Grid, area, bounds, convexHull, cross, dist, dot, inside, left, lerp, lineX, mad, mul, pole, sub, tidy, unit, weld } from '../geom.js';
import { mainGroup } from '../groups.js';
import { HOSTED, Model } from '../model.js';
import { pitchOf, profileUnder, underOf } from '../roofs.js';
import { length } from '../units.js';

const FT = 0.3048;

// ---- What things are ----

// Revit's own categories, as [ours, theirs]. The rest of the list is loose
// things, filed under a group so views can hide them together.
const KINDS = [['wall', 'Walls'], ['door', 'Doors'], ['window', 'Windows'], ['floor', 'Floors'], ['ceiling', 'Ceilings'], ['roof', 'Roofs'], ['column', 'Columns|Structural Columns'], ['beam', 'Structural Framing'], ['stair', 'Stairs'], ['railing', 'Railings'], ['room', 'Rooms']];
const GROUPS = [
  ['wall', 'Walls: Wall Sweeps|Walls: Reveals|Curtain Panels|Curtain Wall Mullions|Curtain Systems'], ['floor', 'Floors: Slab Edges'], ['roof', 'Roofs: Gutters|Roofs: Fascias|Roofs: Roof Soffits'],
  ['stair', 'Stairs: Landings|Stairs: Runs|Stairs: Supports'], ['ramp', 'Ramps'], ['foundation', 'Structural Foundations'], ['rebar', 'Structural Rebar|Structural Fabric Reinforcement|Structural Stiffeners|Structural Connections'],
  ['beam', 'Structural Trusses|Structural Beam Systems'], ['furniture', 'Furniture|Furniture Systems'], ['casework', 'Casework'], ['plumbing', 'Plumbing Fixtures|Plumbing Equipment'], ['lighting', 'Lighting Fixtures|Lighting Devices'],
  ['equipment', 'Electrical Equipment|Electrical Fixtures|Mechanical Equipment|Specialty Equipment|Food Service Equipment|Medical Equipment|Communication Devices|Data Devices|Fire Alarm Devices|Nurse Call Devices|Security Devices|Telephone Devices|Audio Visual Devices'],
  ['mep', 'Air Terminals|Cable Tray Fittings|Cable Trays|Conduit Fittings|Conduits|Duct Accessories|Duct Fittings|Ducts|Flex Ducts|Flex Pipes|Pipe Accessories|Pipe Fittings|Pipes|Sprinklers'],
  ['planting', 'Planting'], ['entourage', 'Entourage'], ['site', 'Site|Site: Pads|Parking|Topography|Toposolid|Roads|Hardscape'], ['generic', 'Generic Models|Mass|Assemblies|Signage|Temporary Structures|Vertical Circulation'],
];
const table = list => new Map(list.flatMap(([ours, theirs]) => theirs.split('|').map(n => [n, ours])));
export const KIND = table(KINDS), GROUP = table(GROUPS);
// For when the file doesn't name the category.
const IFC_KIND = { IFCWALL: 'wall', IFCWALLSTANDARDCASE: 'wall', IFCCURTAINWALL: 'wall', IFCDOOR: 'door', IFCWINDOW: 'window', IFCSLAB: 'floor', IFCROOF: 'roof', IFCCOVERING: 'ceiling', IFCCOLUMN: 'column', IFCBEAM: 'beam', IFCSTAIR: 'stair', IFCSTAIRFLIGHT: 'stair', IFCRAILING: 'railing', IFCSPACE: 'room' };
const IFC_GROUP = [[/^IFCRAMP/, 'ramp'], [/^IFC(MEMBER|PLATE)$/, 'wall'], [/^IFC(FOOTING|PILE)$/, 'foundation'], [/^IFC(REINFORC|TENDON)/, 'rebar'], [/^IFC(SYSTEM)?FURN/, 'furniture'], [/^IFCSANITARY/, 'plumbing'], [/^IFC(LIGHT|LAMP)/, 'lighting'], [/^IFC(DUCT|PIPE|CABLE|FLOW|AIRTERM|FIRESUPP|VALVE|DAMPER)/, 'mep'], [/^IFCGEOGRAPHIC/, 'planting'], [/^IFC(ELECTRIC|ALARM|OUTLET|TRANSPORT|UNITARY|PUMP|BOILER|TANK|COMMUN|AUDIO)/, 'equipment']];

const HATCH = [[/brick/i, 1], [/cmu|masonry unit|block/i, 2], [/insul|batt|mineral wool/i, 3], [/ceramic|porcelain|quarry tile|mosaic|floor tile|wall tile/i, 10], [/shingle|slate|roof(ing)?\b.*tile|clay tile/i, 8], [/standing seam/i, 11], [/siding|clapboard|weatherboard|cladding/i, 7], [/concrete|screed|mortar|grout|cement(?!.*board)/i, 4], [/pav(er|ing)|cobble|flagstone/i, 12], [/parquet|hardwood|floorboard|wood floor/i, 9], [/earth|soil|grass|gravel|topsoil|\bsand\b/i, 6], [/wood|timber|lumber|plywood|\bosb\b|\bmdf\b|\boak\b|\bpine\b|cherry|walnut|birch|maple|mahogany|cedar|spruce|joist|rafter/i, 5]];
export const hatchOf = name => HATCH.find(([re]) => re.test(name))?.[1] || 0;
// What stands in where the file gives a thing no material.
export const PLAIN = { wall: 'White paint', door: 'White paint', window: 'Glass', floor: 'Concrete', ceiling: 'Plasterboard', roof: 'Roof membrane', column: 'Concrete', beam: 'Steel', stair: 'Concrete', railing: 'Aluminium, dark', furniture: 'Oak', casework: 'Cabinet', plumbing: 'Ceramic', lighting: 'Aluminium', equipment: 'Aluminium', mep: 'Aluminium', planting: 'Foliage', foundation: 'Concrete', ramp: 'Concrete', rebar: 'Steel', site: 'Paving' };

// Revit's own panel for a gap in a curtain wall, in the languages it comes in.
const EMPTY = /empty|leer|\bvide\b|vac[ií]o|vazio|vuoto|pust[yá]|prázdn|пуст|空|빈 /i;
// Panels that aren't glass, by what they are called.
const SOLID = /solid|opaque|siding|spandrel|infill|metal|alumin|steel|wood|timber|plywood|brick|concrete|stone|insul|louv/i;

/** The project's own way of writing lengths. */
export function unitsOf(named = {}) {
  const v = Object.entries(named).find(([k]) => /spec\.aec:length\b/.test(k))?.[1] || '';
  return /millimet/i.test(v) ? 'mm' : /centimet/i.test(v) ? 'cm' : /unit:met(er|re)s/i.test(v) ? 'm' : /feet|foot/i.test(v) ? 'ft' : /inch/i.test(v) ? 'in' : null;
}

// ---- Shapes ----

/**
 * {doc, blob, counts}: the project, the arrays its shapes live in, and how many
 * of each thing came across. `parts` has ten columns a row: element, first
 * vertex, vertices, first index, indices, colour, first line end, line ends,
 * material and whether the element's faces leave gaps; `materials` are [name,
 * whether its colour was read].
 */
export function toProject({ name = 'Revit project', key = 'rvt', units, model, materials = [], pos, nrm, idx, edge, parts }, tell = () => {}) {
  const doc = new Doc(), els = new Map(model.elements.map(e => [e.i, e])), rows = new Map();
  for (let i = 0; i + 9 < parts.length; i += 10) { const k = parts[i], r = Array.from(parts.subarray(i + 1, i + 10)); rows.has(k) ? rows.get(k).push(r) : rows.set(k, [r]); }

  // The numbers that stand behind the model, read once.
  const set = (e, n) => e.ps?.find(s => s[0] === n)?.[1];
  const from = (list, n) => { const v = list?.find(p => p[0] === n)?.[1]; return v && v[1] !== '' && v[1] !== null ? v[1] : undefined; };
  const own = (e, n) => from(set(e, 'RvtElementRecordGeometry'), n);
  const param = (e, ...names) => { for (const n of names) for (const s of e.ps || []) { const v = from(s[1], n); if (v !== undefined) return v; } };
  const pt = p => [p[0] * FT, p[1] * FT, p[2] * FT];
  // A name read from the wrong place in the file is a few letters of some far-off script. In a project written in another, no name is better.
  const names = new Set(model.elements.flatMap(e => [e.fam, e.typ, e.room]).filter(Boolean)), foreign = s => /[^\u0000-\u052f\u1e00-\u2bff]/.test(s), few = [...names].filter(foreign).length < names.size * 0.05;
  const garbled = s => few && typeof s === 'string' && s.length < 10 && foreign(s), named = s => garbled(s) ? '' : s || '';

  const kindOf = e => {
    const c = param(e, 'Category');
    if (c) { const k = KIND.get(c); if (k) return { cat: k }; const g = GROUP.get(c) || GROUP.get(c.split(':')[0]); if (g) return { cat: 'component', group: g }; }
    const k = e.t === 'IFCSLAB' && e.pt === 'BASESLAB' ? null : IFC_KIND[e.t];
    if (k && !c) return { cat: k };
    return { cat: 'component', group: e.pt === 'BASESLAB' ? 'foundation' : IFC_GROUP.find(([re]) => re.test(e.t))?.[1] || 'generic' };
  };

  // A gap in a curtain wall is a panel too, with a size and nothing in it.
  const gaps = new Set(model.elements.filter(e => e.void && e.t === 'IFCPLATE' && EMPTY.test(`${e.fam || ''} ${e.typ || ''} ${e.n || ''}`)).map(e => e.i));
  for (const i of gaps) rows.delete(i);

  // ---- Which pieces make one thing ----

  // A stair is its flights and landings and a curtain wall its panels and
  // mullions: they come in as one. So do the pieces of a slab in several parts.
  const into = new Map(), whole = i => { const seen = new Set(); while (into.has(i) && !seen.has(i)) { seen.add(i); i = into.get(i); } return i; };
  const holds = t => ['IFCSTAIR', 'IFCRAMP', 'IFCCURTAINWALL', 'IFCRAILING', 'IFCROOF'].includes(t), stands = t => ['IFCDOOR', 'IFCWINDOW', 'IFCSPACE'].includes(t);
  for (const [w, list] of model.aggregates || []) if (holds(els.get(w)?.t)) for (const p of list) if (els.has(p) && p !== w && !stands(els.get(p).t)) into.set(p, w);
  for (const e of model.elements) if (!into.has(e.i) && (e.t === 'IFCPLATE' || e.t === 'IFCMEMBER') && holds(els.get(e.host)?.t)) into.set(e.i, e.host);
  // A stair whose make-up isn't given still takes in the flights that stand inside it, and those say more than the box round it all.
  const ends = e => e.at && e.bb && [0, 1, 2, 3, 4, 5].map(k => (e.at[k % 3] + e.bb[k]) * FT);
  for (const s of model.elements) {
    const b = s.t === 'IFCSTAIR' && !into.has(s.i) && ends(s);
    if (!b) continue;
    const l = model.elements.filter(f => f.t === 'IFCSTAIRFLIGHT' && !into.has(f.i) && (c => c && [0, 1, 2].every(k => c[k] > b[k] - 0.1 && c[k + 3] < b[k + 3] + 0.1))(ends(f)));
    for (const f of l) into.set(f.i, s.i);
    if (l.length && rows.get(s.i)?.length === 1 && l.every(f => rows.has(f.i))) rows.delete(s.i);
  }
  const byId = new Map();
  for (const e of model.elements) { if (into.has(e.i) || !e.id || stands(e.t)) continue; const k = e.t + e.id; if (byId.has(k)) into.set(e.i, byId.get(k)); else byId.set(k, e.i); }
  const pieces = new Map();
  for (const i of into.keys()) { const w = whole(i); pieces.has(w) ? pieces.get(w).push(i) : pieces.set(w, [i]); }
  const rowsOf = e => [e.i, ...(pieces.get(e.i) || [])].flatMap(i => rows.get(i) || []);

  // ---- Measuring shapes ----

  /** The box around some rows, seen along u and square to it from o: [s0, n0, z0, s1, n1, z1]. */
  const boxIn = (list, o = [0, 0], u = [1, 0]) => {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const [v0, vn] of list) for (let i = v0 * 3; i < (v0 + vn) * 3; i += 3) {
      const x = pos[i] - o[0], y = pos[i + 1] - o[1], s = x * u[0] + y * u[1], n = y * u[0] - x * u[1], z = pos[i + 2];
      if (s < b[0]) b[0] = s; if (n < b[1]) b[1] = n; if (z < b[2]) b[2] = z; if (s > b[3]) b[3] = s; if (n > b[4]) b[4] = n; if (z > b[5]) b[5] = z;
    }
    return b[0] <= b[3] ? b : null;
  };
  /** Which way a long thin thing runs, by the tightest rectangle round it. */
  const runs = list => {
    let pts = [];
    for (const [v0, vn] of list) { for (let i = v0 * 3; i < (v0 + vn) * 3; i += 3) pts.push([pos[i], pos[i + 1]]); if (pts.length > 4000) pts = convexHull(pts); }
    const h = convexHull(pts);
    let best = null;
    for (let i = 0; i < h.length; i++) {
      const u = unit(sub(h[(i + 1) % h.length], h[i])), s = h.map(p => dot(p, u)), n = h.map(p => cross(u, p)), S = Math.max(...s) - Math.min(...s), N = Math.max(...n) - Math.min(...n);
      if (!best || S * N < best.k - 1e-9) best = { k: S * N, u: S >= N ? u : left(u), s: Math.max(S, N), n: Math.min(S, N) };
    }
    return best;
  };
  /** The rings round flat triangles, given as corners in turn: outsides one way round, holes the other. Null if they don't join up. */
  const ringsOf = tris => {
    const { id, pts } = weld(), edges = new Map(), next = new Map(), rings = [];
    for (const t of tris) { const v = t.map(id); for (let k = 0; k < 3; k++) { const p = v[k], q = v[(k + 1) % 3]; if (p === q) continue; if (!edges.delete(q + '|' + p)) edges.set(p + '|' + q, [p, q]); } }
    for (const [p, q] of edges.values()) next.has(p) ? next.get(p).push(q) : next.set(p, [q]);
    for (const start of next.keys()) while (next.get(start)?.length) {
      const ring = [start]; let at = next.get(start).pop();
      while (at !== start && at !== undefined && ring.length < 5000) { ring.push(at); at = next.get(at)?.pop(); }
      if (at !== start) return null;
      if (ring.length > 2) rings.push(tidy(ring.map(k => pts[k]), 1e-3));
    }
    return rings.filter(r => r.length > 2);
  };
  /** The flat face at height z, up or down, as {poly, holes}, if there is one and it is all of the thing's plan. */
  const outlineAt = (list, z, up) => {
    const tris = [];
    let flat = 0, all = 0;
    for (const [v0, , i0, n] of list) for (let i = i0; i < i0 + n; i += 3) {
      const t = [idx[i] + v0, idx[i + 1] + v0, idx[i + 2] + v0], [a, b, c] = t.map(k => [pos[k * 3], pos[k * 3 + 1]]), A = cross(sub(b, a), sub(c, a)) / 2 * (up ? 1 : -1);
      if (A < 1e-9) continue;
      const level = t.every(k => Math.abs(pos[k * 3 + 2] - z) < 0.003);
      all += level ? 0 : A;
      if (!level) continue;
      flat += A;
      tris.push(up ? [a, b, c] : [a, c, b]);
    }
    const rings = flat >= 0.01 && ringsOf(tris);
    if (!rings) return null;
    const outer = rings.filter(r => area(r) > 0.005), holes = rings.filter(r => area(r) < -0.005);
    if (outer.length !== 1) return null;
    return { poly: outer[0], holes: holes.map(h => h.reverse()), flat, all };
  };
  /**
   * How far to the left of u a wall's two sides lie, right one first: its large upright faces, not the skirting on them.
   * `full` on them is how much of the space between it fills: 1, more or less, if it is a wall, whatever its outline.
   */
  const sidesIn = (list, u) => {
    const n = left(u), by = [new Map(), new Map()], [v] = list[0], O = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    let V = 0;
    for (const [v0, , i0, k] of list) for (let i = i0; i < i0 + k; i += 3) {
      const t = [0, 1, 2].map(j => { const o = (idx[i + j] + v0) * 3, x = pos[o], y = pos[o + 1]; return [x * u[0] + y * u[1], pos[o + 2], x * n[0] + y * n[1]]; }), A = cross(sub(t[1], t[0]), sub(t[2], t[0])) / 2;
      const [p, q, r] = [0, 1, 2].map(j => { const o = (idx[i + j] + v0) * 3; return [pos[o] - O[0], pos[o + 1] - O[1], pos[o + 2] - O[2]]; }); V += (p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      if (Math.abs(A) < 1e-7 || Math.max(t[0][2], t[1][2], t[2][2]) - Math.min(t[0][2], t[1][2], t[2][2]) > 1e-3) continue;
      const side = by[A < 0 ? 1 : 0], at = Math.round(t[0][2] * 1000), f = side.get(at) || { n: t[0][2], A: 0 };
      side.set(at, f); f.A += Math.abs(A);
    }
    const [r, l] = by.map((m, i) => { const f = [...m.values()], most = Math.max(...f.map(q => q.A)); return f.filter(q => q.A > most / 2).sort((p, q) => i ? q.n - p.n : p.n - q.n)[0]; });
    return r && l && l.n - r.n > 1e-3 ? Object.assign([r.n, l.n], { full: Math.abs(V) / ((r.A + l.A) / 2 * (l.n - r.n)) }) : null;
  };
  /**
   * What is cut right through a wall, as boxes along it and up: [[s0, z0, s1, z1]]. Its two faces are laid out in a grid
   * of all the lines there are in them; what nothing covers, not even a skirting or a ledge, is a hole. One that runs
   * out at an end or the top must be a true rectangle, or a sloping top would pass for one. What the next wall takes off
   * an end is no hole. `own` on the list says there is more missing than that: the wall has an outline of its own.
   */
  const holesIn = (list, a, b) => {
    const u = unit(sub(b, a)), n = left(u), sides = [new Map(), new Map()], L = dist(a, b);
    for (const [v0, , i0, k] of list) for (let i = i0; i < i0 + k; i += 3) {
      const t = [0, 1, 2].map(j => { const o = (idx[i + j] + v0) * 3, x = pos[o] - a[0], y = pos[o + 1] - a[1]; return [x * u[0] + y * u[1], pos[o + 2], x * n[0] + y * n[1]]; });
      if (Math.max(t[0][2], t[1][2], t[2][2]) - Math.min(t[0][2], t[1][2], t[2][2]) > 1e-3) continue;
      const A = cross(sub(t[1], t[0]), sub(t[2], t[0])) / 2, side = sides[A < 0 ? 0 : 1], at = Math.round(t[0][2] * 500), f = side.get(at) || { A: 0, tris: [], n: t[0][2] }; // seen along the wall and up, the left face turns the other way
      if (Math.abs(A) < 1e-7) continue;
      side.set(at, f); f.A += Math.abs(A); f.tris.push(A < 0 ? [t[0], t[2], t[1]] : t);
    }
    const large = sides.map(m => [...m.values()].sort((p, q) => q.A - p.A)[0]), faces = large.map(f => f && ringsOf(f.tris.map(t => t.map(p => [p[0], p[1]]))));
    if (!faces[0]?.length || !faces[1]?.length) return [];
    const small = sides.flatMap(m => [...m.values()]).filter(f => !large.includes(f)).flatMap(f => f.tris), T = Math.abs(large[0].n - large[1].n);
    const bare = p => faces.every(r => r.filter(q => inside(p, q)).length % 2 === 0), under = p => small.some(t => { const c = [0, 1, 2].map(i => cross(sub(t[(i + 1) % 3], t[i]), sub(p, t[i]))); return c.every(v => v >= 0) || c.every(v => v <= 0); });
    const reach = small.flat().reduce(([p, q], v) => [Math.min(p, v[1]), Math.max(q, v[1])], [Infinity, -Infinity]).filter(isFinite); // as far down as its skirting goes
    const lines = k => { const l = faces.flat(2).map(p => p[k]).concat(k ? reach : []).sort((p, q) => p - q), o = [l[0]]; for (const v of l) if (v > o[o.length - 1] + 0.004) o.push(v); return o; }, S = lines(0), Z = lines(1), W = S.length - 1, H = Z.length - 1;
    if (W * H > 20000 || W < 1 || H < 1) return [];
    const open = new Float32Array(W * H), out = []; // how much of each square of the grid is open, where at least half of it is
    let less = 0;
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
      const at = (x, y) => [S[i] + (S[i + 1] - S[i]) * x, Z[j] + (Z[j + 1] - Z[j]) * y], size = (S[i + 1] - S[i]) * (Z[j + 1] - Z[j]), few = [[0.1, 0.11], [0.9, 0.12], [0.11, 0.9], [0.89, 0.88], [0.51, 0.48]].filter(([x, y]) => bare(at(x, y))).length;
      if (!few) continue;
      let share = few === 5 ? 1 : 0;
      if (!share) for (let k = 0; k < 100; k++) if (bare(at((k % 10 + 0.53) / 10, ((k / 10 | 0) + 0.47) / 10))) share += 0.01; // a slope or a curve runs through it
      if (share < 0.5 || under(at(0.51, 0.48))) less += share * size; else open[j * W + i] = share;
    }
    for (let c = 0; c < W * H; c++) {
      if (!open[c]) continue;
      const go = [[c, open[c]]], q = [W, H, 0, 0]; let A = 0; open[c] = 0;
      while (go.length) {
        const [k, share] = go.pop(), i = k % W, j = (k - i) / W; A += share * (S[i + 1] - S[i]) * (Z[j + 1] - Z[j]);
        q[0] = Math.min(q[0], i); q[1] = Math.min(q[1], j); q[2] = Math.max(q[2], i + 1); q[3] = Math.max(q[3], j + 1);
        for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) if (x >= 0 && y >= 0 && x < W && y < H && open[y * W + x]) { go.push([y * W + x, open[y * W + x]]); open[y * W + x] = 0; }
      }
      const r = [S[q[0]], Z[q[1]], S[q[2]], Z[q[3]]], end = q[0] === 0 || q[2] === W, all = (r[2] - r[0]) * (r[3] - r[1]);
      if (end && r[2] - r[0] < T + 0.01) continue;
      if (q[0] === 0) r[0] = 0; if (q[2] === W) r[2] = L;
      if (r[0] >= 0 && r[2] <= L && r[2] - r[0] > 0.05 && r[3] - r[1] > 0.05 && A > all * (end || q[3] === H ? 0.98 : 0.7)) out.push(r); else less += A;
    }
    out.own = less > (S[W] - S[0]) * (Z[H] - Z[0]) * 0.02;
    out.face = Math.max(large[0].A, large[1].A) + out.reduce((k, r) => k + (r[2] - r[0]) * (r[3] - r[1]), 0); // its side, holes and all
    return out;
  };
  /** A roof of one pitch, from its upward faces: {poly, slope, gables, eave}. */
  const pitched = list => {
    const { id, pts } = weld(), edges = new Map(), tops = [], next = new Map();
    let A = 0;
    for (const [v0, , i0, n] of list) for (let i = i0; i < i0 + n; i += 3) {
      const q = [0, 1, 2].map(k => { const o = (idx[i + k] + v0) * 3; return [pos[o], pos[o + 1], pos[o + 2]]; }), [a, b, c] = q, u = sub(b, a), v = sub(c, a), z = cross(u, v), w = Math.hypot(u[1] * (c[2] - a[2]) - (b[2] - a[2]) * v[1], (b[2] - a[2]) * v[0] - u[0] * (c[2] - a[2]), z);
      if (z < w * 0.08 || z < 1e-7) continue;
      const k = q.map(id); tops.push(q); A += z / 2;
      for (let j = 0; j < 3; j++) { const p = k[j], r = k[(j + 1) % 3]; if (p !== r && !edges.delete(r + '|' + p)) edges.set(p + '|' + r, [p, r]); }
    }
    for (const [p, q] of edges.values()) { if (next.has(p)) return null; next.set(p, q); }
    if (!next.size || tops.length > 2000) return null;
    const start = next.keys().next().value, ring = [];
    for (let at = start; at !== undefined && next.has(at); ) { ring.push(pts[at]); const to = next.get(at); next.delete(at); at = to; }
    return next.size || Math.abs(area(ring) - A) > A * 0.005 ? null : pitchOf(tops, ring);
  };
  const planArea = list => { let a = 0; for (const [v0, , i0, n] of list) for (let i = i0; i < i0 + n; i += 3) { const [p, q, r] = [0, 1, 2].map(k => (idx[i + k] + v0) * 3); a += Math.max(0, ((pos[q] - pos[p]) * (pos[r + 1] - pos[p + 1]) - (pos[q + 1] - pos[p + 1]) * (pos[r] - pos[p])) / 2); } return a; };

  // ---- Things only known by their size ----

  // Where the reader can't make out a shape it gives the box round it, square to the grid. That does for a cupboard. But
  // Revit counts the light a lamp throws, the swing of a door and the climb of a stair as part of them, so their boxes
  // are blocks that hide the room. Those are drawn another way, and `rough` on the element says which:
  //   box   the box itself
  //   own   a shape of Draftyard's, at the size the file gives: doors, windows, straight railings, trees
  //   spot  a marker where the light is
  //   veil  the box, but faint, for what has other things inside it
  const boxy = list => {
    if (list.length !== 1 || list[0][3] !== 36) return false;
    const b = boxIn(list), [v0, vn] = list[0];
    for (let i = v0 * 3; i < (v0 + vn) * 3; i++) { const k = i % 3; if (Math.abs(pos[i] - b[k]) > 1e-3 && Math.abs(pos[i] - b[k + 3]) > 1e-3) return false; }
    return true;
  };
  /** Whether that is all that is known of a thing's shape. A cupboard is a box too, but one that was read. */
  const guess = (e, list) => boxy(list) && ![e.i, ...(pieces.get(e.i) || [])].some(i => els.get(i)?.solid);
  const bulk = b => (b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2]), rough = {};
  let mids = null;
  /** Whether several smaller things stand inside a box. */
  const holdsOthers = (e, b) => {
    if (Math.min(b[3] - b[0], b[4] - b[1]) < 0.6 || b[5] - b[2] < 0.5) return false;
    if (!mids) {
      mids = new Grid(4);
      for (const o of model.elements) { if (into.has(o.i)) continue; const k = kindOf(o), c = k.group !== 'planting' && k.cat !== 'room' && boxIn(rowsOf(o)); if (c) { const x = (c[0] + c[3]) / 2, y = (c[1] + c[4]) / 2; mids.add([x, y, x, y], { i: o.i, x, y, z: (c[2] + c[5]) / 2, v: bulk(c) }); } }
    }
    const most = bulk(b) / 2;
    let n = 0;
    for (const o of mids.near([b[0], b[1], b[3], b[4]])) if (o.i !== e.i && o.v < most && o.x > b[0] && o.x < b[3] && o.y > b[1] && o.y < b[4] && o.z > b[2] && o.z < b[5] && ++n > 3) return true;
    return false;
  };
  const TREE = /tree|shrub|bush|hedge|palm|oak\b|\b(maple|sycamore|poplar|birch|elm|ash|aspen|beech|cherry|dogwood|hawthorn|hickory|linden|\w*locust|magnolia|walnut|willow)\b|conifer|pine\b|spruce|\bfir\b|cedar|juniper|cypress|hemlock|larch|\byew\b/i, EVERGREEN = /conifer|pine\b|spruce|\bfir\b|cedar|juniper|cypress|hemlock|larch|\byew\b/i;
  /** How to draw a thing that is no more than a box, if not as that box. */
  const standIn = (group, name, w, d, h, up, bare) => {
    const least = Math.min(w, d), most = Math.max(w, d), says = name.replace(/[_-]+/g, ' '), living = group === 'planting' || group === 'entourage';
    if (group === 'lighting') { // what it lights is part of it: only the top is sure, and the plan size unless that is a whole room
      if (h < 0.35 || (up < 1.2 && least < 0.65 && h < 2.2)) return null;
      const [x, y] = least > 1.3 ? [0.3, 0.3] : [w, d];
      return { rough: 'spot', lift: h - 0.08, of: `${long(x)} × ${long(y)}`, make: { shape: 'box', w: x, d: y, h: 0.08, m: mat['White paint'] } };
    }
    if (living && (/\b(sitting|standing|walking|person|people|human|(wo)?m[ae]n|(fe)?male|girl|boy|child)\b/i.test(says) || (bare && group === 'entourage' && most < 1.1 && h > 1.4 && h < 2.1 && !TREE.test(says)))) return most > 1.3 || h < 1 || h > 2.2 ? null : { rough: 'own', make: { shape: 'person', w: Math.min(w, 0.5), d: Math.min(d, 0.3), h, m: mat['Fabric, blue'], m2: mat.Skin } };
    if (living && least > 1.2 && most > 3 && most < 7 && h > 1 && h < 3 && (/\b(car|suv|van|truck|vehicle|automobile|sedan)\b/i.test(says) || (bare && group === 'entourage' && most > least * 1.8 && !TREE.test(says)))) return { rough: 'own', turn: w > d ? Math.PI / 2 : 0, make: { shape: 'car', w: least, d: most, h, m: mat['Car paint'], m2: mat['Black glass'] } };
    if ((group === 'planting' || (living && TREE.test(says))) && most < least * 1.6 && least > 0.35) return { rough: 'own', make: { shape: EVERGREEN.test(says) ? 'conifer' : h > 2.2 ? 'tree' : 'shrub', w: least, d: least, h, m: mat.Foliage, m2: mat.Bark } };
    return null;
  };

  // ---- Levels, materials and types ----

  const low = boxIn([...rows.values()].flat()) || [0, 0, 0, 0, 0, 3];
  const storeys = (model.storeys || []).map(([n, z], i) => [n || 'Level ' + (i + 1), Number.isFinite(z) ? z * FT : 0]);
  // Where the levels themselves can't be read, things still say which one they are on, and most of what stands on it is at its height.
  const onLevel = new Map();
  if (!storeys.length) {
    const ids = new Map();
    for (const e of model.elements) {
      const b = /^IFC(WALL|DOOR|FURNITURE|COLUMN|SANITARY|CURTAIN)/.test(e.t) && boxIn(rows.get(e.i) || []);
      if (!b) continue;
      const id = param(e, 'LevelElementId') ?? null, at = ids.get(id) || new Map(), k = Math.round(b[2] * 50), z = at.get(k) || { z: b[2], n: 0 };
      ids.set(id, at); at.set(k, z); z.n++;
    }
    if (ids.size > 1) ids.delete(null);
    const found = [...ids].map(([id, at]) => ({ id, z: [...at.values()].sort((a, b) => b.n - a.n || a.z - b.z)[0].z, n: [...at.values()].reduce((s, x) => s + x.n, 0) })).filter((l, _, all) => l.n > 2 || all.length === 1).sort((a, b) => a.z - b.z);
    for (const { id, z } of found) { const v = Math.abs(z) < 5e-4 ? 0 : z; if (!storeys.length || v > storeys[storeys.length - 1][1] + 0.05) storeys.push(['Level ' + (storeys.length + 1), v]); onLevel.set(id, storeys.length - 1); }
  }
  const { mat, v3, start } = seed(doc, { units: units || 'mm', name, levels: storeys.length ? storeys : [['Level 1', low[2]]] });
  const lv = doc.of('level').slice(), up = lv.slice().sort((a, b) => a.z - b.z);
  const levelOf = (e, z) => lv[e.s ?? onLevel.get(param(e, 'LevelElementId'))] || up.filter(l => l.z < z + 0.5).pop() || up[0];
  const topAt = (z0, z1) => up.find(l => l.z > z0 + 0.1 && Math.abs(l.z - z1) < 0.006);

  // The box of something half read may run on down to the zero of a survey, a few hundred metres below. It is taken up to its level.
  const high = up[up.length - 1].z - up[0].z + 40, lift = (a, v0, vn, z0, z1) => { for (let i = v0 * 3 + 2; i < (v0 + vn) * 3; i += 3) if (Math.abs(a[i] - z0) < 0.01) a[i] = z1; };
  for (const list of rows.values()) for (const r of list) {
    const b = r[3] === 36 && boxIn([r]);
    if (!b || b[5] - b[2] < high || !boxy([r])) continue;
    const l = up.filter(l => l.z < b[5] - 0.2).pop();
    if (l && l.z > b[2]) { lift(pos, r[0], r[1], b[2], l.z); lift(edge, r[5], r[6], b[2], l.z); }
  }

  const made = new Map(), hex = c => '#' + [c & 255, c >> 8 & 255, c >> 16 & 255].map(v => v.toString(16).padStart(2, '0')).join('');
  const newMat = (n, color, alpha = 1) => { const k = n + '|' + color + '|' + alpha; if (!made.has(k)) made.set(k, doc.add({ cat: 'material', name: n, color, hatch: hatchOf(n), ...(alpha < 0.99 ? { alpha: Math.max(0.1, +alpha.toFixed(2)) } : {}), file: true })); return made.get(k); };
  const matAt = i => { const m = model.materials?.[i]; return m && newMat(m[0] || 'Material', Number.isInteger(m[1]) ? hex(m[1]) : '#c8c8c4', 1 - (m[2] || 0)); };
  const matNamed = (n, colour) => { const l = model.materials || [], i = l.findIndex(m => m[0] === n && m[1] === colour), k = i >= 0 ? i : l.findIndex(m => m[0] === n); return k >= 0 ? matAt(k) : 0; };
  /** The material a row is drawn in. */
  const matOf = (row, e, filed) => {
    const [n = '', read] = materials[row[7]] || [], rgb = row[4] & 0xffffff;
    if (n.startsWith('Layer ')) { const b = model.layers?.[e.id]?.bands?.find(b => b[1] === rgb); return (b && matNamed(b[2], b[1])) || newMat(b?.[2] || 'Layer', hex(rgb), (row[4] >>> 24) / 255); }
    if (!n || n.startsWith('Category ')) return mat[e.t === 'IFCWINDOW' || ((e.t === 'IFCPLATE' || n === 'Category IFCPLATE') && !SOLID.test(`${e.fam || ''} ${e.typ || ''}`)) ? 'Glass' : PLAIN[filed] || 'White paint'];
    if (model.materials?.[row[7]]?.[0] === n) return matAt(row[7]);
    return matNamed(n, rgb) || newMat(n, read ? hex(rgb) : '#c8c8c4', (row[4] >>> 24) / 255);
  };
  /** The rows as the project keeps them, and the materials that cover most of the thing. */
  const draw = (e, filed) => {
    const p = [], seen = new Map();
    let open = false;
    for (const i of [e.i, ...(pieces.get(e.i) || [])]) for (const r of rows.get(i) || []) { const m = matOf(r, els.get(i), filed); p.push([...r.slice(0, 7), m]); open ||= !!r[8]; seen.set(m, (seen.get(m) || 0) + r[3]); }
    const most = [...seen].sort((a, b) => b[1] - a[1]).map(m => m[0]), clear = m => (doc.get(m).alpha || 1) < 0.99;
    return { mesh: { b: key, p, ...(open ? { open } : {}) }, solid: most.filter(m => !clear(m)), glass: most.filter(clear) };
  };

  const types = new Map(), long = v => length(Math.round(v * 20) / 20, units || 'mm', { unit: true, den: 2 });
  /** The type an element is of, made the first time it is met. */
  const typeOf = (e, of, group, make, size = '') => {
    const fam = named(e.fam || param(e, 'Family')), typ = named(e.typ || param(e, 'Type')), n = typ || fam || clean(e.n, e.id) || 'Type', all = [of, group, fam, n].join('|'), k = all + '|' + size;
    let id = types.get(k);
    if (!id) types.set(k, id = doc.add({ cat: 'type', of, name: size && types.has(all) ? `${n}, ${size}` : n, ...(fam && fam !== n ? { fam } : {}), ...(group ? { group } : {}), ...make(), file: true }));
    types.set(all, id);
    return id;
  };
  /** What an element's name says without its number: "LightingFixture-4026422" is a lighting fixture. */
  const clean = (n, id) => { const w = id && n?.endsWith('-' + id) && /^[A-Z][A-Za-z]+(?=-\d+$)/.exec(n); return w ? w[0].replace(/([a-z])([A-Z])/g, (_, a, b) => a + ' ' + b.toLowerCase()) : named((n || '').replace(/:\d+$/, '').split(':').pop().trim()); };
  /** Layers outside first, or top first, however the file gives them. */
  const layersOf = (e, thick, filed) => {
    const bands = model.layers?.[e.id]?.bands, s = model.layerSets?.[e.ls]?.layers;
    let l = bands ? bands.map(([w, c, n]) => ({ m: matNamed(n, c) || newMat(n || 'Layer', Number.isInteger(c) ? hex(c) : '#c8c8c4'), t: w * FT, n }))
      : s ? s.map(([m, w, n]) => ({ m: matAt(m) || mat[PLAIN[filed]], t: w * FT, n: n || model.materials?.[m]?.[0] || '' })) : [];
    l = l.filter(y => y.t > 2e-4);
    if (!l.length) return [{ m: matAt(e.m) || mat[PLAIN[filed]] || mat['White paint'], t: Math.max(0.005, thick || 0.2), role: 'structure' }];
    const says = y => /\bair\b/i.test(y.n) ? 'air' : /insul|batt|mineral wool/i.test(y.n) ? 'insulation' : '', core = l.filter(y => !says(y)).sort((a, b) => b.t - a.t)[0];
    return l.map(y => { const role = y === core ? 'structure' : says(y); return { m: y.m, t: y.t, ...(role ? { role } : {}) }; });
  };
  const sum = l => l.reduce((s, y) => s + y.t, 0), median = l => l.slice().sort((a, b) => a - b)[l.length >> 1];

  // ---- One kind at a time ----

  const out = [], walls = [], props = {}, counts = {};
  /** Common to everything that came from the file. */
  const base = (e, cat, z0) => { const l = levelOf(e, z0), note = param(e, 'Comments'), d = z0 - l.z; return { cat, level: l.id, src: [key, e.id || String(e.i), ...(e.gid ? [e.gid] : [])], ...(note ? { note: String(note) } : {}), off: Math.abs(d) < 5e-5 ? 0 : d }; };
  const keep = (e, el, mesh) => { if (el.rough) rough[el.rough] = (rough[el.rough] || 0) + 1; const id = doc.add({ ...el, mesh }), k = el.cat === 'component' ? doc.get(el.type).group : el.cat; out.push([id, e]); counts[k] = (counts[k] || 0) + 1; return id; };
  /** A box as something you can see through: there is a thing here, but not one of this shape. */
  let faint = null;
  const veiled = mesh => { faint ||= doc.add({ cat: 'material', name: 'Shape not read', color: '#6f8fb3', alpha: 0.12, faint: true, file: true }); return { ...mesh, p: mesh.p.map(r => [...r.slice(0, 7), faint]) }; };
  /** Base and top the way walls and columns say them. */
  const stand = (el, z0, z1) => { const { off, ...r } = el, t = topAt(z0, z1); return { ...r, ...(off ? { base: off } : {}), ...(t ? { top: t.id } : { h: z1 - z0 }) }; };

  // Shapes modelled in place and filed under walls. Such a family is made for the one thing and named like its type
  // ("Light Pole 2: Light Pole"), which a real wall's never is ("Basic Wall: Brick 200").
  const famOf = e => e.fam || param(e, 'Family') || '', stem = s => String(s).replace(/[\s\d]+$/, ''), kin = new Map(), hosts = new Set();
  for (const e of model.elements) { if (e.t === 'IFCWALL' && famOf(e)) kin.set(famOf(e), (kin.get(famOf(e)) || 0) + 1); if (e.host !== undefined) hosts.add(whole(e.host)); }
  const inPlace = e => kin.get(famOf(e)) < 3 && !hosts.has(e.i) && stem(famOf(e)) === stem(e.typ || param(e, 'Type') || '');
  function wall(e, list, filed) {
    const info = model.layers?.[e.id], n = info?.out && Math.hypot(...info.out) > 0.5 ? unit(info.out) : null, curtain = e.t === 'IFCCURTAINWALL' || /curtain/i.test(e.fam || '');
    const about = pieces.get(e.i)?.map(i => els.get(i)) || [], d = draw(e, filed), box0 = boxIn(list), z0 = box0[2], z1 = box0[5];
    let u = null, T = info ? sum(info.bands.map(b => ({ t: b[0] * FT }))) : model.layerSets?.[e.ls] ? sum(model.layerSets[e.ls].layers.map(l => ({ t: l[1] * FT }))) : 0;
    if (n) u = [n[1], -n[0]];
    else if (e.at && e.rot !== undefined || e.at && e.ex) { const r = e.rot || 0, a = [Math.cos(r), Math.sin(r)], b = boxIn(list, [0, 0], a), w = b[3] - b[0], t = b[4] - b[1]; u = (T && !curtain ? Math.abs(t - T) <= Math.abs(w - T) : w >= t) ? a : left(a); }
    let b = u && boxIn(list, [0, 0], u);
    if (!b || (b[4] - b[1] > Math.max(T, 0.05) * 1.5 + 0.12)) { const r = runs(list); if (r) { const bb = boxIn(list, [0, 0], r.u); if (!b || bb[4] - bb[1] < (b[4] - b[1]) * 0.7) { u = r.u; b = bb; if (n && dot(left(u), n) < 0) { u = mul(u, -1); b = boxIn(list, [0, 0], u); } } } }
    const deep = b[4] - b[1], long = b[3] - b[0], only = !curtain && guess(e, list), slant = only && !T && z1 - z0 > 1.5 && deep > 0.6 && deep * 4 > long; // the box round a wall that runs at an angle
    // Types whose names can't be read may all be called the same. Walls of one type are as thick as each other, so these are told apart by that.
    const faces = curtain || slant ? null : sidesIn(list, u), [right, over] = faces || [b[1], b[4]], thick = over - right;
    const shape = !curtain && !slant && !only && !d.mesh.open && (inPlace(e) || thick > Math.max(1, z1 - z0) || Math.abs((faces?.full || 0) - 1) > (kin.get(famOf(e)) > 2 ? 0.45 : 0.15));
    if (shape) { const el = stand(base(e, 'wall', z0), z0, z1), type = typeOf({ n: e.typ || param(e, 'Type') || 'Wall' }, 'wall', 'shape', () => ({ kind: 'basic', use: 'interior', layers: [{ m: d.solid[0] || mat['White paint'], t: 0.2, role: 'structure' }], group: undefined, fixed: true })); keep(e, { ...el, type }, { ...d.mesh, q: { length: ((param(e, 'Length') || 0) * FT) || long } }); return; }
    const type = typeOf(e, 'wall', undefined, () => {
      if (curtain) {
        const panes = about.filter(p => p.t === 'IFCPLATE' && p.bb), bars = about.filter(p => p.t === 'IFCMEMBER' && p.bb), wide = p => Math.max(p.bb[3] - p.bb[0], p.bb[4] - p.bb[1]) * FT, thin = p => Math.min(p.bb[3] - p.bb[0], p.bb[4] - p.bb[1], p.bb[5] - p.bb[2]) * FT, mull = bars.length ? Math.max(0.02, median(bars.map(thin))) : 0.05;
        return { kind: 'curtain', use: 'exterior', u: panes.length ? Math.max(0.2, median(panes.map(wide)) + mull) : 1.5, v: panes.length ? Math.max(0.2, median(panes.map(p => (p.bb[5] - p.bb[2]) * FT)) + mull) : 1.5, mull, deep: Math.min(0.4, Math.max(0.05, deep)), glass: d.glass[0] || mat.Glass, frame: d.solid[0] || mat['Aluminium, dark'] };
      }
      const layers = layersOf(e, T || (slant ? 0.2 : thick), filed), outside = param(e, 'IsExternal') ?? !/interior|partition|internal/i.test(e.typ || '');
      return { kind: 'basic', use: outside ? 'exterior' : 'interior', layers };
    }, curtain || T || slant ? '' : length(thick, units || 'mm', { unit: true, den: 8 }));
    const t = curtain ? deep : T || sum(doc.get(type).layers), el = stand(base(e, 'wall', z0), z0, z1), mark = param(e, 'Mark');
    if (mark) el.mark = String(mark);
    // Bent, leaning or stepped in plan: kept as it is, since nothing here draws one.
    if (slant || deep > t * 1.6 + 0.1 || long < 0.05) { const veil = only && (slant || (T && z1 - z0 > 1.5 && deep > 0.4 && deep * 8 > long) || holdsOthers(e, box0)), mesh = veil ? veiled(d.mesh) : d.mesh; keep(e, { ...el, type, ...(veil ? { rough: 'veil' } : {}) }, { ...mesh, q: { length: ((param(e, 'Length') || 0) * FT) || long } }); return; }
    const m = (right + over) / 2, at = s => mad(mul(u, s), left(u), m);
    walls.push({ e, list, el: { ...el, type, a: at(b[0]), b: at(b[3]), ...(Math.abs(t - (curtain ? doc.get(type).deep : sum(doc.get(type).layers))) > 0.0015 ? { thick: t } : {}) }, d, t, z0, z1 });
  }

  function flat(e, list, cat) {
    const under = cat !== 'floor', b = boxIn(list), z = under ? b[2] : b[5], up = cat === 'roof' && !e.ex?.poly && pitched(list), deep = up && (up.eave - b[2]) / Math.hypot(1, up.slope); // its thickness, square to the slope
    const d = draw(e, cat), layers = layersOf(e, deep || (e.ex?.h || 0) * FT || b[5] - b[2], cat), type = typeOf(e, cat, undefined, () => ({ layers }));
    const el = base(e, cat, z), most = Math.max(...list.map(r => planArea([r]))), thick = sum(doc.get(type).layers);
    let o = outlineAt(list, z, !under);
    // All of it has to be at that height, or it steps or slopes.
    if (o) { const [x0, y0, x1, y1] = bounds(o.poly); if (most > o.flat * 1.02 || x0 - b[0] > 0.01 || y0 - b[1] > 0.01 || b[3] - x1 > 0.01 || b[4] - y1 > 0.01) o = null; }
    else if (e.at && e.ex?.poly?.length > 2 && Math.abs(b[5] - b[2] - thick) < 0.005) {
      const at = pt(e.at), r = e.rot || 0, c = Math.cos(r), n = Math.sin(r), W = p => [at[0] + (p[0] * c - p[1] * n) * FT, at[1] + (p[0] * n + p[1] * c) * FT], ring = l => { const q = tidy(l.map(W), 1e-3); return area(q) < 0 ? q.reverse() : q; };
      o = { poly: ring(e.ex.poly), holes: [...(e.ex.voids || []), ...(model.openings || []).filter(h => h.plan && h.host === e.i).map(h => h.plan)].map(ring).filter(h => h.length > 2) };
    }
    if (up && Math.abs(deep - thick) < 0.02) keep(e, { ...el, type, poly: up.poly, slope: up.slope, overhang: 0, gables: up.gables, form: !up.gables.length ? 'hip' : up.gables.length === up.poly.length - 1 ? 'shed' : 'gable' }, d.mesh);
    else if (o && o.poly.length > 2 && o.poly.length < 400) keep(e, { ...el, type, poly: o.poly, ...(o.holes.length ? { holes: o.holes } : {}), ...(cat === 'roof' ? { form: 'flat', slope: 0, overhang: 0, gables: [] } : {}) }, d.mesh);
    else keep(e, { ...el, type }, { ...d.mesh, q: { area: most } });
  }

  function hosted(e, list, cat) {
    const at = e.at ? pt(e.at) : null, r = e.rot || 0, u = [Math.cos(r), Math.sin(r)], d = draw(e, cat), box = list.length ? boxIn(list) : null;
    const c = at && e.cut ? mad(mad(at, u, e.cut[2] * FT), left(u), e.cut[3] * FT) : at || [(box[0] + box[3]) / 2, (box[1] + box[4]) / 2];
    let z = (at ? at[2] : box[2]) + (e.cut?.[4] ? e.cut[4][0] * FT : 0);
    const mark = cat === 'window' ? param(e, 'Mark', 'Type Mark') : param(e, 'Mark');
    const only = !!box && guess(e, list), thru = only && wallThrough(box), w = walls.find(w => w.e.i === whole(e.host)) || (only ? thru?.w : nearWall(c, z, u)), dir = w && unit(sub(w.el.b, w.el.a)), along = !w || Math.abs(dot(dir, u)) > 0.7;
    let W = (e.size?.[0] || (only && !e.cut && thru ? (thru.s1 - thru.s0) / FT : along ? e.cut?.[0] ?? e.ex?.w : e.cut?.[1] ?? e.ex?.d) || 0) * FT || (box ? (() => { const b = boxIn(list, [0, 0], dir || u); return b[3] - b[0]; })() : 0.9);
    let H = (e.size?.[1] || e.cut?.[4]?.[1] || e.ex?.h || 0) * FT || (box ? box[5] - box[2] : 2.1);
    // The hole it really has in its wall says where its middle is, and how big it is if what the file says is far from that.
    const says = (e.fam || '') + ' ' + (e.typ || '') + ' ' + (e.n || ''), hole = w && !only && list.length ? holeOf(w, boxIn(list, [0, 0], dir), dot(w.el.a, dir)) : null;
    if (hole) { const [s0, z0, s1, z1] = hole; if (Math.abs(s1 - s0 - W) > 0.12) W = s1 - s0; if (z0 > w.z0 + 0.02 ? Math.abs(z - z0) > 0.05 : z > z0 + 0.05) z = z0; if (Math.abs(z + H - z1) > 0.12 && z1 < w.z1 - 0.02) H = z1 - z; }
    const type = typeOf(e, cat, undefined, () => cat === 'door' ? { shape: e.void ? 'cased' : doorShape(says, W), w: W, h: H, frame: d.solid[1] || d.solid[0] || mat['White paint'], panel: d.solid[0] || mat['White paint'], glass: d.glass[0] || mat.Glass, ...(d.glass.length || (only && /glass|glaz|lite\b|storefront/i.test(says)) ? { glazed: true } : {}) }
      : { shape: /double.?hung|\bsash\b/i.test(says) ? 'hung' : /slid/i.test(says) ? 'slider' : /awning|hopper/i.test(says) ? 'awning' : /casement/i.test(says) ? 'casement' : 'fixed', w: W, h: H, sill: w ? Math.max(0, z - lv.find(l => l.id === w.el.level).z) : 0.9, frame: d.solid[0] || mat['White paint'], glass: d.glass[0] || mat.Glass });
    const t = doc.get(type), el = { ...base(e, cat, z), type, ...(mark !== undefined ? { mark: String(mark) } : {}), ...(Math.abs(W - t.w) > 0.001 ? { w: W } : {}), ...(Math.abs(H - t.h) > 0.001 ? { h: H } : {}) };
    delete el.off;
    if (w) {
      const { level, ...rest } = el, side = only && spread(box, w.el);
      // Its box takes in the open leaf, so it says which side that is on, though not which edge it hangs from.
      keep(e, { ...rest, host: w.id, d: hole ? (hole[0] + hole[2]) / 2 : only && !e.cut && thru ? (thru.s0 + thru.s1) / 2 : dot(sub(c, w.el.a), dir), sill: z - doc.z(w.el.level), ...(only ? { rough: 'own', ...(cat === 'door' && side.n0 + side.n1 < -0.1 ? { flipY: true } : {}) } : {}) }, only ? undefined : d.mesh);
    } else keep(e, { ...el, at: [c[0], c[1]], rot: r, ...(only ? { rough: 'veil' } : {}) }, only ? veiled(d.mesh) : d.mesh);
  }
  /** The hole in a wall that something stands in, by the box round its shape: one it fills, and not one it shares or that the wall ends in. */
  function holeOf(w, b, from) {
    const s0 = b[0] - from, s1 = b[3] - from, L = dist(w.el.a, w.el.b);
    let best = null, most = 0;
    for (const q of w.holes || []) {
      const over = Math.max(0, Math.min(s1, q[2]) - Math.max(s0, q[0])) * Math.max(0, Math.min(b[5], q[3]) - Math.max(b[2], q[1]));
      if (over > most && over > (q[2] - q[0]) * (q[3] - q[1]) * 0.6 && q[2] - q[0] < s1 - s0 + 0.2 && q[0] > 1e-3 && q[2] < L - 1e-3) { most = over; best = q; }
    }
    return best;
  }
  /** How far a box reaches along a wall, and to its left. */
  function spread(b, { a, b: q }) {
    const d = unit(sub(q, a)), p = [[b[0], b[1]], [b[3], b[1]], [b[3], b[4]], [b[0], b[4]]].map(p => sub(p, a)), s = p.map(p => dot(p, d)), n = p.map(p => cross(d, p));
    return { s0: Math.min(...s), s1: Math.max(...s), n0: Math.min(...n), n1: Math.max(...n) };
  }
  /** The wall that a door known only by its box stands in: one that runs right through the box, nearest to one side of it. */
  function wallThrough(b) {
    let best = null, far = Infinity;
    for (const w of near.near([b[0], b[1], b[3], b[4]])) {
      const { a, b: q } = w.el, d = unit(sub(q, a)), r = spread(b, w.el), off = Math.min(Math.abs(r.n0), Math.abs(r.n1));
      if (Math.min(Math.abs(d[0]), Math.abs(d[1])) > 0.05 || r.s0 < -0.05 || r.s1 > dist(a, q) + 0.05 || r.n0 > w.t / 2 || r.n1 < -w.t / 2 || w.z0 > b[2] + 0.4 || w.z1 < b[2] + 1) continue;
      if (off < far) { far = off; best = { w, ...r }; }
    }
    return best;
  }
  const doorShape = (s, w) => /overhead|garage|roll(ing|er)|sectional/i.test(s) ? 'garage' : /bi-?fold/i.test(s) ? 'bifold' : /pocket/i.test(s) ? 'pocket' : /slid|bypass|patio/i.test(s) ? 'sliding' : /opening|cased/i.test(s) ? 'cased' : /double|pair/i.test(s) || w > 1.35 ? 'double' : 'single';

  function column(e, list) {
    const at = e.at && pt(e.at), r = e.rot || 0, u = [Math.cos(r), Math.sin(r)], d = draw(e, 'column'), b = at && boxIn(list, at, u), z = boxIn(list), x = e.ex, W = b ? b[3] - b[0] : 0, D = b ? b[4] - b[1] : 0, I = x?.shape?.IShape;
    const upright = b && W < (z[5] - z[2]) * 1.5 && (!x || (W < x.w * FT * 1.6 + 0.05 && D < x.d * FT * 1.6 + 0.05));
    const type = typeOf(e, 'column', undefined, () => ({ shape: I ? 'i' : x?.r || x?.shape?.CircleHollow ? 'round' : 'rect', w: W || 0.3, d: D || 0.3, ...(I ? { web: (own(e, 'SectionWebThickness') || I.web_thickness_feet || 0.03) * FT, flange: (own(e, 'SectionFlangeThickness') || I.flange_thickness_feet || 0.05) * FT } : {}), m: d.solid[0] || mat.Concrete, use: e.t === 'IFCCOLUMN' && /structural/i.test(param(e, 'Category') || '') ? 'structural' : 'architectural' }));
    const el = { ...stand(base(e, 'column', z[2]), z[2], z[5]), type, ...(param(e, 'Mark') ? { mark: String(param(e, 'Mark')) } : {}) };
    if (!upright) { keep(e, el, { ...d.mesh, q: { length: z[5] - z[2] } }); return; }
    keep(e, { ...el, at: mad(mad(at, u, (b[0] + b[3]) / 2), left(u), (b[1] + b[4]) / 2), rot: r }, d.mesh);
  }

  function beam(e, list) {
    const r = runs(list), d = draw(e, 'beam'), z = boxIn(list), b = r && boxIn(list, [0, 0], r.u), I = own(e, 'SectionShape') === 'I', w = (own(e, 'SectionWidth') || 0) * FT || (b ? b[4] - b[1] : 0.2);
    const tops = b && [b[0], b[3]].map(s => { let t = -Infinity; for (const [v0, vn] of list) for (let i = v0 * 3; i < (v0 + vn) * 3; i += 3) if (Math.abs(pos[i] * r.u[0] + pos[i + 1] * r.u[1] - s) < Math.max(0.02, (b[3] - b[0]) * 0.03)) t = Math.max(t, pos[i + 2]); return t; });
    const straight = b && b[3] - b[0] > 2 * (b[4] - b[1]) && b[4] - b[1] < w * 1.6 + 0.05 && tops.every(Number.isFinite), pitch = straight ? Math.abs(tops[0] - tops[1]) : 0, h = (own(e, 'SectionDepth') || 0) * FT || z[5] - z[2] - pitch;
    const type = typeOf(e, 'beam', undefined, () => ({ shape: I ? 'i' : 'rect', w: Math.max(0.02, w), h: Math.max(0.02, h), ...(I ? { web: (own(e, 'SectionWebThickness') || 0.03) * FT, flange: (own(e, 'SectionFlangeThickness') || 0.05) * FT } : {}), m: d.solid[0] || mat.Steel }));
    const el = { ...base(e, 'beam', z[5]), type, ...(param(e, 'Mark') ? { mark: String(param(e, 'Mark')) } : {}) };
    if (!straight) { keep(e, el, { ...d.mesh, q: { length: ((own(e, 'AxisLength') || 0) * FT) || (r ? r.s : 0) } }); return; }
    const m = (b[1] + b[4]) / 2, at = s => mad(mul(r.u, s), left(r.u), m), hi = Math.max(...tops);
    keep(e, { ...el, a: at(b[0]), b: at(b[3]), ...(pitch > 0.005 ? { za: tops[0] - hi, zb: tops[1] - hi } : {}) }, d.mesh);
  }

  function loose(e, list, group) {
    const r = e.rot || 0, u = [Math.cos(r), Math.sin(r)], b = boxIn(list, [0, 0], u), d = draw(e, group), size = [b[3] - b[0], b[4] - b[1], b[5] - b[2]].map(v => Math.max(0.01, v)), at = mad(mul(u, (b[0] + b[3]) / 2), left(u), (b[1] + b[4]) / 2);
    const only = guess(e, list), as = only && standIn(group, `${e.fam || ''} ${e.typ || ''} ${e.n || ''}`, ...size, base(e, 'component', b[2]).off || 0, e.void), mark = param(e, 'Mark') ? { mark: String(param(e, 'Mark')) } : {};
    if (as) {
      const type = typeOf(e, 'component', group, () => as.make, as.of || `${long(as.make.w)} × ${long(as.make.h)}`);
      keep(e, { ...base(e, 'component', b[2] + (as.lift || 0)), type, at, rot: r + (as.turn || 0), rough: as.rough, ...mark }, undefined);
      return;
    }
    const veil = only && ((e.void && e.t !== 'IFCPLATE') || /\b(path of travel|clearance|clear (floor )?space|egress|turning (circle|radius|space))\b/i.test(`${e.fam || ''} ${e.typ || ''}`) || holdsOthers(e, b)); // or marks out room to move in
    const type = typeOf(e, 'component', group, () => ({ shape: 'box', w: size[0], d: size[1], h: size[2], m: d.solid[0] || d.glass[0] || mat['White paint'], m2: d.solid[1] || d.solid[0] || mat['White paint'] })), t = doc.get(type);
    keep(e, { ...base(e, 'component', b[2]), type, at, rot: r, ...(Math.abs(size[0] - t.w) > 0.01 || Math.abs(size[1] - t.d) > 0.01 ? { size: [size[0], size[1]] } : {}), ...mark, ...(only ? { rough: veil ? 'veil' : 'box' } : {}) }, veil ? veiled(d.mesh) : d.mesh);
  }

  function lump(e, list, cat) { // stairs and railings: always as drawn, if a shape is all there is
    const only = list.every(r => guess(e, [r])), b = boxIn(list), X = b[3] - b[0], Y = b[4] - b[1], rail = only && cat === 'railing' && list.length === 1 && Math.min(X, Y) < 0.25 && Math.max(X, Y) > 0.4 && b[5] - b[2] > 0.5 && b[5] - b[2] < 1.7, d = draw(e, cat), m = d.solid[0] || mat[PLAIN[cat]], n = (k, f) => { const v = param(e, k); return typeof v === 'number' ? v * FT : f; };
    const type = typeOf(e, cat, undefined, () => cat === 'stair' ? { rise: n('RiserHeight', 0.18), going: n('TreadLength', 0.28), w: 1.1, m, side: d.solid[1] || m, open: false } : { h: rail ? b[5] - b[2] : Math.min(1.4, Math.max(0.3, n('Height', 1))), infill: d.glass.length ? 'glass' : 'balusters', m, rail: d.solid[1] || m, ...(d.glass.length ? { glass: d.glass[0] } : {}) }, rail ? long(b[5] - b[2]) : '');
    const { off, ...el } = base(e, cat, b[2]), t = cat === 'stair' && topAt(b[2], b[5]);
    if (rail) { const x = (b[0] + b[3]) / 2, y = (b[1] + b[4]) / 2; keep(e, { ...el, type, ...(off ? { off } : {}), pts: X > Y ? [[b[0], y], [b[3], y]] : [[x, b[1]], [x, b[4]]], rough: 'own' }, undefined); return; }
    keep(e, { ...el, type, ...(only ? { rough: 'veil' } : {}), ...(off ? { [cat === 'stair' ? 'base' : 'off']: off } : {}), ...(t ? { top: t.id } : cat === 'stair' ? { h: b[5] - b[2] } : {}) }, { ...(only ? veiled(d.mesh) : d.mesh), q: cat === 'stair' ? { risers: param(e, 'NumberOfRiser'), riser: n('RiserHeight'), going: n('TreadLength') } : { length: n('Length') } });
  }

  // ---- Walls first, since doors and rooms are found by them ----

  const jobs = [], all = model.elements.filter(e => !into.has(e.i) && !gaps.has(e.i)), none = [];
  for (const e of all) {
    const k = kindOf(e), list = rowsOf(e);
    if (k.cat === 'room') jobs.push([3, e, k, list]);
    else if (!list.length) none.push(e);
    else jobs.push([k.cat === 'wall' ? 0 : HOSTED.has(k.cat) ? 1 : 2, e, k, list]);
  }
  jobs.sort((a, b) => a[0] - b[0]);
  let step = 0;
  const go = job => { if (++step % 200 === 0) tell(step, jobs.length); return job; };
  for (const job of jobs) if (job[0] === 0) { const [, e, , list] = go(job); wall(e, list, 'wall'); }
  heal(walls);
  const near = new Grid(3);
  for (const w of walls) { w.id = keep(w.e, w.el, w.d.mesh); const [x0, y0, x1, y1] = bounds([w.el.a, w.el.b]), g = w.t / 2 + 0.15; near.add([x0 - g, y0 - g, x1 + g, y1 + g], w); }
  /** The wall a door or window with no host is standing in, such as a door in a curtain wall. */
  function nearWall(p, z, u) {
    let best = null, far = Infinity;
    for (const w of near.near([p[0], p[1], p[0], p[1]])) {
      const { a, b } = w.el, d = unit(sub(b, a)), n = Math.abs(cross(d, sub(p, a))), s = dot(sub(p, a), d);
      if (Math.abs(cross(d, u)) > 0.12 || n > w.t / 2 + 0.12 || s < 0 || s > dist(a, b) || z < w.z0 - 0.3 || z > w.z1) continue;
      if (n < far) { far = n; best = w; }
    }
    return best;
  }
  for (const w of walls) if (doc.get(w.el.type).kind !== 'curtain' && !boxy(w.list)) {
    w.holes = holesIn(w.list, w.el.a, w.el.b);
    if (w.holes.own) doc.set(w.id, { mesh: { ...doc.get(w.id).mesh, own: true } });
  }
  // Holes nothing fills are openings, so that a wall built afresh keeps them.
  const hole = doc.types('opening')[0];
  const opens = [];
  for (const o of model.openings || []) {
    const e = els.get(o.host), w = o.ring && !o.recess && e?.at && walls.find(w => w.e.i === whole(o.host));
    if (!w) continue;
    const at = pt(e.at), t = (e.rot || 0) + (o.turn || 0), u = [Math.cos(t), Math.sin(t)], dir = unit(sub(w.el.b, w.el.a)), [x0, y0, x1, y1] = bounds(o.ring).map(v => v * FT), c = mad(at, u, (x0 + x1) / 2), d = dot(sub(c, w.el.a), dir);
    if (x1 - x0 > 0.02 && y1 - y0 > 0.02 && d > 0 && d < dist(w.el.a, w.el.b)) opens.push([w, d, x1 - x0, y1 - y0, at[2] + y0, o.by]);
  }
  for (const job of jobs) if (job[0] === 1) { const [, e, k, list] = go(job); hosted(e, list, k.cat); }
  // And those its shape shows, of which the file says nothing.
  for (const w of walls) for (const [s0, z0, s1, z1] of w.holes || []) opens.push([w, (s0 + s1) / 2, s1 - s0, z1 - z0, z0]);
  for (const [w, d, W, H, z, by] of opens) {
    const s = z - doc.z(w.el.level), taken = [...HOSTED].some(c => doc.of(c).some(h => h.host === w.id && Math.abs(h.d - d) < (W + (h.w || doc.typeOf(h).w)) / 2 - 0.02 && Math.abs(h.sill - s) < H));
    if (!taken) { doc.add({ cat: 'opening', type: hole.id, host: w.id, d, sill: s, w: W, h: H, src: [key, by || w.e.id || ''] }); counts.opening = (counts.opening || 0) + 1; }
  }
  for (const job of jobs) if (job[0] === 2) {
    const [, e, k, list] = go(job);
    if (k.cat === 'component') loose(e, list, k.group);
    else if (k.cat === 'column') column(e, list);
    else if (k.cat === 'beam') beam(e, list);
    else if (k.cat === 'stair' || k.cat === 'railing') lump(e, list, k.cat);
    else flat(e, list, k.cat);
  }

  // ---- Walls that run up to a roof ----

  // The file has these joined to it, but the reader may draw them as boxes as tall as they get. So
  // where the roof slopes over such a box, the wall is drawn here, up to the roof's underside.
  const roofs = out.filter(([id]) => doc.get(id).cat === 'roof').map(([id, e]) => ({ id, list: rowsOf(e) })).filter(r => r.list.length).map(r => ({ ...r, box: boxIn(r.list) }));
  for (const w of roofs.length ? walls : []) {
    const { el, e, t, z0, z1 } = w, joined = param(e, 'ExtendToStructure');
    if (joined === false || doc.get(el.type).kind === 'curtain') continue;
    const [x0, y0, x1, y1] = bounds([el.a, el.b]), n = mul(left(unit(sub(el.b, el.a))), t / 2 - 2e-3), L = dist(el.a, el.b);
    for (const r of roofs) {
      const b = r.box;
      if (b[0] > x1 || b[3] < x0 || b[1] > y1 || b[4] < y0 || b[2] > z1 + 0.5 || b[5] < z1 - 0.5) continue;
      r.under ||= underOf(r.list.map(([v0, vn, i0, k]) => ({ pos: pos.subarray(v0 * 3, (v0 + vn) * 3), idx: idx.subarray(i0, i0 + k) })));
      let under = 0, lo = Infinity, hi = -Infinity, side = 0;
      for (const s of [1, -1]) { const p = profileUnder(r.under, mad(el.a, n, s), mad(el.b, n, s)); p.forEach(([k, z], i) => { if (z === undefined) return; lo = Math.min(lo, z); hi = Math.max(hi, z); if (i && p[i - 1][1] !== undefined) { under += k - p[i - 1][0]; side += (k - p[i - 1][0]) * ((z + p[i - 1][1]) / 2 - z0) / 2; } }); }
      if (under < L || lo < z0 + 0.2 || Math.abs(hi - z1) > (joined ? 0.35 : 0.06)) continue;
      // Its own side has to be about as large as the roof would make it, unless it is a box just as tall as that.
      const top = outlineAt(w.list, z1, true), box = top && top.flat > L * t * 0.9, face = w.holes?.face, off = face ? Math.abs(side - face) : 0;
      if (off > side * 0.12 + t * (hi - z0) && !(box && Math.abs(hi - z1) < 0.06)) continue;
      const { own, ...mesh } = doc.get(w.id).mesh || {}, same = own && off < side * 0.03 + t * (hi - z0); // the outline it has is the one the roof gives it
      doc.set(w.id, { attach: r.id, ...(box && hi - lo > 0.01 ? { mesh: undefined } : same ? { mesh } : {}) });
      break;
    }
  }

  // ---- Settle each shape to where its element stands ----

  const blob = { pos, nrm, idx, edge, props }, M = Object.assign(Object.create(Model.prototype), { doc, nets: new Map(), hosted: new Map(), shapes: new Map(), uids: new WeakMap(), uidN: 1, paints: new Map() });
  doc.blobs.set(key, blob);
  for (const c of HOSTED) for (const h of doc.of(c)) { const l = M.hosted.get(h.host); l ? l.push(h) : M.hosted.set(h.host, [h]); }
  for (const [id, e] of out.sort((a, b) => (doc.get(b[0]).cat === 'roof') - (doc.get(a[0]).cat === 'roof'))) { // roofs first, as walls hang on them
    const el = doc.get(id), now = M.stance(el), native = now || el.a || el.poly, t = doc.get(el.type);
    const mesh = el.mesh && { ...el.mesh, ...(now ? { o: now } : { z: M.z(el) }), ...(native ? { k: M.stamp(el) } : {}) };
    if (mesh) doc.set(id, { mesh });
    if (mesh && now && t && !t.proto) doc.set(t.id, { proto: { b: mesh.b, p: mesh.p, o: mesh.o, k: mesh.k, ...(mesh.open ? { open: true } : {}) } });
    if (e.ps) { const l = sayings(e); if (l.length) props[el.src[1]] = l; }
  }

  // ---- Rooms ----

  M.lines = new Map(doc.of('wall').filter(w => w.a).map(w => [w.id, M.wallLine(w)]));
  const spare = new Set();
  for (const job of jobs) if (job[0] === 3) {
    const [, e] = go(job);
    if (!/room/i.test(own(e, 'SpaceKind') || 'room')) continue; // areas and engineers' spaces lie over the rooms
    const r = e.rot || 0, c = Math.cos(r), s = Math.sin(r), at = e.at && pt(e.at), x = e.ex, W = (p => [at[0] + (p[0] * c - p[1] * s) * FT, at[1] + (p[0] * s + p[1] * c) * FT]), sq = x && !x.poly && x.w && [[-x.w / 2, -x.d / 2], [x.w / 2, -x.d / 2], [x.w / 2, x.d / 2], [-x.w / 2, x.d / 2]];
    let poly = at && x && (x.poly || sq) ? tidy((x.poly || sq).map(W), 1e-3) : null;
    if (poly && poly.length < 3) poly = null;
    if (!at && !poly) continue;
    if (poly && area(poly) < 0) poly.reverse();
    const holes = (x?.voids || []).map(v => tidy(v.map(W), 1e-3)).filter(v => v.length > 2), l = levelOf(e, at ? at[2] : 0), p = at && (!poly || inside(at, poly)) && !holes.some(h => inside(at, h)) ? [at[0], at[1]] : pole(poly, holes);
    const live = M.regionAt(p, l.id), A = poly && Math.abs(area(poly)) - holes.reduce((a, h) => a + Math.abs(area(h)), 0), same = live && (!poly || Math.abs(live.area - A) < A * 0.05);
    if (!same && !poly) { spare.add(e.i); continue; }
    const id = doc.add({ cat: 'room', level: l.id, at: p, name: String(e.room || clean(e.n) || 'Room').replace(new RegExp('\\s+' + (e.num || '\\b\\B') + '$'), ''), number: String(e.num || param(e, 'Number') || ''), ...(x?.h > 1 ? { h: x.h * FT } : {}), ...(same ? {} : { poly, ...(holes.length ? { holes } : {}), fixed: true }), src: [key, e.id || String(e.i)] });
    counts.room = (counts.room || 0) + 1;
    const ps = e.ps && sayings(e);
    if (ps?.length) props[doc.get(id).src[1]] = ps;
  }

  // ---- Where the building is ----

  const stuff = out.flatMap(([id, e]) => { const el = doc.get(id), box = el.rough !== 'spot' && boxIn(rowsOf(e)); return box ? [{ box, cat: categoryOf(el, doc) }] : []; });
  for (const r of doc.of('room')) { const [x0, y0, x1, y1] = bounds(r.poly || [r.at]), z = doc.z(r.level); stuff.push({ box: [x0, y0, z, x1, y1, z + 1], cat: 'room' }); }
  const main = mainGroup(stuff);
  if (main) doc.set(doc.project.id, { main: main.box });

  // Seed materials nothing uses only crowd the list.
  const used = new Set();
  for (const e of doc.els.values()) if (e.cat === 'type') { for (const y of e.layers || []) used.add(y.m); for (const k of ['m', 'm2', 'frame', 'panel', 'glass', 'side', 'rail']) used.add(e[k]); } else if (e.mesh) for (const p of e.mesh.p) used.add(p[7]);
  for (const id of Object.values(mat)) if (!used.has(id)) doc.remove(id);
  doc.seen.clear();
  tell(jobs.length, jobs.length);
  return { doc, blob, counts, start: v3 || start, none: none.length, some: model.elements.filter(e => e.some).length, spare: spare.size, rough, main };
}

/** What the file says about an element, without what the reader notes for itself. */
function sayings(e) {
  const skip = new Set(['RevitClass', 'FamilyName', 'TypeName', 'LevelElementId', 'AxisLength', 'SpaceKind', 'SectionShape', 'SectionWidth', 'SectionDepth', 'SectionWebThickness', 'SectionFlangeThickness', 'Category', 'Family', 'Family and Type', 'Type', 'Type Id']);
  const out = [], seen = new Set();
  for (const [n, list] of e.ps) {
    const l = list.filter(([k, v]) => { const s = k + '|' + JSON.stringify(v); return !skip.has(k) && v && v[1] !== '' && v[1] !== null && !seen.has(s) && seen.add(s); });
    if (l.length) out.push([n === 'RvtElementRecordGeometry' ? 'Type' : n.replace(/^(Pset|Qto)_/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/ Base Quantities$/, ' quantities').replace(/ Common$/, ''), l]);
  }
  return out;
}

/**
 * Bring wall ends together. The file stops each wall at the face of the one it
 * meets; here its line runs on to the other's, which is what joins and rooms
 * are worked out from.
 */
export function heal(walls) {
  const grid = new Grid(4), reach = w => w.t + 0.1;
  for (const w of walls) { w.a = w.el.a; w.b = w.el.b; const [x0, y0, x1, y1] = bounds([w.a, w.b]), g = reach(w); grid.add([x0 - g, y0 - g, x1 + g, y1 + g], w); }
  for (const w of walls) {
    const d = unit(sub(w.b, w.a)), g = reach(w);
    for (const k of ['a', 'b']) {
      const p = w[k], o = k === 'a' ? mul(d, -1) : d;
      let best = null;
      for (const v of grid.near([p[0] - g, p[1] - g, p[0] + g, p[1] + g])) {
        if (v === w || Math.min(w.z1, v.z1) - Math.max(w.z0, v.z0) < 0.3) continue;
        const L = dist(v.a, v.b), e = unit(sub(v.b, v.a)), s = Math.abs(cross(d, e)), c = Math.abs(dot(d, e));
        if (s < 0.15) { for (const q of [v.a, v.b]) if (dist(p, q) < 0.025 && Math.abs(cross(d, sub(q, p))) < 0.002 && !best) best = { p: lerp(p, q, 0.5), k: 0.02 }; continue; }
        const x = lineX(p, o, v.a, e), to = (v.t / 2 + w.t / 2 * c) / s + 0.06, over = (w.t / 2 + v.t / 2 * c) / s + 0.06;
        if (!x || Math.abs(x.t) > to || x.s < -over || x.s > L + over) continue;
        if (!best || Math.abs(x.t) < best.k) best = { p: x.p, k: Math.abs(x.t) };
      }
      if (best) w[k + 1] = best.p;
    }
  }
  for (const w of walls) {
    const a = w.a1 || w.a, b = w.b1 || w.b;
    if (dist(a, b) > 0.05 && dot(sub(b, a), sub(w.b, w.a)) > 0) w.el = { ...w.el, a, b };
    delete w.a; delete w.b; delete w.a1; delete w.b1;
  }
}
