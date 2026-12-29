// The project browser: every view, and the types you can place.
import { CATEGORIES, typeTitle } from '../catalog.js';
import { ColumnTool, ComponentTool, HostedTool, LineTool, RailingTool, SlabTool, StairTool, WallTool } from '../tools/draw.js';
import { fill, h, icon } from './dom.js';
import { VIEW_ICON, soon } from './frame.js';

const KINDS = [['plan', 'Floor plans'], ['ceiling', 'Ceiling plans'], ['3d', '3D views'], ['elevation', 'Elevations'], ['section', 'Sections'], ['schedule', 'Schedules']];
const OF = [['wall', 'Walls'], ['door', 'Doors'], ['window', 'Windows'], ['floor', 'Floors'], ['roof', 'Roofs'], ['ceiling', 'Ceilings'], ['stair', 'Stairs'], ['railing', 'Railings'], ['column', 'Columns'], ['beam', 'Beams']];
const shut = new Set(OF.map(o => 't:' + o[0]).concat(['t:component']));

export function browserPanel(app) {
  const box = document.getElementById('tree'), body = h('div.body');
  const find = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search views and types' });
  fill(box, h('div.title', h('span', 'Project browser'), h('button.only', { type: 'button', title: 'Close', 'aria-label': 'Close project browser', onclick: () => app.ui.side('tree', false) }, icon('close', 18))), h('div.find', find), body);
  const group = (key, name, n, leaves, q) => {
    if (!leaves.length) return null;
    const g = h('div.group', { class: shut.has(key) && !q ? 'shut' : '' });
    g.append(h('button', { type: 'button', 'aria-expanded': String(!shut.has(key)), onclick: () => { shut.has(key) ? shut.delete(key) : shut.add(key); g.classList.toggle('shut'); } }, h('span', name), h('i', String(n))), h('div.leaves', leaves));
    return g;
  };
  let seen = null;
  const draw = soon(() => {
    if (!app.doc || box.hidden) return;
    const { doc } = app, q = find.value.trim().toLowerCase(), hit = s => !q || s.toLowerCase().includes(q), top = body.scrollTop;
    const views = KINDS.map(([k, name]) => {
      const l = doc.of('view').filter(v => v.kind === k && hit(v.name));
      l.sort(k === 'plan' || k === 'ceiling' ? (a, b) => doc.z(a.level) - doc.z(b.level) || a.id - b.id : k === 'section' || k === 'schedule' ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) : (a, b) => a.id - b.id);
      return group('v:' + k, name, l.length, l.map(v => h('div.leaf', { class: (app.active.viewId === v.id ? 'active' : '') + (app.tabs.includes(v.id) ? ' open' : '') }, h('button', { type: 'button', title: v.name, onclick: () => { app.openView(v.id); app.ui.tuck(); }, oncontextmenu: e => { e.preventDefault(); app.ui.viewMenu(v.id, { x: e.clientX, y: e.clientY }); } }, icon(v.eye ? 'camera' : VIEW_ICON[k], 19), h('span', v.name)), h('button.dots', { type: 'button', 'aria-label': 'More for ' + v.name, onclick: e => app.ui.viewMenu(v.id, e.currentTarget) }, icon('more', 18)))), q);
    });
    const types = [...OF, ['component', 'Components']].map(([of, name]) => {
      const l = doc.types(of).filter(t => hit(t.name) || hit(t.fam || '') || (of === 'component' && hit(CATEGORIES[t.group]?.name || '')));
      return group('t:' + of, name, l.length, l.map(t => h('div.leaf', h('button', { type: 'button', title: 'Place ' + typeTitle(t), onclick: () => { placeType(app, t); app.ui.tuck(); } }, h('span', typeTitle(t))), h('button.dots', { type: 'button', 'aria-label': 'Edit ' + typeTitle(t), onclick: () => app.ui.editType(t.id) }, icon('edit', 17)))), q);
    });
    fill(body, views, types);
    if (!body.childNodes.length) fill(body, h('p.quiet', { style: { padding: '10px 14px' } }, 'Nothing by that name'));
    body.scrollTop = top;
    if (app.active.viewId !== seen) { seen = app.active.viewId; body.querySelector('.leaf.active')?.scrollIntoView({ block: 'nearest' }); }
  });
  find.oninput = draw; find.onkeydown = e => e.stopPropagation();
  for (const n of ['open', 'view', 'doc', 'sides']) app.on(n, draw);
  return draw;
}

/** Start placing things of a type. */
export function placeType(app, t) {
  app.types[t.of] = t.id;
  const make = { wall: () => new WallTool(app, t.kind === 'curtain' ? { name: 'curtain', label: 'Curtain wall', filter: x => x.kind === 'curtain' } : {}), door: () => new HostedTool(app, { name: 'door', label: 'Door' }), window: () => new HostedTool(app, { name: 'window', label: 'Window' }), floor: () => new SlabTool(app, { name: 'floor' }), roof: () => new SlabTool(app, { name: 'roof' }), ceiling: () => new SlabTool(app, { name: 'ceiling' }), stair: () => new StairTool(app), railing: () => new RailingTool(app), column: () => new ColumnTool(app), beam: () => new LineTool(app, { name: 'beam', label: 'Beam', where: ['plan', 'ceiling', '3d'] }), component: () => new ComponentTool(app) }[t.of];
  if (make) app.start(make());
}
