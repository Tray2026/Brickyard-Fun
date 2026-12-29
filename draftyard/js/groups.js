// Finding the building in a file that holds more than one thing. Projects made
// from an office's template often keep a yard of sample walls, stairs and
// furniture somewhere out of the way, which Revit's own views are cropped to
// leave out. Fitted to all of it, a view would show specks.

const REACH = 5; // metres: gaps up to this never part a group, and gaps of twice it always do
// How much more of each says "this is the building". What stands around a building says nothing.
const TELLS = { roof: 2, room: 2, stair: 1.5, door: 1.5, window: 1.5, planting: 0, entourage: 0, site: 0 };
const NEAR = 0.05; // metres between two things that meet

/** How many of a group's walls meet another: nearly all in a building, hardly any where samples stand in rows. */
function joined(walls) {
  const meet = (a, b) => a !== b && a[0] < b[3] + NEAR && b[0] < a[3] + NEAR && a[1] < b[4] + NEAR && b[1] < a[4] + NEAR && a[2] < b[5] + NEAR && b[2] < a[5] + NEAR;
  return walls.length ? walls.filter(a => walls.some(b => meet(a, b))).length / walls.length : 1;
}

/**
 * The things that stand together, likeliest building first: [{box, items, score, built}],
 * where `built` tells what could be a building from furniture and the like standing about.
 * Each item is {box: [x0, y0, z0, x1, y1, z1], cat}.
 */
export function groupsOf(items) {
  const cells = new Map(), at = v => Math.floor(v / REACH), key = (x, y, z) => x + ',' + y + ',' + z;
  const used = items.map(({ box, cat }) => ({ box, cat, c: box.map(at) })).filter(({ cat, c }) => TELLS[cat] !== 0 && (c[3] - c[0] + 1) * (c[4] - c[1] + 1) * (c[5] - c[2] + 1) < 20000);
  const up = used.map((_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, join = (a, b) => { up[root(a)] = root(b); };
  used.forEach(({ c: [x0, y0, z0, x1, y1, z1] }, i) => {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const k = key(x, y, z), was = cells.get(k); if (was === undefined) cells.set(k, i); else join(i, was); }
  });
  for (const [k, i] of cells) {
    const [x, y, z] = k.split(',').map(Number);
    for (let a = 0; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const j = cells.get(key(x + a, y + b, z + c)); if (j !== undefined) join(i, j); }
  }
  const out = new Map();
  used.forEach(({ box, cat }, i) => {
    const r = root(i), g = out.get(r) || { box: box.slice(), items: 0, n: new Map(), walls: [] };
    out.set(r, g); g.items++; g.n.set(cat, (g.n.get(cat) || 0) + 1); if (cat === 'wall') g.walls.push(box);
    for (let k = 0; k < 3; k++) { g.box[k] = Math.min(g.box[k], box[k]); g.box[k + 3] = Math.max(g.box[k + 3], box[k + 3]); }
  });
  // A few of many kinds says more than hundreds of one: a sample yard is long on walls and short on doors.
  return [...out.values()].map(({ box, items, n, walls }) => ({ box, items, built: n.has('wall') && ['roof', 'floor', 'door', 'room'].some(c => n.has(c)), score: [...n].reduce((s, [cat, k]) => s + (TELLS[cat] ?? 1) * Math.log2(1 + k), 0) * (1 + joined(walls)) / 2 })).sort((a, b) => b.score - a.score || b.items - a.items);
}

const wide = b => Math.max(b[3] - b[0], b[4] - b[1]), ground = b => (b[3] - b[0]) * (b[4] - b[1]);
/** The building, if a view of everything would lose it among other things: {box, items, others, apart}. */
export function mainGroup(items) {
  const [best, ...rest] = groupsOf(items);
  if (!rest.length) return null;
  const over = l => l.reduce((b, { box }) => b.map((v, k) => k < 3 ? Math.min(v, box[k]) : Math.max(v, box[k])), best.box), all = over(rest);
  // Far away, anything else is left out. Nearby, only what is plainly no building, where it would make the building look small.
  const far = wide(all) > 4 * wide(best.box) + 60, box = far ? best.box : over(rest.filter(g => g.built || g.score > best.score / 2));
  return far || (best.built && ground(all) > 1.3 * ground(box)) ? { box, items: best.items, others: rest.length, apart: wide(all) } : null;
}
