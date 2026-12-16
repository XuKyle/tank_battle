/* 坦克大战 PWA Service Worker —— network-first（内容会更新，避免改了没变化） */
const VERSION = 'v18';
const CACHE = 'tank-battle-' + VERSION;
const ASSETS = [
  './index.html',
  './manifest.webmanifest',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './assets/skin_atlas.png',
  './assets/bgm_1_guxu.mp3',
  './assets/bgm_2_shirasagi.mp3',
  './assets/bgm_3_strings.mp3',
  './assets/bgm_4_moonlike.mp3',
  './assets/bgm_5_rising.mp3'
];

/* ★ 逐个 add 而不是 addAll：有一项失败不至于让整批离线能力全废 */
self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(ASSETS.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function () {});
    }));
  }));
});

/* 激活：清掉旧版本缓存，立刻接管页面 */
self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) {
        return k.indexOf('tank-battle-') === 0 && k !== CACHE;
      }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req).then(function (res) {
      /* 在线：拿到最新内容，顺手写回缓存（只缓存完整的 200 响应；导航页与 Range 请求不重复存） */
      try {
        if (res && res.ok && res.status === 200 && req.mode !== 'navigate' && !req.headers.has('range')) {
          var cp = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, cp).catch(function () {}); }).catch(function () {});
        }
      } catch (err) {}
      return res;
    }).catch(function () {
      /* 离线：先查缓存（忽略 ?sharecode 等查询串），导航请求兜底回首页 */
      return caches.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;
        if (req.mode === 'navigate') {
          return caches.match('./index.html').then(function (home) { return home || Response.error(); });
        }
        return Response.error();
      });
    })
  );
});
