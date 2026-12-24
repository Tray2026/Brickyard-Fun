import { App } from './app.js';
import { keyboard } from './commands.js';
import { Input } from './input.js';
import { offline, reopened } from './io/offline.js';
import { SelectTool } from './tools/select.js';
import { UI } from './ui/ui.js';

const el = id => document.getElementById(id);
let app;
try {
  app = new App({ stage: el('stage'), gl: el('gl'), ink: el('ink') });
  app.input = new Input(app);
  app.pointer = new SelectTool(app);
  const ui = new UI(app);
  keyboard(app);
  ui.homePage.show();
  window.draftyard = app;
  const q = new URLSearchParams(location.search), was = reopened();
  if (was) ui.openSaved(was); else if (q.has('sample')) ui.sample();
  // Shown inside Claude, a new version reloads the page: carry on with the same project.
  const hot = window.claude?.hot, back = d => { if (d?.open && ui.atHome) ui.openSaved(d.open); };
  hot?.snapshot?.(() => ({ open: ui.atHome ? null : ui.id }));
  if (hot?.ready) hot.ready(back); else back(hot?.data);
  // Double-clicking a .rvt or .draftyard file, where Draftyard is installed as an app.
  window.launchQueue?.setConsumer(async p => { const l = await Promise.all((p.files || []).map(f => f.getFile())); if (l.length > 1 && l.every(f => /\.rfa$/i.test(f.name))) ui.loadFamilies(l); else if (l.length) ui.openFile(l[0]); });
  if ('serviceWorker' in navigator && window.top === window && (location.protocol === 'https:' || q.has('offline'))) offline(ui);
} catch (e) {
  console.error(e);
  el('home').innerHTML = '<div class="in"><h1>Draftyard</h1><p></p></div>';
  el('home').querySelector('p').textContent = /WebGL/i.test(e.message) ? 'Draftyard needs WebGL 2 to draw, and this browser has it turned off or doesn’t have it. Try the latest Safari, Chrome, Edge or Firefox.' : 'Draftyard couldn’t start: ' + e.message;
}
document.fonts?.ready.then(() => app?.doc && app.invalidate('ink'));
