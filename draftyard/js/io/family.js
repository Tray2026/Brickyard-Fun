// Turns what the Revit reader found in a family (.rfa) into types the open
// project can place: a door family becomes doors for walls, a chair family
// something to stand in a room. The file holds the solids once, at the size of
// one of its types, and for each type its sizes, its materials and which of the
// solids it shows. Sizes the solids weren't kept at are stretched to (see
// stretch.js). Nothing here touches the page.
import { NOPLAN, PLANONLY } from '../mesh.js';
import { GROUP, KIND, PLAIN, hatchOf } from './rvt-map.js';

const FT = 0.3048, HIGH = '-1001300', WIDE = '-1001301', DEEP = '-1001303', ROUGH_HIGH = '-1001304', ROUGH_WIDE = '-1001305';
// Revit's numbers for its categories: the names are in whatever language it was run in.
const NUMBERED = {
  '-2000023': 'Doors', '-2000014': 'Windows', '-2000100': 'Columns', '-2001330': 'Structural Columns', '-2001320': 'Structural Framing', '-2001300': 'Structural Foundations', '-2000080': 'Furniture', '-2001100': 'Furniture Systems', '-2001000': 'Casework',
  '-2001160': 'Plumbing Fixtures', '-2001120': 'Lighting Fixtures', '-2001060': 'Electrical Fixtures', '-2001040': 'Electrical Equipment', '-2001140': 'Mechanical Equipment', '-2001350': 'Specialty Equipment', '-2001360': 'Planting', '-2001370': 'Entourage',
  '-2001180': 'Parking', '-2001260': 'Site', '-2000151': 'Generic Models', '-2003400': 'Mass', '-2000170': 'Curtain Panels', '-2000171': 'Curtain Wall Mullions', '-2003000': 'Profiles', '-2000280': 'Title Blocks',
};
const GLASS = new Set([-2000016, -2000031]);

/** Why a family can't be placed, in words for the person who chose it, or null. */
export function cannotPlace({ info, said }) {
  if (!said) return info?.version && info.version < 2014 ? `It was saved by Revit ${info.version}. Families from Revit 2014 and later can be loaded. Opening it in a newer Revit and saving it again makes it one.` : 'Its shape couldn’t be read.';
  const kind = NUMBERED[said.category] || '';
  if (kind === 'Title Blocks') return 'It is a title block for sheets, which Draftyard doesn’t have.';
  if (kind === 'Profiles') return 'It is a profile: an outline for sweeps and mullions, not something to place.';
  if (said.flat) return 'It is a tag, a symbol or a drawing detail, not something with a shape to place.';
  if (said.long || kind === 'Structural Framing') return 'It is drawn along a line, as beams are. Only families that are placed at a point or in a wall can be loaded.';
  if (!said.solids.some(s => !s.line)) return 'It has no solid shape in it, only lines.';
  return null;
}

const span = v => v[1] - v[0], hex = c => '#' + [c & 255, c >> 8 & 255, c >> 16 & 255].map(v => v.toString(16).padStart(2, '0')).join('');

/**
 * Put a family's types in `doc` and return {of, group, name, ids, types, stretched, holed}.
 * `said` is what the reader says of it and `parts` has ten columns a row, as in
 * rvt-map.js but with the solid first and a place in `said.materials`. Loading
 * one again changes the types that are there.
 */
export function addFamily(doc, { name, key, info, said, pos, nrm, idx, edge, parts }) {
  const kind = NUMBERED[said.category] || info?.categories?.find(c => KIND.has(c) || GROUP.has(c)) || '', known = KIND.get(kind), hole = said.hole;
  const of = known === 'column' || ((known === 'door' || known === 'window') && hole) ? known : 'component', group = of !== 'component' ? of : GROUP.get(kind) || (known === 'door' || known === 'window' ? 'generic' : known) || 'generic';
  const fam = name.replace(/\.[^.]+$/, ''), rows = [], at = said.types[said.at] || { says: said.now };
  for (let i = 0; i + 9 < parts.length; i += 10) rows.push(Array.from(parts.subarray(i, i + 10)));

  // ---- What it is made of ----

  const ours = new Map(), stock = n => doc.first('material', m => m.name === n && !m.file)?.id || doc.first('material')?.id;
  const material = m => {
    if (!ours.has(m)) {
      const glass = /glass|glazing/i.test(m.class + ' ' + m.name) && !/fib/i.test(m.name), clear = m.clear > 1 ? m.clear / 100 : m.clear, alpha = +Math.max(0.1, clear > 0.01 ? 1 - clear : glass ? 0.4 : 1).toFixed(2), color = hex(m.color), n = m.name || 'Material';
      ours.set(m, doc.first('material', x => x.name === n && x.color === color && (x.alpha || 1) === (alpha < 0.99 ? alpha : 1))?.id || doc.add({ cat: 'material', name: n, color, hatch: hatchOf(n), ...(alpha < 0.99 ? { alpha } : {}), file: true }));
    }
    return ours.get(m);
  };
  const plain = s => stock(GLASS.has(s.kind) || /glass|glazing/i.test(s.style || '') ? 'Glass' : (known === 'window' ? 'White paint' : PLAIN[known || group]) || 'White paint');
  const madeOf = (s, row, t) => {
    const set = s.made !== null && s.made !== undefined ? t.says[s.made]?.[2] : undefined, m = set === undefined ? said.materials[row[8]] : said.materials.find(x => x.id === set);
    return m ? material(m) : plain(s);
  };

  // ---- Its plan symbol ----

  // Lines on one level that go both ways are what is drawn on a plan for it, such as a door standing open. Those of an elevation all lie over each other.
  const levels = new Map(), box = l => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const [src, from, n] of l) for (let i = from * 3; i < (from + n) * 3; i++) { const k = i % 3; b[k] = Math.min(b[k], src[i]); b[k + 3] = Math.max(b[k + 3], src[i]); } return b; };
  for (const r of rows) if (said.solids[r[0]].line) { const z = Math.round(edge[r[6] * 3 + 2] * 1e3); levels.has(z) ? levels.get(z).push(r) : levels.set(z, [r]); }
  const drawn = new Set([...levels.values()].filter(l => { const b = box(l.map(r => [edge, r[6], r[7]])); return b[3] - b[0] > 0.02 && b[4] - b[1] > 0.02; }).sort((a, b) => b.length - a.length)[0]);
  for (const r of drawn) for (let i = r[6]; i < r[6] + r[7]; i++) edge[i * 3 + 2] = 1.1; // over a floor, and under where a plan is cut

  // ---- Its sizes ----

  const says = (t, p) => (t.says[p]?.[0] || 0) * FT, shows = (s, t) => (s.when === null || s.when === undefined || !t.says[s.when] ? s.shown : t.says[s.when][1] !== 0);
  const rowsOf = t => rows.filter(r => { const s = said.solids[r[0]]; return s.line ? drawn.has(r) && shows(s, t) : r[4] > 0 && shows(s, t); });
  const list = said.types.length ? said.types : [at], custom = re => Object.entries(said.names).filter(([, n]) => re.test(n)).map(([p]) => p);
  /** The parameter that drives a size: of those it might be, the one closest to how the solids were kept. */
  const driver = (size, near, ps) => ps.map(p => [p, Math.abs(says(at, p) - size)]).filter(([p, off]) => off < near && list.every(t => says(t, p) > 0.01)).sort((a, b) => Math.round((a[1] - b[1]) * 1e3))[0]?.[0];
  const solidBox = t => box(rowsOf(t).filter(r => !said.solids[r[0]].line).map(r => [pos, r[1], r[2]]));
  const whole = hole && of !== 'component' ? { x: hole.x, y: hole.y, z: hole.z } : null, base = whole ? null : solidBox(at);
  const now = whole || { x: [base[0], base[3]], y: [base[1], base[4]], z: [base[2], base[5]] }, near = whole ? () => 0.15 : v => Math.max(0.005, span(v) * 0.03);
  const drives = {
    w: driver(span(now.x), near(now.x), [ROUGH_WIDE, WIDE, ...custom(/^(overall |total |rough |nominal )?(width|length|diameter|w|l|b)$/i)]),
    h: driver(span(now.z), near(now.z), [ROUGH_HIGH, HIGH, ...custom(/^(overall |total |rough |nominal )?(height|h)$/i)]),
    d: whole ? undefined : driver(span(now.y), near(now.y), [DEEP, WIDE, ...custom(/^(overall |total |nominal )?(depth|length|width|diameter|d|h)$/i)]),
  };

  // What sits in the wall without reaching through it, by the face it touches.
  const unitOf = l => {
    if (!whole) return undefined;
    const [a, b] = whole.y, e = 0.01, ys = l.map(r => { const c = box([[pos, r[1], r[2]]]); return [c[1], c[4]]; }), group = new Map();
    l.forEach((r, i) => { const g = group.get(r[0]) || [Infinity, -Infinity]; group.set(r[0], [Math.min(g[0], ys[i][0]), Math.max(g[1], ys[i][1])]); });
    const inn = [...group.values()].filter(([p, q]) => !(p < a + e && q > b - e) && q > a + e && p < b - e);
    if (!inn.length) return undefined;
    const u = Math.min(...inn.map(g => g[0])), v = Math.max(...inn.map(g => g[1])), low = u < a + e, high = v > b - e;
    return low && high ? undefined : [u, v, low ? -1 : high ? 1 : 0];
  };

  // ---- Its types ----

  const old = doc.of('type').filter(t => t.from === fam && t.of === of && !t.obj), ids = [], stretched = [];
  doc.blobs.set(key, { pos, nrm, idx, edge, props: {} });
  list.forEach((t, i) => {
    const l = rowsOf(t), solids = l.filter(r => !said.solids[r[0]].line);
    if (!solids.length) return;
    // A type that shows other solids is as big as those are.
    let size = now;
    if (!whole) { const b = solidBox(t); size = { x: [b[0], b[3]], y: [b[1], b[4]], z: [b[2], b[5]] }; }
    const grow = (v, k) => Math.max(0.01, span(v) + (drives[k] ? says(t, drives[k]) - says(at, drives[k]) : 0)), w = grow(size.x, 'w'), h = grow(size.z, 'h'), d = whole ? undefined : grow(size.y, 'd');
    const other = Math.abs(w - span(size.x)) > 1e-3 || Math.abs(h - span(size.z)) > 1e-3 || (d && Math.abs(d - span(size.y)) > 1e-3), unit = unitOf(solids), label = t.name?.trim() || fam;
    const p = l.map(r => { const s = said.solids[r[0]]; return [r[1], r[2], r[3], r[4], r[5], r[6], r[7], s.line ? 0 : madeOf(s, r, t), s.line ? PLANONLY : drawn.size && !s.plan ? NOPLAN : 0]; });
    const mid = v => (v[0] + v[1]) / 2, base = whole ? size.z[0] : 0, type = {
      name: label, ...(fam !== label ? { fam } : {}), group: of === 'component' ? group : undefined, w, h, ...(d ? { d } : {}), ...(whole && of === 'window' ? { sill: Math.max(0, size.z[0]) } : {}), from: fam, file: true, like: other ? at.name?.trim() || fam : undefined,
      proto: { b: key, p, o: [mid(size.x), mid(size.y), base, 0, 1, 1], fit: { ...size, ...(whole ? { wall: true, ...(unit ? { unit } : {}) } : {}) }, ...(solids.some(r => r[9]) ? { open: true } : {}) },
    };
    if (other) stretched.push(label);
    const was = old.find(o => o.name === label && !ids.includes(o.id));
    if (was) { doc.set(was.id, type); ids[i] = was.id; } else ids[i] = doc.add({ cat: 'type', of, ...Object.fromEntries(Object.entries(type).filter(([, v]) => v !== undefined)) });
  });
  const made = ids.filter(Boolean);
  if (!made.length) throw new Error('None of its types has a solid shape.');
  return { of, group, name: fam, ids: made, first: ids[said.at] || made[0], stretched, holed: said.holed, again: old.length > 0 };
}
