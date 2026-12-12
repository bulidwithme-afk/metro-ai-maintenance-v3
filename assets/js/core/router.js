/* =========================================================
   router.js — 哈希路由（支持 :id 参数）
   ========================================================= */
(function (global) {
  'use strict';

  var routes = [];
  var notFound = null;
  var current = null;
  var listeners = [];

  function compile(path) {
    var keys = [];
    var pattern = path.replace(/\/:([A-Za-z0-9_]+)/g, function (_, key) {
      keys.push(key);
      return '/([^/]+)';
    });
    return { regex: new RegExp('^' + pattern + '/?$'), keys: keys };
  }

  var Router = {
    add: function (path, page) {
      var c = compile(path);
      routes.push({ path: path, regex: c.regex, keys: c.keys, page: page });
      return Router;
    },

    notFound: function (page) { notFound = page; return Router; },

    parse: function () {
      var hash = location.hash.replace(/^#/, '');
      if (!hash || hash === '/') hash = '/home';
      var qi = hash.indexOf('?');
      var path = qi > -1 ? hash.slice(0, qi) : hash;
      var query = {};
      if (qi > -1) {
        hash.slice(qi + 1).split('&').forEach(function (kv) {
          if (!kv) return;
          var p = kv.split('=');
          query[decodeURIComponent(p[0])] = decodeURIComponent(p[1] || '');
        });
      }
      return { path: path, query: query };
    },

    match: function (path) {
      for (var i = 0; i < routes.length; i++) {
        var r = routes[i];
        var m = path.match(r.regex);
        if (m) {
          var params = {};
          r.keys.forEach(function (k, idx) { params[k] = decodeURIComponent(m[idx + 1]); });
          return { page: r.page, params: params, path: r.path };
        }
      }
      return null;
    },

    go: function (path, replace) {
      if (replace) location.replace('#' + path);
      else location.hash = path;
    },

    current: function () { return current; },

    onChange: function (fn) { listeners.push(fn); },

    start: function () {
      window.addEventListener('hashchange', function () { Router.render(); });
      Router.render();
    },

    render: function () {
      var parsed = Router.parse();
      var matched = Router.match(parsed.path);
      var view = document.getElementById('view');
      if (!view) return;

      var page = matched ? matched.page : notFound;
      current = {
        path: parsed.path,
        query: parsed.query,
        params: matched ? matched.params : {},
        page: page
      };

      if (!page) {
        view.innerHTML = '<div class="empty"><b>页面不存在</b></div>';
        return;
      }

      var title = typeof page.title === 'function' ? page.title(current) : page.title;
      var subtitle = typeof page.subtitle === 'function' ? page.subtitle(current) : page.subtitle;

      /* 路由级权限：page.cap 未授权则 403，越权行为写审计 */
      if (page.cap) {
        var Guard = global.CGServices && global.CGServices.Guard;
        if (Guard && !Guard.can(page.cap)) {
          var denied = Guard.require(page.cap);
          var titleEl0 = document.getElementById('page-title');
          var subEl0 = document.getElementById('page-subtitle');
          if (titleEl0) titleEl0.textContent = '无权访问';
          if (subEl0) subEl0.textContent = '权限拦截已记录审计';
          view.innerHTML = '<section class="stack" id="page-403"><div class="card">' +
            '<div class="empty">' + (global.CGUI ? global.CGUI.icon('lock') : '') +
            '<b>403 · 当前角色无权访问该页面</b>' +
            '<p>' + (denied.error || '权限不足') + '</p>' +
            '<a class="btn btn-primary mt-3" href="#/home">返回首页</a></div></div></section>';
          Router.setActive(page.nav == null ? '' : (typeof page.nav === 'function' ? page.nav(current) : page.nav));
          return;
        }
      }

      var titleEl = document.getElementById('page-title');
      var subEl = document.getElementById('page-subtitle');
      if (titleEl) titleEl.textContent = title || '';
      if (subEl) subEl.textContent = subtitle || '';
      document.title = (title ? title + ' · ' : '') + '城轨车辆AI检修';

      try {
        view.innerHTML = page.render(current) || '';
      } catch (err) {
        view.innerHTML = '<div class="card"><div class="empty"><b>页面渲染失败</b><p>' +
          String(err && err.message || err) + '</p></div></div>';
        if (global.console) console.error(err);
      }

      if (page.mount) {
        try {
          page.mount(current, view);
        } catch (err) {
          if (global.console) console.error(err);
        }
      }

      Router.setActive(typeof page.nav === 'function' ? page.nav(current) : page.nav);
      view.scrollTop = 0;
      window.scrollTo(0, 0);
      listeners.forEach(function (fn) { try { fn(current); } catch (e) { /* noop */ } });
    },

    setActive: function (nav) {
      var items = document.querySelectorAll('[data-nav]');
      Array.prototype.forEach.call(items, function (el) {
        var isActive = el.getAttribute('data-nav') === nav;
        el.classList.toggle('is-active', isActive);
        if (isActive) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      });
    }
  };

  global.CGRouter = Router;
})(typeof window !== 'undefined' ? window : globalThis);
