// Reads an OBJ file away from the page, so the page stays alive meanwhile.
import { build, parse } from './obj.js';

onmessage = async ({ data: { file } }) => {
  try {
    const step = k => postMessage({ type: 'step', k }), read = parse(await file.text(), k => step(k * 0.6)), { names, libs, units, bad } = read, made = build(read, k => step(0.6 + k * 0.4));
    if (!made) { postMessage({ type: 'none' }); return; }
    postMessage({ type: 'done', ...made, names, libs, units, bad }, [made.pos.buffer, made.nrm.buffer, made.idx.buffer, made.edge.buffer, made.tops.y.buffer, made.tops.z.buffer]);
  } catch (e) { console.error(e); postMessage({ type: 'failed', message: String(e?.message || e) }); }
};
