/* =========================================================
   services.js — v3.0 服务层（前端模拟服务端行为）
   · Auth   登录 / 锁定 / 首登改密 / Token 有效期
   · Guard  RBAC 能力矩阵，越权即 403 并写审计
   · Audit  统一审计入口（只追加）
   · Sync   离线队列 / 恢复网络自动上传 / 冲突留痕
   · Monitor 健康度、5xx 率、磁盘余量、同步失败数
   ========================================================= */
(function (global) {
  'use strict';

  var SESSION_KEY = 'cg-ai-mro:v3:session';
  var MAX_FAILS = 5;          // 连续失败 5 次
  var LOCK_MINUTES = 15;      // 锁定 15 分钟
  var TOKEN_HOURS = 8;        // Token 有效期 ≤8 小时
  var DEFAULT_PWD = 'Mro@2026';

  /* ---------- 能力矩阵（服务端判定，前端隐藏按钮不算权限） ---------- */
  var CAPS = {
    'home:view':       ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'vehicle:view':    ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'vehicle:write':   ['检修工程师', '技术/质量主管'],
    'vehicle:delete':  ['技术/质量主管'],
    'task:view':       ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'task:write':      ['检修工程师', '技术/质量主管'],
    'task:execute':    ['检修工人', '检修工程师'],
    'fault:view':      ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'fault:report':    ['检修工人', '检修工程师', '技术/质量主管'],
    'fault:assign':    ['检修工程师', '技术/质量主管'],
    'fault:close':     ['检修工程师'],
    'fault:feedback':  ['检修工程师'],
    'diagnosis:run':   ['检修工人', '检修工程师', '技术/质量主管'],
    'kb:view':         ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'kb:draft':        ['检修工程师'],
    'kb:submit':       ['检修工程师'],
    'kb:review':       ['技术/质量主管'],
    'kb:disable':      ['技术/质量主管'],
    'kb:miss':         ['技术/质量主管'],
    'record:view':     ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'],
    'record:delete':   ['技术/质量主管'],
    'record:export':   ['检修工程师', '技术/质量主管'],
    'report:view':     ['技术/质量主管', '系统管理员'],
    'report:export':   ['技术/质量主管'],
    'audit:view':      ['技术/质量主管', '系统管理员'],
    'user:manage':     ['系统管理员'],
    'backup:manage':   ['系统管理员'],
    'settings:ai':     ['系统管理员'],
    'settings:data':   ['系统管理员'],
    'handover:create': ['检修工人', '检修工程师'],
    'handover:accept': ['检修工人', '检修工程师', '技术/质量主管'],
    'handover:watch':  ['技术/质量主管', '系统管理员']
  };

  var CAP_LABEL = {
    'vehicle:write': '车辆档案维护', 'vehicle:delete': '删除车辆',
    'task:write': '任务派工', 'fault:assign': '故障派工',
    'fault:close': '故障闭环', 'kb:draft': '知识条目起草',
    'kb:review': '知识审核发布', 'kb:disable': '知识条目停用',
    'report:export': '报表导出', 'user:manage': '账号与角色管理',
    'backup:manage': '备份与恢复'
  };

  /* 系统管理员是超级管理员：显式补全到每个能力项，
     否则能力矩阵会出现「管理员无权闭环/无权审核」这类错配 */
  Object.keys(CAPS).forEach(function (k) {
    if (CAPS[k].indexOf('系统管理员') === -1) CAPS[k].push('系统管理员');
  });

  var Auth = {
    store: null,
    session: null,

    init: function (store) {
      this.store = store;
      this.session = this._read();
      if (this.session && this.session.expireAt < Date.now()) {
        this.session = null;
        this._write(null);
      }
      return this;
    },

    _read: function () {
      try {
        var raw = global.localStorage && global.localStorage.getItem(SESSION_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    },

    _write: function (s) {
      try {
        if (!global.localStorage) return;
        if (s) global.localStorage.setItem(SESSION_KEY, JSON.stringify(s));
        else global.localStorage.removeItem(SESSION_KEY);
      } catch (e) { /* 隐私模式忽略 */ }
    },

    isLoggedIn: function () {
      if (!this.session) return false;
      if (this.session.expireAt < Date.now()) { this.session = null; this._write(null); return false; }
      return !!this.store.userById(this.session.userId);
    },

    me: function () {
      if (!this.session) return null;
      return this.store.userById(this.session.userId);
    },

    role: function () { var u = this.me(); return u ? u.role : ''; },
    name: function () { var u = this.me(); return u ? u.name : ''; },

    /* 登录：停用 / 锁定 / 密码错误 三态分别处理并记审计 */
    login: function (account, password) {
      var self = this, store = this.store;
      var u = store.userByAccount(account);
      if (!u) {
        store.logAudit({ actor: account || '未知', action: '登录', target: 'user', targetId: '-', result: '失败', before: '', after: '账号不存在' });
        return { ok: false, error: '工号不存在，请核对后再试' };
      }
      if (u.status === '停用') {
        store.logAudit({ actor: u.name, role: u.role, action: '登录', target: 'user', targetId: u.id, result: '拒绝', after: '账号已停用' });
        return { ok: false, error: '账号已停用，请联系管理员' };
      }
      if (u.lockedUntil && new Date(String(u.lockedUntil).replace(/-/g, '/')) > new Date()) {
        var mins = Math.ceil((new Date(String(u.lockedUntil).replace(/-/g, '/')) - new Date()) / 60000);
        store.logAudit({ actor: u.name, role: u.role, action: '登录', target: 'user', targetId: u.id, result: '拒绝', after: '账号锁定中，剩余 ' + mins + ' 分钟' });
        return { ok: false, error: '账号已锁定 15 分钟，请 ' + mins + ' 分钟后重试或联系管理员解锁' };
      }
      var pwd = String(password || '');
      var expect = u.password || DEFAULT_PWD;
      if (pwd !== expect) {
        u.fails = (u.fails || 0) + 1;
        if (u.fails >= MAX_FAILS) {
          var t = new Date(); t.setMinutes(t.getMinutes() + LOCK_MINUTES);
          u.lockedUntil = t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()) + ' ' + pad(t.getHours()) + ':' + pad(t.getMinutes());
          u.fails = 0;
          store.logAudit({ actor: u.name, role: u.role, action: '账号锁定', target: 'user', targetId: u.id, result: '锁定', after: '连续 5 次密码错误，锁定 15 分钟' });
          store._persist();
          return { ok: false, error: '连续 5 次密码错误，账号已锁定 15 分钟' };
        }
        store.logAudit({ actor: u.name, role: u.role, action: '登录', target: 'user', targetId: u.id, result: '失败', after: '密码错误（第 ' + u.fails + ' 次）' });
        store._persist();
        return { ok: false, error: '密码错误，还可尝试 ' + (MAX_FAILS - u.fails) + ' 次' };
      }

      u.fails = 0;
      u.lockedUntil = null;
      u.lastLogin = fmtNow();
      this.session = {
        userId: u.id, account: u.account, role: u.role, name: u.name,
        token: 'tk-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        loginAt: fmtNow(),
        expireAt: Date.now() + TOKEN_HOURS * 3600000
      };
      this._write(this.session);
      store.logAudit({ actor: u.name, role: u.role, action: '登录', target: 'user', targetId: u.id, result: '成功', after: '登录成功 · ' + terminal() });
      store._persist();
      return { ok: true, data: u, mustChange: !!u.mustChange };
    },

    logout: function () {
      var u = this.me();
      if (u) this.store.logAudit({ actor: u.name, role: u.role, action: '登出', target: 'user', targetId: u.id, result: '成功', after: '主动退出' });
      this.session = null;
      this._write(null);
    },

    changePassword: function (oldPwd, newPwd, confirm) {
      var u = this.me();
      if (!u) return { ok: false, error: '登录已失效，请重新登录' };
      if (String(oldPwd || '') !== (u.password || DEFAULT_PWD)) return { ok: false, error: '原密码不正确' };
      var p = String(newPwd || '');
      if (p.length < 8) return { ok: false, error: '密码至少 8 位' };
      if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return { ok: false, error: '密码需同时包含字母与数字' };
      if (p !== confirm) return { ok: false, error: '两次输入不一致' };
      if (p === String(oldPwd || '')) return { ok: false, error: '新密码不能与原密码相同' };
      u.password = p;
      u.mustChange = false;
      u.pwdChangedAt = fmtNow();
      this.store.logAudit({ actor: u.name, role: u.role, action: '修改密码', target: 'user', targetId: u.id, result: '成功', after: '首登强制改密/自助改密' });
      this.store._commit({ type: 'auth:password' });
      return { ok: true };
    },

    /* 管理员重置：重置后再次强制改密 */
    resetPassword: function (userId, actor) {
      var u = this.store.userById(userId);
      if (!u) return { ok: false, error: '账号不存在' };
      u.password = DEFAULT_PWD;
      u.mustChange = true;
      u.fails = 0;
      u.lockedUntil = null;
      this.store.logAudit({ actor: actor || this.name(), role: this.role(), action: '重置密码', target: 'user', targetId: u.id, result: '成功', before: '', after: '重置为初始密码，需重新改密' });
      this.store._commit({ type: 'auth:reset' });
      return { ok: true, pwd: DEFAULT_PWD };
    }
  };

  /* ---------------- RBAC 守卫 ---------------- */
  var Guard = {
    can: function (cap) {
      var role = Auth.role();
      if (!role) return false;
      var list = CAPS[cap];
      if (!list) return false;
      return list.indexOf(role) > -1;
    },

    /* 越权即 403 + 审计留痕（AC-02） */
    require: function (cap) {
      if (this.can(cap)) return { ok: true };
      var u = Auth.me();
      Auth.store.logAudit({
        actor: u ? u.name : '匿名', role: u ? u.role : '',
        action: '越权拦截', target: 'api', targetId: 'cap:' + cap,
        result: '403 拒绝', before: '', after: '无权访问「' + (CAP_LABEL[cap] || cap) + '」'
      });
      return { ok: false, error: '无权访问该功能，如需开通请联系主管（403）' };
    },

    caps: function () {
      var self = this, out = [];
      Object.keys(CAPS).forEach(function (k) { if (self.can(k)) out.push(k); });
      return out;
    },

    /* 服务端模式下以 JWT 返回的能力矩阵为准，覆盖本地演示矩阵 */
    setCaps: function (list) {
      if (!Array.isArray(list)) return false;
      var role = Auth.role();
      if (!role) return false;
      Object.keys(CAPS).forEach(function (k) {
        CAPS[k] = CAPS[k].filter(function (r) { return r !== role; });
        if (list.indexOf(k) > -1) CAPS[k].push(role);
      });
      return true;
    },

    CAPS: CAPS,
    CAP_LABEL: CAP_LABEL
  };

  /* ---------------- 审计快捷入口 ---------------- */
  var Audit = {
    write: function (action, target, targetId, before, after, result) {
      var u = Auth.me();
      return Auth.store.logAudit({
        actorId: u ? u.id : null,
        actor: u ? u.name : '系统',
        role: u ? u.role : '',
        action: action, target: target, targetId: targetId,
        before: before, after: after,
        terminal: terminal(), result: result || '成功'
      });
    },
    /* 状态变更专用：自动记录前后值 */
    status: function (action, target, targetId, before, after) {
      return this.write(action, target, targetId, String(before), String(after));
    }
  };

  /* ---------------- 离线同步 ---------------- */
  var Sync = {
    online: true,
    listeners: [],

    init: function (store) {
      var self = this;
      this.store = store;
      this.online = global.navigator ? global.navigator.onLine !== false : true;
      if (global.addEventListener) {
        global.addEventListener('online', function () { self.setOnline(true); });
        global.addEventListener('offline', function () { self.setOnline(false); });
      }
      return this;
    },

    setOnline: function (v) {
      if (this.online === v) return;
      this.online = v;
      if (v) this.flush();
      this.listeners.forEach(function (fn) { try { fn(v); } catch (e) { /* noop */ } });
    },

    onChange: function (fn) { this.listeners.push(fn); },

    pending: function () {
      return (this.store.state.offlineQueue || []).filter(function (q) { return q.state === '待上传'; });
    },

    /* 离线暂存（断网时调用） */
    enqueue: function (op) {
      var u = Auth.me();
      return this.store.pushOffline(Object.assign({}, op, { by: u ? u.name : '' }));
    },

    flush: function () {
      var res = this.store.flushOffline();
      if (res.ok || res.conflict) {
        Monitor.noteOp();
        Audit.write('离线同步', 'sync', 'queue',
          this.pending().length + res.ok + ' 项待上传',
          '成功 ' + res.ok + ' 项' + (res.conflict ? ' · 冲突 ' + res.conflict + ' 项' : ''));
      }
      /* P0-2：同步失败（冲突）计入可观测性，不再让健康度永远绿灯 */
      if (res && res.conflict) Monitor.record('sync:fail', '离线同步产生 ' + res.conflict + ' 条冲突');
      return res;
    },

    conflicts: function () {
      return (this.store.state.conflicts || []).filter(function (c) { return c.resolution === '待裁决'; });
    }
  };

  /* ---------------- 监控指标（P0-2：真实可观测性） ----------------
     旧版 health 恒为 'healthy'、api5xx 恒为 0，是假指标：线上故障永远绿灯。
     现在：错误由 record() 计入环形缓冲；健康度由真实错误率/同步冲突/存储余量推导；
     存储余量优先用 navigator.storage.estimate()（真实配额），失败才回退估算并标注。 */
  var Monitor = {
    store: null,
    errors: [],          // 环形缓冲：{ at, kind, detail }，最多 60 条，只驻内存不落盘
    totalOps: 0,         // 累计被观测的操作数，用于算错误率
    storage: null,       // { usedMB, quotaMB, diskLeftPct, real:boolean }
    listeners: [],
    MAX_ERRORS: 60,

    init: function (store) {
      this.store = store;
      this._refreshStorage();
      return this;
    },

    /* 可观测性闭环：指标变化时通知 UI 重绘（不直接依赖 DOM） */
    onChange: function (fn) { this.listeners.push(fn); },
    _emit: function () {
      var self = this;
      this.listeners.forEach(function (fn) { try { fn(self.snapshot()); } catch (e) { /* noop */ } });
    },

    /* 统一错误钩子：AI 失败 / 同步失败 / 接口 5xx 都调这里 */
    record: function (kind, detail) {
      this.totalOps++;
      this.errors.push({
        at: Date.now(),
        kind: kind || 'unknown',
        detail: String(detail || '').slice(0, 300)
      });
      if (this.errors.length > this.MAX_ERRORS) this.errors.shift();
      this._emit();
    },

    /* 成功操作也计数，让错误率有分母 */
    noteOp: function () { this.totalOps++; },

    /* P0-3：token 用量台账（按调用累计，附粗略费用估算） */
    tokenLedger: null,
    recordTokens: function (scene, model, inTok, outTok) {
      if (!this.tokenLedger) {
        this.tokenLedger = { calls: 0, inputTokens: 0, outputTokens: 0, scenes: {}, byModel: {} };
      }
      var l = this.tokenLedger;
      inTok = Number(inTok) || 0;
      outTok = Number(outTok) || 0;
      l.calls++;
      l.inputTokens += inTok;
      l.outputTokens += outTok;
      if (!l.scenes[scene]) l.scenes[scene] = { calls: 0, input: 0, output: 0 };
      l.scenes[scene].calls++;
      l.scenes[scene].input += inTok;
      l.scenes[scene].output += outTok;
      if (!l.byModel[model]) l.byModel[model] = { calls: 0, input: 0, output: 0 };
      l.byModel[model].calls++;
      l.byModel[model].input += inTok;
      l.byModel[model].output += outTok;
      this.noteOp();
      this._emit();
    },

    /* 最近 5 分钟内的错误数 */
    _recentErrors: function (minutes) {
      var cutoff = Date.now() - (minutes || 5) * 60000;
      return this.errors.filter(function (e) { return e.at >= cutoff; }).length;
    },

    _api5xx: function () {
      var recent = this._recentErrors(5);
      var apiErrs = this.errors.filter(function (e) {
        return e.kind === 'ai:fail' || e.kind === 'api:5xx' || e.kind === 'sync:fail';
      });
      return Math.min(recent, apiErrs.length);
    },

    /* 存储配额：浏览器真实 API，异步回填；未回填前用 state 体积估算并标注 real=false */
    _refreshStorage: function () {
      var self = this;
      var nav = global.navigator;
      if (nav && nav.storage && typeof nav.storage.estimate === 'function') {
        try {
          nav.storage.estimate().then(function (est) {
            var usage = (est && est.usage) || 0;
            var quota = (est && est.quota) || 0;
            self.storage = {
              usedMB: Math.round(usage / 1024 / 1024 * 100) / 100,
              quotaMB: Math.round(quota / 1024 / 1024),
              diskLeftPct: quota > 0 ? Math.max(0, Math.round((1 - usage / quota) * 100)) : 100,
              real: true
            };
          }).catch(function () { /* 保留估算值 */ });
        } catch (e) { /* 保留估算值 */ }
      }
    },

    _fallbackStorage: function () {
      var size = 0;
      try { size = JSON.stringify(this.store.state).length; } catch (e) { size = 0; }
      var usedMB = Math.round(size / 1024 / 1024 * 100) / 100;
      var quotaMB = 5;
      return {
        usedMB: usedMB,
        quotaMB: quotaMB,
        diskLeftPct: Math.max(0, Math.round((1 - usedMB / quotaMB) * 100)),
        real: false
      };
    },

    snapshot: function () {
      var s = this.store.state;
      var q = (s.offlineQueue || []);
      var syncFailed = q.filter(function (x) { return x.state === '冲突'; }).length;
      var storage = this.storage || this._fallbackStorage();
      var api5xx = this._api5xx();
      var recentErrors = this._recentErrors(5);
      var errorRate = this.totalOps > 0 ? recentErrors / this.totalOps : 0;

      /* 健康度：有同步冲突或近期错误为 degraded；错误率高或存储告急为 critical */
      var health = 'healthy';
      if (errorRate > 0.1 || storage.diskLeftPct < 10) health = 'critical';
      else if (recentErrors > 0 || syncFailed > 0 || storage.diskLeftPct < 15) health = 'degraded';

      return {
        health: health,
        errorRate: Math.round(errorRate * 1000) / 1000,
        recentErrors: recentErrors,
        api5xx: api5xx,
        syncFailed: syncFailed,
        queuePending: q.filter(function (x) { return x.state === '待上传'; }).length,
        dataSizeMB: storage.usedMB,
        quotaMB: storage.quotaMB,
        storageReal: storage.real,
        diskLeftPct: storage.diskLeftPct,
        tokens: this.tokenLedger ? {
          calls: this.tokenLedger.calls,
          input: this.tokenLedger.inputTokens,
          output: this.tokenLedger.outputTokens
        } : { calls: 0, input: 0, output: 0 },
        alerts: buildAlerts(syncFailed, storage.diskLeftPct, api5xx, storage.real)
      };
    }
  };

  function buildAlerts(syncFailed, diskLeft, api5xx, storageReal) {
    var out = [];
    if (api5xx > 0) out.push({ level: 'high', text: '最近 5 分钟出现 ' + api5xx + ' 次调用失败，请查看审计与诊断记录' });
    if (syncFailed > 0) out.push({ level: 'warn', text: '同步冲突 ' + syncFailed + ' 条待裁决，请联系工程师处理' });
    if (diskLeft < 15) out.push({ level: 'high', text: '存储余量 ' + diskLeft + '% 低于 15%，请导出归档或扩容' + (storageReal ? '' : '（当前为估算值）') });
    return out;
  }

  /* ---------------- 工具 ---------------- */
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function fmtNow() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function terminal() {
    var ua = (global.navigator && global.navigator.userAgent) || '';
    var mobile = /Mobile|Android|iPhone/.test(ua);
    return mobile ? '移动端 · 车间 Wi-Fi' : 'PC · Chrome';
  }

  var API = {
    Auth: Auth, Guard: Guard, Audit: Audit, Sync: Sync, Monitor: Monitor,
    CAPS: CAPS, CAP_LABEL: CAP_LABEL, DEFAULT_PWD: DEFAULT_PWD,
    init: function (store) {
      Auth.init(store);
      Sync.init(store);
      Monitor.init(store);
      return API;
    }
  };

  global.CGServices = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
