/* =========================================================
   app.js — v3.0 启动：登录门禁 → 角色裁剪 → 路由注册
   · 未登录只渲染登录页，业务页面不可达（FR-01）
   · 导航按 data-cap 裁剪，路由级 page.cap 二次拦截（FR-02）
   · 离线横幅 / 站内消息 / 用户菜单 / 角标统一在此维护
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;

  /* ---------------- 数据与服务 ---------------- */
  var store;
  try {
    store = CGStore.create(global.localStorage);
  } catch (e) {
    store = CGStore.create(null); // 隐私模式：内存存储，刷新后重置
  }
  S.init(store);

  /* ---------------- 服务端模式桥接（默认本地演示，不受影响） ---------------- */
  var API = global.CGAPI;
  var remote = !!(API && API.isRemote());

  if (remote) {
    var localLogin = S.Auth.login;
    S.Auth.login = function (account, password) {
      return API.login(account, password).then(function (sess) {
        return API.me().then(function () { return API.pull(store); })
          .then(function () { return API.pushQueue(store); })
          .then(function () {
            return { ok: true, mustChange: sess.mustChange, data: sess.user, remote: true };
          });
      }).catch(function (e) {
        return { ok: false, error: '服务端登录失败：' + e.message, remote: true };
      });
    };

    var localChange = S.Auth.changePassword;
    S.Auth.changePassword = function (oldPwd, newPwd, confirm) {
      if (newPwd !== confirm) return { ok: false, error: '两次输入的新密码不一致' };
      return API.request('POST', '/api/auth/change-password', {
        oldPassword: oldPwd, newPassword: newPwd
      }).then(function () {
        var me = S.Auth.me();
        if (me) { me.mustChange = false; S.Auth._write(S.Auth.session); }
        return { ok: true, remote: true };
      }).catch(function (e) { return { ok: false, error: e.message, remote: true }; });
    };

    var localLogout = S.Auth.logout;
    S.Auth.logout = function () { API.logout(); return localLogout.apply(this, arguments); };
  }

  var booted = false;

  global.App = {
    store: store,
    refresh: function () { Router.render(); },
    onLogin: onLogin,
    boot: boot
  };

  /* ---------------- 路由 ---------------- */
  var P = global.Pages;

  var ROUTES = [
    ['/home', P.home, null],
    ['/vehicles', P.vehicles, 'vehicle:view'],
    ['/vehicles/:id', P.vehicleDetail, 'vehicle:view'],
    ['/tasks', P.tasks, 'task:view'],
    ['/tasks/:id', P.taskDetail, 'task:view'],
    ['/faults', P.faults, 'fault:view'],
    ['/faults/:id', P.faultDetail, 'fault:view'],
    ['/report', P.report, 'fault:report'],
    ['/diagnosis', P.diagnosis, 'diagnosis:run'],
    ['/diagnosis/:id', P.diagnosisDetail, 'diagnosis:run'],
    ['/kb', P.kb, 'kb:view'],
    ['/kb/:id', P.kbDetail, 'kb:view'],
    ['/records', P.records, 'record:view'],
    ['/records/:id', P.recordDetail, 'record:view'],
    ['/stats', P.stats, 'report:view'],
    ['/console', P.console, null],
    ['/console/:tab', P.console, null],
    ['/settings', P.settings, null]
  ];

  ROUTES.forEach(function (r) {
    if (!r[1]) return;
    if (r[2]) r[1].cap = r[2];
    Router.add(r[0], r[1]);
  });

  Router.notFound({
    nav: '',
    title: '页面不存在',
    subtitle: '',
    render: function () {
      return '<div class="card">' + UI.empty('alert', '页面不存在', '链接可能已失效，请从左侧导航重新进入',
        '<a class="btn btn-primary mt-3" href="#/home">返回首页</a>') + '</div>';
    }
  });

  /* ---------------- 启动流程 ---------------- */
  function boot() {
    var me = S.Auth.me();
    if (!S.Auth.isLoggedIn() || !me) {
      if (me && me.status !== '启用') S.Auth.logout();
      P.login.render();
      return;
    }
    if (me.status !== '启用') {
      S.Auth.logout();
      P.login.render();
      UI.toast('账号已停用，请联系系统管理员', 'danger', 4200);
      return;
    }
    if (me.mustChange) {
      /* 首登未改密：卡在登录页强制改密，不得进入业务界面 */
      P.login.render();
      P.login.renderChangePwd(me);
      return;
    }
    enterApp();
  }

  function enterApp() {
    var g = document.getElementById('auth-gate');
    if (g) { g.hidden = true; g.innerHTML = ''; }
    document.body.classList.remove('auth-locked');
    applyCaps();
    paintIdentity();
    syncBadges();
    paintMonitor();
    if (!booted) {
      booted = true;
      Router.start();
    } else {
      Router.render();
    }
  }

  function onLogin() {
    S.Audit.write('登录成功', 'auth', (S.Auth.me() || {}).id, '未登录', '已进入系统', '成功');
    enterApp();
  }

  /* ---------------- 导航裁剪（FR-02） ---------------- */
  function applyCaps() {
    /* data-cap     单一能力，具备才显示
       data-cap-any 逗号分隔的一组能力，任一具备即显示
       （用于运营中心这类「下面还有细分权限」的聚合入口，
        否则会出现功能能用但入口被藏起来的断链） */
    Array.prototype.forEach.call(document.querySelectorAll('[data-cap]'), function (el) {
      el.hidden = !S.Guard.can(el.getAttribute('data-cap'));
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-cap-any]'), function (el) {
      var list = String(el.getAttribute('data-cap-any') || '').split(',');
      var ok = list.some(function (c) { return S.Guard.can(String(c).trim()); });
      el.hidden = !ok;
    });

    /* 分组标题：整组都不可见时一并隐藏 */
    Array.prototype.forEach.call(document.querySelectorAll('.nav-group'), function (title) {
      var n = title.nextElementSibling;
      var any = false;
      while (n && !n.classList.contains('nav-group')) {
        if (n.classList.contains('nav-item') && !n.hidden) { any = true; break; }
        n = n.nextElementSibling;
      }
      title.hidden = !any;
    });
  }

  /* ---------------- 身份展示 ---------------- */
  function paintIdentity() {
    var me = S.Auth.me() || {};
    var initial = String(me.name || '?').slice(0, 1);

    var av = document.getElementById('user-avatar');
    if (av) av.textContent = initial;
    var nm = document.getElementById('user-name');
    if (nm) nm.textContent = me.name || '未登录';
    var rl = document.getElementById('user-role');
    if (rl) rl.textContent = me.role || '—';
    var dn = document.getElementById('drop-name');
    if (dn) dn.textContent = me.name || '—';
    var di = document.getElementById('drop-info');
    if (di) di.textContent = (me.account || '') + ' · ' + (me.team || '') + ' · ' + (me.line || '');

    var chip = document.getElementById('role-chip');
    if (chip) {
      chip.hidden = false;
      chip.textContent = me.role || '';
      chip.setAttribute('data-role', String(me.role || ''));
      chip.title = '当前登录身份，权限由角色决定';
    }
    if (av) av.setAttribute('data-role', String(me.role || ''));
  }

  /* ---------------- 站内消息 ---------------- */
  function unread() { return store.unreadNotif(S.Auth.name()); }

  function paintNotif() {
    var dot = document.getElementById('notif-dot');
    var list = unread();
    if (dot) dot.hidden = list.length === 0;
    var btn = document.getElementById('notif-btn');
    if (btn) btn.setAttribute('aria-label', '站内消息，' + list.length + ' 条未读');
  }

  function openNotif() {
    var list = unread();
    var s = store;
    var all = s.state.notifications.filter(function (n) {
      return n.to === S.Auth.name() || n.to === '全员';
    }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }).slice(0, 20);

    var body = all.length ? '<div class="notif-list">' + all.map(function (n) {
      return '<button class="notif-item' + (n.read ? '' : ' is-unread') + '" data-notif="' + n.id + '">' +
        '<span class="notif-kind">' + UI.esc(n.kind || '系统') + '</span>' +
        '<span class="grow"><b>' + UI.esc(n.title) + '</b><p>' + UI.esc(n.body || '') + '</p></span>' +
        '<span class="muted-xs">' + UI.esc(String(n.at || '').slice(5, 16)) + '</span></button>';
    }).join('') + '</div>'
      : '<div class="empty">' + UI.icon('bell') + '<b>暂无站内消息</b><p>派工、审核、交接班等事件会推送到这里</p></div>';

    UI.modal({
      title: '站内消息',
      subtitle: list.length ? list.length + ' 条未读' : '全部已读',
      body: body,
      footer: '<button class="btn" data-modal-close>关闭</button>' +
        (all.length ? '<button class="btn btn-primary" id="notif-readall">全部标为已读</button>' : ''),
      onMount: function (el, close) {
        el.addEventListener('click', function (e) {
          var b = e.target.closest('[data-notif]');
          if (!b) return;
          store.markNotifRead(b.getAttribute('data-notif'));
          b.classList.remove('is-unread');
          paintNotif();
        });
        var ra = el.querySelector('#notif-readall');
        if (ra) ra.addEventListener('click', function () {
          all.forEach(function (n) { store.markNotifRead(n.id); });
          paintNotif();
          close();
          UI.toast('已全部标为已读', 'ok');
        });
      }
    });
  }

  /* ---------------- 侧边栏（移动端） ---------------- */
  var sidebar = document.getElementById('sidebar');
  var scrim = document.getElementById('scrim');
  var menuBtn = document.getElementById('menu-btn');

  function closeDrawer() {
    if (!sidebar) return;
    sidebar.classList.remove('is-open');
    if (scrim) scrim.hidden = true;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  function openDrawer() {
    sidebar.classList.add('is-open');
    if (scrim) scrim.hidden = false;
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
  }

  if (menuBtn) {
    menuBtn.addEventListener('click', function () {
      if (sidebar.classList.contains('is-open')) closeDrawer();
      else openDrawer();
    });
  }
  if (scrim) scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeDrawer(); closeDrop(); }
  });

  Router.onChange(function () { closeDrawer(); closeDrop(); syncBadges(); paintNotif(); });

  /* ---------------- 用户菜单 ---------------- */
  var drop = document.getElementById('user-drop');
  var userBtn = document.getElementById('user-btn');

  function closeDrop() {
    if (!drop) return;
    drop.hidden = true;
    if (userBtn) userBtn.setAttribute('aria-expanded', 'false');
  }

  if (userBtn) {
    userBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = drop.hidden;
      drop.hidden = !willOpen;
      userBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
  }
  document.addEventListener('click', function (e) {
    if (!e.target.closest('#user-menu')) closeDrop();
  });

  var logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      UI.confirm({
        title: '确认退出登录？',
        message: '退出后需重新输入工号与密码；未同步的离线数据仍保留在本机队列中。',
        confirmText: '退出登录',
        danger: true,
        onOk: function () {
          S.Auth.logout();
          S.Audit.write('退出登录', 'auth', '', '已登录', '已退出', '成功');
          closeDrop();
          booted = false;
          P.login.render();
        }
      });
    });
  }

  var pwdBtn = document.getElementById('change-pwd');
  if (pwdBtn) {
    pwdBtn.addEventListener('click', function () {
      closeDrop();
      openChangePwd();
    });
  }

  function openChangePwd() {
    UI.modal({
      title: '修改密码',
      size: 'sm',
      body: '<form id="pw-form" novalidate>' +
        UI.field({ name: 'oldPwd', label: '当前密码', type: 'password', required: true }) +
        UI.field({ name: 'newPwd', label: '新密码', type: 'password', required: true, placeholder: '≥8 位，含字母与数字' }) +
        UI.field({ name: 'confirm', label: '确认新密码', type: 'password', required: true }) +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="pw-ok">保存</button>',
      onMount: function (el, close) {
        el.querySelector('#pw-ok').addEventListener('click', function () {
          var f = el.querySelector('#pw-form');
          var res = S.Auth.changePassword(f.elements.oldPwd.value, f.elements.newPwd.value, f.elements.confirm.value);
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('修改密码', 'user', (S.Auth.me() || {}).id, '—', '自主修改', '成功');
          UI.toast('密码已更新', 'ok');
          close();
        });
      }
    });
  }

  /* ---------------- 离线 / 健康状态（FR-11） ---------------- */
  var offlineBar = document.getElementById('offline-bar');
  var retryBtn = document.getElementById('retry-sync');

  function paintOffline() {
    if (!offlineBar) return;
    offlineBar.hidden = S.Sync.online;
  }

  if (retryBtn) {
    retryBtn.addEventListener('click', function () {
      var r = store.flushOffline();
      if (r.ok || r.conflict) {
        S.Audit.write('手动同步离线队列', 'sync', 'offline',
          '待上传', '成功 ' + r.ok + ' / 冲突 ' + r.conflict, r.conflict ? '告警' : '成功');
        UI.toast('同步完成：成功 ' + r.ok + ' 条' + (r.conflict ? '，冲突 ' + r.conflict + ' 条待裁决' : ''),
          r.conflict ? 'warn' : 'ok');
        Router.render();
      } else {
        UI.toast('没有待上传的数据', 'info');
      }
    });
  }

  if (S.Sync.onChange) {
    S.Sync.onChange(function () {
      paintOffline();
      if (S.Sync.online) UI.toast('网络已恢复，正在同步离线数据', 'ok');
    });
  }
  /* P0-2：可观测性闭环——指标变化自动刷新顶栏健康状态 */
  if (S.Monitor.onChange) S.Monitor.onChange(function () { paintMonitor(); });

  function paintMonitor() {
    var snap = S.Monitor.snapshot();
    var dot = document.getElementById('health-dot');
    var txt = document.getElementById('health-text');
    var queued = snap.queuePending;
    /* P0-2：健康度取真实指标，不再只看在线状态和空数组 */
    var dotClass = snap.health === 'critical' ? 'dot-danger'
      : (snap.health === 'degraded' || !S.Sync.online ? 'dot-warn' : 'dot-ok');
    if (dot) dot.className = 'dot ' + dotClass;
    if (txt) {
      if (!S.Sync.online) txt.textContent = '离线模式 · 待上传 ' + queued + ' 条';
      else if (snap.health === 'critical') txt.textContent = '异常 · 近 5 分钟 ' + snap.recentErrors + ' 次失败';
      else if (snap.health === 'degraded') txt.textContent = '降级 · ' + snap.api5xx + ' 次失败 / ' + snap.syncFailed + ' 冲突';
      else txt.textContent = queued ? '正常 · 待上传 ' + queued + ' 条' : '数据服务正常';
    }
  }

  /* ---------------- 角标 / 演示标记 ---------------- */
  function setCount(sel, n) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-count="' + sel + '"]'), function (el) {
      if (el.classList.contains('tab-dot')) {
        el.hidden = n === 0;
      } else {
        el.textContent = n;
        el.setAttribute('data-zero', n === 0 ? '1' : '0');
      }
    });
  }

  function syncBadges() {
    var st = store.stats();
    setCount('tasksPending', st.taskPending);
    setCount('faultsOpen', (st.faultPending || 0) + (st.faultDoing || 0));
    setCount('kbPending', st.kbPending);

    var chip = document.getElementById('demo-chip');
    if (chip) chip.hidden = !st.demo;

    var meta = document.getElementById('foot-meta');
    if (meta) {
      meta.textContent = '车辆 ' + st.vehicleTotal + ' · 任务 ' + st.taskTotal +
        ' · 故障 ' + st.faultTotal + ' · 记录 ' + st.recordsTotal + (st.demo ? ' · 演示数据' : '');
    }

    var storageEl = document.getElementById('sidebar-storage');
    if (storageEl) {
      storageEl.textContent = st.demo ? '服务端存储 · 演示数据' : '服务端存储 · 已同步';
    }
    paintNotif();
    paintMonitor();
  }

  /* ---------------- 全局搜索 ---------------- */
  var input = document.getElementById('global-search-input');
  var results = document.getElementById('global-search-results');
  var searchIndex = [];

  function buildSearch(q) {
    var s = store;
    var kw = q.trim().toLowerCase();
    if (!kw) return [];
    var out = [];

    s.vehicles().forEach(function (v) {
      if ([v.code, v.line, v.depot, v.type].join(' ').toLowerCase().indexOf(kw) > -1) {
        out.push({ group: '车辆', icon: 'train', title: v.code + ' · ' + v.type, sub: v.line + ' · ' + v.status, href: '#/vehicles/' + v.id });
      }
    });
    s.tasks().forEach(function (t) {
      if ([t.code, t.title, t.assignee].join(' ').toLowerCase().indexOf(kw) > -1) {
        out.push({ group: '检修任务', icon: 'clipboard', title: t.title, sub: t.code + ' · ' + t.status, href: '#/tasks/' + t.id });
      }
    });
    s.faults().forEach(function (f) {
      if ([f.code, f.symptom, f.assignee, f.system].join(' ').toLowerCase().indexOf(kw) > -1) {
        out.push({ group: '故障单', icon: 'alert', title: f.symptom.slice(0, 26), sub: f.code + ' · ' + f.status, href: '#/faults/' + f.id });
      }
    });
    s.kb().forEach(function (k) {
      if ([k.id, k.code, k.name, k.symptom, (k.tags || []).join(' ')].join(' ').toLowerCase().indexOf(kw) > -1) {
        out.push({ group: '知识库', icon: 'book', title: k.name, sub: k.system + ' · ' + k.code, href: '#/kb/' + encodeURIComponent(k.id) });
      }
    });
    s.records().forEach(function (r) {
      if ([r.code, r.taskTitle, r.inspector].join(' ').toLowerCase().indexOf(kw) > -1) {
        out.push({ group: '检修记录', icon: 'file', title: r.taskTitle || r.code, sub: r.code + ' · ' + r.date, href: '#/records/' + r.id });
      }
    });

    /* 全局搜索同样只检索已发布知识，并计入命中率埋点 */
    store.metricSearch(out.length > 0);
    return out.slice(0, 12);
  }

  function renderResults(list) {
    if (!list.length) {
      results.innerHTML = '<div class="gs-empty">没有找到匹配内容</div>';
      results.hidden = false;
      return;
    }
    var html = '';
    var lastGroup = '';
    list.forEach(function (r) {
      if (r.group !== lastGroup) {
        html += '<div class="gs-group">' + r.group + '</div>';
        lastGroup = r.group;
      }
      html += '<a class="gs-item" href="' + r.href + '">' + UI.icon(r.icon) +
        '<span class="grow">' + UI.esc(r.title) + '</span>' +
        '<span class="gs-sub">' + UI.esc(r.sub) + '</span></a>';
    });
    results.innerHTML = html;
    results.hidden = false;
    searchIndex = list;
  }

  if (input && results) {
    var doSearch = UI.debounce(function () {
      var q = input.value;
      if (!q.trim()) { results.hidden = true; return; }
      if (!S.Auth.isLoggedIn()) { results.hidden = true; return; }
      renderResults(buildSearch(q));
    }, 160);

    input.addEventListener('input', doSearch);
    input.addEventListener('focus', function () {
      if (input.value.trim()) doSearch();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { results.hidden = true; input.blur(); }
      if (e.key === 'Enter' && searchIndex.length) {
        e.preventDefault();
        location.hash = searchIndex[0].href.replace('#', '');
        results.hidden = true;
        input.blur();
      }
    });
    results.addEventListener('click', function () {
      results.hidden = true;
      input.value = '';
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#global-search')) results.hidden = true;
    });
  }

  /* ---------------- 全局事件 ---------------- */
  store.subscribe(function () { syncBadges(); });
  window.addEventListener('online', function () { S.Sync.setOnline(true); });
  window.addEventListener('offline', function () {
    S.Sync.setOnline(false);
    UI.toast('网络已断开，已切换离线模式', 'warn');
  });

  if (document.getElementById('notif-btn')) {
    document.getElementById('notif-btn').addEventListener('click', openNotif);
  }

  /* ---------------- 启动 ---------------- */
  S.Sync.setOnline(navigator.onLine !== false);
  paintOffline();
  if (remote && API.token()) {
    API.me().then(function () { return API.pull(store); })
      .then(function () { return API.pushQueue(store); })
      .catch(function (e) { console.warn('[api] 启动同步失败，已保留本地数据：', e.message); })
      .then(boot);
  } else {
    boot();
  }

  /* 首次访问提示（仅演示数据时，且只提示一次） */
  try {
    var TOAST_FLAG = 'cg-ai-mro:demo-hint-shown';
    if (S.Auth.isLoggedIn() && store.stats().demo && !global.localStorage.getItem(TOAST_FLAG)) {
      global.localStorage.setItem(TOAST_FLAG, '1');
      setTimeout(function () {
        UI.toast('当前为演示数据，可在「系统设置」中清空并录入真实数据', 'info', 4800);
      }, 1400);
    }
  } catch (e) { /* 隐私模式忽略 */ }
})(typeof window !== 'undefined' ? window : globalThis);
