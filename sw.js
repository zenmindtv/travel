// travel 的 Service Worker：页面和脚本「先上网拿最新的」，拿不到再用存着的（离线也能打开）；字体文件名带指纹，存一次一直用。
// 发版时把 V 改成新的版本号，旧缓存会被清掉。
const V = 'travel-v2.1-fast-f2-zm-c8';
const CORE = ['back.js?v=5', './', 'index.html', 'app.js?v=4', 'globe.js?v=2', 'places.js?v=2', 'china.geo.json', 'lib/geo.min.js', 'lib/land-110m.json', 'lib/land-50m.json', 'sy/sy.css?v=11', 'sy/sy-skin.js?v=9', 'sy/zhuque/zhuque.css?v=7bbc71', 'sy/wenkai/wenkai.css?v=ee4e99', 'sy/wen-juan.svg?v=1', 'sy/wen-dai.svg?v=1', 'sy/wen-ying.svg?v=1', 'sy/wen-song.svg?v=1', 'sy/wen-qiu.svg?v=1', 'sy/wen-tan.svg?v=1', 'sy/shi.webp', 'sy/shi-an.webp', 'sy/logo.webp'];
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
