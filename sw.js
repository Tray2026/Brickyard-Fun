const C='brickyard-v25',LIB='brickyard-ldraw-v1';
const FILES=['./','index.html','three.min.js','OrbitControls.js','LDrawLoader.js','ldraw-index.json','sets/21361.json','manifest.webmanifest','icons/bricked-up-apple-touch-icon.png','icons/bricked-up-icon-192.png','icons/bricked-up-icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('brickyard')&&n!==C&&n!==LIB).map(n=>caches.delete(n)))));self.clients.claim()});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  const u=new URL(e.request.url);
  if(u.hostname==='raw.githubusercontent.com'){
    // library parts never change: cache first
    e.respondWith(caches.open(LIB).then(c=>c.match(e.request).then(hit=>hit||fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r}))));
    return;
  }
  if(u.origin!==location.origin)return;
  e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();if(r.ok)caches.open(C).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})));
});
