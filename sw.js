// travel 的 Service Worker：页面和脚本「先上网拿最新的」，拿不到再用存着的（离线也能打开）；字体文件名带指纹，存一次一直用。
// 发版时把 V 改成新的版本号，旧缓存会被清掉。地图底图（高德）不缓存。
const V = 'travel-v1.0.3-sy1-t2-sy2';
const CORE = ['back.js', './', 'index.html', 'app.js', 'places.js', 'china.geo.json', 'lib/leaflet.js', 'lib/leaflet.css', 'sy/sy.css?v=1', 'sy/sy-skin.js?v=1', 'sy/zhuque/zhuque.css', 'sy/wenkai/wenkai.css', 'sy/shi.png', 'sy/shi-an.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(CORE)).catch(() => { }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('travel-v') && k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.pathname.startsWith('/api/')) return;
  if (u.origin !== location.origin) return;
  if (/\.woff2$/.test(u.pathname) || u.pathname.startsWith('/lib/')) {
    e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(r, copy)); }
      return res;
    })));
    return;
  }
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(V).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r).then(hit => hit || (r.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
