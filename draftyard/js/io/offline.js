// Works without a connection once it has been opened, and says when there is a
// newer version. A new version waits until it is asked for, so the files of an
// open page never change under it.
import { note } from '../ui/pop.js';

export function offline(ui) {
  const sw = navigator.serviceWorker;
  let going = false;
  sw.addEventListener('controllerchange', () => { if (going) location.reload(); });
  const offer = w => note('There’s a newer version of Draftyard', { label: 'Reload', run: async () => {
    await ui.save(true);
    try { if (ui.id && !ui.atHome) sessionStorage.setItem('draftyard-open', ui.id); } catch { /* it opens on the first screen instead */ }
    going = true; w.postMessage('take over');
  } }, { stay: true });
  sw.register('sw.js').then(r => {
    if (r.waiting && sw.controller) offer(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && sw.controller) offer(w); }); });
  }).catch(() => {});
  // The Revit reader is big, so it is fetched when there is nothing better to do.
  if (!navigator.connection?.saveData) sw.ready.then(() => setTimeout(() => { if (sw.controller) fetch('rvt/rvt_bg.wasm').catch(() => {}); }, 12000));
}

/** The project that was open before a reload for a new version. */
export function reopened() {
  try { const id = sessionStorage.getItem('draftyard-open'); sessionStorage.removeItem('draftyard-open'); return id; } catch { return null; }
}
