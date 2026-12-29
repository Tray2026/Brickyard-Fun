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
  // The first page says whether everything is on this device, the Revit reader too.
  const say = t => { const e = document.getElementById('offline'); if (e && e.textContent !== t) e.textContent = t; };
  const WAIT = 'Getting ready to work offline…', DONE = 'Ready to work offline', NOT = 'Not ready to work offline yet. Connect to the internet and open Draftyard again.';
  let done = false;
  const kept = async () => (await (await caches.open('draftyard')).keys()).some(r => r.url.includes('/rvt/rvt_bg.wasm'));
  const finish = async () => {
    try {
      if (!await kept()) { const r = await fetch('rvt/rvt_bg.wasm'); if (!r.ok) throw new Error(r.status); await r.arrayBuffer(); } // the browser cleared it to make room
      done = await kept();
    } catch { /* no connection */ }
    say(done ? DONE : NOT);
  };
  sw.ready.then(finish);
  const start = () => { say(WAIT); return sw.register('sw.js').then(r => {
    if (r.waiting && sw.controller) offer(r.waiting);
    const follow = w => w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && sw.controller) offer(w);
      if (w.state === 'redundant' && !r.active) say(NOT);
    });
    const first = r.installing; follow(first);
    r.addEventListener('updatefound', () => { if (r.installing !== first) follow(r.installing); });
    if (r.active) finish();
  }).catch(() => { if (!done) sw.getRegistration().then(r => r?.active ? finish() : say(NOT)); }); };
  start(); addEventListener('online', () => { if (!done) start(); });
}

/** The project that was open before a reload for a new version. */
export function reopened() {
  try { const id = sessionStorage.getItem('draftyard-open'); sessionStorage.removeItem('draftyard-open'); return id; } catch { return null; }
}
