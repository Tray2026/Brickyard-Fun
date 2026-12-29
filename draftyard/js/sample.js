// A small house to open and pull apart. Laid out on a 300 mm / 1 ft module, so
// its sizes come out round in either system.
import { seed } from './catalog.js';
import { dist, dot, sub, unit } from './geom.js';
import { imperial } from './units.js';

export function sampleHouse(doc, units = 'mm') {
  const k = imperial(units) ? 0.3048 : 0.3, made = seed(doc, { units, name: 'Courtyard house' });
  const p = (x, y) => [x * k, y * k], [L1, L2, LR] = doc.levels().map(l => l.id);
  // "Single#1" is the second size of the Single door, whatever that measures here.
  const T = (of, name) => { const [n, i = 0] = name.split('#'), t = doc.types(of).filter(t => t.name.startsWith(n))[i]; if (!t) throw new Error('No type ' + name); return t.id; };
  const ext = T('wall', 'Exterior – Brick'), clad = T('wall', 'Exterior – Render'), part = T('wall', 'Interior – Stud partition'), wide = T('wall', 'Interior – Stud partition, wide');

  const wall = (type, level, top, x0, y0, x1, y1, rest) => doc.add({ cat: 'wall', type, level, base: 0, top, topOff: 0, a: p(x0, y0), b: p(x1, y1), loc: 'center', ...rest });
  let marks = {};
  const hosted = (cat, name, host, x, y, rest = {}) => {
    const w = doc.get(host), t = doc.get(T(cat, name)), d = dot(sub(p(x, y), w.a), unit(sub(w.b, w.a)));
    if (d < t.w / 2 || d > dist(w.a, w.b) - t.w / 2) throw new Error(`${name} does not fit`);
    marks[cat] = (marks[cat] || 0) + 1;
    return doc.add({ cat, type: t.id, host, d, sill: t.sill || 0, ...(cat === 'opening' ? {} : { mark: (cat === 'door' ? 'D' : 'W') + String(marks[cat]).padStart(2, '0') }), ...rest });
  };

  // ---- Ground floor ----
  const g = {
    w: wall(ext, L1, L2, 0, 0, 0, 24), n: wall(ext, L1, L2, 0, 24, 24, 24), glass: wall(T('wall', 'Curtain'), L1, L2, 24, 24, 24, 42), wn: wall(ext, L1, L2, 24, 42, 40, 42), e: wall(ext, L1, L2, 40, 42, 40, 0), s: wall(ext, L1, L2, 40, 0, 0, 0),
    a: wall(part, L1, L2, 13, 0, 13, 24), b: wall(wide, L1, L2, 24, 0, 24, 24), c: wall(part, L1, L2, 0, 12, 13, 12), d: wall(part, L1, L2, 6, 12, 6, 24),
  };
  hosted('door', 'Entrance', g.s, 19.5, 0, { flipY: true });
  hosted('door', 'Single', g.a, 13, 4, {}); hosted('door', 'Single', g.a, 13, 20, { flipX: true });
  hosted('door', 'Single#1', g.d, 6, 15, { flipX: true, flipY: true });
  hosted('opening', 'Wall opening', g.b, 24, 5, { w: 6 * k });
  hosted('door', 'Glazed double', g.glass, 24, 30.5, {});
  hosted('window', 'Casement', g.s, 6.5, 0); hosted('window', 'Casement#2', g.s, 32, 0);
  hosted('window', 'Fixed', g.w, 0, 6); hosted('window', 'Awning', g.w, 0, 18);
  hosted('window', 'Awning', g.n, 9.5, 24);
  hosted('window', 'Fixed#1', g.wn, 32, 42); hosted('window', 'Slider', g.e, 40, 12); hosted('window', 'Fixed#1', g.e, 40, 33);

  // ---- First floor ----
  const f = {
    w: wall(clad, L2, LR, 0, 0, 0, 24), n: wall(clad, L2, LR, 0, 24, 40, 24), e: wall(clad, L2, LR, 40, 24, 40, 0), s: wall(clad, L2, LR, 40, 0, 0, 0),
    a: wall(part, L2, LR, 13, 0, 13, 24), b: wall(part, L2, LR, 24, 0, 24, 24), c: wall(part, L2, LR, 0, 12, 13, 12), d: wall(part, L2, LR, 24, 15, 40, 15), e2: wall(part, L2, LR, 32, 15, 32, 24),
  };
  hosted('door', 'Single', f.a, 13, 3.5, {}); hosted('door', 'Single', f.a, 13, 22, { flipX: true });
  hosted('door', 'Single', f.b, 24, 4, { flipY: true, flipX: true }); hosted('door', 'Single', f.b, 24, 20, { flipY: true });
  hosted('door', 'Single#1', f.d, 34.2, 15, { flipX: true });
  for (const [w, x, y, n] of [[f.s, 6.5, 0, 'Casement'], [f.s, 18.5, 0, 'Casement'], [f.s, 28, 0, 'Casement'], [f.s, 36, 0, 'Casement'], [f.w, 0, 6, 'Casement'], [f.w, 0, 18, 'Casement'], [f.n, 28, 24, 'Awning'], [f.n, 36, 24, 'Awning'], [f.n, 6.5, 24, 'Casement'], [f.n, 18.5, 24, 'Double hung'], [f.e, 40, 7, 'Double hung']]) hosted('window', n, w, x, y);

  // ---- Slabs, roofs, stair ----
  const o = 0.5, rect = (x0, y0, x1, y1) => [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)];
  doc.add({ cat: 'floor', type: T('floor', 'Ground slab'), level: L1, off: 0, poly: [p(-o, -o), p(40 + o, -o), p(40 + o, 42 + o), p(24 - o, 42 + o), p(24 - o, 24 + o), p(-o, 24 + o)] });
  doc.add({ cat: 'floor', type: T('floor', 'Timber joist'), level: L2, off: 0, poly: rect(0, 0, 40, 24) });
  doc.add({ cat: 'floor', type: T('floor', 'Timber deck'), level: L1, off: -0.04, poly: rect(4, 24.6, 23.6, 38) });
  doc.add({ cat: 'floor', type: T('floor', 'Site – Paving'), level: L1, off: -0.12, poly: rect(16, -18, 23, -0.6) });
  doc.add({ cat: 'floor', type: T('floor', 'Site – Paving'), level: L1, off: -0.12, poly: rect(27, -18, 40, -4) });
  doc.add({ cat: 'floor', type: T('floor', 'Site – Grass'), level: L1, off: -0.16, poly: rect(-24, -18, 62, 60) });
  const roof = doc.add({ cat: 'roof', type: T('roof', 'Slate'), level: LR, off: 0, poly: rect(-0.45, -0.45, 40.45, 24.45), slope: 0.78, overhang: 0.35, form: 'gable', gables: [1, 3] });
  for (const id of Object.values(f)) doc.set(id, { attach: roof });
  doc.add({ cat: 'roof', type: T('roof', 'Flat'), level: L2, off: 0, form: 'flat', slope: 0, overhang: 0, poly: rect(21.5, 24.5, 41.5, 43.5) });
  doc.add({ cat: 'stair', type: T('stair', 'Timber stair'), level: L1, base: 0, top: L2, at: p(15.1, 6.5), rot: Math.PI / 2, shape: 'straight', w: 3.2 * k, rail: T('railing', 'Balusters'), rails: 'right' });
  doc.add({ cat: 'railing', type: T('railing', 'Balusters'), level: L2, off: 0, pts: [p(16.95, 19.6), p(16.95, 6.4), p(13.4, 6.4)] });
  doc.add({ cat: 'ceiling', type: T('ceiling', 'Plasterboard'), level: L1, off: 2.6, poly: rect(24.3, 24.4, 39.5, 41.5) });

  // ---- Rooms ----
  const room = (level, x, y, number, name) => doc.add({ cat: 'room', level, at: p(x, y), number, name });
  room(L1, 7, 5, '01', 'Study'); room(L1, 3, 20, '02', 'Shower room'); room(L1, 9, 18, '03', 'Utility'); room(L1, 21, 8, '04', 'Hall');
  doc.add({ cat: 'separator', level: L1, a: p(24, 24), b: p(40, 24) });
  room(L1, 31, 14, '05', 'Kitchen and dining'); room(L1, 31, 33, '06', 'Living room');
  room(L2, 6.5, 6, '11', 'Bedroom 2'); room(L2, 6.5, 18, '12', 'Bedroom 3'); room(L2, 20.5, 12, '13', 'Landing'); room(L2, 28, 20, '14', 'Bathroom'); room(L2, 36, 20, '15', 'En suite'); room(L2, 32, 7, '16', 'Main bedroom');

  // ---- Furniture ---- (turn: which way the back faces, in quarter turns from north)
  const put = (level, name, x, y, turn = 0, rest) => doc.add({ cat: 'component', type: T('component', name), level, at: p(x, y), rot: turn * Math.PI / 2, off: 0, ...rest });
  put(L1, 'Desk', 5, 1.9, 2); put(L1, 'Office chair', 5, 4.4, 0.1); put(L1, 'Bookcase', 11.8, 9.6, -1); put(L1, 'Armchair', 2.6, 9.6, 0.5); put(L1, 'House plant', 11.2, 1.8);
  put(L1, 'Toilet', 1.9, 14.2, 1); put(L1, 'Wall basin', 4.8, 23, 0); put(L1, 'Shower', 2.1, 21.6, 1);
  put(L1, 'Washing machine', 7.6, 22.4, 0); put(L1, 'Sink cabinet', 10.4, 22.4, 0); put(L1, 'Tall unit', 11.6, 13.4, 2);
  for (const [n, y] of [['Fridge', 1.9], ['Base cabinet, wide', 5.3], ['Cooker', 8.4], ['Sink cabinet', 12], ['Base cabinet, wide', 15.6]]) put(L1, n, 38.4, y, -1);
  put(L1, 'Kitchen island', 33.6, 9.4, -1); put(L1, 'Dining table, six', 29.4, 19, 0); put(L1, 'Pendant', 29.4, 19, 0, { off: 1.65 });
  put(L1, 'Sofa, three', 33.5, 39.4, 0); put(L1, 'Armchair', 37.6, 34, -1); put(L1, 'Coffee table', 33.5, 35.6, 0); put(L1, 'TV unit', 33, 26, 2); put(L1, 'Floor lamp', 38.2, 40.2); put(L1, 'House plant', 26, 40.2);
  put(L2, 'Bed, double', 3.7, 5.2, 1); put(L2, 'Wardrobe', 6.5, 10.9, 0); put(L2, 'Bedside', 1.2, 9, 1); put(L2, 'Bed, single', 3.6, 21.6, 1); put(L2, 'Desk', 8.4, 13.4, 2); put(L2, 'Office chair', 8.4, 15.9, 0); put(L2, 'Bookcase', 12.3, 16.6, -1);
  put(L2, 'Bed, king', 35.9, 7, -1); put(L2, 'Bedside', 38.9, 2.6, -1); put(L2, 'Bedside', 38.9, 11.4, -1); put(L2, 'Wardrobe', 27.6, 13.8, 0); put(L2, 'Chest of drawers', 25.2, 8.6, 1);
  put(L2, 'Bath', 30.5, 19.8, -1); put(L2, 'Toilet', 26.2, 22.4, 0); put(L2, 'Wall basin', 28.4, 23, 0); put(L2, 'Shower', 38, 17.1, -1); put(L2, 'Toilet', 34.3, 22.4, 0); put(L2, 'Basin on', 37.2, 22.8, 0); put(L2, 'House plant', 22.6, 22.4);
  put(L1, 'Tree, round', -17, 15, 0, { off: -0.16 }); put(L1, 'Tree, round', 50, 10, 0.7, { off: -0.16 }); put(L1, 'Tree, conifer', 52, 40, 0, { off: -0.16 }); put(L1, 'Tree, conifer', 46, 50, 0.4, { off: -0.16 }); put(L1, 'Tree, round', -12, -4, 0.3, { off: -0.16 });
  for (const x of [3, 8, 12.4]) put(L1, 'Shrub', x, -3, x, { off: -0.16 });
  put(L1, 'Car', 33.5, -11, 0, { off: -0.12 }); put(L1, 'Person', 21, -5, 0.4, { off: -0.12 }); put(L1, 'Round table', 12, 32, 0.3, { off: -0.04 });

  // ---- Grids, dimensions, sections ----
  const grid = (name, x0, y0, x1, y1) => doc.add({ cat: 'grid', name, a: p(x0, y0), b: p(x1, y1) });
  const gs = [grid('1', 0, -11, 0, 50), grid('2', 13, -11, 13, 50), grid('3', 24, -11, 24, 50), grid('4', 40, -11, 40, 50)], gl = [grid('A', -11, 0, 49, 0), grid('B', -11, 24, 49, 24), grid('C', -11, 42, 49, 42)];
  const plans = doc.of('view').filter(v => v.kind === 'plan');
  for (const v of plans.slice(0, 2)) {
    doc.add({ cat: 'dim', view: v.id, refs: gs.map(el => ({ el, k: 'line' })), at: p(20, -8.2), dir: 0 });
    doc.add({ cat: 'dim', view: v.id, refs: gl.map(el => ({ el, k: 'line' })), at: p(-8.2, 20), dir: Math.PI / 2 });
  }
  const scale = imperial(units) ? 48 : 50;
  doc.add({ cat: 'view', kind: 'section', name: 'Section A', mark: 'A', a: p(19, -3), b: p(19, 46), side: 1, far: 14 * k, scale, detail: 'fine', style: 'shaded' });
  doc.add({ cat: 'view', kind: 'section', name: 'Section B', mark: 'B', a: p(-3, 9.5), b: p(42.4, 9.5), side: 1, far: 16 * k, scale, detail: 'fine', style: 'shaded' });
  doc.set(made.v3, { cam: { t: [5 * k / 0.3, 6.4 * k / 0.3, 2], yaw: -2.28, pitch: 0.33, dist: 24.5 * k / 0.3 } });
  return { ...made, start: plans[0].id };
}
