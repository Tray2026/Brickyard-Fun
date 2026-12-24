// Keeps Draftyard working offline. Files are kept under the hash of what is in
// them, so an update fetches only what changed, and a page that is open goes on
// with the files it started with until it is reloaded.
// It is installed only once every file is here, the Revit reader too.
// The list is written by: node tools/offline.mjs
const FILES = {
  'app.css': '07ae3f1ca0',
  'fonts/barlow-latin-400-normal.woff2': 'b0a8ad37ac',
  'fonts/barlow-latin-500-normal.woff2': 'cd759df8ef',
  'fonts/barlow-latin-600-normal.woff2': '4b52ddd483',
  'fonts/barlow-latin-ext-400-normal.woff2': '122b24bc2a',
  'fonts/barlow-latin-ext-500-normal.woff2': '3facdf66b6',
  'fonts/barlow-latin-ext-600-normal.woff2': 'b7f099c421',
  'fonts/barlow-semi-condensed-latin-500-normal.woff2': '0d7513795e',
  'fonts/barlow-semi-condensed-latin-600-normal.woff2': 'f158417e92',
  'icons/apple-touch-icon.png': '157425c2fd',
  'icons/icon-192.png': '63e108a356',
  'icons/icon-512.png': '61e208b456',
  'icons/icon-mask-512.png': '01cea31358',
  'icons/icon.svg': '936b25a58f',
  'icons/sample.webp': '40db3c907f',
  'index.html': '569d86a41a',
  'js/app.js': '75432d0547',
  'js/build/frame.js': 'dd965fcbc9',
  'js/build/openings.js': 'f647883b3c',
  'js/build/slabs.js': '3440dc90af',
  'js/build/things.js': 'c030963f89',
  'js/build/walls.js': 'c080be3296',
  'js/camera.js': '9d08c3ce40',
  'js/catalog.js': 'f2021df6cb',
  'js/commands.js': '1ec0f130c0',
  'js/cut.js': '998b3d1462',
  'js/dims.js': '6f4fa25f1b',
  'js/doc.js': '6d344a2444',
  'js/draw2d.js': 'ee111fa81b',
  'js/edit.js': '32d7abd2c0',
  'js/geom.js': '75c73d9781',
  'js/gl.js': 'f467e617bf',
  'js/groups.js': 'c5ee900200',
  'js/handles.js': '1160cc1fd7',
  'js/input.js': '0ce0719893',
  'js/io/family.js': 'd34225ce9d',
  'js/io/file.js': 'f518b0ffde',
  'js/io/ifc.js': '9ad232485d',
  'js/io/obj-add.js': '1e90578551',
  'js/io/obj-import.js': '09013ffbb7',
  'js/io/obj-worker.js': '916627dc57',
  'js/io/obj.js': 'd51906ac06',
  'js/io/offline.js': 'a8fdf7a848',
  'js/io/rvt-map.js': 'b76932054a',
  'js/io/rvt-worker.js': 'fc031e2bdd',
  'js/io/rvt.js': '2c0e5251ea',
  'js/io/store.js': '5fb90b6db6',
  'js/io/zip.js': '5ede4020ff',
  'js/joins.js': '63fb5a3a91',
  'js/lib/earcut.js': '3f41191b55',
  'js/lines.js': 'c483d7209e',
  'js/main.js': '5445fb80ae',
  'js/mesh.js': '688df7fe00',
  'js/model.js': '99a0a27002',
  'js/pane.js': '8eec7e0b5d',
  'js/regions.js': '49e475d8c0',
  'js/roofs.js': '7022301a53',
  'js/sample.js': '857d24d447',
  'js/snap.js': 'e933088571',
  'js/stretch.js': '0f85630b86',
  'js/sunk.js': '8204e246ba',
  'js/theme.js': '46e48883d5',
  'js/tools/base.js': '8589686fdf',
  'js/tools/draw.js': 'e3e966603c',
  'js/tools/modify.js': '4e13a90997',
  'js/tools/select.js': '7115f96482',
  'js/ui/browser.js': 'e4e55c33f6',
  'js/ui/dom.js': 'e26eaf5679',
  'js/ui/frame.js': '350bfc9ba4',
  'js/ui/home.js': '7820170df1',
  'js/ui/icons.js': '7b0eeef134',
  'js/ui/panels.js': '2240c0fa5c',
  'js/ui/pop.js': '9bc3f71b04',
  'js/ui/props.js': '1bc4877c62',
  'js/ui/table.js': 'e7ada71ebd',
  'js/ui/thumbs.js': '967049ba90',
  'js/ui/ui.js': 'b8ac30a39c',
  'js/units.js': '4b83260aaf',
  'manifest.webmanifest': 'f318b084f4',
  'rvt/rvt.js': 'fe680f97c6',
  'rvt/rvt_bg.wasm': '7975c91f8f',
};

const CACHE = 'draftyard', key = p => new URL(p + '?v=' + FILES[p], registration.scope).href;
const get = async (c, p) => {
  const r = await fetch(new URL(p, registration.scope), { cache: 'no-cache' });
  if (!r.ok) throw new Error(p + ': ' + r.status);
  await c.put(key(p), r.clone());
  return r;
};

addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), have = new Set((await c.keys()).map(r => r.url));
  await Promise.all(Object.keys(FILES).filter(p => !have.has(key(p))).map(p => get(c, p)));
})()));
addEventListener('activate', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), mine = new Set(Object.keys(FILES).map(key));
  await Promise.all((await c.keys()).filter(r => !mine.has(r.url)).map(r => c.delete(r)));
  await clients.claim();
})()));
// The page says when a new version may take over.
addEventListener('message', e => { if (e.data === 'take over') skipWaiting(); });

addEventListener('fetch', e => {
  const { origin, pathname, href } = new URL(e.request.url), home = new URL(registration.scope);
  if (e.request.method !== 'GET' || origin !== home.origin || !pathname.startsWith(home.pathname) || href === home.origin) return;
  const p = decodeURIComponent(pathname.slice(home.pathname.length)) || 'index.html';
  if (!Object.hasOwn(FILES, p)) return;
  e.respondWith(caches.open(CACHE).then(async c => await c.match(key(p)) || get(c, p)).catch(() => fetch(e.request)));
});
