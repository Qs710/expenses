const C='debts-v1',F=['./','./index.html','./manifest.json','./icon-192.png','./icon-512.png','./icon-maskable.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting()))});
// نحذف caches هذا التطبيق القديمة فقط؛ لا نلمس caches التطبيقات الأخرى على نفس الموقع
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('debts-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('message',e=>{if(e.data==='recache')e.waitUntil(caches.open(C).then(c=>c.addAll(F)).catch(()=>{}))});
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin||e.request.url.includes('version.json'))return;
  const cached=()=>caches.open(C).then(c=>c.match(e.request,{ignoreSearch:true}).then(r=>r||(e.request.mode==='navigate'?c.match('./index.html'):undefined)));
  const net=fetch(e.request).then(r=>{
    if(r.ok){const copy=r.clone();e.waitUntil(caches.open(C).then(c=>c.put(e.request,copy)))}
    return r;
  });
  // شبكة معلّقة أو خطأ من الخادم: نفتح من المخزَّن
  const slow=new Promise(done=>setTimeout(()=>cached().then(r=>{if(r)done(r)}),4000));
  e.respondWith(Promise.race([net.then(r=>r.ok?r:cached().then(c=>c||r)),slow]).catch(()=>cached().then(r=>r||Response.error())));
});
