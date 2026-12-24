// What a new project starts with: materials, the types you pick from, levels and views.
import { imperial, length } from './units.js';

/** Every kind of thing a view can show or hide. `w` is its line weight where cut. */
export const CATEGORIES = {
  wall: { name: 'Walls', one: 'Wall', w: 3 }, door: { name: 'Doors', one: 'Door', w: 1.6 }, window: { name: 'Windows', one: 'Window', w: 1.6 },
  opening: { name: 'Openings', one: 'Opening', w: 1.6 },
  floor: { name: 'Floors', one: 'Floor', w: 3 }, ceiling: { name: 'Ceilings', one: 'Ceiling', w: 2 }, roof: { name: 'Roofs', one: 'Roof', w: 3 },
  column: { name: 'Columns', one: 'Column', w: 3 }, beam: { name: 'Beams', one: 'Beam', w: 3 },
  foundation: { name: 'Foundations', one: 'Foundation', w: 3 }, rebar: { name: 'Reinforcement', one: 'Reinforcement', w: 1 },
  stair: { name: 'Stairs', one: 'Stair', w: 2 }, ramp: { name: 'Ramps', one: 'Ramp', w: 2 }, railing: { name: 'Railings', one: 'Railing', w: 1.4 },
  furniture: { name: 'Furniture', one: 'Furniture', w: 1.2 }, casework: { name: 'Casework', one: 'Casework', w: 1.4 },
  plumbing: { name: 'Plumbing fixtures', one: 'Plumbing fixture', w: 1.2 }, lighting: { name: 'Lighting', one: 'Light', w: 1.2 },
  equipment: { name: 'Equipment', one: 'Equipment', w: 1.2 }, mep: { name: 'Pipes and ducts', one: 'Pipe or duct', w: 1.4 },
  planting: { name: 'Planting', one: 'Plant', w: 1 }, entourage: { name: 'People and cars', one: 'Entourage', w: 1 },
  site: { name: 'Site', one: 'Site', w: 2 }, generic: { name: 'Generic models', one: 'Generic model', w: 1.6 },
  room: { name: 'Rooms', one: 'Room', note: true }, separator: { name: 'Room separators', one: 'Room separator', note: true },
  grid: { name: 'Grids', one: 'Grid', note: true }, level: { name: 'Levels', one: 'Level', note: true },
  dim: { name: 'Dimensions', one: 'Dimension', note: true }, text: { name: 'Text', one: 'Text', note: true }, line: { name: 'Lines', one: 'Line', note: true },
  tag: { name: 'Tags', one: 'Tag', note: true }, mark: { name: 'Section and elevation marks', one: 'View mark', note: true },
};

/** How a material is drawn: its hatch where cut and its pattern on faces. */
export const FINISHES = ['Plain', 'Brick', 'Blockwork', 'Insulation', 'Concrete', 'Timber', 'Earth', 'Boards', 'Slates or tiles', 'Floorboards', 'Square tiles', 'Seams', 'Paving'];

/** Things a plan or section draws whole rather than slicing. */
export const UNCUT = new Set(['furniture', 'casework', 'plumbing', 'lighting', 'equipment', 'planting', 'entourage', 'railing']);

/** The family a type from a Revit file belongs to. Walls and slabs all share a few that say nothing. */
export const familyOf = t => (t?.fam && !t.layers && t.kind !== 'curtain' ? t.fam : '');
export const typeTitle = t => (familyOf(t) ? familyOf(t) + ': ' : '') + (t?.name || '');

/** The category an element is filed under. Loose items take their type's. */
export const categoryOf = (e, doc) => e.cat === 'component' ? e.group || doc.get(e.type)?.group || 'generic' : e.cat;

const MATERIALS = [ // name, colour, how it is hatched where cut, opacity
  ['Brick', '#b0705a', 1], ['Concrete block', '#bcbab3', 2], ['Concrete', '#b9b9b4', 4], ['Screed', '#c9c6bd', 4],
  ['Timber framing', '#dcc497', 5], ['Insulation', '#f1dd98', 3], ['Air gap', '#ffffff', 0], ['Sheathing', '#c9a56d', 5],
  ['Plasterboard', '#f3f1ea', 0], ['Render', '#ece6d8', 0], ['Timber cladding', '#b08a63', 7], ['Fibre cement', '#5f6b73', 0], ['Stone', '#b5ab98', 12],
  ['Oak flooring', '#c69b67', 9], ['Carpet', '#b3aea2', 0], ['Floor tile', '#dcd8cf', 10], ['Clay tile', '#8b4d3b', 8], ['Slate', '#59626a', 8],
  ['Standing seam metal', '#6d767d', 11], ['Roof membrane', '#8f9492', 0], ['Glass', '#a9cfdf', 0, 0.32], ['Aluminium, dark', '#3a4046', 0], ['Aluminium', '#a9b0b5', 0],
  ['White paint', '#f6f5f1', 0], ['Oak door', '#b98a57', 5], ['Painted door', '#41586b', 0], ['Steel', '#8b949b', 0], ['Grass', '#a3b886', 6], ['Paving', '#cdc8bc', 12],
  ['Fabric, grey', '#8a939c', 0], ['Fabric, blue', '#6f88a3', 0], ['Linen', '#ece7dc', 0], ['Walnut', '#7c5a40', 5], ['Oak', '#caa06c', 5], ['Ceramic', '#fbfbfa', 0],
  ['Worktop', '#5b5f63', 0], ['Cabinet', '#e9e6de', 0], ['Stainless steel', '#c3c8cb', 0], ['Black glass', '#23272b', 0], ['Foliage', '#6f9558', 0], ['Bark', '#7a6248', 0], ['Car paint', '#8fa3b1', 0], ['Rubber', '#2c2e30', 0], ['Skin', '#c99f84', 0],
];

const mm = v => v / 1000, inch = v => v * 0.0254;

/** Fill an empty document. Levels, views and types come in round sizes for the units. */
export function seed(doc, { units = 'mm', name = 'Untitled project', levels } = {}) {
  const imp = imperial(units), L = imp ? inch : mm, pick = (m, i) => L(imp ? i : m);
  const say = v => length(v, imp ? 'in' : 'mm');
  doc.add({ cat: 'project', name, units: imp ? 'ft' : units, number: '', client: '', address: '', north: 0, lat: imp ? 40.7 : 51.5 });
  const mat = {};
  for (const [n, color, hatch, alpha] of MATERIALS) mat[n] = doc.add({ cat: 'material', name: n, color, hatch, ...(alpha ? { alpha } : {}) });
  const m = n => { if (!mat[n]) throw new Error('No material ' + n); return mat[n]; };
  const layers = list => list.map(([n, a, b, role]) => ({ m: m(n), t: pick(a, b), ...(role ? { role } : {}) }));
  const type = (of, name, rest) => doc.add({ cat: 'type', of, name, ...rest });

  const wall = (name, use, list) => type('wall', name, { kind: 'basic', use, layers: layers(list) });
  const S = 'structure', I = 'insulation', A = 'air';
  wall('Exterior – Brick on block', 'exterior', [['Brick', 102, 3.625], ['Insulation', 100, 4, I], ['Concrete block', 100, 5.625, S], ['Plasterboard', 13, 0.5]]);
  wall('Exterior – Timber cladding on stud', 'exterior', [['Timber cladding', 20, 0.75], ['Air gap', 25, 0.75, A], ['Sheathing', 12, 0.5], ['Insulation', 140, 5.5, S], ['Plasterboard', 13, 0.5]]);
  wall('Exterior – Render on stud', 'exterior', [['Render', 20, 0.75], ['Insulation', 60, 2, I], ['Sheathing', 12, 0.5], ['Timber framing', 140, 5.5, S], ['Plasterboard', 13, 0.5]]);
  wall('Exterior – Stone on block', 'exterior', [['Stone', 150, 6], ['Insulation', 100, 4, I], ['Concrete block', 100, 7.625, S], ['Plasterboard', 13, 0.5]]);
  wall('Interior – Stud partition', 'interior', [['Plasterboard', 12.5, 0.625], ['Timber framing', 75, 3.5, S], ['Plasterboard', 12.5, 0.625]]);
  wall('Interior – Stud partition, wide', 'interior', [['Plasterboard', 12.5, 0.625], ['Timber framing', 125, 5.5, S], ['Plasterboard', 12.5, 0.625]]);
  wall('Interior – Block', 'interior', [['Plasterboard', 13, 0.5], ['Concrete block', 100, 7.625, S], ['Plasterboard', 13, 0.5]]);
  wall('Concrete', 'exterior', [['Concrete', 200, 8, S]]);
  wall('Generic', 'exterior', [['White paint', 200, 8, S]]);
  wall('Foundation', 'exterior', [['Concrete', 400, 16, S]]);
  type('wall', 'Curtain wall', { kind: 'curtain', use: 'exterior', u: pick(1500, 60), v: pick(1500, 60), mull: pick(50, 2.5), deep: pick(150, 5), glass: m('Glass'), frame: m('Aluminium, dark') });

  const slab = (of, name, list, rest) => type(of, name, { layers: layers(list), ...rest });
  slab('floor', 'Timber joist, oak', [['Oak flooring', 20, 0.75], ['Sheathing', 20, 0.75], ['Timber framing', 220, 9.25, S], ['Plasterboard', 13, 0.625]]);
  slab('floor', 'Concrete slab', [['Screed', 50, 2], ['Concrete', 200, 8, S]]);
  slab('floor', 'Ground slab, insulated', [['Oak flooring', 20, 0.75], ['Screed', 65, 2.5], ['Insulation', 100, 4, I], ['Concrete', 150, 6, S]]);
  slab('floor', 'Tiled slab', [['Floor tile', 15, 0.5], ['Screed', 50, 2], ['Concrete', 200, 8, S]]);
  slab('floor', 'Timber deck', [['Timber cladding', 28, 1.25], ['Timber framing', 150, 5.5, S]]);
  slab('floor', 'Site – Grass', [['Grass', 300, 12, S]], { site: true });
  slab('floor', 'Site – Paving', [['Paving', 80, 3], ['Concrete', 150, 6, S]], { site: true });
  slab('ceiling', 'Plasterboard', [['Plasterboard', 13, 0.625]]);
  slab('ceiling', 'Suspended grid', [['White paint', 20, 0.75]], { grid: pick(600, 24) });
  slab('roof', 'Clay tile on rafters', [['Clay tile', 50, 2], ['Insulation', 100, 4, I], ['Timber framing', 150, 7.25, S]]);
  slab('roof', 'Slate on rafters', [['Slate', 40, 1.5], ['Insulation', 100, 4, I], ['Timber framing', 150, 7.25, S]]);
  slab('roof', 'Standing seam metal', [['Standing seam metal', 30, 1], ['Insulation', 150, 6, I], ['Timber framing', 100, 5.5, S]]);
  slab('roof', 'Flat, membrane', [['Roof membrane', 20, 0.5], ['Insulation', 150, 6, I], ['Concrete', 200, 8, S]]);

  const door = (kind, shape, sizes, rest = {}) => {
    for (const [a, b, c, d] of sizes) { const w = pick(a, c), h = pick(b, d); type('door', `${kind} ${say(w)} × ${say(h)}`, { shape, w, h, frame: m('White paint'), panel: m('White paint'), glass: m('Glass'), ...rest }); }
  };
  door('Single', 'single', [[800, 2100, 32, 84], [700, 2100, 28, 80], [900, 2100, 36, 84]]);
  door('Entrance', 'single', [[1000, 2100, 36, 84]], { panel: m('Painted door'), lite: true });
  door('Double', 'double', [[1500, 2100, 60, 84], [1800, 2100, 72, 84]]);
  door('Glazed double', 'double', [[1800, 2100, 72, 84]], { glazed: true, frame: m('Aluminium, dark'), panel: m('Aluminium, dark') });
  door('Sliding glass', 'sliding', [[2400, 2100, 72, 84], [3000, 2100, 96, 84]], { glazed: true, frame: m('Aluminium, dark'), panel: m('Aluminium, dark') });
  door('Pocket', 'pocket', [[800, 2100, 32, 84]]);
  door('Bifold', 'bifold', [[1500, 2100, 60, 80]]);
  door('Garage', 'garage', [[2400, 2100, 96, 84], [4800, 2100, 192, 84]], { panel: m('Cabinet') });
  door('Cased opening', 'cased', [[900, 2100, 36, 84], [1500, 2100, 60, 84]]);

  const win = (kind, shape, sizes, rest = {}) => {
    for (const [a, b, s, c, d, e] of sizes) { const w = pick(a, c), h = pick(b, d); type('window', `${kind} ${say(w)} × ${say(h)}`, { shape, w, h, sill: pick(s, e), frame: m('White paint'), glass: m('Glass'), ...rest }); }
  };
  win('Casement', 'casement', [[1200, 1200, 900, 48, 48, 36], [600, 1200, 900, 24, 48, 36], [1800, 1200, 900, 72, 48, 36]]);
  win('Fixed', 'fixed', [[1200, 1500, 600, 48, 60, 24], [2400, 1500, 600, 96, 60, 24], [600, 600, 1500, 24, 24, 60]]);
  win('Double hung', 'hung', [[900, 1500, 600, 36, 60, 24]]);
  win('Slider', 'slider', [[1800, 1200, 900, 72, 48, 36]]);
  win('Awning', 'awning', [[900, 600, 1500, 36, 24, 60]]);

  type('opening', 'Wall opening', { w: pick(1000, 36), h: pick(2100, 84), sill: 0 });

  for (const [a, b] of [[300, 12], [400, 16]]) type('column', `Concrete ${say(pick(a, b))} square`, { shape: 'rect', w: pick(a, b), d: pick(a, b), m: m('Concrete'), use: 'structural' });
  type('column', `Round concrete ${say(pick(400, 16))}`, { shape: 'round', w: pick(400, 16), d: pick(400, 16), m: m('Concrete'), use: 'structural' });
  type('column', `Steel ${say(pick(200, 8))}`, { shape: 'i', w: pick(200, 8), d: pick(200, 8), web: pick(8, 0.375), flange: pick(12, 0.5), m: m('Steel'), use: 'structural' });
  type('column', `Timber post ${say(pick(150, 5.5))}`, { shape: 'rect', w: pick(150, 5.5), d: pick(150, 5.5), m: m('Oak'), use: 'architectural' });
  type('beam', `Steel ${say(pick(200, 8))} × ${say(pick(400, 16))}`, { shape: 'i', w: pick(200, 8), h: pick(400, 16), web: pick(9, 0.375), flange: pick(15, 0.625), m: m('Steel') });
  type('beam', `Concrete ${say(pick(300, 12))} × ${say(pick(500, 20))}`, { shape: 'rect', w: pick(300, 12), h: pick(500, 20), m: m('Concrete') });
  type('beam', `Timber ${say(pick(100, 3.5))} × ${say(pick(250, 9.25))}`, { shape: 'rect', w: pick(100, 3.5), h: pick(250, 9.25), m: m('Oak') });

  type('stair', 'Timber stair', { rise: pick(190, 7.5), going: pick(260, 10.5), w: pick(1000, 36), m: m('Oak'), side: m('White paint'), open: false });
  type('stair', 'Open tread stair', { rise: pick(180, 7.25), going: pick(280, 11), w: pick(1000, 36), m: m('Oak'), side: m('Aluminium, dark'), open: true });
  type('stair', 'Concrete stair', { rise: pick(175, 7), going: pick(280, 11), w: pick(1200, 44), m: m('Concrete'), side: m('Concrete'), open: false });
  type('railing', 'Balusters', { h: pick(1000, 36), infill: 'balusters', m: m('White paint'), rail: m('Oak') });
  type('railing', 'Glass', { h: pick(1100, 42), infill: 'glass', m: m('Aluminium'), rail: m('Stainless steel'), glass: m('Glass') });
  type('railing', 'Cable', { h: pick(1000, 36), infill: 'cable', m: m('Aluminium, dark'), rail: m('Oak') });

  const item = (group, name, shape, [w, d, h], [iw, id, ih], a, b, rest) => type('component', name, { group, shape, w: pick(w, iw), d: pick(d, id), h: pick(h, ih), m: m(a), m2: m(b || a), ...rest });
  item('furniture', 'Sofa, three seat', 'sofa', [2200, 950, 800], [86, 37, 31], 'Fabric, grey', 'Walnut');
  item('furniture', 'Sofa, two seat', 'sofa', [1600, 950, 800], [63, 37, 31], 'Fabric, blue', 'Walnut');
  item('furniture', 'Armchair', 'sofa', [900, 900, 800], [35, 35, 31], 'Fabric, blue', 'Walnut');
  item('furniture', 'Coffee table', 'table', [1100, 600, 400], [44, 24, 16], 'Walnut', 'Aluminium, dark');
  item('furniture', 'TV unit', 'tv', [1800, 420, 1300], [72, 17, 52], 'Walnut', 'Black glass');
  item('furniture', 'Dining table, six chairs', 'dining', [1800, 900, 740], [72, 36, 29], 'Oak', 'Fabric, grey', { chairs: 6 });
  item('furniture', 'Dining table, four chairs', 'dining', [1200, 800, 740], [48, 32, 29], 'Oak', 'Fabric, grey', { chairs: 4 });
  item('furniture', 'Round table, four chairs', 'roundtable', [1100, 1100, 740], [44, 44, 29], 'Oak', 'Fabric, grey', { chairs: 4 });
  item('furniture', 'Chair', 'chair', [450, 500, 820], [18, 20, 32], 'Fabric, grey', 'Oak');
  item('furniture', 'Desk', 'desk', [1400, 700, 740], [60, 30, 29], 'Oak', 'Aluminium, dark');
  item('furniture', 'Office chair', 'office', [600, 600, 950], [24, 24, 38], 'Fabric, grey', 'Rubber');
  item('furniture', 'Bed, king', 'bed', [1800, 2100, 1000], [76, 84, 40], 'Oak', 'Linen', { pillows: 2 });
  item('furniture', 'Bed, double', 'bed', [1500, 2050, 1000], [60, 84, 40], 'Oak', 'Linen', { pillows: 2 });
  item('furniture', 'Bed, single', 'bed', [950, 2000, 900], [39, 78, 36], 'Oak', 'Linen', { pillows: 1 });
  item('furniture', 'Bedside table', 'drawers', [450, 400, 500], [18, 16, 20], 'Oak', 'Aluminium, dark', { rows: 2, cols: 1 });
  item('furniture', 'Chest of drawers', 'drawers', [1000, 450, 850], [40, 18, 34], 'Oak', 'Aluminium, dark', { rows: 4, cols: 1 });
  item('furniture', 'Wardrobe', 'cupboard', [1500, 600, 2200], [60, 24, 84], 'White paint', 'Aluminium', { doors: 3 });
  item('furniture', 'Bookcase', 'shelves', [900, 320, 2000], [36, 12, 78], 'Oak', 'Oak', { rows: 5 });
  item('casework', 'Base cabinet', 'base', [600, 600, 900], [24, 24, 36], 'Cabinet', 'Worktop', { doors: 1 });
  item('casework', 'Base cabinet, wide', 'base', [1200, 600, 900], [48, 24, 36], 'Cabinet', 'Worktop', { doors: 2 });
  item('casework', 'Sink cabinet', 'base', [900, 600, 900], [36, 24, 36], 'Cabinet', 'Worktop', { doors: 2, sink: true });
  item('casework', 'Corner cabinet', 'corner', [900, 900, 900], [36, 36, 36], 'Cabinet', 'Worktop');
  item('casework', 'Kitchen island', 'island', [2000, 1000, 900], [84, 42, 36], 'Cabinet', 'Worktop');
  item('casework', 'Wall cabinet', 'upper', [600, 350, 720], [24, 13, 30], 'Cabinet', 'Aluminium', { doors: 1, off: pick(1450, 54) });
  item('casework', 'Tall unit', 'cupboard', [600, 600, 2200], [24, 24, 84], 'Cabinet', 'Aluminium', { doors: 1 });
  item('equipment', 'Cooker', 'cooker', [600, 600, 900], [30, 26, 36], 'Stainless steel', 'Black glass');
  item('equipment', 'Fridge freezer', 'fridge', [700, 700, 1850], [36, 30, 70], 'Stainless steel', 'Aluminium, dark');
  item('equipment', 'Washing machine', 'washer', [600, 600, 850], [27, 30, 38], 'White paint', 'Black glass');
  item('plumbing', 'Toilet', 'toilet', [380, 680, 800], [18, 28, 30], 'Ceramic', 'Ceramic');
  item('plumbing', 'Basin on cabinet', 'vanity', [800, 480, 860], [36, 21, 34], 'Cabinet', 'Ceramic');
  item('plumbing', 'Wall basin', 'basin', [550, 440, 850], [22, 18, 34], 'Ceramic', 'Ceramic');
  item('plumbing', 'Bath', 'bath', [1700, 750, 560], [60, 32, 22], 'Ceramic', 'Stainless steel');
  item('plumbing', 'Shower', 'shower', [900, 900, 2000], [36, 36, 78], 'Ceramic', 'Glass');
  item('lighting', 'Pendant light', 'pendant', [400, 400, 900], [16, 16, 36], 'White paint', 'Aluminium, dark', { hang: true });
  item('lighting', 'Floor lamp', 'lamp', [400, 400, 1600], [16, 16, 63], 'Linen', 'Aluminium, dark');
  item('planting', 'Tree, round', 'tree', [4500, 4500, 6500], [180, 180, 260], 'Foliage', 'Bark');
  item('planting', 'Tree, conifer', 'conifer', [3000, 3000, 8000], [120, 120, 320], 'Foliage', 'Bark');
  item('planting', 'Shrub', 'shrub', [1200, 1200, 1000], [48, 48, 40], 'Foliage', 'Bark');
  item('planting', 'House plant', 'plant', [600, 600, 1300], [24, 24, 52], 'Foliage', 'Ceramic');
  item('entourage', 'Car', 'car', [1850, 4500, 1450], [73, 178, 57], 'Car paint', 'Black glass');
  item('entourage', 'Person', 'person', [500, 300, 1750], [20, 12, 69], 'Fabric, blue', 'Skin');

  // Levels and views.
  const step = imp ? 10 * 0.3048 : 3;
  const list = levels || [['Level 1', 0], ['Level 2', step], ['Roof', step * 2]];
  const scale = imp ? 96 : 100;
  let start = null;
  for (const [n, z] of list) { const level = doc.add({ cat: 'level', name: n, z }); const v = doc.add(planView(level, n, scale)); start = start || v; }
  for (const [n, dir] of [['North', 'n'], ['East', 'e'], ['South', 's'], ['West', 'w']]) doc.add({ cat: 'view', kind: 'elevation', name: n, dir, scale, detail: 'medium', style: 'shaded' });
  const v3 = doc.add({ cat: 'view', kind: '3d', name: '3D view', scale, detail: 'medium', style: 'shaded', shadows: true });
  for (const [n, of] of [['Rooms', 'room'], ['Doors', 'door'], ['Windows', 'window'], ['Walls', 'wall'], ['Floors', 'floor']]) doc.add({ cat: 'view', kind: 'schedule', name: n + ' schedule', of });
  return { start, v3, mat };
}

export const planView = (level, name, scale) => ({ cat: 'view', kind: 'plan', name, level, scale, detail: 'medium', style: 'lines' });

export const typeNamed = (doc, of, name) => doc.types(of).find(t => t.name === name) || doc.types(of).find(t => t.name.startsWith(name));
