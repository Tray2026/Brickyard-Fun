// After any edit the model redoes only what the edit touches. These tests make a run of
// random edits and compare the result with a model worked out afresh.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../js/doc.js';
import * as E from '../js/edit.js';
import { Model } from '../js/model.js';
import { house } from './house.js';

/** Everything the model works out: for each thing, what it is and its numbers. */
function look(m, doc) {
  const out = new Map(), put = (k, says, nums = []) => out.set(k, [String(says), nums]);
  for (const w of doc.of('wall')) { const f = m.feet.get(w.id); if (f) put('foot ' + w.id, [f.a, f.b, f.onA, f.onB, !!f.flushA, !!f.flushB, !!f.straightA, !!f.straightB], f.ring.flat()); put('near ' + w.id, (m.near.get(w.id) || []).map(f => f.id).sort((a, b) => a - b)); }
  for (const [id, g] of m.geo) put('shape ' + id, doc.get(id).cat, [...g.box, m.volume(id)]);
  for (const r of doc.of('room')) { const g = m.regions.get(r.id); put('room ' + r.id, g ? 'closed' : 'open', g ? [g.area, g.perimeter, g.holes.length] : []); }
  return out;
}
function same(a, b, say) {
  assert.deepEqual([...a.keys()].sort(), [...b.keys()].sort(), say);
  for (const [k, [says, nums]] of a) { const [s, n] = b.get(k); assert.equal(says, s, `${say}: ${k}`); assert.equal(nums.length, n.length, `${say}: ${k}`); nums.forEach((v, i) => assert.ok(Math.abs(v - n[i]) < 1e-6, `${say}: ${k}, ${v} should be ${n[i]}`)); }
}
function random(seed) { let s = seed; return () => ((s = Math.imul(s ^ s >>> 15, 2246822519) + 0x9e3779b9 | 0) >>> 0) / 4294967296; }

for (const seed of [1, 2, 3, 4]) test(`random edits, run ${seed}`, () => {
  const { doc, model } = house(), start = doc.past.length, app = { doc, model, edit: (l, f) => doc.edit(l, f) }, R = random(seed * 7919), pick = l => l[Math.floor(R() * l.length)], some = () => (R() - 0.5) * 2;
  const acts = {
    'move a wall': () => E.move(app, [pick(doc.of('wall')).id], [some(), some()], { join: R() < 0.5 }),
    'drag an end': () => { const w = pick(doc.of('wall')); if (w.a) doc.set(w.id, { a: [w.a[0] + some(), w.a[1] + some()] }); },
    'raise a wall': () => { const w = pick(doc.of('wall')); doc.set(w.id, { topOff: some() * 0.5, base: some() * 0.2 }); },
    'change its type': () => { const w = pick(doc.of('wall')); doc.set(w.id, { type: pick(doc.types('wall')).id }); },
    'remove a wall': () => { const w = pick(doc.of('wall')); E.erase(app, [w.id]); },
    'draw a wall': () => { const w = pick(doc.of('wall')); doc.add({ cat: 'wall', type: w.type, level: w.level, base: 0, h: 3, a: [R() * 12, R() * 7], b: [R() * 12, R() * 7], loc: 'center' }); },
    'move a door': () => { const d = pick(doc.of('door')); if (d) doc.set(d.id, { d: d.d + some() * 0.3 }); },
    'lift the roof': () => { const r = pick(doc.of('roof')); if (r) doc.set(r.id, { off: some() * 0.4 }); },
    'turn some of it': () => E.rotate(app, [pick(doc.of('wall')).id, pick(doc.of('wall')).id], [6, 3], R()),
    'a room divider': () => doc.add({ cat: 'separator', level: pick(doc.of('wall')).level, a: [R() * 12, R() * 7], b: [R() * 12, R() * 7] }),
    'undo': null, 'redo': null,
  };
  for (let i = 0; i < 45; i++) {
    const name = pick(Object.keys(acts));
    if (name === 'undo') { if (doc.past.length > start) doc.undo(); } else if (name === 'redo') doc.redo(); else { doc.begin(name); acts[name](); doc.flush(); doc.commit(); }
    const fresh = new Model(Doc.from(JSON.parse(JSON.stringify(doc.toJSON()))));
    same(look(model, doc), look(fresh, doc), `step ${i}: ${name}`);
    fresh.close?.();
  }
});
