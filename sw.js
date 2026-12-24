/* 學生議會 App 離線快取：只快取本站檔案；試算表與表單送出一律走網路 */
const CACHE = 'ntpusp-app-v94'; // 改了檔案想讓大家立刻更新時，把版本號加一（例如 v2 改成 v3）
const SHELL = ['./', './index.html', './site.css?v=93', './mp.html', './speaker.html', './secretariat.html', './flork.png', './flork-dark.png', './committees.html', './reports.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-192.png', './icon-maskable-512.png', './apple-touch-icon.png', './favicon.png', './logo.png', './gongwen-core.js', './gongwen-pdf.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // 先用網路拿最新版，沒網路時才用快取
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))));
});
