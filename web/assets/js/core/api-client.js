/* =========================================================
   api-client.js — 前端 ↔ 真实服务端桥接层
   · 默认 local：保持纯静态演示（localStorage + services.js 模拟）
   · 设置 remote 后：登录走 JWT、数据从服务端拉取、离线队列走批量同步
   · 服务端不可达时自动保留本地数据，不阻断现场作业
   ========================================================= */
(function (global) {
  'use strict';

  var CFG_KEY = 'cg-ai-mro:v3:api-config';
  var TOKEN_KEY = 'cg-ai-mro:v3:token';

  function ls() { return global.localStorage || null; }
  function read(key) { try { return ls() ? ls().getItem(key) : null; } catch (e) { return null; } }
  function write(key, v) { try { if (ls()) ls().setItem(key, v); } catch (e) { /* 隐私模式忽略 */ } }
  function remove(key) { try { if (ls()) ls().removeItem(key); } catch (e) { /* noop */ } }

  var API = {
    config: function () {
      try { return JSON.parse(read(CFG_KEY) || 'null') || { mode: 'local', baseUrl: '' }; }
      catch (e) { return { mode: 'local', baseUrl: '' }; }
    },
    configure: function (c) {
      var next = {
        mode: c && c.mode === 'remote' ? 'remote' : 'local',
        baseUrl: String((c && c.baseUrl) || '').replace(/\/+$/, '')
      };
      write(CFG_KEY, JSON.stringify(next));
      if (next.mode === 'local' || !next.baseUrl) remove(TOKEN_KEY);
      return next;
    },
    isRemote: function () { var c = this.config(); return c.mode === 'remote' && !!c.baseUrl; },
    token: function () { return read(TOKEN_KEY) || ''; },

    request: function (method, path, body, opts) {
      var c = this.config();
      if (c.mode !== 'remote' || !c.baseUrl) {
        return Promise.reject(new Error('当前为本地演示模式，未启用服务端'));
      }
      var headers = { 'Content-Type': 'application/json' };
      var token = this.token();
      if (token) headers.Authorization = 'Bearer ' + token;
      if (opts && opts.headers) Object.assign(headers, opts.headers);
      var init = { method: method, headers: headers };
      if (body !== undefined && body !== null) init.body = JSON.stringify(body);
      if (opts && opts.signal) init.signal = opts.signal;
      if (typeof fetch !== 'function') return Promise.reject(new Error('当前环境不支持 fetch'));

      return fetch(c.baseUrl + path, init).then(function (res) {
        if (res.status === 401) remove(TOKEN_KEY);
        return res.text().then(function (text) {
          var json = null;
          try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
          if (!res.ok) {
            var err = new Error((json && json.error) || ('请求失败 ' + res.status));
            err.status = res.status;
            err.payload = json;
            throw err;
          }
          return json;
        });
      });
    },

    login: function (account, password) {
      return this.request('POST', '/api/auth/login', { account: account, password: password }).then(function (data) {
        write(TOKEN_KEY, data.token);
        return {
          token: data.token,
          expireAt: data.expireAt,
          mustChange: !!data.mustChange,
          user: data.user,
          caps: []
        };
      });
    },

    logout: function () { remove(TOKEN_KEY); },

    me: function () {
      var self = this;
      return this.request('GET', '/api/auth/me').then(function (data) {
        self.setSession(data.user, data.caps);
        return data;
      });
    },

    /* 把服务端账号与能力写入本地会话，使既有 Guard/Router 直接生效 */
    setSession: function (serverUser, caps) {
      if (!global.CGServices || !global.CGServices.Auth) return null;
      var Auth = global.CGServices.Auth;
      var user = {
        id: serverUser.id,
        account: serverUser.account,
        name: serverUser.name,
        role: serverUser.role,
        team: serverUser.team || '',
        line: serverUser.line || '',
        phone: serverUser.phone || '',
        status: serverUser.status || '启用',
        mustChange: !!serverUser.mustChange,
        lastLogin: serverUser.lastLogin || ''
      };
      Auth.session = {
        userId: user.id,
        user: user,
        expireAt: Date.now() + 8 * 3600 * 1000,
        loginAt: serverUser.lastLogin || ''
      };
      if (Auth._write) Auth._write(Auth.session);
      if (global.CGServices.Guard && global.CGServices.Guard.setCaps && caps) {
        global.CGServices.Guard.setCaps(caps);
      }
      return user;
    },

    /* 服务端 → 本地：只覆盖服务端已有的集合，其余本地数据保留 */
    pull: function (store) {
      if (!this.isRemote()) return Promise.resolve({ skipped: true });
      var self = this;
      var endpoints = [
        ['vehicles', '/api/vehicles'],
        ['faults', '/api/faults'],
        ['tasks', '/api/tasks'],
        ['kb', '/api/kb'],
        ['audit', '/api/audit'],
        ['users', '/api/rbac/users'],
        ['diagnoses', '/api/diagnosis'],
        ['handovers', '/api/handovers'],
        ['notifications', '/api/notify/messages'],
        ['kbMiss', '/api/kb/misses'],
        ['backups', '/api/backup']
      ];
      var jobs = endpoints.map(function (pair) {
        return self.request('GET', pair[1]).then(function (d) { return { key: pair[0], rows: d.rows || [] }; })
          .catch(function () { return { key: pair[0], rows: null }; });
      });
      return Promise.all(jobs).then(function (parts) {
        var base = JSON.parse(store.exportJSON({}));
        parts.forEach(function (p) {
          if (!p.rows) return; // 无权限或接口不可用：保留本地集合
          if (p.key === 'kb') {
            p.rows = p.rows.map(function (k) {
              return Object.assign({}, k, { kb_status: k.kbStatus || k.kb_status || '已发布', code: k.code || k.id });
            });
          }
          base[p.key] = p.rows;
        });
        base.meta = Object.assign({}, base.meta, { demo: false, source: 'server', syncedAt: new Date().toISOString() });
        store.importJSON(JSON.stringify(base));
        return { ok: true, counts: parts.reduce(function (m, p) { m[p.key] = p.rows ? p.rows.length : -1; return m; }, {}) };
      });
    },

    /* 本地离线队列 → 服务端；冲突回写本地 conflicts 留痕 */
    pushQueue: function (store) {
      if (!this.isRemote()) return Promise.resolve({ skipped: true });
      var pending = (store.state.offlineQueue || []).filter(function (q) { return q.state === '待上传'; });
      if (!pending.length) return Promise.resolve({ total: 0, ok: 0, conflict: 0, rejected: 0 });
      var self = this;
      return this.request('POST', '/api/sync/batch', { items: pending }).then(function (res) {
        (res.results || []).forEach(function (r) {
          var q = pending.filter(function (x) { return x.id === r.id; })[0];
          if (!q) return;
          if (r.status === 'ok') {
            q.state = '已同步';
            q.syncedAt = new Date().toISOString();
          } else if (r.status === 'conflict') {
            q.state = '冲突';
            store.state.conflicts.push({
              id: 'C-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
              objectType: q.objectType, objectId: q.objectId, field: r.field || 'status',
              serverValue: r.serverValue, clientValue: r.clientValue,
              resolution: '待裁决', at: new Date().toISOString()
            });
          }
        });
        store._commit({ type: 'sync:server' });
        return res;
      }).catch(function (e) { return { total: pending.length, ok: 0, conflict: 0, rejected: pending.length, error: e.message }; });
    },

    /* 单条写穿透：用于页面显式调用，失败时保留本地而非丢数据 */
    write: function (op) { return this.pushQueueLike([op]); },
    pushQueueLike: function (ops) {
      if (!this.isRemote()) return Promise.resolve({ skipped: true });
      return this.request('POST', '/api/sync/batch', { items: ops });
    },

    testConnection: function () {
      if (!this.isRemote()) return Promise.reject(new Error('未启用服务端模式'));
      return this.request('GET', '/healthz');
    }
  };

  global.CGAPI = API;
})(typeof window !== 'undefined' ? window : globalThis);
