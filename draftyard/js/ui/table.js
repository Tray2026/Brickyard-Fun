// Schedules: live tables of what is in the project. Tap a row to select what
// it lists; names, numbers and marks can be changed right in the table.
import { CATEGORIES, categoryOf, typeTitle } from '../catalog.js';
import * as U from '../units.js';
import { button, fill, h, icon, plural } from './dom.js';
import { menu } from './pop.js';

const type = (e, c) => typeTitle(c.doc.typeOf(e)), lvl = (e, c) => c.doc.get(e.level || c.doc.get(e.host)?.level)?.name || '';
const f = k => (e, c) => c.facts(e)[k], sz = k => (e, c) => e[k] || c.doc.typeOf(e)[k];
const COL = {
  number: { name: 'Number', get: e => e.number || '', edit: 'number' }, name: { name: 'Name', get: e => e.name || '', edit: 'name' }, mark: { name: 'Mark', get: e => e.mark || '', edit: 'mark' }, comments: { name: 'Comments', get: e => e.note || '', edit: 'note' },
  type: { name: 'Type', get: type }, level: { name: 'Level', get: lvl, sort: (e, c) => c.doc.z(e.level || c.doc.get(e.host)?.level) }, count: { name: 'Count', get: () => 1, sum: true, num: true, say: v => v.toLocaleString() },
  area: { name: 'Area', get: f('area'), num: true, sum: true, say: U.area }, perimeter: { name: 'Perimeter', get: f('perimeter'), num: true, say: U.length }, volume: { name: 'Volume', get: f('volume'), num: true, sum: true, say: U.volume }, length: { name: 'Length', get: f('length'), num: true, sum: true, say: U.length },
  width: { name: 'Width', get: sz('w'), num: true, say: U.length }, height: { name: 'Height', get: sz('h'), num: true, say: U.length }, depth: { name: 'Depth', get: sz('d'), num: true, say: U.length }, sill: { name: 'Sill', get: e => e.sill || 0, num: true, say: U.length },
  thick: { name: 'Thickness', get: f('width'), num: true, say: U.length }, tall: { name: 'Height', get: (e, c) => c.model.topOf(e) - c.model.z(e), num: true, say: U.length }, ceiling: { name: 'Ceiling', get: (e, c) => { const r = c.model.regions.get(e.id); return r && c.model.roomHeight(e, r); }, num: true, say: U.length },
  from: { name: 'From', get: (e, c) => c.sides(e)[e.flipY ? 1 : 0] }, to: { name: 'To', get: (e, c) => c.sides(e)[e.flipY ? 0 : 1] }, room: { name: 'Room', get: (e, c) => c.room(e) },
  group: { name: 'Category', get: (e, c) => CATEGORIES[categoryOf(e, c.doc)]?.name || '' }, elevation: { name: 'Elevation', get: e => e.z, num: true, say: U.length }, risers: { name: 'Risers', get: f('risers'), num: true }, riser: { name: 'Riser', get: f('riser'), num: true, say: U.length }, going: { name: 'Tread', get: f('going'), num: true, say: U.length },
};
/** What each kind of schedule shows to begin with, then what can be added. */
export const SCHEDULES = {
  room: ['Rooms', ['number', 'name', 'level', 'area', 'perimeter'], ['ceiling', 'volume', 'comments'], 'number'],
  door: ['Doors', ['mark', 'type', 'width', 'height', 'level', 'from', 'to'], ['sill', 'comments', 'count'], 'mark'],
  window: ['Windows', ['mark', 'type', 'width', 'height', 'sill', 'level'], ['comments', 'count'], 'mark'],
  wall: ['Walls', ['type', 'level', 'length', 'area', 'volume'], ['tall', 'thick', 'mark', 'comments', 'count'], 'type'],
  floor: ['Floors', ['type', 'level', 'area', 'volume'], ['thick', 'perimeter', 'comments', 'count'], 'level'], roof: ['Roofs', ['type', 'level', 'area', 'volume'], ['thick', 'comments', 'count'], 'type'], ceiling: ['Ceilings', ['type', 'level', 'area'], ['perimeter', 'comments', 'count'], 'level'],
  component: ['Furniture and fittings', ['group', 'type', 'level', 'room', 'count'], ['mark', 'width', 'depth', 'height', 'comments'], 'group'], column: ['Columns', ['type', 'level', 'tall', 'volume'], ['mark', 'comments', 'count'], 'type'], beam: ['Beams', ['type', 'level', 'length', 'volume'], ['mark', 'comments', 'count'], 'type'],
  stair: ['Stairs', ['type', 'level', 'risers', 'riser', 'going'], ['comments', 'count'], 'type'], railing: ['Railings', ['type', 'level', 'length'], ['comments', 'count'], 'type'], level: ['Levels', ['name', 'elevation'], ['comments'], 'elevation'],
};
const MANY = 1500;

export function tables(app) {
  app.on('table', pane => app.ui && draw(app, pane));
  app.on('sel', () => { for (const p of app.panes) if (p.table) mark(app, p); });
}
const mark = (app, p) => { for (const tr of p.el.querySelectorAll('tbody tr')) tr.classList.toggle('on', tr.ids?.length > 0 && tr.ids.every(id => app.sel.has(id))); };

/** The rows of a schedule: [{ids, cells: [value…]}] and its columns. */
export function rowsOf(app, v) {
  const { doc, model } = app, [, first, , by] = SCHEDULES[v.of] || SCHEDULES.wall, cols = (v.cols || first).filter(k => COL[k]), memo = new Map();
  const c = { doc, model, facts: e => { let x = memo.get(e); if (!x) memo.set(e, x = model.facts(e)); return x; }, sides: e => { const k = 's' + e.id; let x = memo.get(k); if (!x) memo.set(k, x = model.sidesOf(e).map(r => r?.name || 'Outside')); return x; }, room: e => e.at ? model.roomAt(e.at, e.level)?.name || '' : '' };
  const all = doc.of(v.of), sort = v.sort || by, k = v.down ? -1 : 1, S = COL[sort] || COL[cols[0]];
  let rows = all.map(e => ({ ids: [e.id], e, cells: cols.map(k => COL[k].get(e, c)) }));
  if (v.group) {
    // One row for everything that reads the same, with the numbers added up.
    const m = new Map(), fixed = cols.map((k, i) => COL[k].sum ? -1 : i).filter(i => i >= 0);
    for (const r of rows) { const id = fixed.map(i => typeof r.cells[i] === 'number' ? r.cells[i].toFixed(4) : r.cells[i]).join('|'), had = m.get(id); if (!had) m.set(id, r); else { had.ids.push(...r.ids); cols.forEach((k, i) => { if (COL[k].sum) had.cells[i] = (had.cells[i] || 0) + (r.cells[i] || 0); }); } }
    rows = [...m.values()];
  }
  const at = cols.indexOf(sort), key = r => v.group && at >= 0 ? r.cells[at] : (S.sort || S.get)(r.e, c);
  rows.sort((a, b) => { const x = key(a), y = key(b); return k * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })) || a.e.id - b.e.id; });
  return { cols, rows, sort, total: all.length };
}
const say = (k, v, u) => v === undefined || v === null || (typeof v === 'number' && !isFinite(v)) ? '' : COL[k].say ? COL[k].say(v, u) : String(v);

function draw(app, pane) {
  const { el } = pane, v = pane.view, { doc } = app;
  if (!v || v.kind !== 'schedule') return;
  if (el.contains(document.activeElement) && document.activeElement.matches('td input')) { document.activeElement.addEventListener('blur', () => setTimeout(() => app.panes.includes(pane) && draw(app, pane)), { once: true }); return; }
  const { cols, rows, sort } = rowsOf(app, v), set = (label, patch) => app.edit(label, () => doc.set(v.id, patch)), old = el.querySelector('.scroll'), keep = [old?.scrollLeft || 0, old?.scrollTop || 0], [title, first, more] = SCHEDULES[v.of] || SCHEDULES.wall;
  const fields = b => menu(b, ['Columns', ...[...new Set([...first, ...more])].map(k => ({ label: COL[k].name, on: cols.includes(k), run: () => { const next = cols.includes(k) ? cols.filter(c => c !== k) : [...cols, k]; if (next.length) set('Change columns', { cols: next }); } }))]);
  const head = h('tr', cols.map(k => h('th', { class: COL[k].num ? 'num' : '', 'aria-sort': k === sort ? v.down ? 'descending' : 'ascending' : 'none' }, h('button', { type: 'button', title: 'Sort by ' + COL[k].name.toLowerCase(), onclick: () => set('Sort', { sort: k, down: k === sort ? !v.down : undefined }) }, COL[k].name, k === sort && icon(v.down ? 'down' : 'up', 14)))));
  const body = h('tbody', rows.slice(0, pane.all ? Infinity : MANY).map(r => {
    const tr = h('tr', { onclick: ev => { if (ev.target.matches('input')) return; const on = r.ids.every(id => app.sel.has(id)); app.select(r.ids, ev.metaKey || ev.ctrlKey || ev.shiftKey || app.multi ? 'toggle' : on ? 'remove' : 'only'); } }, r.cells.map((c, i) => {
      const k = cols[i], can = COL[k].edit && r.ids.length === 1;
      if (!can) return h('td', { class: COL[k].num ? 'num' : '' }, say(k, c, doc.units));
      const n = h('input', { type: 'text', size: String(Math.max(k === 'name' ? 16 : k === 'comments' ? 20 : 5, String(c).length)), 'aria-label': COL[k].name, autocomplete: 'off', onfocus: () => app.select(r.ids), onkeydown: ev => { ev.stopPropagation(); if (ev.key === 'Enter') n.blur(); if (ev.key === 'Escape') { n.value = c; n.blur(); } }, onchange: () => { const s = n.value.trim(); if (s !== c) app.edit('Change ' + COL[k].name.toLowerCase(), () => doc.set(r.ids[0], { [COL[k].edit]: s || undefined })); } });
      n.value = c;
      return h('td', n);
    }));
    tr.ids = r.ids;
    return tr;
  }));
  const sums = cols.map((k, i) => COL[k].sum && rows.length ? say(k, rows.reduce((s, r) => s + (r.cells[i] || 0), 0), doc.units) : ''), foot = sums.some(Boolean) && h('tfoot', h('tr', sums.map((s, i) => h('td', { class: COL[cols[i]].num ? 'num' : '' }, s || (i === 0 ? 'Total' : '')))));
  fill(el, h('div.sheetbar', h('h2', v.name), button('Columns', e => fields(e.currentTarget), { ico: 'table' }), button('Group alike', () => set('Group alike', { group: v.group ? undefined : true }), { ico: 'layers', on: !!v.group }), button('CSV', () => app.ui.csv(v.id), { ico: 'export', title: 'Save as a spreadsheet file' })),
    rows.length ? h('div.scroll', h('table', h('thead', head), body, foot), rows.length > MANY && !pane.all && h('div.none', button(`Show all ${rows.length.toLocaleString()} rows`, () => { pane.all = true; draw(app, pane); }, { cls: 'go' }))) : h('p.none', `No ${title.toLowerCase()} in this project yet`));
  const sc = el.querySelector('.scroll'); if (sc) { sc.scrollLeft = keep[0]; sc.scrollTop = keep[1]; }
  mark(app, pane);
  pane.count = plural(rows.length, 'row');
}
/** A schedule as text for a spreadsheet. */
export function csvOf(app, id) {
  const v = app.doc.get(id), { cols, rows } = rowsOf(app, v), q = s => /[",\n]/.test(s = String(s)) ? `"${s.replace(/"/g, '""')}"` : /^[=+@-]/.test(s) && isNaN(+s) && !/^-?[\d.,'’"″ /-]+$/.test(s) ? `"'${s}"` : s;
  return '\ufeff' + [cols.map(k => COL[k].name), ...rows.map(r => r.cells.map((c, i) => say(cols[i], c, app.doc.units)))].map(l => l.map(q).join(',')).join('\r\n') + '\r\n';
}
