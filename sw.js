/* =========================================================
   sw.js — 离线可用（v3.0 · FR-11 车间网络不稳定场景）
   策略：同源 GET 走 stale-while-revalidate，
        导航请求回落到缓存的 index.html
   ========================================================= */
'use strict';

var CACHE = 'cg-mro-v3.0.1';

var ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/img/icon.svg',
  './assets/css/theme.css',
  './assets/css/components.css',
  './assets/css/v3.css',
  './assets/js/core/store.js',
  './assets/js/core/services.js',
  './assets/js/core/router.js',
  './assets/js/core/ui.js',
  './assets/js/pages/home.js',
  './assets/js/pages/vehicles.js',
  './assets/js/pages/tasks.js',
  './assets/js/pages/faults.js',
  './assets/js/pages/diagnosis.js',
  './assets/js/pages/kb.js',
  './assets/js/pages/records.js',
  './assets/js/pages/stats.js',
  './assets/js/pages/report.js',
  './assets/js/pages/console.js',
  './assets/js/pages/settings.js',
  './assets/js/pages/login.js',
  './assets/js/app.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      // 逐个加入，单个失败不影响整体安装
      return Promise.all(ASSETS.map(function (u) {
        return c.add(u).catch(function () { /* 忽略个别资源失败 */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;

  // 导航请求：网络优先，断网回落缓存页面
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  // 静态资源：网络优先，确保改版后用户拿到的是最新代码；
  // 断网时回落缓存，保证车间无网环境仍可用（FR-11）。
  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.status === 200) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});
