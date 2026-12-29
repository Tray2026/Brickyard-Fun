// Projects kept in this browser. Nothing here goes anywhere else.
const NAME = 'draftyard';
let db = null, broken = null;
const kept = new Map(); // project id → blob keys already written

function openDb() {
  if (db) return db;
  return db = new Promise((ok, no) => {
    let r;
    try { r = indexedDB.open(NAME, 1); } catch (e) { no(e); return; }
    r.onupgradeneeded = () => { for (const s of ['index', 'docs', 'blobs']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); db = null; }; ok(r.result); };
    r.onerror = () => no(r.error); r.onblocked = () => no(new Error('Storage is in use by another tab'));
  }).catch(e => { broken = e; db = null; throw e; });
}
const run = async (stores, mode, f) => {
  const d = await openDb();
  return new Promise((ok, no) => { const t = d.transaction(stores, mode); let out; t.oncomplete = () => ok(out); t.onerror = () => no(t.error); t.onabort = () => no(t.error || new Error('Storage is full')); f(t, v => { out = v; }); });
};
export const storageProblem = () => broken;

/** Every saved project, newest first: {id, name, when, source, thumb, count}. */
export async function list() {
  try { const all = await run(['index'], 'readonly', (t, out) => { const r = t.objectStore('index').getAll(); r.onsuccess = () => out(r.result); }); return all.sort((a, b) => b.when - a.when); } catch { return []; }
}
export async function load(id) {
  const got = await run(['docs', 'blobs', 'index'], 'readonly', (t, out) => {
    const o = { blobs: new Map() }, d = t.objectStore('docs').get(id), x = t.objectStore('index').get(id), range = IDBKeyRange.bound(id + '/', id + '/\uffff'), c = t.objectStore('blobs').openCursor(range);
    d.onsuccess = () => { o.saved = d.result; }; x.onsuccess = () => { o.index = x.result; };
    c.onsuccess = () => { const cur = c.result; if (cur) { o.blobs.set(String(cur.key).slice(id.length + 1), cur.value); cur.continue(); } };
    out(o);
  });
  if (!got.saved) throw new Error('That project is no longer in this browser');
  kept.set(id, new Set(got.blobs.keys()));
  return got;
}
/** Write a project; big imported meshes are only ever written once. */
export async function save(id, { doc, ui, meta, thumb }) {
  const done = kept.get(id) || new Set(), fresh = [...doc.blobs.keys()].filter(k => !done.has(k));
  await run(['docs', 'blobs', 'index'], 'readwrite', t => {
    t.objectStore('docs').put({ doc: doc.toJSON(), ui, meta }, id);
    for (const k of fresh) t.objectStore('blobs').put(doc.blobs.get(k), id + '/' + k);
    const ix = t.objectStore('index'), g = ix.get(id);
    g.onsuccess = () => ix.put({ ...g.result, id, name: doc.project.name || 'Untitled project', when: Date.now(), source: meta?.source || null, ...(thumb ? { thumb } : {}) }, id);
  });
  for (const k of fresh) done.add(k);
  kept.set(id, done);
}
export const remove = id => run(['docs', 'blobs', 'index'], 'readwrite', t => { t.objectStore('docs').delete(id); t.objectStore('index').delete(id); t.objectStore('blobs').delete(IDBKeyRange.bound(id + '/', id + '/\uffff')); kept.delete(id); });
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
/** Ask the browser not to clear this out when space runs low. */
export const keep = () => { try { navigator.storage?.persist?.(); } catch { /* not offered here */ } };
