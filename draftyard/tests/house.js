// The building the import tests start from: the sample house and some structure.
import { Doc } from '../js/doc.js';
import { Model } from '../js/model.js';
import { sampleHouse } from '../js/sample.js';

export function house() {
  const doc = new Doc();
  doc.edit('new', () => {
    sampleHouse(doc, 'mm');
    const [L1, L2] = doc.levels().map(l => l.id), T = (of, n) => doc.types(of).find(t => t.name.startsWith(n)).id;
    doc.add({ cat: 'column', type: T('column', 'Steel'), level: L1, top: L2, at: [15, 10], rot: 0.2 });
    doc.add({ cat: 'column', type: T('column', 'Round'), level: L1, h: 2.4, at: [16, 11], rot: 0 });
    doc.add({ cat: 'column', type: T('column', 'Timber'), level: L1, base: -0.3, h: 2.4, at: [17, 11], rot: 0.5 });
    doc.add({ cat: 'beam', type: T('beam', 'Steel'), level: L2, off: 0, a: [15, 10], b: [15, 16] });
    doc.add({ cat: 'beam', type: T('beam', 'Timber'), level: L2, off: 0, a: [16, 10], b: [20, 13], za: 0, zb: 0.8 });
  });
  return { doc, model: new Model(doc) };
}
