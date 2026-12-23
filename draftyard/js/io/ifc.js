// Writing the building as IFC4, the open format Revit and most other building tools
// read. Walls, floors, ceilings, columns and beams are described the way those
// tools make them, with their layers and openings, so that is what they become
// there. Everything else goes as its shape.
import { bounds, ccw, convexHull, cross, dist, dot, inside, left, mad, sub, unit } from '../geom.js';
import { CATEGORIES, categoryOf } from '../catalog.js';
import { PLANONLY, volumeOf } from '../mesh.js';
import { HOSTED } from '../model.js';
import { profileUnder } from '../roofs.js';
import { imperial } from '../units.js';

const FT = 0.3048;

// ---- The file's own notation ----

const num = v => { const s = String(Math.round(v * 1e9) / 1e9 + 0), point = s.includes('.'); return s.includes('e') ? s.replace('e', point ? 'E' : '.E') : point ? s : s + '.'; };
const whole = v => String(Math.round(v)), yes = v => v ? '.T.' : '.F.', word = s => `.${s}.`;
/** Text in quotes. Anything beyond plain ASCII is written as its code, as the format asks. */
export function text(s) {
  let out = '', run = '';
  const end = () => { if (run) { out += `\\X2\\${run}\\X0\\`; run = ''; } };
  for (const c of String(s)) {
    const n = c.codePointAt(0);
    if (n >= 32 && n < 127) { end(); out += c === "'" ? "''" : c === '\\' ? '\\\\' : c; } else if (n > 0xffff) { end(); out += `\\X4\\${n.toString(16).toUpperCase().padStart(8, '0')}\\X0\\`; } else run += n.toString(16).toUpperCase().padStart(4, '0');
  }
  end();
  return `'${out}'`;
}
const show = v => v === null || v === undefined ? '$' : typeof v === 'number' ? num(v) : Array.isArray(v) ? `(${v.map(show).join(',')})` : v;

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
/** An id that is the same every time the same thing is written, so a tool can tell what changed. */
export function guid(key) {
  let a = 0x243f6a88, b = 0x85a308d3, c = 0x13198a2e, d = 0x03707344;
  for (let i = 0; i < key.length; i++) {
    const k = key.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067); b = c ^ Math.imul(b ^ k, 2869860233); c = d ^ Math.imul(c ^ k, 951274213); d = a ^ Math.imul(d ^ k, 2716044179);
  }
  for (let i = 0; i < 3; i++) { a = Math.imul(c ^ a >>> 18, 597399067); b = Math.imul(d ^ b >>> 22, 2869860233); c = Math.imul(a ^ c >>> 17, 951274213); d = Math.imul(b ^ d >>> 19, 2716044179); a ^= b ^ c ^ d; b ^= a; c ^= a; d ^= a; }
  const bytes = [a, b, c, d].flatMap(n => [n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]);
  let s = B64[bytes[0] >> 6] + B64[bytes[0] & 63];
  for (let i = 1; i < 16; i += 3) { const n = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2]; s += B64[n >> 18] + B64[n >> 12 & 63] + B64[n >> 6 & 63] + B64[n & 63]; }
  return s;
}

class Step {
  constructor() { this.out = []; this.n = 0; this.memo = new Map(); }
  add(type, ...args) { this.out.push(`#${++this.n}=IFC${type}(${args.map(show).join(',')});\n`); return '#' + this.n; }
  /** Something many things share: written once. */
  one(type, ...args) { const k = type + args.map(show).join(); let r = this.memo.get(k); if (!r) this.memo.set(k, r = this.add(type, ...args)); return r; }
}

// ---- What each kind of thing is called ----

const ROOFS = { flat: 'FLAT_ROOF', shed: 'SHED_ROOF', gable: 'GABLE_ROOF', hip: 'HIP_ROOF' };
const STAIRS = { L: 'QUARTER_TURN_STAIR', U: 'HALF_TURN_STAIR' };
const FITTINGS = {
  sofa: 'SOFA', table: 'TABLE', dining: 'TABLE', roundtable: 'TABLE', chair: 'CHAIR', office: 'CHAIR', desk: 'DESK', bed: 'BED', shelves: 'SHELF',
  toilet: 'TOILETPAN', vanity: 'WASHHANDBASIN', basin: 'WASHHANDBASIN', bath: 'BATH', shower: 'SHOWER', cooker: 'ELECTRICCOOKER', fridge: 'FRIDGE_FREEZER', washer: 'WASHINGMACHINE',
};
/** What a loose item is written as: its class and what is said when there is no better word for it. */
const THINGS = {
  furniture: ['FURNITURE'], casework: ['FURNITURE', 'Casework'], plumbing: ['SANITARYTERMINAL'], lighting: ['LIGHTFIXTURE'],
  equipment: ['ELECTRICAPPLIANCE', 'Equipment'], planting: ['GEOGRAPHICELEMENT', 'Planting'], entourage: ['BUILDINGELEMENTPROXY', 'Entourage'],
  site: ['GEOGRAPHICELEMENT', 'Site'], foundation: ['FOOTING'], ramp: ['RAMP'], mep: ['FLOWSEGMENT'], rebar: ['REINFORCINGBAR'], generic: ['BUILDINGELEMENTPROXY'],
};
const OUTDOORS = new Set(['planting', 'entourage', 'site']);

/** How a door opens, seen from the side it opens towards. `turned` when its leaf hangs on the other side. */
function opens(t, turned) {
  const hand = turned ? 'RIGHT' : 'LEFT';
  switch (t.shape) {
    case 'single': return 'SINGLE_SWING_' + hand;
    case 'double': return 'DOUBLE_DOOR_SINGLE_SWING';
    case 'sliding': return 'DOUBLE_DOOR_SLIDING';
    case 'pocket': return 'SLIDING_TO_' + hand;
    case 'bifold': return t.w > 1.2 ? 'DOUBLE_DOOR_FOLDING' : 'FOLDING_TO_' + hand;
    case 'garage': return 'ROLLINGUP';
    default: return 'NOTDEFINED';
  }
}
const panels = t => ({ fixed: 'SINGLE_PANEL', awning: 'SINGLE_PANEL', hung: 'DOUBLE_PANEL_HORIZONTAL', slider: 'DOUBLE_PANEL_VERTICAL' })[t.shape] || (t.shape === 'casement' && t.w < 1.5 ? t.w < 0.8 ? 'SINGLE_PANEL' : 'DOUBLE_PANEL_VERTICAL' : 'NOTDEFINED');

// ---- Shapes as triangles ----

/** An element's triangles in its own axes, by colour: [{rgba, pts, tri, closed}]. `whole` keeps a solid in one piece. */
function shapeOf(g, frame, whole) {
  const [ox, oy, oz, turn] = frame, c = Math.cos(turn), s = Math.sin(turn), by = new Map();
  for (const p of g.parts) for (const list of [p.idx, p.glass]) for (let i = 0; i < (list?.length || 0); i += 3) {
    const v = list[i];
    if ((typeof p.fl === 'number' ? p.fl : p.fl[v]) & PLANONLY) continue;
    const rgba = typeof p.col === 'number' ? p.col : p.col[v];
    let b = by.get(rgba);
    if (!b) by.set(rgba, b = []);
    b.push(p.pos, list, i);
  }
  const weld = groups => {
    const at = new Map(), pts = [], tri = [], edges = new Map();
    const id = (pos, v) => {
      const X = pos[v * 3] - ox, Y = pos[v * 3 + 1] - oy, q = [X * c + Y * s, Y * c - X * s, pos[v * 3 + 2] - oz], k = q.map(n => Math.round(n * 1e4 + 0.0371)).join();
      let n = at.get(k);
      if (n === undefined) { at.set(k, n = pts.length); pts.push(q); }
      return n;
    };
    for (const l of groups) for (let i = 0; i < l.length; i += 3) {
      const [pos, list, o] = [l[i], l[i + 1], l[i + 2]], a = id(pos, list[o]), b = id(pos, list[o + 1]), d = id(pos, list[o + 2]);
      if (a === b || b === d || d === a) continue;
      tri.push(a, b, d);
    }
    // Closed when every edge is run along once each way.
    const N = pts.length;
    for (let i = 0; i < tri.length; i += 3) for (const [a, b] of [[tri[i], tri[i + 1]], [tri[i + 1], tri[i + 2]], [tri[i + 2], tri[i]]]) { const k = a < b ? a * N + b : b * N + a; edges.set(k, (edges.get(k) || 0) + (a < b ? 1 : -1)); }
    return { pts, tri, closed: tri.length > 0 && [...edges.values()].every(v => v === 0) };
  };
  const first = [...by.keys()][0];
  if (whole && by.size > 1) { const all = weld([...by.values()]); if (all.closed) return [{ rgba: first, ...all }]; }
  return [...by].map(([rgba, l]) => ({ rgba, ...weld([l]) })).filter(p => p.tri.length);
}
const alike = (a, b) => a.length === b.length && a.every((p, i) => {
  const q = b[i];
  return p.rgba === q.rgba && p.pts.length === q.pts.length && p.tri.length === q.tri.length && p.pts.every((v, k) => Math.abs(v[0] - q.pts[k][0]) < 3e-4 && Math.abs(v[1] - q.pts[k][1]) < 3e-4 && Math.abs(v[2] - q.pts[k][2]) < 3e-4) && p.tri.every((v, k) => v === q.tri[k]);
});

/** The planes that cut the top of a wall to a roof: [{p, n, poly?}], or null when only its triangles will do. */
function roofCuts(shape, ring) {
  if (!shape?.strips) return shape?.eaves ? [] : null;
  const E = shape.eaves, bent = E.some((p, i) => cross(sub(E[(i + 1) % E.length], p), sub(E[(i + 2) % E.length], E[(i + 1) % E.length])) < -1e-6), [x0, y0, x1, y1] = bounds(ring), out = [], had = new Set();
  for (const s of shape.strips) {
    if (s.gable) continue;
    const poly = [s.a0, s.b0, s.b1, s.a1].filter((p, i, l) => dist(p, l[(i + 1) % l.length]) > 1e-4), [u0, v0, u1, v1] = bounds(poly);
    if (bent ? poly.length < 3 || u0 > x1 || u1 < x0 || v0 > y1 || v1 < y0 : had.has(s.side)) continue;
    had.add(s.side);
    const n = left(unit(sub(s.b0, s.a0))), k = Math.hypot(1, shape.slope);
    out.push({ p: [...s.a0, s.z0], n: [-n[0] * shape.slope / k, -n[1] * shape.slope / k, 1 / k], ...(bent ? { poly: ccw(poly) } : {}) });
  }
  return out;
}

// ---- The building ----

/**
 * The whole project as IFC4. Gives {parts: text to join, counts, shapes: how many
 * went as plain shapes, skipped}. `tell(share)` is awaited now and then.
 */
export async function writeIfc(doc, model, { now = new Date(), tell } = {}) {
  const S = new Step(), imp = imperial(doc.units), K = imp ? 1 / FT : 1000, uid = doc.project.uid || doc.project.name || 'project', name = doc.project.name || 'Building';
  const L = v => Math.round(v * K * (imp ? 1e6 : 1e4)) / (imp ? 1e6 : 1e4), A = v => v * (imp ? K * K : 1), V = v => v * (imp ? K ** 3 : 1), ids = new Set(), G = k => { const id = guid(uid + '/' + k); ids.add(id); return text(id); }, T = s => (s === undefined || s === null || s === '' ? null : text(s));
  const counts = {}, count = c => { counts[c] = (counts[c] || 0) + 1; };
  let shapes = 0, skipped = 0;

  const P3 = p => S.one('CARTESIANPOINT', p.map(L)), P2 = P3, D = v => S.one('DIRECTION', v.map(n => Math.round(n * 1e9) / 1e9)), UP = [0, 0, 1];
  const axes = (p, z, x) => S.one('AXIS2PLACEMENT3D', P3(p), z ? D(z) : null, x ? D(x) : null), O = axes([0, 0, 0]);
  const place = (on, p, x, z) => S.add('LOCALPLACEMENT', on, axes(p, z || (x && UP), x));
  const line = pts => S.add('POLYLINE', pts.map(P2)), loop = pts => { const r = pts.map(P2); return S.add('POLYLINE', [...r, r[0]]); };

  // Units, and the space shapes are given in.
  const si = (kind, pre, n) => S.add('SIUNIT', '*', word(kind), pre && word(pre), word(n)), metre = si('LENGTHUNIT', null, 'METRE'), radian = si('PLANEANGLEUNIT', null, 'RADIAN');
  const foot = (kind, n, k, base, dims) => S.add('CONVERSIONBASEDUNIT', S.add('DIMENSIONALEXPONENTS', dims, '0', '0', '0', '0', '0', '0'), word(kind), text(n), S.add('MEASUREWITHUNIT', `IFCRATIOMEASURE(${k})`, base));
  const units = S.add('UNITASSIGNMENT', [
    ...(imp ? [foot('LENGTHUNIT', 'FOOT', '0.3048', metre, '1'), foot('AREAUNIT', 'SQUARE FOOT', '0.09290304', si('AREAUNIT', null, 'SQUARE_METRE'), '2'), foot('VOLUMEUNIT', 'CUBIC FOOT', '0.028316846592', si('VOLUMEUNIT', null, 'CUBIC_METRE'), '3')]
      : [si('LENGTHUNIT', 'MILLI', 'METRE'), si('AREAUNIT', null, 'SQUARE_METRE'), si('VOLUMEUNIT', null, 'CUBIC_METRE')]), radian,
  ]);
  const north = doc.project.north || 0, space = S.add('GEOMETRICREPRESENTATIONCONTEXT', null, text('Model'), '3', imp ? '1.E-5' : '0.01', O, D([-Math.sin(north), Math.cos(north)]));
  const sub3 = (id, view) => S.add('GEOMETRICREPRESENTATIONSUBCONTEXT', text(id), text('Model'), '*', '*', '*', '*', space, null, word(view), null);
  const inBody = sub3('Body', 'MODEL_VIEW'), inAxis = sub3('Axis', 'GRAPH_VIEW'), inPlan = sub3('FootPrint', 'MODEL_VIEW');

  // Colours and materials.
  const styles = new Map(), named = new Map();
  for (const m of doc.of('material')) { const c = model.P(m.id).c; if (!named.has(c)) named.set(c, m.name); }
  const style = rgba => {
    let r = styles.get(rgba);
    if (!r) {
      const c = S.add('COLOURRGB', null, ...[0, 8, 16].map(k => (rgba >>> k & 255) / 255)), clear = 1 - (rgba >>> 24) / 255;
      styles.set(rgba, r = S.add('SURFACESTYLE', T(named.get(rgba) || 'Colour ' + styles.size), '.BOTH.', [S.add('SURFACESTYLERENDERING', c, clear, null, null, null, null, null, null, '.NOTDEFINED.')]));
    }
    return r;
  };
  const paintItem = (item, rgba) => { S.add('STYLEDITEM', item, [style(rgba)], null); return item; };
  const mats = new Map(), material = id => {
    let r = mats.get(id);
    if (r === undefined) {
      const m = doc.get(id);
      mats.set(id, r = m ? S.add('MATERIAL', T(m.name), null, null) : null);
      if (m) S.add('MATERIALDEFINITIONREPRESENTATION', null, null, [S.add('STYLEDREPRESENTATION', space, text('Style'), text('Material'), [S.add('STYLEDITEM', null, [style(model.P(id).c)], null)])], r);
    }
    return r;
  };
  const ROLE = { structure: 'LoadBearing', insulation: 'Insulation' }, sets = new Map();
  const layerSet = (t, thick) => {
    const k = t.id + '|' + (thick || '');
    if (!sets.has(k)) {
      const list = thick ? [{ m: t.layers?.[0]?.m, t: thick }] : t.layers;
      sets.set(k, list?.length ? S.add('MATERIALLAYERSET', list.map(y => S.add('MATERIALLAYER', material(y.m), L(y.t), null, T(doc.get(y.m)?.name), null, T(ROLE[y.role] || 'Finish'), null)), T(t.name), null) : null);
    }
    return sets.get(k);
  };

  // The building and its storeys.
  const { client, address, number } = doc.project, post = address && S.add('POSTALADDRESS', null, null, null, null, [T(address)], null, null, null, null, null);
  const project = S.add('PROJECT', G('project'), null, T(number || name), null, null, T(name), null, [space], units);
  const ground = S.add('LOCALPLACEMENT', null, O), site = S.add('SITE', G('site'), null, text('Site'), null, null, ground, null, null, '.ELEMENT.', null, null, null, null, null);
  const base = S.add('LOCALPLACEMENT', ground, O), building = S.add('BUILDING', G('building'), null, T(name), null, null, base, null, null, '.ELEMENT.', null, null, post);
  const levels = doc.levels(), storeys = new Map(levels.map(l => { const at = place(base, [0, 0, l.z]); return [l.id, { at, z: l.z, holds: [], rooms: [], ref: S.add('BUILDINGSTOREY', G('level/' + l.id), null, T(l.name), null, null, at, null, T(l.name), '.ELEMENT.', L(l.z)) }]; }));
  const outside = { at: ground, z: 0, holds: [], ref: site }, storeyOf = e => storeys.get(HOSTED.has(e.cat) && doc.get(e.host)?.level || e.level) || storeys.get(levels[0]?.id) || outside;
  S.add('RELAGGREGATES', G('rel/site'), null, null, null, project, [site]); S.add('RELAGGREGATES', G('rel/building'), null, null, null, site, [building]);
  if (storeys.size) S.add('RELAGGREGATES', G('rel/storeys'), null, null, null, building, [...storeys.values()].map(s => s.ref));

  // What is known about things.
  const said = (e, set) => (e?.src && doc.blobs.get(e.src[0])?.props?.[e.src[1]] || []).filter(s => !set || s[0] === set).flatMap(s => s[1]).map(([n, v]) => [n, came(v)]), written = new Set();
  const props = (ref, key, set, list, e) => {
    const mine = list.filter(p => p && p[1] !== null && p[1] !== undefined), more = said(e, e && set).filter(([n, v]) => v && !mine.some(p => p[0] === n)), l = [...mine, ...more].map(([n, v]) => S.one('PROPERTYSINGLEVALUE', T(n), null, v, null));
    written.add(key + '/' + set);
    if (l.length) S.add('RELDEFINESBYPROPERTIES', G(`rel/${key}/${set}`), null, null, null, [ref], S.add('PROPERTYSET', G(`${key}/${set}`), null, T(set), null, l));
  };
  const M = { id: v => v && `IFCIDENTIFIER(${text(v)})`, label: v => (v === undefined || v === '' ? null : `IFCLABEL(${text(v)})`), text: v => v && `IFCTEXT(${text(v)})`, is: v => `IFCBOOLEAN(${yes(v)})`, len: v => `IFCLENGTHMEASURE(${num(L(v))})`, pos: v => (v > 0 ? `IFCPOSITIVELENGTHMEASURE(${num(L(v))})` : null), angle: v => `IFCPLANEANGLEMEASURE(${num(v)})`, n: v => `IFCINTEGER(${whole(v)})`, count: v => `IFCCOUNTMEASURE(${whole(v)})` };
  const sizes = (ref, key, set, list) => {
    const l = list.filter(q => q[2] > 0 && isFinite(q[2])).map(([n, k, v]) => S.add('QUANTITY' + k, text(n), null, null, k === 'LENGTH' ? L(v) : k === 'AREA' ? A(v) : k === 'VOLUME' ? V(v) : v, null));
    if (l.length) S.add('RELDEFINESBYPROPERTIES', G(`rel/${key}/${set}`), null, null, null, [ref], S.add('ELEMENTQUANTITY', G(`${key}/${set}`), null, T(set), null, null, l));
  };
  props(project, 'project', 'Project information', [['Client', M.label(client)], ['Address', M.text(address)], ['Number', M.label(number)]]);
  const came = v => {
    const [k, x] = v;
    if (x === null || x === undefined || x === '') return null;
    if (k === 'b') return M.is(x);
    if (typeof x !== 'number') return `IFCTEXT(${text(typeof x === 'object' ? JSON.stringify(x) : x)})`;
    return k === 'L' ? M.len(x * FT) : k === 'A' ? `IFCAREAMEASURE(${num(A(x * FT * FT))})` : k === 'V' ? `IFCVOLUMEMEASURE(${num(V(x * FT ** 3))})` : k === 'a' ? M.angle(x) : k === 'n' && Number.isInteger(x) ? M.n(x) : `IFCREAL(${num(x)})`;
  };

  // Things are placed, then sorted by type and make-up, which are written at the end.
  const typed = new Map(), made = new Map(), key = e => 'el/' + e.id, full = t => (t?.fam ? t.fam + ':' : '') + (t?.name || '');
  const group = (map, k, ref) => { const l = map.get(k); l ? l.push(ref) : map.set(k, [ref]); };
  const use = (e, ref, layered) => {
    const t = doc.typeOf(e);
    if (t.id) group(typed, `${t.id}|${layered.cls}|${layered.kind || ''}|${layered.as || ''}`, ref);
    if (layered.made) group(made, layered.made, ref);
  };
  const idOf = e => { const own = e.src?.[2]; if (!own || ids.has(own)) return G(key(e)); ids.add(own); return text(own); }; // the one Revit gave it, unless a copy has it already
  const head = e => { const t = doc.typeOf(e), n = full(t) || categoryOf(e, doc); return [idOf(e), null, T(`${n}:${e.src?.[1] || e.id}`), T(e.note), T(full(t) || null)]; };
  const tag = e => T(e.mark || e.src?.[1] || String(e.id));
  const shape = (...reps) => S.add('PRODUCTDEFINITIONSHAPE', null, null, reps.filter(Boolean)), body = (kind, items) => S.add('SHAPEREPRESENTATION', inBody, text('Body'), text(kind), items);
  const solid = (profile, depth, at = O, way = UP) => S.add('EXTRUDEDAREASOLID', profile, at, D(way), L(depth)), outline = (ring, holes = []) => holes.length ? S.add('ARBITRARYPROFILEDEFWITHVOIDS', '.AREA.', null, loop(ccw(ring)), holes.map(h => loop(ccw(h)))) : S.add('ARBITRARYCLOSEDPROFILEDEF', '.AREA.', null, loop(ccw(ring)));
  const facets = pieces => pieces.map(p => paintItem(S.add('TRIANGULATEDFACESET', S.add('CARTESIANPOINTLIST3D', `(${p.pts.map(q => `(${q.map(v => num(L(v))).join()})`).join()})`), null, yes(p.closed), `(${triples(p.tri)})`, null), p.rgba));

  /** Whether describing it our way gives the shape the file had: always, for what was drawn here. */
  const regular = e => {
    const g = model.geo.get(e.id);
    if (!g?.came) return true;
    let own; try { own = model.build({ ...e, mesh: undefined }, model.hosted.get(e.id) || []); } catch { return false; }
    const v = own ? Math.abs(own.parts.reduce((s, p) => s + volumeOf(p), 0)) : 0, w = model.volume(e.id);
    return w > 0 && Math.abs(v - w) < 0.02 * w + 1e-4 && own.box.every((n, i) => Math.abs(n - g.box[i]) < 0.03);
  };

  // Shapes that several things share are written once. This finds out which.
  const frames = new Map(), bins = new Map(), pieces = new Map(), list = [...doc.els.values()].filter(e => (model.geo.has(e.id) || e.cat === 'opening') && e.cat !== 'room');
  const plain = e => {
    const st = model.stance(e), g = model.geo.get(e.id), layered = !!doc.typeOf(e).layers;
    // A door's own axes: along its wall, and towards the side it opens.
    const f = st ? [st[0], st[1], st[2], e.cat === 'door' && st[5] < 0 ? st[3] + Math.PI : st[3]] : [(g.box[0] + g.box[3]) / 2, (g.box[1] + g.box[4]) / 2, g.box[2], 0];
    const p = shapeOf(g, f, layered);
    frames.set(e.id, f);
    if (!p.length) return;
    const k = `${e.cat}|${e.type}|${p.map(q => q.pts.length + ',' + q.tri.length).join()}`, bin = bins.get(k) || [], old = st && bin.find(b => alike(b.p, p)), one = old || { p, n: 0 };
    one.n++; pieces.set(e.id, one);
    if (!old && st) { bin.push(one); bins.set(k, bin); }
  };
  const swept = new Set();
  for (const [i, e] of list.entries()) {
    if (i % 200 === 0) await tell?.(i / list.length / 2);
    if (e.cat === 'opening') continue;
    const t = doc.typeOf(e), g = model.geo.get(e.id);
    if (e.cat === 'wall') { const w = t.kind !== 'curtain' && t.layers && model.feet.has(e.id) && wallBody(e, g); if (w) { swept.add(e.id); frames.set(e.id, w); continue; } }
    else if (['floor', 'ceiling'].includes(e.cat) || (e.cat === 'roof' && e.form === 'flat')) { if (e.poly && t.layers && regular(e)) { swept.add(e.id); continue; } }
    else if ((e.cat === 'column' || e.cat === 'beam') && !g.came) { swept.add(e.id); continue; }
    plain(e);
  }
  /** A wall as an upright solid {ring, z0, top} and the planes its top is cut to, or null when that isn't its shape. */
  function wallBody(e, g) {
    const foot = model.feet.get(e.id), roof = e.attach && doc.get(e.attach), shape = roof && model.roofOf(roof), { l, r } = model.sides(e), d = unit(sub(e.b, e.a)), n = left(d);
    const as = (ring, z0, z1) => {
      const cuts = roof ? roofCuts(shape, ring) : [];
      if (!cuts) return null;
      if (!roof) return { ring, z0, top: z1, cuts };
      const hs = [l, -r].flatMap(o => profileUnder(shape, mad(e.a, n, o), mad(e.b, n, o)).map(p => p[1])).concat(ring.map(p => shape.z(p)));
      return hs.some(h => h === undefined || h < z0 + 0.06) ? null : { ring, z0, top: Math.max(...hs) + (cuts.length ? 0.05 : 0), cuts };
    };
    if (!g.came) return as(foot.ring, foot.z0, foot.z1);
    // From a file: corners may be made another way there, so its own footprint comes first. Either must hold as much as the file's shape does.
    const seen = []; for (const { pos } of g.parts) for (let i = 0; i < pos.length; i += 3) seen.push([pos[i], pos[i + 1]]);
    const cut = model.openingsOf(e, model.hosted.get(e.id) || []), v = model.volume(e.id), N = 160, M = 5;
    for (const ring of [convexHull(seen), foot.ring]) {
      const w = ring.length > 2 && as(ring, g.box[2], g.box[5]);
      if (!w) continue;
      const q = ring.map(p => { const o = sub(p, e.a); return [dot(o, d), dot(o, n)]; }), [s0, o0, s1, o1] = bounds(q), high = p => (roof ? shape.z(p) ?? w.top : w.top) - w.z0;
      if (o1 > l + 0.02 || o0 < -r - 0.02) continue;
      let holds = 0;
      for (let i = 0; i < N; i++) for (let k = 0; k < M; k++) { const s = s0 + (i + 0.5) * (s1 - s0) / N, o = o0 + (k + 0.5) * (o1 - o0) / M; if (inside([s, o], q)) holds += high(mad(mad(e.a, d, s), n, o)); }
      holds *= (s1 - s0) * (o1 - o0) / N / M;
      for (const o of cut) holds -= Math.max(0, Math.min(o.s1, s1) - Math.max(o.s0, s0)) * Math.max(0, Math.min(o.z1, w.z0 + high(mad(e.a, d, (o.s0 + o.s1) / 2))) - Math.max(o.z0, w.z0)) * (l + r);
      if (v > 0 && Math.abs(holds - v) < 0.015 * v + 1e-3) return w;
    }
    return null;
  }

  /** An element drawn as triangles, sharing its shape with others like it. */
  const asShape = e => {
    const one = pieces.get(e.id);
    if (!one) return null;
    shapes++;
    if (one.n < 2) return shape(body('Tessellation', facets(one.p)));
    one.map ||= S.add('REPRESENTATIONMAP', O, body('Tessellation', facets(one.p)));
    return shape(body('MappedRepresentation', [S.add('MAPPEDITEM', one.map, S.one('CARTESIANTRANSFORMATIONOPERATOR3D', null, null, P3([0, 0, 0]), null, null))]));
  };
  const stand = (e, on) => { const [x, y, z, turn] = frames.get(e.id), p = [x, y, z - on.z]; return place(on.at, p, Math.abs(turn) > 1e-9 ? [Math.cos(turn), Math.sin(turn), 0] : null); };

  for (const [i, e] of list.entries()) {
    if (i % 200 === 0) await tell?.(0.5 + i / list.length / 2);
    if (HOSTED.has(e.cat) && swept.has(e.host)) continue; // written with their wall
    if (e.cat === 'opening') continue;
    const t = doc.typeOf(e), cat = categoryOf(e, doc), on = t.site || OUTDOORS.has(cat) ? outside : storeyOf(e);
    let ref;
    switch (e.cat) {
      case 'wall': ref = wall(e, t, on); break;
      case 'floor': case 'ceiling': case 'roof': ref = slab(e, t, on); break;
      case 'column': case 'beam': ref = swept.has(e.id) ? member(e, t, on) : thing(e, t, on, e.cat.toUpperCase(), 'NOTDEFINED'); break;
      case 'door': case 'window': ref = hosted(e, t, on, on.at, null); break;
      case 'stair': {
        ref = thing(e, t, on, 'STAIR', e.mesh ? 'NOTDEFINED' : STAIRS[e.shape] || 'STRAIGHT_RUN_STAIR');
        const s = ref && model.facts(e);
        if (s?.risers) props(ref, key(e), 'Pset_StairCommon', [['Reference', M.id(t.name)], ['NumberOfRiser', M.count(s.risers)], ['NumberOfTreads', M.count(s.risers - 1)], ['RiserHeight', M.pos(s.riser)], ['TreadLength', M.pos(s.going)]], e);
        break;
      }
      case 'railing': ref = thing(e, t, on, 'RAILING', 'NOTDEFINED'); if (ref) props(ref, key(e), 'Pset_RailingCommon', [['Reference', M.id(t.name)], ['Height', M.pos(t.h)]], e); break;
      default: {
        const [cls, words] = THINGS[cat] || THINGS.generic, kind = !t.proto && !e.mesh && FITTINGS[t.shape];
        ref = thing(e, t, on, cls, kind || (words ? 'USERDEFINED' : 'NOTDEFINED'), kind ? null : words);
      }
    }
    if (ref) { on.holds.push(ref); count(cat); told(e, ref); } else skipped++;
  }

  /** What the Revit file said about it, handed back as it was. */
  function told(e, ref) {
    for (const [set, l] of e.src && doc.blobs.get(e.src[0])?.props?.[e.src[1]] || []) { const n = set.startsWith('Rvt') ? 'Revit' : set; if (!written.has(key(e) + '/' + n)) props(ref, key(e), n, l.map(([n, v]) => [n, came(v)])); }
  }

  function thing(e, t, on, cls, kind, words) {
    const rep = asShape(e);
    if (!rep) return null;
    const h = head(e), at = stand(e, on), user = kind === 'USERDEFINED';
    if (user) h[4] = T(words);
    const ref = cls === 'FLOWSEGMENT' ? S.add(cls, ...h, at, rep, tag(e)) : cls === 'REINFORCINGBAR' ? S.add(cls, ...h, at, rep, tag(e), null, null, null, null, '.NOTDEFINED.', null) : S.add(cls, ...h, at, rep, tag(e), word(kind));
    const ms = madeOf(e, t);
    use(e, ref, { cls, kind: cls === 'STAIR' ? 'NOTDEFINED' : kind, as: words, made: ms.length ? 'is ' + ms.join() : null }); // which way a stair turns is its own
    return ref;
  }

  function madeOf(e, t) { return [...new Set(e.mesh || t.proto ? (e.mesh || t.proto).p.map(p => p[7]) : ['m', 'm2', 'side', 'rail', 'frame', 'panel', 'glass'].map(k => t[k]))].filter(m => m && doc.has(m)); }

  function wall(e, t, on) {
    const solidOne = swept.has(e.id), facts = e.a ? model.facts(e) : {}, usual = facts.volume > 0 && facts.length > 0;
    let ref;
    if (t.kind === 'curtain') ref = thing(e, t, on, 'CURTAINWALL', 'NOTDEFINED');
    else if (!solidOne) {
      const rep = asShape(e);
      if (!rep) return null;
      ref = S.add('WALL', ...head(e), stand(e, on), rep, tag(e), '.NOTDEFINED.');
      use(e, ref, { cls: 'WALL', kind: 'STANDARD', made: t.layers ? 'set ' + t.id : null });
    } else {
      const d = unit(sub(e.b, e.a)), n = left(d), { l, r } = model.sides(e), { ring, cuts, z0, top } = frames.get(e.id), mine = p => { const q = sub(p, e.a); return [dot(q, d), dot(q, n)]; };
      const at = place(on.at, [...e.a, z0 - on.z], [...d, 0]), rgba = model.P(t.layers[0].m).c;
      let b = solid(outline(ring.map(mine)), top - z0);
      for (const c of cuts) {
        const p = mine(c.p), plane = S.add('PLANE', axes([...p, c.p[2] - z0], [dot(c.n, d), dot(c.n, n), c.n[2]], [...flat(c.n, d, n), 0]));
        b = S.add('BOOLEANCLIPPINGRESULT', '.DIFFERENCE.', b, c.poly ? S.add('POLYGONALBOUNDEDHALFSPACE', plane, '.F.', O, loop(c.poly.map(mine))) : S.add('HALFSPACESOLID', plane, '.F.'));
      }
      ref = S.add('WALLSTANDARDCASE', ...head(e), at, shape(S.add('SHAPEREPRESENTATION', inAxis, text('Axis'), text('Curve2D'), [line([[0, 0], [dist(e.a, e.b), 0]])]), body(cuts.length ? 'Clipping' : 'SweptSolid', [paintItem(b, rgba)])), tag(e), '.STANDARD.');
      use(e, ref, { cls: 'WALL', kind: 'STANDARD', made: `use ${t.id}|${e.thick || ''}|2|${e.flip ? 'POSITIVE' : 'NEGATIVE'}|${L(e.flip ? -r : l)}` });
      const holes = new Map(model.openingsOf(e, model.hosted.get(e.id) || []).map(o => [o.id, o]));
      for (const h of model.hosted.get(e.id) || []) {
        const p = doc.typeOf(h), { s0, s1 } = holes.get(h.id), W = s1 - s0, H = h.h || p.h, sill = doc.z(e.level) + (h.sill || 0) - z0, gap = 0.01;
        if (!(W > 0 && H > 0)) continue;
        const spot = [(s0 + s1) / 2, (l - r) / 2, sill], here = place(at, spot), hole = solid(S.add('RECTANGLEPROFILEDEF', '.AREA.', null, S.one('AXIS2PLACEMENT2D', P2([0, H / 2]), null), L(W), L(H)), l + r + 2 * gap, axes([0, (l + r) / 2 + gap, 0], [0, -1, 0], [1, 0, 0]));
        const cut = S.add('OPENINGELEMENT', G('hole/' + h.id), null, T('Opening ' + (h.mark || h.id)), null, null, here, shape(body('SweptSolid', [hole])), h.cat === 'opening' ? tag(h) : null, '.OPENING.');
        S.add('RELVOIDSELEMENT', G('rel/hole/' + h.id), null, null, null, ref, cut);
        if (h.cat === 'opening') { count('opening'); continue; }
        if (!frames.get(h.id)) { skipped++; continue; }
        const f = hosted(h, p, on, here, { at: spot, z0, d, n, a: e.a });
        if (!f) { skipped++; continue; }
        S.add('RELFILLSELEMENT', G('rel/fill/' + h.id), null, null, null, cut, f);
        on.holds.push(f); count(h.cat); told(h, f);
      }
    }
    if (!ref) return null;
    props(ref, key(e), 'Pset_WallCommon', [['Reference', M.id(t.name)], ['IsExternal', M.is(t.use === 'exterior')], ['ExtendToStructure', M.is(!!e.attach)]], e);
    if (usual) sizes(ref, key(e), 'Qto_WallBaseQuantities', [['Length', 'LENGTH', facts.length], ['Width', 'LENGTH', facts.width], ['Height', 'LENGTH', e.attach ? 0 : model.topOf(e) - model.z(e)], ['NetSideArea', 'AREA', facts.area], ['NetVolume', 'VOLUME', facts.volume]]);
    return ref;
  }

  /** A door or window: in its opening when its wall has one, else on its own. */
  function hosted(e, t, on, parent, hole) {
    const rep = asShape(e);
    if (!rep) return null;
    const [x, y, z, turn] = frames.get(e.id), size = { ...t, w: e.w || t.w, h: e.h || t.h };
    let at;
    if (hole) { const q = sub([x, y], mad(mad(hole.a, hole.d, hole.at[0]), hole.n, hole.at[1])), c = [Math.cos(turn), Math.sin(turn)]; at = place(parent, [dot(q, hole.d), dot(q, hole.n), z - hole.z0 - hole.at[2]], [dot(c, hole.d), dot(c, hole.n), 0]); } else at = stand(e, on);
    const own = t.proto || e.mesh, door = e.cat === 'door', kind = own ? 'NOTDEFINED' : door ? opens(size, (e.flipX ? -1 : 1) * (e.flipY ? -1 : 1) < 0) : panels(size), w = doc.get(e.host);
    const ref = S.add(e.cat.toUpperCase(), ...head(e), at, rep, tag(e), size.h > 0 ? L(size.h) : null, size.w > 0 ? L(size.w) : null, door ? '.DOOR.' : '.WINDOW.', word(kind), null);
    const ms = madeOf(e, t);
    use(e, ref, { cls: e.cat.toUpperCase(), kind: door ? 'DOOR' : 'WINDOW', made: ms.length ? 'is ' + ms.join() : null, as: door ? opens(own ? {} : size, false).replace(/_(LEFT|RIGHT)$/, '') : kind });
    props(ref, key(e), door ? 'Pset_DoorCommon' : 'Pset_WindowCommon', [['Reference', M.id(t.name)], ['IsExternal', w && M.is(doc.typeOf(w).use === 'exterior')]], e);
    return ref;
  }

  function slab(e, t, on) {
    const facts = model.facts(e), roof = e.cat === 'roof', cls = { floor: 'SLAB', ceiling: 'COVERING', roof: 'ROOF' }[e.cat], kind = roof ? ROOFS[e.form] || 'NOTDEFINED' : e.cat === 'floor' ? 'FLOOR' : 'CEILING';
    let ref, use2;
    if (swept.has(e.id)) {
      // Placed at its upper face, its layers going down from there.
      const thick = model.thickness(t), top = model.z(e) + (e.cat === 'floor' ? 0 : thick), at = place(on.at, [0, 0, top - on.z]), ring = roof ? model.roofOf(e).eaves : e.poly, holes = [...(e.holes || []), ...(e.cat === 'floor' ? model.wells(e) : [])];
      ref = S.add(cls, ...head(e), at, shape(body('SweptSolid', [paintItem(solid(outline(ring, holes), thick, O, [0, 0, -1]), model.P(t.layers[e.cat === 'ceiling' ? t.layers.length - 1 : 0].m).c)])), tag(e), word(kind));
      use2 = roof ? 'set ' + t.id : `use ${t.id}||3|NEGATIVE|0`;
    } else {
      const rep = asShape(e);
      if (!rep) return null;
      ref = S.add(cls, ...head(e), stand(e, on), rep, tag(e), word(kind));
      use2 = t.layers ? 'set ' + t.id : null;
    }
    use(e, ref, { cls, kind: roof ? 'NOTDEFINED' : kind, made: use2 });
    const set = { floor: 'Pset_SlabCommon', ceiling: 'Pset_CoveringCommon', roof: 'Pset_RoofCommon' }[e.cat];
    props(ref, key(e), set, [['Reference', M.id(t.name)], roof && ['IsExternal', M.is(true)], roof && e.slope && e.form !== 'flat' && ['PitchAngle', M.angle(Math.atan(e.slope))]], e);
    if (e.cat === 'floor') sizes(ref, key(e), 'Qto_SlabBaseQuantities', [['Width', 'LENGTH', facts.width], ['Perimeter', 'LENGTH', facts.perimeter], ['NetArea', 'AREA', facts.area], ['NetVolume', 'VOLUME', facts.volume]]);
    return ref;
  }

  function member(e, t, on) {
    const col = e.cat === 'column', deep = col ? t.d || t.w : t.h, mid = S.one('AXIS2PLACEMENT2D', P2(col ? [0, 0] : [0, -deep / 2]), null), n = T(t.name);
    const profile = t.shape === 'round' ? S.one('CIRCLEPROFILEDEF', '.AREA.', n, mid, L(t.w / 2)) : t.shape === 'i' ? S.one('ISHAPEPROFILEDEF', '.AREA.', n, mid, L(t.w), L(deep), L(t.web), L(t.flange), null, null, null) : S.one('RECTANGLEPROFILEDEF', '.AREA.', n, mid, L(t.w), L(deep));
    const z = model.z(e);
    let at, len;
    if (col) { at = place(on.at, [...e.at, z - on.z], e.rot ? [Math.cos(e.rot), Math.sin(e.rot), 0] : null); len = model.topOf(e) - z; } else {
      const p = [...e.a, z + (e.za || 0)], q = [...e.b, z + (e.zb || 0)], v = [0, 1, 2].map(k => q[k] - p[k]), d = unit(v), side = left(d);
      len = Math.hypot(...v);
      if (len < 1e-3) return null;
      at = place(on.at, [p[0], p[1], p[2] - on.z], [...side, 0], v.map(k => k / len));
    }
    const ref = S.add(e.cat.toUpperCase(), ...head(e), at, shape(body('SweptSolid', [paintItem(solid(profile, len), model.P(t.m).c)])), tag(e), col ? '.COLUMN.' : '.BEAM.');
    use(e, ref, { cls: e.cat.toUpperCase(), kind: e.cat.toUpperCase(), made: doc.has(t.m) ? 'is ' + t.m : null });
    props(ref, key(e), col ? 'Pset_ColumnCommon' : 'Pset_BeamCommon', [['Reference', M.id(t.name)], ['LoadBearing', M.is(t.use !== 'architectural')]], e);
    sizes(ref, key(e), col ? 'Qto_ColumnBaseQuantities' : 'Qto_BeamBaseQuantities', [['Length', 'LENGTH', len], ['NetVolume', 'VOLUME', model.volume(e.id)]]);
    return ref;
  }

  // Rooms.
  for (const e of doc.of('room')) {
    const r = model.regions.get(e.id), on = storeyOf(e);
    if (!r) { skipped++; continue; }
    const h = model.roomHeight(e), at = place(on.at, [0, 0, doc.z(e.level) - on.z]), ref = S.add('SPACE', idOf(e), null, T(e.number || String(e.id)), T(e.note), null, at, shape(body('SweptSolid', [solid(outline(r.poly, r.holes), h)])), T(e.name), '.ELEMENT.', '.INTERNAL.', null);
    on.rooms ? on.rooms.push(ref) : on.holds.push(ref);
    props(ref, key(e), 'Pset_SpaceCommon', [['Reference', M.id(e.name)], ['IsExternal', M.is(false)]], e);
    sizes(ref, key(e), 'Qto_SpaceBaseQuantities', [['Height', 'LENGTH', h], ['NetPerimeter', 'LENGTH', r.perimeter], ['NetFloorArea', 'AREA', r.area], ['NetVolume', 'VOLUME', r.area * h]]);
    told(e, ref); count('room');
  }

  // Grid lines, sorted into the two directions the format wants.
  const grids = doc.of('grid');
  if (grids.length > 1) {
    const d0 = unit(sub(grids[0].b, grids[0].a)), sides = [[], []];
    for (const g of grids) sides[Math.abs(cross(d0, unit(sub(g.b, g.a)))) > 0.7 ? 1 : 0].push(g);
    if (!sides[1].length) sides[1].push(sides[0].pop());
    const curves = [], axis = g => { const c = line([g.a, g.b]); curves.push(c); return S.add('GRIDAXIS', T(g.name), c, '.T.'); }, [U, W] = sides.map(l => l.map(axis)), on = storeys.get(levels[0]?.id) || outside;
    on.holds.push(S.add('GRID', G('grid'), null, text('Grid'), null, null, S.add('LOCALPLACEMENT', on.at, O), shape(S.add('SHAPEREPRESENTATION', inPlan, text('FootPrint'), text('GeometricCurveSet'), [S.add('GEOMETRICCURVESET', curves)])), U, W, null, '.NOTDEFINED.'));
    counts.grid = grids.length;
  }

  // Where everything is, what type it is, and what it is made of.
  for (const [id, s] of storeys) {
    if (s.rooms.length) S.add('RELAGGREGATES', G('rel/rooms/' + id), null, null, null, s.ref, s.rooms);
    if (s.holds.length) S.add('RELCONTAINEDINSPATIALSTRUCTURE', G('rel/holds/' + id), null, null, null, s.holds, s.ref);
  }
  if (outside.holds.length) S.add('RELCONTAINEDINSPATIALSTRUCTURE', G('rel/holds/site'), null, null, null, outside.holds, site);
  const setTypes = new Map();
  for (const [k, refs] of typed) {
    const [id, cls, kind, as] = k.split('|'), t = doc.get(+id), common = [G(`type/${k}`), null, T(full(t)), null, null, null, null, T(id), kind === 'USERDEFINED' ? T(as) : null];
    if (cls === 'FLOWSEGMENT' || cls === 'REINFORCINGBAR') continue;
    const swing = as && (/SWING$|TO$/.test(as) && as.startsWith('SINGLE') || /TO$/.test(as) ? 'NOTDEFINED' : as); // the way it is hung is each door's own
    const ref = S.add(cls + 'TYPE', ...common, ...(cls === 'DOOR' ? [word(kind), word(swing || 'NOTDEFINED'), null, null] : cls === 'WINDOW' ? [word(kind), word(as || 'NOTDEFINED'), null, null] : cls === 'FURNITURE' ? ['.NOTDEFINED.', word(kind)] : [word(kind)]));
    S.add('RELDEFINESBYTYPE', G('rel/type/' + k), null, null, null, refs, ref);
    if (t.layers) group(setTypes, t.id, ref);
  }
  const relMade = (k, refs, m) => m && S.add('RELASSOCIATESMATERIAL', G('rel/made/' + k), null, null, null, refs, m);
  for (const [id, refs] of setTypes) relMade('type/' + id, refs, layerSet(doc.get(id)));
  for (const [k, refs] of made) {
    const [how, what] = [k.slice(0, k.indexOf(' ')), k.slice(k.indexOf(' ') + 1)];
    if (how === 'set') relMade(k, refs, layerSet(doc.get(+what)));
    else if (how === 'use') { const [id, thick, axis, sense, off] = what.split('|'), set = layerSet(doc.get(+id), +thick || 0); relMade(k, refs, set && S.add('MATERIALLAYERSETUSAGE', set, `.AXIS${axis}.`, word(sense), +off, null)); } else {
      const ids = what.split(',').map(Number);
      relMade(k, refs, ids.length < 2 ? material(ids[0]) : S.add('MATERIALCONSTITUENTSET', null, null, ids.map((m, i) => S.add('MATERIALCONSTITUENT', T(`${i + 1} ${doc.get(m).name}`), null, material(m), null, null))));
    }
  }
  await tell?.(1);
  const stamp = now.toISOString().slice(0, 19), start = `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [DesignTransferView_V1.0]'),'2;1');\nFILE_NAME(${text(name + '.ifc')},'${stamp}',(''),(''),'Draftyard','Draftyard','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n`;
  return { parts: [start, ...S.out, 'ENDSEC;\nEND-ISO-10303-21;\n'], counts, shapes, skipped, lines: S.n };
}
const triples = t => { let s = ''; for (let i = 0; i < t.length; i += 3) s += `${i ? ',' : ''}(${t[i] + 1},${t[i + 1] + 1},${t[i + 2] + 1})`; return s; };
/** A level direction across a plane that leans, in the wall's own axes. */
const flat = (n, d, m) => { const u = unit(left([dot(n, d), dot(n, m)])); return u; };

// ---- Exporting ----

export async function exportIfc(app, { progress, dialog, give, note }) {
  const { h, clean, plural } = await import('../ui/dom.js'), { doc, model } = app;
  app.tool?.drop();
  if (!model.geo.size) { note('There is nothing to export yet'); return; }
  if (!doc.project.uid) { doc.set(doc.project.id, { uid: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) }); doc.flush(); } // keeps ids the same from one export to the next
  let stop = false;
  const p = progress('Writing the IFC file', () => { stop = true; });
  try {
    const r = await writeIfc(doc, model, { tell: async k => { p.set('Describing the building', k); await new Promise(f => setTimeout(f)); if (stop) throw new Error('stopped'); } });
    const blob = new Blob(r.parts, { type: 'application/x-step' }), file = clean(doc.project.name) + '.ifc', size = blob.size < 1e6 ? Math.max(1, Math.round(blob.size / 1e3)) + ' KB' : (blob.size / 1e6).toFixed(1) + ' MB';
    p.done();
    const order = Object.keys(CATEGORIES);
    dialog('IFC file ready', h('div.stack', [
      h('p', `${file}, ${size}. In Revit, open it with File › Open › IFC, or link it with Insert › Link IFC.`),
      h('div.tally', Object.entries(r.counts).sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([c, n]) => h('div', h('b', n.toLocaleString()), h('span', (n === 1 ? CATEGORIES[c].one : CATEGORIES[c].name).toLowerCase())))),
      r.shapes ? h('p.quiet', `Walls, floors, ceilings, columns, beams and rooms go as real ones, with their layers and openings. ${plural(r.shapes, 'other thing')} ${r.shapes === 1 ? 'goes' : 'go'} as ${r.shapes === 1 ? 'a plain shape' : 'plain shapes'} with the right name, type and category.`) : null,
      h('p.quiet', 'Views, dimensions and notes stay here: IFC holds the building, not the drawings.'),
    ]), [{ label: 'Close' }, { label: 'Save', primary: true, run: () => { give(blob, file); } }]);
  } catch (e) { p.done(); if (e.message !== 'stopped') throw e; }
}
