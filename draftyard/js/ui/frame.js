// The fixed parts of the screen: top bar and ribbon, view tabs, the bar along
// the foot, the options that float over the drawing, and the cube in 3D views.
import { COMMANDS, RIBBON, escape, usable } from '../commands.js';
import { DETAILS, STYLES } from '../pane.js';
import * as U from '../units.js';
import { button, control, fill, h, icon } from './dom.js';
import { menu, popover } from './pop.js';

export const VIEW_ICON = { plan: 'plan', ceiling: 'ceilingplan', '3d': 'view3d', elevation: 'elevation', section: 'section', schedule: 'schedule' };
const el = id => document.getElementById(id);
const mac = /Mac|iP(ad|hone|od)/.test(navigator.platform || navigator.userAgent);
export const keyName = k => k && !mac ? k.replace('⇧⌘', 'Ctrl+Shift+').replace('⌘', 'Ctrl+') : k;
/** Run f at most once per frame. */
export function soon(f) { let on = false; return () => { if (!on) { on = true; requestAnimationFrame(() => { on = false; f(); }); } }; }

export function topBar(app) {
  const top = el('top'), body = el('ribbon');
  let tab = 'Architecture', back = null;
  const only = (n, more) => button(COMMANDS[n].label, e => app.run(n, e.currentTarget), { ico: COMMANDS[n].icon, cls: 'only ' + (more || ''), key: keyName(COMMANDS[n].key) });
  const mark = h('button.mark', { type: 'button', 'aria-label': 'File menu', onclick: () => fileMenu(app, mark) }, logo(26), h('span', 'File'));
  const undo = only('undo'), redo = only('redo'), tabs = h('nav', { id: 'tabs', role: 'tablist', 'aria-label': 'Ribbon' }), name = h('button', { id: 'name', type: 'button', title: 'Project info', onclick: () => app.run('project') }, h('b'), h('i'));
  fill(top, mark, undo, redo, tabs, h('span.grow'), name, only('help', 'help'));
  const cells = new Map();
  const show = t => {
    tab = t; cells.clear();
    fill(tabs, RIBBON.map(([n]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(n === tab), class: n === 'Modify' && app.sel.size ? 'live' : '', onclick: () => { back = null; show(n); } }, n)));
    fill(body, RIBBON.find(r => r[0] === t)[1].map(g => h('div.group', { role: 'group' }, g.map(n => { const c = COMMANDS[n], b = button(c.label, e => app.run(n, e.currentTarget), { ico: c.icon, cls: n === 'delete' ? 'danger' : '', title: `${c.label}${c.key ? ` (${keyName(c.key)})` : ''}${c.tip ? '. ' + c.tip : ''}` }); cells.set(n, b); return b; }))));
    body.scrollLeft = 0; mend();
    tabs.querySelector('[aria-selected=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const mend = () => {
    if (!app.doc) return;
    for (const [n, b] of cells) {
      const c = COMMANDS[n], on = c.tool ? app.tool?.name === n || (n === 'section' && app.tool?.name === 'section') : n === 'select' ? !!app.tool?.select : c.on?.(app);
      b.disabled = !usable(app, n);
      if (on !== undefined) b.setAttribute('aria-pressed', String(!!on)); else b.removeAttribute('aria-pressed');
    }
    undo.disabled = !usable(app, 'undo'); redo.disabled = !usable(app, 'redo');
    const m = tabs.lastElementChild; if (m) m.classList.toggle('live', app.sel.size > 0);
    name.firstChild.textContent = app.doc.project.name || 'Untitled project';
  };
  const later = soon(mend);
  app.on('open', () => { back = null; show('Architecture'); });
  // Picking something up brings its tools to the front, and putting it down puts them away.
  app.on('sel', () => {
    if (app.sel.size && tab !== 'Modify' && app.tool?.select) { back = tab; show('Modify'); } else if (!app.sel.size && back && tab === 'Modify' && app.tool?.select) { show(back); back = null; } else later();
  });
  app.on('tool', () => { if (!app.sel.size && back && tab === 'Modify' && app.tool?.select) { show(back); back = null; } later(); });
  for (const n of ['doc', 'view', 'temp', 'prefs']) app.on(n, later);
  app.on('saved', s => { name.lastChild.textContent = s; });
  return { show, get tab() { return tab; } };
}
export function logo(size) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="7" fill="var(--accent)"/><path d="M7 24V8h9.5a8 8 0 0 1 0 16H12v-5h4.5a3 3 0 0 0 0-6H12v11z" fill="var(--accent-ink)"/></svg>`;
  return t.content.firstChild;
}
export function fileMenu(app, at) {
  const i = (n, more) => ({ label: COMMANDS[n].label, icon: COMMANDS[n].icon, key: keyName(COMMANDS[n].key), run: () => app.run(n), disabled: !usable(app, n), ...more });
  menu(at, [i('home', { label: 'All projects' }), { label: 'New project', icon: 'new', run: () => app.ui.newProject() }, i('open', { label: 'Open…' }), i('family', { label: 'Load Revit families…' }), i('obj', { label: 'Import OBJ…' }), '-', i('save', { label: 'Save a copy' }), i('ifc', { label: 'Export IFC for Revit' }), i('picture', { label: 'Save a picture' }), app.active?.table && { label: 'Export table as CSV', icon: 'table', run: () => app.ui.csv() }, '-', i('project'), app.meta?.report && i('report'), i('settings'), i('help')]);
}

// ---- View tabs ----

export function viewTabs(app) {
  const bar = el('views'), list = h('div.list', { role: 'tablist', 'aria-label': 'Open views' });
  const side = (n, ico, label) => h('button.only', { type: 'button', title: label, 'aria-label': label, onclick: () => app.ui.side(n) }, icon(ico, 20));
  const left = side('props', 'props', 'Properties'), right = side('tree', 'tree', 'Project browser'), tile = h('button.only', { type: 'button', title: 'Two views at once (WT)', 'aria-label': 'Two views at once', onclick: () => app.run('tile') }, icon('tile', 20));
  fill(bar, left, list, tile, right);
  const draw = soon(() => {
    if (!app.doc) return;
    fill(list, app.tabs.map(id => {
      const v = app.doc.get(id), on = app.active.viewId === id, shown = app.panes.some(p => p.viewId === id);
      if (!v) return null;
      return h('div.tab', { class: on ? 'active' : shown ? 'shown' : '' }, h('button', { type: 'button', role: 'tab', 'aria-selected': String(on), title: v.name, onclick: () => app.openView(id), oncontextmenu: e => { e.preventDefault(); app.ui.viewMenu(id, { x: e.clientX, y: e.clientY }); } }, icon(v.eye ? 'camera' : VIEW_ICON[v.kind], 18), h('span', v.name)), app.tabs.length > 1 && h('button', { type: 'button', 'aria-label': 'Close ' + v.name, onclick: () => app.closeTab(id) }, icon('close', 15)));
    }));
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    left.setAttribute('aria-pressed', String(!el('props').hidden)); right.setAttribute('aria-pressed', String(!el('tree').hidden)); tile.setAttribute('aria-pressed', String(app.panes.length > 1));
  });
  for (const n of ['open', 'view', 'sides', 'doc']) app.on(n, draw);
}

// ---- The bar along the foot ----

export function footBar(app) {
  const bar = el('bar'), prompt = h('div', { id: 'prompt', role: 'status' }), rest = h('div', { style: { display: 'contents' } });
  let tip = '';
  fill(bar, prompt, rest);
  const say = () => { prompt.textContent = tip || app.tool?.prompt() || ''; };
  const small = (label, ico, run, on, more) => button(label, run, { ico, cls: 'only', on, ...more });
  const set = (label, patch) => app.edit(label, () => app.doc.set(app.active.viewId, patch));
  const draw = soon(() => {
    if (!app.doc) return;
    const p = app.active, v = p.view, items = [];
    if (!p.table) {
      if (p.flat) items.push(h('button', { type: 'button', title: 'Drawing scale. Sets how heavy lines are and how big the notes', 'aria-label': 'Scale ' + U.scaleName(v.scale), onclick: e => menu(e.currentTarget, ['Scale', ...U.SCALES[U.imperial(app.doc.units) ? 'imperial' : 'metric'].map(([s, n]) => ({ label: n, on: s === v.scale, run: () => set('Change scale', { scale: s }) }))]) }, U.scaleName(v.scale)));
      items.push(small('Detail: ' + DETAILS[v.detail || 'medium'], 'detail', e => menu(e.currentTarget, ['Detail', ...Object.entries(DETAILS).map(([k, n]) => ({ label: n, on: k === (v.detail || 'medium'), run: () => set('Change detail', { detail: k }) }))])));
      items.push(small('Style: ' + STYLES[v.style || 'shaded'], 'style', e => menu(e.currentTarget, ['Style', ...Object.entries(STYLES).map(([k, n]) => ({ label: n, on: k === (v.style || 'shaded'), run: () => set('Change style', { style: k }) }))])));
      if (!p.flat) items.push(small('Shadows', 'shadow', () => set('Shadows', { shadows: v.shadows === false }), v.shadows !== false), small('Sun', 'sun', e => app.ui.sun(e.currentTarget), !!v.sun));
      items.push(small('Hide or isolate for now', 'isolate', e => menu(e.currentTarget, [cmd(app, 'isolate'), cmd(app, 'tempHide'), '-', cmd(app, 'tempReset')]), !!app.temp && !app.temp.quiet), small('Show hidden things', 'reveal', () => app.run('reveal'), app.reveal === p, { key: 'RH' }));
      items.push(h('span.rule'));
    }
    if (!p.table) items.push(small('Snap to points', 'snap', () => { app.setPref('snap', !app.prefs.snap); app.emit('note', app.prefs.snap ? 'Snapping on' : 'Snapping off'); }, app.prefs.snap));
    items.push(small('Add to the selection with each tap', 'multi', () => { app.multi = !app.multi; draw(); app.emit('note', app.multi ? 'Each tap adds to the selection' : 'Each tap selects one thing'); }, !!app.multi));
    if (!p.table) items.push(small('Fit to view', 'fit', () => p.fit(null, true), undefined, { key: 'ZF' }));
    fill(rest, items); say();
  });
  for (const n of ['open', 'view', 'temp', 'prefs', 'doc']) app.on(n, draw);
  for (const n of ['tool', 'sel']) app.on(n, () => { tip = ''; say(); });
  app.on('tip', t => { if (t !== tip) { tip = t; say(); } });
  app.on('keys', k => { tip = k ? `${k}…  type the second letter of a shortcut` : ''; say(); });
}
export const cmd = (app, n, more) => ({ label: COMMANDS[n].label, icon: COMMANDS[n].icon, key: keyName(COMMANDS[n].key), disabled: !usable(app, n), run: () => app.run(n), ...more });

// ---- Tool options ----

export function toolOptions(app) {
  const box = el('options');
  let sig = '';
  const busy = () => box.contains(document.activeElement) && document.activeElement.matches('input[type=text], select');
  const draw = soon(() => {
    const t = app.tool;
    if (!app.doc || !t || t.select) { box.hidden = true; sig = ''; return; }
    if (busy()) { document.activeElement.addEventListener('blur', () => setTimeout(draw), { once: true }); return; }
    const list = t.options(), now = t.name + JSON.stringify(list.map(o => [o.kind, o.label, o.value, o.on, o.options?.length]));
    box.hidden = false;
    if (now === sig) return;
    sig = now;
    fill(box, h('div.tool', icon(COMMANDS[t.name]?.icon || 'edit', 22), h('span', t.label)), list.map(o => o.kind === 'check' || o.kind === 'button' || o.kind === 'type' ? h('div.opt', control(app, o)) : h('div.opt', o.kind === 'seg' && !o.show ? null : h('span.name', o.label), control(app, o))), h('button.shut.only', { type: 'button', title: 'Finish (Esc)', 'aria-label': 'Finish ' + t.label, onclick: () => app.setTool(null) }, icon('close', 20)));
  });
  for (const n of ['tool', 'open', 'doc', 'view']) app.on(n, draw);
}

// ---- The cube ----

const FACES = [['Top', 'rotateX(90deg)', 0, Math.PI / 2], ['Front', '', 0, 0], ['Right', 'rotateY(90deg)', Math.PI / 2, 0], ['Back', 'rotateY(180deg)', Math.PI, 0], ['Left', 'rotateY(-90deg)', -Math.PI / 2, 0]];
export function cubes(app) {
  const box = el('cubes'), made = new Map();
  const turn = (pane, yaw, pitch) => {
    const { cam } = pane, b = app.main, to = { yaw: near(yaw, cam.yaw), pitch }, from = { yaw: cam.yaw, pitch: cam.pitch }, t0 = performance.now();
    const about = b ? [0, 1, 2].map(i => (b[i] + b[i + 3]) / 2) : cam.t.slice(), quick = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = () => { const k = quick ? 1 : Math.min(1, (performance.now() - t0) / 260), s = k * k * (3 - 2 * k); cam.yaw = from.yaw + (to.yaw - from.yaw) * s; cam.pitch = from.pitch + (to.pitch - from.pitch) * s; cam.t = about.slice(); cam.aim(); app.invalidate(); if (k < 1 && app.panes.includes(pane)) requestAnimationFrame(step); else { pane.fit(); } };
    step();
  };
  const place = () => {
    for (const [p, c] of made) if (!app.panes.includes(p) || p.flat || p.table) { c.remove(); made.delete(p); }
    for (const p of app.panes) {
      if (p.table || p.flat || p.rect.w < 220) continue;
      let c = made.get(p);
      if (c && c.camera !== !!p.view.eye) { c.remove(); made.delete(p); c = null; }
      if (!c && p.view.eye) { c = h('div.stand', { hidden: true }, button('Back', () => p.fit(), { ico: 'camera', title: 'Back to where the camera stands' }), button('Keep this view', () => app.ui.keepCamera(p), { ico: 'pin', title: 'Move the camera here' })); c.camera = true; made.set(p, c); box.append(c); }
      if (!c) { c = h('div.cube', h('div.faces', FACES.map(([n, , y, t]) => h('button', { type: 'button', 'aria-label': n + ' view', onclick: () => turn(p, y, t) }, n))), h('button.home', { type: 'button', title: 'Corner view', 'aria-label': 'Corner view', onclick: () => turn(p, Math.PI / 4, 0.5) }, icon('home', 20))); c.camera = false; made.set(p, c); box.append(c); }
      if (c.camera) { c.style.right = app.w - p.rect.x - p.rect.w + 10 + 'px'; c.style.top = p.rect.y + 10 + 'px'; continue; }
      c.style.left = p.rect.x + p.rect.w - 104 + 'px'; c.style.top = p.rect.y + 6 + 'px';
    }
    spin();
  };
  const spin = () => {
    for (const [p, c] of made) {
      if (c.camera) { c.hidden = !p.strayed; continue; }
      const { yaw, pitch } = p.cam;
      if (c.yaw === yaw && c.pitch === pitch) continue;
      c.yaw = yaw; c.pitch = pitch;
      const k = c.firstChild;
      k.style.transform = `rotateX(${(-pitch * 180 / Math.PI).toFixed(2)}deg) rotateY(${(-yaw * 180 / Math.PI).toFixed(2)}deg)`;
      [...k.children].forEach((b, i) => { b.style.transform = FACES[i][1] + ' translateZ(25px)'; });
    }
  };
  app.on('layout', place); app.on('view', place); app.on('drawn', spin);
}
const near = (a, b) => { while (a - b > Math.PI) a -= Math.PI * 2; while (b - a > Math.PI) a += Math.PI * 2; return a; };
export { escape, popover };
