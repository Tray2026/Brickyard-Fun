// Puts what was read from an OBJ file into a project, as a component type that
// can be placed again and again. Nothing here touches the page.
import { PLANONLY } from '../mesh.js';
import { placed } from './obj.js';
import { hatchOf } from './rvt-map.js';

const GREY = '#c4c6c8', hex = c => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const WORDS = [['furniture', /chair|stool|table|sofa|couch|bed|desk|bench|shel(f|v)|wardrobe|furnit/i], ['casework', /cabinet|cupboard|kitchen|counter/i], ['plumbing', /sink|toilet|bath|shower|basin|faucet|tap\b/i], ['lighting', /lamp|light|chandelier|lantern/i],
  ['planting', /tree|plant|bush|shrub|flower|grass|palm/i], ['entourage', /\bcar\b|people|person|\bman\b|woman|human|bicycle|vehicle|truck/i], ['equipment', /fridge|oven|washer|machine|boiler|television|\btv\b|computer/i]];

/** What sort of thing it is, going by its name. */
export const groupOf = name => WORDS.find(([, re]) => re.test(name.replace(/[_\-.]+/g, ' ')))?.[0] || 'generic';

/** How each material in the file looks, {name, color, alpha}, given what the .mtl files said. The last is for faces that have none. */
export function looks(names, mtl, name) {
  const one = (n, m) => ({ name: n, color: m ? hex(m.color) : GREY, alpha: m && m.alpha > 0 && m.alpha < 0.99 ? +Math.max(0.1, m.alpha).toFixed(2) : 1 });
  return [...names.map((n, i) => one(n || `${name} ${i + 1}`, mtl.get(n))), one(name, null)];
}

/** {id, again}: the type for the object `read` from a file called `name`. One imported before under that name is changed, unless it is in `skip`. */
export function addObject(doc, { name, key, read, look, k, up, group, skip = [] }) {
  const { pos, nrm, edge, top, size: [w, d, h] } = placed(read, k, up), label = name.replace(/\.[^.]+$/, ''), ids = new Map();
  const material = g => {
    if (!ids.has(g)) {
      const { name: n, color, alpha } = look[g] || look.at(-1);
      ids.set(g, doc.first('material', m => m.name === n && m.color === color && (m.alpha || 1) === alpha)?.id || doc.add({ cat: 'material', name: n, color, hatch: hatchOf(n), ...(alpha < 1 ? { alpha } : {}), file: true }));
    }
    return ids.get(g);
  };
  const lines = new Float32Array(edge.length + top.length); lines.set(edge); lines.set(top, edge.length);
  doc.blobs.set(key, { pos, nrm, idx: read.idx, edge: lines, props: {} });
  const type = {
    name: label, from: label, obj: true, file: true, group, w, d, h,
    proto: { b: key, p: [...read.parts.map(([v0, vn, i0, n, e0, en, g]) => [v0, vn, i0, n, 0, e0, en, material(g), 0]), ...(top.length ? [[0, 0, 0, 0, 0, edge.length / 3, top.length / 3, 0, PLANONLY]] : [])], o: [0, 0, 0, 0, 1, 1], fit: { x: [-w / 2, w / 2], y: [-d / 2, d / 2], z: [0, h], even: true }, ...(read.open ? { open: true } : {}) },
  };
  const was = doc.first('type', t => t.obj && t.from === label && t.name === label && !skip.includes(t.id));
  if (was) { doc.set(was.id, type); return { id: was.id, again: true }; }
  return { id: doc.add({ cat: 'type', of: 'component', ...type }), again: false };
}
