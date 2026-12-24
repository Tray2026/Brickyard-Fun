// The building as data: a map of plain, never-mutated objects, one per element.
// Types, materials and views are elements too. Every change goes through put(),
// so undo, live previews and "what changed" all fall out of one place.

export class Doc {
  constructor() {
    this.els = new Map();
    this.cats = new Map();
    this.blobs = new Map(); // imported meshes, by key; never edited
    this.next = 1;
    this.past = []; this.future = [];
    this.tx = null;
    this.seen = new Map(); // each touched element as listeners last saw it
    this.subs = [];
    this.rev = 0;
  }

  get(id) { return this.els.get(id); }
  has(id) { return this.els.has(id); }
  of(cat) { const s = this.cats.get(cat), out = []; if (s) for (const i of s) out.push(this.els.get(i)); return out; }
  first(cat, f = () => true) { const s = this.cats.get(cat); if (s) for (const i of s) { const e = this.els.get(i); if (f(e)) return e; } }
  count(cat) { return this.cats.get(cat)?.size || 0; }
  get project() { return this.first('project') || {}; }
  get units() { return this.project.units || 'mm'; }
  z(level) { return this.els.get(level)?.z || 0; }
  levels() { return this.of('level').sort((a, b) => a.z - b.z || a.id - b.id); }
  /** The types to choose from. Those marked fixed only name shapes from a file: nothing can be drawn with one. */
  types(of) { return this.of('type').filter(t => t.of === of && !t.fixed); }
  typeOf(e) { return this.els.get(e.type) || {}; }

  put(id, el) {
    const old = this.els.get(id);
    if (old === el) return;
    if (this.tx && !this.tx.before.has(id)) this.tx.before.set(id, old);
    if (!this.seen.has(id)) this.seen.set(id, old);
    if (old && (!el || el.cat !== old.cat)) this.cats.get(old.cat).delete(id);
    if (!el) { this.els.delete(id); return; }
    this.els.set(id, el);
    if (!old || old.cat !== el.cat) {
      let s = this.cats.get(el.cat);
      if (!s) this.cats.set(el.cat, s = new Set());
      s.add(id);
    }
  }
  add(el) { const id = this.next++; this.put(id, { id, ...el }); return id; }
  set(id, patch) {
    const old = this.els.get(id);
    if (!old) return;
    const el = { ...old, ...patch };
    for (const k in patch) if (patch[k] === undefined) delete el[k];
    this.put(id, el);
  }
  remove(id) { this.put(id, undefined); }

  begin(label = 'Edit') { if (this.tx) this.commit(); this.tx = { label, before: new Map(), next: this.next }; }
  /** Back to how things were at begin(), still inside the transaction. */
  rollback() {
    for (const [id, el] of this.tx.before) this.put(id, el);
    this.tx.before.clear();
    this.next = this.tx.next; // previews keep the same ids from frame to frame
  }
  cancel() { if (!this.tx) return; this.rollback(); this.tx = null; this.flush(); }
  commit(label) {
    const tx = this.tx;
    this.tx = null;
    if (tx) {
      const map = new Map();
      for (const [id, was] of tx.before) { const now = this.els.get(id); if (now !== was) map.set(id, [was, now]); }
      if (map.size) {
        this.past.push({ label: label || tx.label, map });
        if (this.past.length > 200) this.past.shift();
        this.future = [];
        this.rev++;
      }
    }
    this.flush();
  }
  /** Run one undoable change. */
  edit(label, f) {
    if (this.tx) return f();
    this.begin(label);
    let r;
    try { r = f(); } catch (e) { this.cancel(); throw e; }
    this.commit();
    return r;
  }
  step(from, to, k) {
    if (this.tx) this.cancel();
    const h = from.pop();
    if (!h) return null;
    for (const [id, pair] of h.map) this.put(id, pair[k]);
    to.push(h);
    this.rev++;
    this.flush();
    return h.label;
  }
  undo() { return this.step(this.past, this.future, 0); }
  redo() { return this.step(this.future, this.past, 1); }

  on(f) { this.subs.push(f); return () => { this.subs = this.subs.filter(g => g !== f); }; }
  /** Tell listeners what is different since the last flush: Map id -> [was, now]. */
  flush() {
    if (!this.seen.size) return;
    const diff = new Map();
    for (const [id, was] of this.seen) { const now = this.els.get(id); if (now !== was) diff.set(id, [was, now]); }
    this.seen.clear();
    if (diff.size) for (const f of this.subs) f(diff);
  }

  toJSON() { return { format: 'draftyard', version: 1, next: this.next, els: [...this.els.values()] }; }
  static from(data) {
    const d = new Doc();
    for (const e of data.els) d.put(e.id, e);
    d.next = Math.max(data.next || 1, ...data.els.map(e => e.id + 1), 1);
    d.seen.clear();
    return d;
  }
}
