// Writes a Draftyard building the way the Revit reader describes one, turned and
// shifted, so the importer can be tried on a building whose every measurement is
// known. tests/fixtures/house.json.gz is its output after tools/rvt-web has been
// over it (see tests/fixture.mjs).
import { bounds, dist, dot, left, mad, rot, sub, unit } from '../js/geom.js';

const FT = 0.3048;

export function asRevit(doc, model, { turn = 0.3, shift = [12, -7], up = 0 } = {}) {
  const W = p => { const q = rot(p, turn); return [(q[0] + shift[0]) / FT, (q[1] + shift[1]) / FT]; }, V = d => rot(d, turn), Z = z => (z + up) / FT;
  const entities = [], cuts = {}, sizes = {}, seen = {}, layers = {}, index = new Map(), extra = [], aggregates = [];
  const mats = doc.of('material'), matIx = id => mats.findIndex(m => m.id === id), packed = id => { const n = parseInt(doc.get(id).color.slice(1), 16); return (n >> 16 & 255) | (n & 0xff00) | (n & 255) << 16; };
  const lv = doc.levels(), storey = id => lv.findIndex(l => l.id === id), text = (n, v) => ({ name: n, value: { kind: 'Text', value: v } }), len = (n, v) => ({ name: n, value: { kind: 'LengthFeet', value: v / FT } });

  const push = (e, t, { level, name = 'Thing', category, family = '', type = '', at, r = 0, z = 0, material, extrusion, solid, host, props = [], more = [], id = 300000 + (e?.id ?? 900000 + entities.length) }) => {
    const i = entities.length;
    entities.push({
      kind: 'BuildingElement', ifc_type: t, name: `${family || name}:${type || name}:${id}`, type_guid: String(id), storey_index: level === undefined ? null : storey(level), material_index: material === undefined ? null : matIx(material),
      property_set: { name: 'RvtElementRecordGeometry', properties: [text('RevitClass', 'FamilyInstance'), text('BodySource', 'element_record_box'), ...(family ? [text('FamilyName', family)] : []), ...(type ? [text('TypeName', type)] : []), ...props] },
      location_feet: at ? [...W(at), Z(z)] : null, rotation_radians: r + turn, extrusion: extrusion || null, solid_shape: solid || null, host_element_index: host ?? null,
    });
    if (category) extra.push({ kind: 'ElementPropertySet', element: i, set: { name: 'Other', properties: [text('Category', category), ...(family ? [text('Family', family)] : []), ...(type ? [text('Type', type)] : [])] } });
    for (const s of more) extra.push({ kind: 'ElementPropertySet', element: i, set: s });
    if (e) index.set(e.id, i);
    return i;
  };
  const box = (w, d, h) => ({ width_feet: w / FT, depth_feet: d / FT, height_feet: h / FT, profile_override: null });
  const ringOf = (poly, at) => poly.map(p => { const q = sub(p, at); return [q[0] / FT, q[1] / FT]; });
  const prism = (poly, holes, at, h) => { const [x0, y0, x1, y1] = bounds(poly); return { width_feet: (x1 - x0) / FT, depth_feet: (y1 - y0) / FT, height_feet: h / FT, profile_override: holes?.length ? { ArbitraryWithVoids: { points: ringOf(poly, at), voids: holes.map(v => ringOf(v, at)) } } : { ArbitraryClosed: { points: ringOf(poly, at) } } }; };
  /** An element's own triangles, in its own frame, as the meshes Revit saves are. */
  const mesh = (id, at, z, r) => {
    const v = [], t = [];
    for (const p of model.geo.get(id).parts) for (const list of [p.idx, p.glass]) {
      const seen = new Map();
      for (let i = 0; i < list.length; i++) { const k = list[i]; if ((typeof p.fl === 'number' ? p.fl : p.fl[k]) & 2) continue; if (!seen.has(k)) { const q = rot([p.pos[k * 3] - at[0], p.pos[k * 3 + 1] - at[1]], -r); seen.set(k, v.length); v.push([q[0] / FT, q[1] / FT, (p.pos[k * 3 + 2] - z) / FT]); } }
      for (let i = 0; i < list.length; i += 3) { const a = [0, 1, 2].map(j => seen.get(list[i + j])); if (a.every(x => x !== undefined)) t.push(a); }
    }
    return { TriangulatedFaceSet: { vertices_feet: v, triangles: t } };
  };
  /** What each run of its triangles is made of: see-through ones say, the rest leave it to the element. */
  const runs = (id, t) => { const n = k => model.geo.get(id).parts.map(p => p[k].filter((_, i) => i % 3 === 0 && ![0, 1, 2].some(j => (typeof p.fl === 'number' ? p.fl : p.fl[p[k][i + j]]) & 2)).length); const a = n('idx'), b = n('glass'); return a.flatMap((k, i) => [{ triangles: k, material_index: null }, { triangles: b[i], material_index: matIx(t.glass) }]).filter(r => r.triangles); };
  /** A pitched roof as one solid: its top, the same surface lower down, and upright sides. */
  const pitched = (shape, at, z) => {
    const v = [], t = [], ids = new Map(), P = (p, h) => { const k = [p[0], p[1], h].map(q => Math.round(q * 1e4)).join(); if (!ids.has(k)) { ids.set(k, v.length); v.push([(p[0] - at[0]) / FT, (p[1] - at[1]) / FT, (h - z) / FT]); } return ids.get(k); }, open = new Map();
    for (const s of shape.strips) if (!s.gable) {
      const q = [[s.a0, s.z0], [s.b0, s.z0], [s.b1, s.z1], [s.a1, s.z1]].filter((c, i, l) => dist(c[0], l[(i + 1) % 4][0]) > 1e-6);
      for (let i = 1; i + 1 < q.length; i++) { const f = [q[0], q[i], q[i + 1]]; t.push(f.map(c => P(c[0], c[1] + shape.up)), f.map(c => P(c[0], c[1])).reverse()); }
      q.forEach((c, i) => { const d = q[(i + 1) % q.length], k = [c, d].map(x => x[0].map(y => y.toFixed(4)).join()), back = k[1] + '|' + k[0]; if (!open.delete(back)) open.set(k.join('|'), [c, d]); });
    }
    for (const [c, d] of open.values()) { const [a, b, e, f] = [P(c[0], c[1]), P(d[0], d[1]), P(d[0], d[1] + shape.up), P(c[0], c[1] + shape.up)]; t.push([a, b, e], [a, e, f]); }
    return { FacetedBrep: { vertices_feet: v, triangles: t } };
  };
  const bands = (t, out, stacked) => ({ exterior_normal: out, stacked: !!stacked, system_family: stacked ? null : 'Basic Wall', layers: t.layers.map(y => ({ width_feet: y.t / FT, color_packed: packed(y.m), name: doc.get(y.m).name, transparency: 0 })) });

  // Walls: each a box that stops at the faces it meets, one of a pair running past at a corner.
  for (const w of doc.of('wall')) {
    const f = model.feet.get(w.id), line = model.lines.get(w.id), t = doc.typeOf(w), d = unit(sub(w.b, w.a)), n = left(d), S = p => dot(sub(p, w.a), d), T = line.l + line.r;
    const s0 = (w.id % 2 ? Math.min : Math.max)(S(f.La), S(f.Ra)), s1 = (w.id % 2 ? Math.max : Math.min)(S(f.Lb), S(f.Rb)), at = mad(mad(w.a, d, (s0 + s1) / 2), n, (line.l - line.r) / 2), z = model.z(w), h = model.topOf(w) - z, r = Math.atan2(d[1], d[0]), out = V(w.flip ? [-n[0], -n[1]] : n), id = 300000 + w.id;
    if (t.kind === 'curtain') {
      const whole = push(w, 'IFCCURTAINWALL', { level: w.level, category: 'Walls', family: 'Curtain Wall', type: t.name, at, r, z, extrusion: null }), parts = [];
      const L = s1 - s0, nu = Math.max(1, Math.round(L / t.u)), nv = Math.max(1, Math.round(h / t.v)), u = L / nu, v = h / nv, door = (model.hosted.get(w.id) || [])[0], ds = door && door.d - s0, dw = door && doc.typeOf(door).w / 2, dh = door && doc.typeOf(door).h;
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const c = (i + 0.5) * u, q = mad(at, d, c - L / 2);
        if (door && Math.abs(c - ds) < dw + u / 2 && j * v < dh) continue;
        parts.push(push(null, 'IFCPLATE', { level: w.level, category: 'Curtain Panels', family: 'System Panel', type: 'Glazed', at: q, r, z: z + j * v + t.mull / 2, material: t.glass, extrusion: box(u - t.mull, 0.025, v - t.mull) }));
      }
      for (let i = 0; i <= nu; i++) parts.push(push(null, 'IFCMEMBER', { level: w.level, category: 'Curtain Wall Mullions', family: 'Rectangular Mullion', type: '50 x 150', at: mad(at, d, i * u - L / 2 + (i ? i === nu ? -t.mull / 2 : 0 : t.mull / 2)), r, z, material: t.frame, extrusion: box(t.mull, t.deep, h) }));
      aggregates.push({ kind: 'Aggregate', whole, parts });
      continue;
    }
    layers[id] = bands(t, out);
    // One joined to a roof is a box as tall as it gets, which is what the reader makes of files from before 2025.
    const tall = w.attach ? model.geo.get(w.id).box[5] - z : h;
    push(w, 'IFCWALL', { level: w.level, category: 'Walls', family: 'Basic Wall', type: t.name, at, r: w.id % 3 ? r : r + Math.PI, z, extrusion: box(s1 - s0, T, tall), more: [{ name: 'Pset_WallCommon', properties: [{ name: 'IsExternal', value: { kind: 'Boolean', value: t.use === 'exterior' } }, { name: 'ExtendToStructure', value: { kind: 'Boolean', value: !!w.attach } }] }, { name: 'Constraints', properties: [text('Base Constraint', doc.get(w.level).name), len('Unconnected Height', h)] }] });
  }
  // Doors and windows: their own shape, and the hole each needs.
  for (const cat of ['door', 'window', 'opening']) for (const e of doc.of(cat)) {
    const p = model.place(e), t = doc.typeOf(e), w = e.w || t.w, h = e.h || t.h, wall = index.get(e.host), r = p.turn, flat = Math.atan2(p.d[1], p.d[0]);
    if (cat === 'opening') {
      const host = entities[wall], x = dot(sub(p.at, wallAt(host)), rot([1, 0], host.rotation_radians - turn));
      extra.push({ kind: 'WallCutOpening', host: wall, number: 1, tag: String(300000 + e.id), name: 'Opening', cutter_global_id: null, reference_from: wall, outline_feet: [[x - w / 2, 0], [x + w / 2, 0], [x + w / 2, h], [x - w / 2, h]].map(q => [q[0] / FT, (q[1] + p.z - (host.location_feet[2] * FT - up)) / FT]), axis_turn_radians: 0, plane_offset_feet: 0, thickness_feet: (p.T + 0.02) / FT, recess: false, quantities: false });
      continue;
    }
    const curtain = doc.typeOf(p.wall).kind === 'curtain', off = 0.35, at = mad(p.at, left([Math.cos(r), Math.sin(r)]), cat === 'door' ? off : 0); // a door's own box takes in its swing
    const i = push(e, cat === 'door' ? 'IFCDOOR' : 'IFCWINDOW', { level: p.wall.level, category: cat === 'door' ? 'Doors' : 'Windows', family: t.shape + (cat === 'door' ? '-Flush' : ''), type: t.name, at, r, z: p.z, material: t.frame, solid: mesh(e.id, at, p.z, r), extrusion: box(w, cat === 'door' ? 1 : p.T, h), host: curtain ? null : wall, more: [{ name: 'Identity Data', properties: [text('Mark', e.mark || '')] }] });
    cuts[i] = { x_dim_feet: w / FT, y_dim_feet: (p.T + 0.02) / FT, centre_feet: [0, cat === 'door' ? -off / FT : 0], z_range_feet: null };
    sizes[i] = { width_feet: w / FT, height_feet: h / FT };
    const made = runs(e.id, t);
    if (made.some(r => r.material_index !== null)) seen[i] = made;
    void flat;
  }
  function wallAt(host) { const q = rot([host.location_feet[0] * FT - shift[0], host.location_feet[1] * FT - shift[1]], -turn); return q; }
  for (const cat of ['floor', 'ceiling', 'roof']) for (const e of doc.of(cat)) {
    const t = doc.typeOf(e), T = model.thickness(t), top = cat === 'floor', z = model.z(e) - (top ? T : 0), at = [bounds(e.poly)[0] + 1, bounds(e.poly)[1] + 1], id = 300000 + e.id, type = cat === 'floor' ? 'IFCSLAB' : cat === 'roof' ? 'IFCROOF' : 'IFCCOVERING', o = { level: e.level, category: { floor: 'Floors', ceiling: 'Ceilings', roof: 'Roofs' }[cat], family: { floor: 'Floor', ceiling: 'Compound Ceiling', roof: 'Basic Roof' }[cat], type: t.name, at, r: 0, z };
    if (cat === 'roof' && e.form !== 'flat') { push(e, type, { ...o, solid: pitched(model.roofOf(e), at, z), material: t.layers[0].m }); continue; }
    layers[id] = bands(t, [0, 0], true);
    push(e, type, { ...o, extrusion: prism(e.poly, [...(e.holes || []), ...(top ? model.wells(e) : [])], at, T) });
  }
  for (const e of doc.of('stair')) {
    const at = e.at, z = model.z(e), whole = push(e, 'IFCSTAIR', { level: e.level, category: 'Stairs', family: 'Assembled Stair', type: doc.typeOf(e).name, at, r: e.rot, z, props: [], more: [{ name: 'Pset_StairCommon', properties: [{ name: 'NumberOfRiser', value: { kind: 'CountValue', value: model.stairOf(e).n } }, len('RiserHeight', model.stairOf(e).r), len('TreadLength', model.stairOf(e).g)] }] });
    aggregates.push({ kind: 'Aggregate', whole, parts: [push(null, 'IFCSTAIRFLIGHT', { level: e.level, category: 'Stairs: Runs', family: 'Monolithic Run', type: 'Run', at, r: e.rot, z, solid: mesh(e.id, at, z, e.rot), material: doc.typeOf(e).m })] });
  }
  for (const e of doc.of('railing')) push(e, 'IFCRAILING', { level: e.level, category: 'Railings', family: 'Railing', type: doc.typeOf(e).name, at: e.pts[0], z: model.z(e), solid: mesh(e.id, e.pts[0], model.z(e), 0), material: doc.typeOf(e).m });
  const names = { furniture: ['IFCFURNITURE', 'Furniture'], casework: ['IFCFURNITURE', 'Casework'], plumbing: ['IFCSANITARYTERMINAL', 'Plumbing Fixtures'], lighting: ['IFCLIGHTFIXTURE', 'Lighting Fixtures'], equipment: ['IFCELECTRICAPPLIANCE', 'Specialty Equipment'], planting: ['IFCGEOGRAPHICELEMENT', 'Planting'], entourage: ['IFCBUILDINGELEMENTPROXY', 'Entourage'] };
  for (const e of doc.of('component')) { // families seldom have their origin in the middle
    const t = doc.typeOf(e), [ifc, category] = names[t.group], r = e.rot || 0, at = mad(e.at, left([Math.cos(r), Math.sin(r)]), t.d / 2), z = model.z(e);
    push(e, ifc, { level: e.level, category, family: t.name, type: `${Math.round(t.w * 1000)} wide`, at, r, z, solid: mesh(e.id, at, z, r), material: t.m });
  }
  for (const e of doc.of('column')) { const t = doc.typeOf(e), z = model.z(e), h = model.topOf(e) - z; push(e, 'IFCCOLUMN', { level: e.level, category: 'Structural Columns', family: 'Column', type: t.name, at: e.at, r: e.rot || 0, z, material: t.m, extrusion: { ...box(t.w, t.d, h), profile_override: t.shape === 'i' ? { IShape: { overall_width_feet: t.w / FT, overall_depth_feet: t.d / FT, web_thickness_feet: t.web / FT, flange_thickness_feet: t.flange / FT } } : t.shape === 'round' ? { Circle: { radius_feet: t.w / 2 / FT } } : null } }); }
  for (const e of doc.of('beam')) { const t = doc.typeOf(e), z = model.z(e), d = unit(sub(e.b, e.a)), r = Math.atan2(d[1], d[0]); push(e, 'IFCBEAM', { level: e.level, category: 'Structural Framing', family: 'Beam', type: t.name, at: e.a, r, z, material: t.m, solid: mesh(e.id, e.a, z, r), props: [len('AxisLength', dist(e.a, e.b)), len('SectionWidth', t.w), len('SectionDepth', t.h), ...(t.shape === 'i' ? [text('SectionShape', 'I'), len('SectionWebThickness', t.web), len('SectionFlangeThickness', t.flange)] : [])] }); }
  for (const e of doc.of('room')) {
    const g = model.regions.get(e.id);
    if (!g) continue;
    push(e, 'IFCSPACE', { level: e.level, name: e.name + ' ' + e.number, at: e.at, z: doc.z(e.level), props: [text('SpaceKind', 'room'), text('RoomName', e.name), text('RoomNumber', e.number)], extrusion: prism(g.poly, g.holes, e.at, 2.6) });
  }
  return {
    project_name: doc.project.name, description: null, entities: [...entities, ...extra, ...aggregates], classifications: [], units: [], building_storeys: lv.map(l => ({ name: l.name, elevation_feet: Z(l.z) })),
    materials: mats.map(m => ({ name: m.name, color_packed: packed(m.id), transparency: m.alpha ? 1 - m.alpha : 0 })), material_layer_sets: [], material_profile_sets: [], representation_maps: [], element_layers: layers, opening_cuts: cuts, filler_sizes: sizes, part_materials: seen,
  };
}
