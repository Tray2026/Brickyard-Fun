// Reading and writing files: Draftyard's own format, and working out what
// somebody has given us to open.
import { Doc } from '../doc.js';

const MAGIC = 'DRAFTYARD1\n', enc = new TextEncoder(), dec = new TextDecoder();
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** A project as one compressed file. */
export async function pack(doc, { ui, meta } = {}) {
  const parts = [], blobs = [];
  for (const [key, b] of doc.blobs) { blobs.push({ key, pos: b.pos.length, idx: b.idx.length, edge: b.edge.length, props: b.props }); parts.push(b.pos, b.idx, b.edge); }
  const json = enc.encode(JSON.stringify({ doc: doc.toJSON(), ui, meta, blobs })), head = new Uint8Array(16), pad = new Uint8Array((4 - json.length % 4) % 4);
  head.set(enc.encode(MAGIC)); new DataView(head.buffer).setUint32(12, json.length, true);
  const blob = new Blob([head, json, pad, ...parts]);
  return typeof CompressionStream === 'function' ? new Blob([await through(blob, new CompressionStream('gzip'))]) : blob;
}
export async function unpack(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) { if (typeof DecompressionStream !== 'function') throw new Error('This browser is too old to open Draftyard files'); bytes = await through(bytes, new DecompressionStream('gzip')); }
  if (dec.decode(bytes.subarray(0, 11)) !== MAGIC) throw new Error('This is not a Draftyard project');
  const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true), j = JSON.parse(dec.decode(bytes.subarray(16, 16 + n))), raw = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), doc = Doc.from(j.doc);
  let at = 16 + n + (4 - n % 4) % 4;
  for (const b of j.blobs || []) { const take = (T, k) => { const a = new T(raw, at, k); at += k * 4; return a; }; doc.blobs.set(b.key, { pos: take(Float32Array, b.pos), idx: take(Uint32Array, b.idx), edge: take(Float32Array, b.edge), props: b.props }); }
  return { doc, ui: j.ui, meta: j.meta || {} };
}

/** What kind of file this is, from what is in it rather than what it is called. */
export function kindOf(bytes, name = '') {
  const s = dec.decode(bytes.subarray(0, 12)), ext = name.toLowerCase().split('.').pop();
  if ([0xd0, 0xcf, 0x11, 0xe0].every((b, i) => bytes[i] === b)) return ['doc', 'xls', 'ppt', 'msi', 'msg'].includes(ext) ? 'other' : 'revit';
  if ((bytes[0] === 0x1f && bytes[1] === 0x8b) || s.startsWith(MAGIC)) return 'draftyard';
  if (s.startsWith('ISO-10303-21')) return 'ifc';
  if (s.startsWith('PK')) return 'zip';
  if (/^AC10\d\d/.test(s)) return 'dwg';
  return 'other';
}
export const WHAT_IT_IS = {
  ifc: 'This is an IFC file. Draftyard can write IFC but can’t open it yet.', zip: 'This is a zip file. Unzip it first, then open the Revit file inside.', dwg: 'This is an AutoCAD drawing. Draftyard opens Revit files (.rvt) and its own projects.',
  other: 'Draftyard can’t open this kind of file. It opens Revit files (.rvt) and its own projects (.draftyard).',
};

/** Hand a file to the person: the share sheet where fingers rule, a download elsewhere. */
export async function give(blob, name) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' }), touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'stopped'; } }
  const a = document.createElement('a'), url = URL.createObjectURL(file);
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'saved';
}
/** Ask for a file. No type filter: iPad greys out .rvt files if there is one. */
export const choose = () => new Promise(done => { const i = document.createElement('input'); i.type = 'file'; i.style.display = 'none'; i.onchange = () => { done(i.files[0] || null); i.remove(); }; i.oncancel = () => { done(null); i.remove(); }; document.body.append(i); i.click(); });
