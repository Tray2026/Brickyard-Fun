import { App } from './app.js';
import { keyboard } from './commands.js';
import { Input } from './input.js';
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
  if (new URLSearchParams(location.search).has('sample')) ui.sample();
} catch (e) {
  console.error(e);
  el('home').innerHTML = '<div class="in"><h1>Draftyard</h1><p></p></div>';
  el('home').querySelector('p').textContent = /WebGL/i.test(e.message) ? 'Draftyard needs WebGL 2 to draw, and this browser has it turned off or doesn’t have it. Try the latest Safari, Chrome, Edge or Firefox.' : 'Draftyard couldn’t start: ' + e.message;
}
document.fonts?.ready.then(() => app?.doc && app.invalidate('ink'));
if ('serviceWorker' in navigator && location.protocol === 'https:' && window.top === window) navigator.serviceWorker.register('sw.js').catch(() => {});
