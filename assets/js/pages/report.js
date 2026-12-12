/* =========================================================
   pages/report.js — 司机报修（移动端入口，FR-09）
   · 报修码 + 车号双重校验司机身份
   · 提交即生成 source='司机报修' 的待受理故障，并通知调度 / 工程师
   · 无网络时进入离线队列，回网自动补传（FR-11）
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;

  function store() { return global.App.store; }

  var POSITIONS = ['站台（上/下行）', '区间（隧道内）', '车辆段库内', '折返线'];
  var PHOTO_MAX = 5 * 1024 * 1024;      // 5MB
  var PHOTO_TYPES = ['image/jpeg', 'image/png'];

  /* 司机身份：报修码（6 位数字，班次内有效）+ 车号 */
  var REPORT_CODES = [
    { code: '830417', name: '周海涛', shift: '早班', crew: '乘务一队', line: '1号线' },
    { code: '830562', name: '林嘉怡', shift: '中班', crew: '乘务二队', line: '2号线' },
    { code: '830915', name: '马晓军', shift: '夜班', crew: '乘务一队', line: '1号线' }
  ];

  var lastTicket = null;
  var photos = [];
  var busy = false;

  /* ---------------- 车号校验 ---------------- */
  function vehicleOf(code) {
    var q = String(code || '').trim().toUpperCase();
    if (!q) return null;
    return store().vehicles().filter(function (v) {
      return String(v.code).toUpperCase() === q ||
        String(v.code).toUpperCase().replace(/-/g, '') === q.replace(/-/g, '');
    })[0] || null;
  }

  /* ---------------- 我的报修（本会话） ---------------- */
  function myReports() {
    var s = store();
    return s.state.offlineQueue.filter(function (q) {
      return q.objectType === 'fault' && q.payload && q.payload.source === '司机报修';
    });
  }

  /* ---------------- 提交 ---------------- */
  function submit(form) {
    if (busy) return;
    var d = UI.formData(form);
    var errs = {};

    var driver = REPORT_CODES.filter(function (r) { return r.code === String(d.reportCode || '').trim(); })[0];
    if (!driver) errs.reportCode = '报修码无效，请向调度台索取当日班次报修码';

    var v = vehicleOf(d.vehicleCode);
    if (!v) errs.vehicleCode = '车号不存在，请核对（如 01023A）';

    if (!String(d.symptom || '').trim()) errs.symptom = '请描述故障现象';
    else if (String(d.symptom).trim().length < 6) errs.symptom = '请至少描述 6 个字，便于工程师判断';

    if (!d.position) errs.position = '请选择当前位置';

    if (Object.keys(errs).length) {
      UI.setErrors(form, errs);
      return UI.toast('有 ' + Object.keys(errs).length + ' 项需要修正', 'warn');
    }
    UI.clearErrors(form);

    busy = true;
    var btn = form.querySelector('#report-submit');
    if (btn) { btn.disabled = true; btn.textContent = '提交中…'; }

    var online = S.Sync.online;
    var payload = {
      vehicleId: v.id, vehicleCode: v.code, system: d.system || '车辆其他',
      symptom: String(d.symptom).trim(),
      description: '位置：' + d.position + '；司机：' + driver.name + '（' + driver.crew + ' · ' + driver.shift + '）' +
        (d.description ? '；补充：' + d.description : ''),
      severity: d.severity || '中', source: '司机报修',
      occurredAt: UI.nowLocal().replace('T', ' '),
      position: d.position,
      reporter: driver.name, reporterCrew: driver.crew,
      photos: photos.slice()
    };

    if (!online) {
      /* 离线：入队暂存，回网自动补传 */
      var q = store().pushOffline({ op: 'create', objectType: 'fault', objectId: '', payload: payload });
      S.Audit.write('司机报修（离线暂存）', 'fault', q.id, '', v.code + ' · ' + payload.symptom.slice(0, 30), '待上传');
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '提交报修'; }
      lastTicket = { code: q.id, offline: true, vehicle: v.code, at: payload.occurredAt };
      photos = [];
      Router.render();
      UI.toast('当前离线，报修单已本地暂存，网络恢复后自动上传', 'warn', 4200);
      return;
    }

    var res = store().createFault(payload);
    if (!res.ok) {
      busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '提交报修'; }
      return UI.toast(res.error || '提交失败', 'danger');
    }

    var f = res.data;
    /* 通知调度（技术质量主管）与当班工程师 */
    store().notify('王敏', '司机报修待受理', f.code + ' · ' + v.code + ' · ' + payload.system + ' · ' + payload.severity + '级', '报修');
    var eng = store().state.users.filter(function (u) { return u.role === '检修工程师' && u.status === '启用'; })[0];
    if (eng) store().notify(eng.name, '司机报修待受理', f.code + ' · ' + v.code + ' · ' + payload.symptom.slice(0, 24), '报修');

    S.Audit.write('司机报修提交', 'fault', f.id, '',
      v.code + ' · ' + payload.system + ' · ' + payload.severity + '级 · ' + driver.name, '成功');

    busy = false;
    lastTicket = { code: f.code, id: f.id, offline: false, vehicle: v.code, at: payload.occurredAt, severity: payload.severity };
    photos = [];
    Router.render();
    UI.toast('报修成功，工单号 ' + f.code + '，调度已收到', 'ok', 3600);
  }

  /* ---------------- 页面 ---------------- */
  var ReportPage = {
    nav: 'report',
    title: '司机报修',
    subtitle: '司机在途发现异常，30 秒完成报修，自动进入故障闭环',

    render: function () {
      var s = store();
      var online = S.Sync.online;
      var pending = myReports().filter(function (q) { return q.state === '待上传'; });

      var driverOpts = REPORT_CODES.map(function (r) {
        return { value: r.code, label: r.code + ' · ' + r.name + ' · ' + r.shift };
      });

      var sysOpts = (global.CGStore.SYSTEMS || []).map(function (x) { return { value: x, label: x }; });

      var banner = online ? '' :
        '<div class="alert alert-warn mb-4">' + UI.icon('wifi-off') +
        '<div><b>当前处于离线模式</b><p>报修单会本地暂存并标记「待上传」，网络恢复后自动补传，不丢单。</p></div></div>';

      var ticketHtml = '';
      if (lastTicket) {
        ticketHtml = '<div class="card mb-4' + (lastTicket.offline ? ' is-offline-card' : '') + '">' +
          '<div class="card-head"><h3>' + (lastTicket.offline ? '已本地暂存' : '报修已受理') + '</h3>' +
          UI.badge(lastTicket.offline ? '待上传' : '待受理', lastTicket.offline ? 'warn' : 'info') + '</div>' +
          '<div class="kv-grid">' +
          '<div class="kv"><span>工单号</span><b>' + UI.esc(lastTicket.code) + '</b></div>' +
          '<div class="kv"><span>车号</span><b>' + UI.esc(lastTicket.vehicle) + '</b></div>' +
          '<div class="kv"><span>提交时间</span><b>' + UI.esc(lastTicket.at) + '</b></div>' +
          '<div class="kv"><span>下一步</span><b>' + (lastTicket.offline ? '回网自动上传' : '调度受理 → 派工处置') + '</b></div>' +
          '</div>' +
          (lastTicket.id ? '<div class="mt-3"><a class="btn btn-ghost" href="#/faults/' + lastTicket.id + '">查看工单详情 →</a></div>' : '') +
          '</div>';
      }

      var pendingHtml = pending.length ? '<div class="card mb-4"><div class="card-head"><h3>待上传（' + pending.length + '）</h3>' +
        '<button class="btn btn-ghost btn-sm" id="flush-now">立即同步</button></div>' +
        '<div class="stack gap-2">' + pending.map(function (q) {
          return '<div class="row-item"><span class="grow"><b>' + UI.esc(q.payload.vehicleCode) + '</b> · ' +
            UI.esc(String(q.payload.symptom).slice(0, 30)) + '</span>' +
            '<span class="muted-xs">' + UI.esc(q.at) + '</span>' + UI.badge('待上传', 'warn') + '</div>';
        }).join('') + '</div></div>' : '';

      return '<section class="stack" id="page-report">' + banner + ticketHtml + pendingHtml +
        '<div class="report-layout">' +
        /* 左：报修表单 */
        '<div class="card report-form-card">' +
        '<div class="card-head"><h3>填写报修</h3><span class="muted-xs">带 * 为必填</span></div>' +
        '<form id="report-form" novalidate>' +
        '<div class="field-row-2">' +
        UI.field({ name: 'reportCode', label: '报修码 *', required: true, placeholder: '6 位数字',
          hint: '由调度台按班次下发，用于校验司机身份' }) +
        UI.field({ name: 'vehicleCode', label: '车号 *', required: true, placeholder: '如 01023A',
          hint: '支持省略连字符' }) +
        '</div>' +
        '<div class="field-row-2">' +
        UI.field({ name: 'system', label: '疑似系统 *', type: 'select', required: true, options: sysOpts, value: '制动' }) +
        UI.field({ name: 'severity', label: '严重度 *', type: 'select', required: true,
          options: [
            { value: '高', label: '高 — 影响行车安全，需立即处置' },
            { value: '中', label: '中 — 影响服务，可维持运行' },
            { value: '低', label: '低 — 一般异常，可回段处理' }
          ], value: '中' }) +
        '</div>' +
        UI.field({ name: 'position', label: '当前位置 *', type: 'select', required: true,
          placeholder: '请选择位置', options: POSITIONS }) +
        UI.field({ name: 'symptom', label: '故障现象 *', required: true, className: 'col-span-2',
          placeholder: '例：制动施加后缓解缓慢，司机台显示 BC 压力不下降', rows: 2 }) +
        UI.field({ name: 'description', label: '补充说明', type: 'textarea', rows: 2, className: 'col-span-2',
          placeholder: '发生时的速度、载客情况、是否重复出现等' }) +
        '<div class="field col-span-2"><label>现场照片（选填）</label>' +
        '<div class="upload-zone" id="upload-zone">' +
        '<input type="file" id="photo-input" accept="image/jpeg,image/png" multiple hidden>' +
        '<button type="button" class="btn btn-ghost" id="pick-photo">' + UI.icon('camera') + ' 拍照 / 选择图片</button>' +
        '<span class="hint">jpg / png，单张 ≤ 5MB，最多 3 张</span>' +
        '</div><div class="thumb-row" id="thumb-row"></div></div>' +
        '</form>' +
        '<div class="form-actions">' +
        '<button class="btn btn-primary btn-lg" id="report-submit">提交报修</button>' +
        '<button class="btn" id="report-reset">重置</button>' +
        '<span class="sync-hint">' + (online ? UI.icon('check') + ' 网络正常，提交即入库' : UI.icon('wifi-off') + ' 离线，提交后进入待上传队列') + '</span>' +
        '</div></div>' +

        /* 右：司机提示 */
        '<div class="stack gap-3">' +
        '<div class="card"><div class="card-head"><h3>报修须知</h3></div>' +
        '<ol class="guide-list">' +
        '<li>先确保列车停在安全位置，再填写报修单。</li>' +
        '<li>报修码每班次更新，泄露后调度台可即时作废。</li>' +
        '<li>高危故障（走行部、制动、车门无法关闭）请同时使用车载电台呼叫调度。</li>' +
        '<li>报修单一经提交不可自行删除，如需撤销请联系调度台。</li>' +
        '</ol></div>' +
        '<div class="card"><div class="card-head"><h3>演示报修码</h3></div>' +
        '<div class="stack gap-2">' + REPORT_CODES.map(function (r) {
          return '<button type="button" class="demo-acc" data-code="' + r.code + '" data-veh="' +
            UI.esc((s.vehicles()[0] || {}).code || '') + '">' +
            '<b>' + r.code + '</b><span>' + r.name + ' · ' + r.crew + ' · ' + r.shift + '</span></button>';
        }).join('') + '</div>' +
        '<p class="hint mt-3">点击自动填入报修码与首个车号，可直接演示。</p></div>' +
        '</div>' +
        '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-report');
      if (!page) return;
      var form = page.querySelector('#report-form');
      photos = [];

      /* 演示报修码 */
      page.addEventListener('click', function (e) {
        var b = e.target.closest('[data-code]');
        if (!b) return;
        form.querySelector('[name="reportCode"]').value = b.getAttribute('data-code');
        var vc = form.querySelector('[name="vehicleCode"]');
        if (vc && !vc.value) vc.value = b.getAttribute('data-veh');
        UI.clearErrors(form);
        UI.toast('已填入演示司机信息', 'info', 1800);
      });

      /* 提交 */
      page.querySelector('#report-submit').addEventListener('click', function (e) {
        e.preventDefault();
        submit(form);
      });
      form.addEventListener('submit', function (e) { e.preventDefault(); submit(form); });

      /* 重置 */
      page.querySelector('#report-reset').addEventListener('click', function () {
        form.reset();
        photos = [];
        renderThumbs(page);
        UI.clearErrors(form);
      });

      /* 照片选择 */
      var input = page.querySelector('#photo-input');
      page.querySelector('#pick-photo').addEventListener('click', function () { input.click(); });
      input.addEventListener('change', function () {
        var files = Array.prototype.slice.call(input.files || []);
        files.forEach(function (f) {
          if (photos.length >= 3) return UI.toast('最多上传 3 张照片', 'warn');
          if (PHOTO_TYPES.indexOf(f.type) === -1) return UI.toast(f.name + ' 格式不支持，仅 jpg / png', 'warn');
          if (f.size > PHOTO_MAX) return UI.toast(f.name + ' 超过 5MB', 'warn');
          var reader = new FileReader();
          reader.onload = function () {
            photos.push({ name: f.name, size: f.size, data: reader.result });
            renderThumbs(page);
          };
          reader.readAsDataURL(f);
        });
        input.value = '';
      });

      page.addEventListener('click', function (e) {
        var rm = e.target.closest('[data-rm-photo]');
        if (!rm) return;
        photos.splice(Number(rm.getAttribute('data-rm-photo')), 1);
        renderThumbs(page);
      });

      /* 立即同步 */
      var flush = page.querySelector('#flush-now');
      if (flush) flush.addEventListener('click', function () {
        var r = store().flushOffline();
        S.Audit.write('手动触发离线同步', 'sync', 'offline', '待上传 ' + (r.ok + r.conflict), '成功 ' + r.ok + ' / 冲突 ' + r.conflict, '成功');
        UI.toast('同步完成：成功 ' + r.ok + ' 条，冲突 ' + r.conflict + ' 条', r.conflict ? 'warn' : 'ok');
        Router.render();
      });
    }
  };

  function renderThumbs(page) {
    var row = page.querySelector('#thumb-row');
    if (!row) return;
    if (!photos.length) { row.innerHTML = ''; return; }
    row.innerHTML = photos.map(function (p, i) {
      return '<div class="thumb"><img src="' + p.data + '" alt="' + UI.esc(p.name) + '">' +
        '<button type="button" class="thumb-x" data-rm-photo="' + i + '" aria-label="删除">×</button>' +
        '<span class="thumb-size">' + Math.round(p.size / 1024) + 'KB</span></div>';
    }).join('');
  }

  global.Pages = global.Pages || {};
  global.Pages.report = ReportPage;
})(typeof window !== 'undefined' ? window : globalThis);
