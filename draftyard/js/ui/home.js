// The first screen: open something, start something, or carry on.
import * as store from '../io/store.js';
import { button, fill, h, icon } from './dom.js';
import { logo } from './frame.js';
import { askText, confirm, menu } from './pop.js';

export function homeScreen(app, ui) {
  const box = document.getElementById('home'), files = h('div');
  const ago = t => { const m = (Date.now() - t) / 60000; return m < 1.5 ? 'Just now' : m < 60 ? Math.round(m) + ' minutes ago' : m < 24 * 60 ? new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: m > 300 * 1440 ? 'numeric' : undefined }); };
  const big = (label, ico, run, small, cls = '') => h('button', { type: 'button', class: cls, onclick: run }, icon(ico), h('span', label), small && h('small', small));
  fill(box, h('div.in', h('div.hero', h('div', h('h1', logo(40), 'Draftyard'), h('p', 'Model buildings in plan and 3D, and open Revit files. Everything stays on this device.'),
    h('div.acts', big('Open a Revit file', 'rvt', () => ui.openFile(), '.rvt or .rfa', 'go'), big('New project', 'new', () => ui.newProject()), big('Open a Draftyard file', 'open', () => ui.openFile()))),
  h('button.show', { type: 'button', onclick: () => ui.sample() }, h('img', { src: 'icons/sample.webp', width: 1280, height: 800, alt: 'The sample house in 3D: a brick and timber house with a slate roof, drawn in Draftyard' }), h('span', 'Explore the sample house', h('small', 'Two floors, 12 rooms')))), files, h('div.foot', button('Help', () => ui.help()), button('Settings', () => ui.settings()), h('span', 'Not affiliated with Autodesk'), h('span', { id: 'offline', role: 'status' }))));
  const draw = async () => {
    const all = await store.list();
    fill(files, all.length > 0 && [h('h2', 'On this device'), h('div.files', all.map(p => h('div.file', h('button', { type: 'button', onclick: () => ui.openSaved(p.id) }, p.thumb ? h('img', { src: p.thumb, alt: '', loading: 'lazy' }) : h('div.blank'), h('b', p.name), h('small', p.source ? 'From ' + p.source + ', ' + ago(p.when).toLowerCase() : ago(p.when))),
      h('button.only', { type: 'button', 'aria-label': 'More for ' + p.name, onclick: e => menu(e.currentTarget, [{ label: 'Open', icon: 'open', run: () => ui.openSaved(p.id) }, { label: 'Make a copy', icon: 'duplicate', run: async () => { const s = await store.load(p.id), { Doc } = await import('../doc.js'), d = Doc.from(s.saved.doc); d.blobs = s.blobs; d.set(d.project.id, { name: p.name + ' copy' }); await store.save(store.newId(), { doc: d, ui: s.saved.ui, meta: s.saved.meta, thumb: p.thumb }); draw(); } }, { label: 'Rename', icon: 'edit', run: async () => { const n = await askText('Rename project', p.name); if (!n) return; const s = await store.load(p.id), { Doc } = await import('../doc.js'), d = Doc.from(s.saved.doc); d.set(d.project.id, { name: n }); await store.save(p.id, { doc: Object.assign(d, { blobs: s.blobs }), ui: s.saved.ui, meta: s.saved.meta }); draw(); } }, '-', { label: 'Delete', icon: 'trash', danger: true, run: async () => { if (await confirm('Delete ' + p.name + '?', 'It is removed from this device and can’t be brought back.', 'Delete', { danger: true })) { await store.remove(p.id); draw(); } } }]) }, icon('more', 20)))))]);
    if (store.storageProblem()) fill(files, h('p.quiet', 'This browser isn’t letting Draftyard keep projects (private browsing does this). Save a copy of your work as a file before you close the page.'));
  };
  return { show() { box.hidden = false; draw(); }, hide() { box.hidden = true; }, draw };
}
