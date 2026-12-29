// Zips: looking inside one, since Revit files are often sent that way, and
// wrapping one file in another where only common kinds may be saved.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; });
const crc = b => { let c = ~0; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ c >>> 8; return ~c >>> 0; };
const FILE = 0x04034b50, ENTRY = 0x02014b50, END = 0x06054b50;

/** A zip with one file in it. */
export async function zip(name, blob, when = new Date()) {
  const raw = new Uint8Array(await blob.arrayBuffer()), file = new TextEncoder().encode(name), n = file.length;
  let data = raw;
  try { data = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { /* kept as it is */ }
  const time = when.getHours() << 11 | when.getMinutes() << 5 | when.getSeconds() >> 1, date = when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate();
  const head = (v, at) => { [20, 0x800, data === raw ? 0 : 8, time, date].forEach((x, i) => v.setUint16(at + i * 2, x, true)); [crc(raw), data.length, raw.length].forEach((x, i) => v.setUint32(at + 10 + i * 4, x, true)); v.setUint16(at + 22, n, true); };
  const a = new DataView(new ArrayBuffer(30)), b = new DataView(new ArrayBuffer(46)), c = new DataView(new ArrayBuffer(22));
  a.setUint32(0, FILE, true); head(a, 4);
  b.setUint32(0, ENTRY, true); b.setUint16(4, 20, true); head(b, 6);
  c.setUint32(0, END, true); c.setUint16(8, 1, true); c.setUint16(10, 1, true); c.setUint32(12, 46 + n, true); c.setUint32(16, 30 + n + data.length, true);
  return new Blob([a, file, data, b, file, c], { type: 'application/zip' });
}

/** Which files of a zip to offer: its projects, without the backups Revit keeps beside them, or else its templates and families. */
export function worthOpening(files) {
  for (const kind of [/^(?!.*\.\d{4}\.rvt$).*\.(rvt|draftyard)$/i, /\.rvt$/i, /\.rte$/i, /\.(rfa|rft)$/i]) { const l = files.filter(f => kind.test(f.name)); if (l.length) return l; }
  return [];
}

/** What is in a zip: [{name, size, open()}], where open unpacks that one file. */
export async function unzip(file) {
  const broken = () => new Error('This zip is damaged, or not finished downloading.'), from = Math.max(0, file.size - 65557), tail = new DataView(await file.slice(from).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== END) e--;
  if (e < 0) throw broken();
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error('This zip is too big to open here. Unzip it first, then open the file inside.');
  if (at + size > file.size) throw broken();
  const d = new DataView(await file.slice(at, at + size).arrayBuffer()), out = [];
  for (let i = 0, p = 0; i < count && p + 46 <= d.byteLength && d.getUint32(p, true) === ENTRY; i++) {
    const [locked, how, packed, real, nl, xl, cl, start] = [d.getUint16(p + 8, true) & 1, d.getUint16(p + 10, true), d.getUint32(p + 20, true), d.getUint32(p + 24, true), d.getUint16(p + 28, true), d.getUint16(p + 30, true), d.getUint16(p + 32, true), d.getUint32(p + 42, true)];
    const path = new TextDecoder().decode(new Uint8Array(d.buffer, p + 46, Math.min(nl, d.byteLength - p - 46))), name = path.split('/').pop();
    p += 46 + nl + xl + cl;
    if (!name || path.startsWith('__MACOSX/') || name.startsWith('._')) continue; // folders, and what a Mac adds
    out.push({ name, size: real, open: async () => {
      if (locked) throw new Error('This zip has a password. Unzip it first, then open the file inside.');
      const h = new DataView(await file.slice(start, start + 30).arrayBuffer());
      if (h.byteLength < 30 || h.getUint32(0, true) !== FILE) throw broken();
      const s = start + 30 + h.getUint16(26, true) + h.getUint16(28, true), body = file.slice(s, s + packed);
      if (how !== 0 && how !== 8) throw new Error('This zip is packed in a way that can’t be opened here. Unzip it first, then open the file inside.');
      let got;
      try { got = how ? await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : body; } catch { throw broken(); }
      if (got.size !== real) throw broken();
      return new File([got], name);
    } });
  }
  return out;
}
