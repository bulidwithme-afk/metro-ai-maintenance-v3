/* =========================================================
   pages/records.js — 检修记录：查询 / 详情 / 编辑 / PDF 导出
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;

  function store() { return global.App.store; }

  var filter = { q: '', vehicle: '全部', result: '全部', from: '', to: '' };

  /* ---------------- 编辑 ---------------- */
  function openRecordForm(rec) {
    var body = '<form id="record-form" novalidate><div class="form-grid">' +
      UI.field({ name: 'date', label: '检修日期', type: 'date', required: true, value: rec.date }) +
      UI.field({ name: 'inspector', label: '检修人', required: true, value: rec.inspector }) +
      UI.field({ name: 'result', label: '检查结果', type: 'select', required: true, options: ['合格', '部分合格', '不合格'], value: rec.result }) +
      UI.field({ name: 'durationHours', label: '检修工时（小时）', type: 'number', min: 0, step: 0.5, value: rec.durationHours }) +
      UI.field({ name: 'items', label: '检查项目与结果', type: 'textarea', className: 'col-span-2', rows: 4, value: rec.items }) +
      UI.field({ name: 'handling', label: '处理情况', type: 'textarea', className: 'col-span-2', rows: 3, value: rec.handling }) +
      UI.field({ name: 'conclusion', label: '最终结论', type: 'textarea', className: 'col-span-2', rows: 2, value: rec.conclusion }) +
      '</div></form>';

    UI.modal({
      title: '编辑检修记录 ' + rec.code,
      subtitle: '记录与任务、车辆保持关联，编号不可修改',
      body: body,
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="record-submit">保存修改</button>',
      onMount: function (el, close) {
        var form = el.querySelector('#record-form');
        el.querySelector('#record-submit').addEventListener('click', function () {
          var data = UI.formData(form);
          var errors = {};
          if (!data.date) errors.date = '请选择检修日期';
          if (!String(data.inspector || '').trim()) errors.inspector = '请填写检修人';
          if (!String(data.items || '').trim()) errors.items = '请填写检查项目与结果';
          if (Object.keys(errors).length) { UI.setErrors(form, errors); return; }
          data.id = rec.id;
          data.itemPass = rec.itemPass;
          data.itemFail = rec.itemFail;
          store().saveRecord(data);
          UI.toast('检修记录已更新', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  function confirmDelete(rec) {
    UI.confirm({
      title: '删除检修记录 ' + rec.code,
      html: '删除后该记录将从车辆档案与统计中移除。<br><br>' +
        '<b>注意：</b>关联的检修任务不会被删除，但会失去这条归档记录。',
      confirmText: '确认删除', danger: true
    }).then(function (ok) {
      if (!ok) return;
      store().deleteRecord(rec.id);
      UI.toast('检修记录已删除', 'ok');
      Router.render();
    });
  }

  /* ---------------- 列表 ---------------- */
  function getFiltered() {
    var s = store();
    var q = filter.q.trim().toLowerCase();
    return s.records().filter(function (r) {
      if (filter.vehicle !== '全部' && r.vehicleId !== filter.vehicle) return false;
      if (filter.result !== '全部' && r.result !== filter.result) return false;
      if (filter.from && (r.date || '') < filter.from) return false;
      if (filter.to && (r.date || '') > filter.to) return false;
      if (!q) return true;
      var v = s.vehicleById(r.vehicleId);
      return [r.code, r.taskTitle, r.inspector, r.conclusion, r.handling, v ? v.code : ''].join(' ').toLowerCase().indexOf(q) > -1;
    }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }

  function tableHtml() {
    var s = store();
    var rows = getFiltered();
    if (!rows.length) return UI.empty('file', '没有匹配的检修记录', '调整筛选条件，或完成一个检修任务以生成记录');
    return '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>记录编号</th><th>车辆</th><th>检修任务</th><th>检修日期</th><th>检修人</th><th>检查项</th><th>结果</th><th class="col-actions">操作</th>' +
      '</tr></thead><tbody>' + rows.map(function (r) {
        var v = s.vehicleById(r.vehicleId);
        return '<tr class="is-clickable" data-href="#/records/' + r.id + '">' +
          '<td class="mono">' + UI.esc(r.code) + '</td>' +
          '<td><b class="mono">' + UI.esc(v ? v.code : '—') + '</b><div class="fs-xs muted">' + UI.esc(v ? v.line : '') + '</div></td>' +
          '<td>' + UI.esc(r.taskTitle || '—') + '</td>' +
          '<td class="mono fs-sm">' + UI.day(r.date) + '</td>' +
          '<td>' + UI.esc(r.inspector || '—') + '</td>' +
          '<td>' + r.itemPass + '/' + r.itemTotal + ' 合格</td>' +
          '<td>' + UI.badge(r.result) + '</td>' +
          '<td class="col-actions">' +
            '<button class="btn btn-sm btn-ghost" data-act="view" data-id="' + r.id + '">查看</button>' +
            '<button class="btn btn-sm btn-ghost" data-act="del" data-id="' + r.id + '" style="color:#ff9aa3">删除</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function refreshTable() {
    var box = document.getElementById('record-table');
    if (box) box.innerHTML = tableHtml();
    var c = document.getElementById('record-count');
    if (c) c.innerHTML = '共 <b>' + getFiltered().length + '</b> 条记录';
  }

  var RecordsPage = {
    nav: 'records',
    title: '检修记录',
    subtitle: '历史检修记录查询、详情与报告导出',

    render: function () {
      filter.q = '';
      filter.vehicle = '全部';
      filter.result = '全部';
      filter.from = '';
      filter.to = '';

      var s = store();
      var st = s.stats();
      var vehicleOpts = [{ value: '全部', label: '全部车辆' }].concat(s.vehicles().map(function (v) {
        return { value: v.id, label: v.code };
      }));

      var toolbar = '<div class="toolbar">' +
        '<div class="field grow"><label for="rq">关键词</label><input class="input" id="rq" placeholder="记录编号 / 任务 / 检修人"></div>' +
        '<div class="field"><label for="rvehicle">车辆</label><select class="select" id="rvehicle">' +
          vehicleOpts.map(function (o) { return '<option value="' + o.value + '">' + UI.esc(o.label) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="rresult">结果</label><select class="select" id="rresult">' +
          ['全部', '合格', '部分合格', '不合格'].map(function (x) { return '<option>' + x + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="rfrom">日期起</label><input class="input" type="date" id="rfrom"></div>' +
        '<div class="field"><label for="rto">日期止</label><input class="input" type="date" id="rto"></div>' +
        '<button class="btn btn-outline" id="rreset">重置</button>' +
        '</div>';

      var summary = '<div class="row-wrap" style="justify-content:space-between">' +
        '<span class="result-count" id="record-count">共 <b>' + st.recordsTotal + '</b> 条记录</span>' +
        '<div class="row-wrap">' +
          '<span class="chip">本月 ' + st.recordsThisMonth + ' 条</span>' +
          '<span class="chip">关联任务 ' + s.tasks().filter(function (t) { return t.status === '已完成'; }).length + ' 项</span>' +
        '</div></div>';

      return '<section class="stack" id="page-records">' + toolbar + summary +
        '<div id="record-table">' + tableHtml() + '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-records');
      if (!page) return;
      var q = page.querySelector('#rq');
      var veh = page.querySelector('#rvehicle');
      var res = page.querySelector('#rresult');
      var from = page.querySelector('#rfrom');
      var to = page.querySelector('#rto');

      q.addEventListener('input', UI.debounce(function () { filter.q = q.value; refreshTable(); }, 160));
      veh.addEventListener('change', function () { filter.vehicle = veh.value; refreshTable(); });
      res.addEventListener('change', function () { filter.result = res.value; refreshTable(); });
      from.addEventListener('change', function () { filter.from = from.value; refreshTable(); });
      to.addEventListener('change', function () { filter.to = to.value; refreshTable(); });
      page.querySelector('#rreset').addEventListener('click', function () {
        q.value = ''; veh.value = '全部'; res.value = '全部'; from.value = ''; to.value = '';
        filter = { q: '', vehicle: '全部', result: '全部', from: '', to: '' };
        refreshTable();
      });

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        var row = e.target.closest('[data-href]');
        if (btn) {
          e.stopPropagation();
          var id = btn.getAttribute('data-id');
          var rec = store().recordById(id);
          if (!rec) return;
          if (btn.getAttribute('data-act') === 'view') Router.go('/records/' + id);
          if (btn.getAttribute('data-act') === 'del') confirmDelete(rec);
          return;
        }
        if (row) Router.go(row.getAttribute('data-href').replace('#', ''));
      });
    }
  };

  /* ---------------- 详情 ---------------- */
  function itemsTable(items) {
    var list = String(items || '').split('；').filter(Boolean);
    if (!list.length) return '<p class="fs-sm muted">无检查项记录</p>';
    return '<div class="table-wrap"><table class="table table-compact"><thead><tr><th style="width:44px">#</th><th>检查项目</th><th style="width:96px">结果</th></tr></thead><tbody>' +
      list.map(function (line, i) {
        var idx = line.lastIndexOf('：');
        var name = idx > -1 ? line.slice(0, idx) : line;
        var val = idx > -1 ? line.slice(idx + 1) : '';
        return '<tr><td>' + (i + 1) + '</td><td>' + UI.esc(name) + '</td><td>' +
          (val ? UI.badge(val) : '<span class="muted">—</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  var RecordDetailPage = {
    nav: 'records',
    title: function (ctx) {
      var r = store().recordById(ctx.params.id);
      return r ? '检修记录 ' + r.code : '检修记录';
    },
    subtitle: '记录详情与报告导出',

    render: function (ctx) {
      var s = store();
      var r = s.recordById(ctx.params.id);
      if (!r) return '<div class="card">' + UI.empty('alert', '记录不存在', '可能已被删除', '<a class="btn btn-primary mt-3" href="#/records">返回检修记录</a>') + '</div>';
      var v = s.vehicleById(r.vehicleId);
      var t = r.taskId ? s.taskById(r.taskId) : null;

      var hero = '<div class="detail-hero">' +
        '<span class="dh-avatar">' + UI.icon('file') + '</span>' +
        '<div class="grow"><h2>' + UI.esc(r.taskTitle || r.code) + UI.badge(r.result) + '</h2>' +
          '<div class="dh-sub">' + UI.esc(r.code) + ' · ' + UI.day(r.date) + ' · 检修人 ' + UI.esc(r.inspector || '—') +
          ' · 车辆 ' + (v ? '<a href="#/vehicles/' + v.id + '" style="color:#7fe3ff">' + UI.esc(v.code) + '</a>' : '—') + '</div></div>' +
        '<div class="dh-actions">' +
          '<button class="btn btn-sm btn-primary" data-act="print">' + UI.icon('pdf') + '导出 PDF</button>' +
          '<button class="btn btn-sm btn-outline" data-act="edit">' + UI.icon('edit') + '编辑</button>' +
          (t ? '<a class="btn btn-sm btn-outline" href="#/tasks/' + t.id + '">关联任务</a>' : '') +
          '<button class="btn btn-sm btn-danger" data-act="del">' + UI.icon('trash') + '删除</button>' +
        '</div>' +
      '</div>';

      var body = '<div class="card print-area" id="record-print">' +
        '<div class="between" style="margin-bottom:14px">' +
          '<div><h3 style="font-size:16px">车辆检修记录</h3>' +
          '<p class="fs-xs muted" style="margin-top:3px">记录编号 ' + UI.esc(r.code) + ' · ' +
          UI.esc(v ? v.code + ' · ' + v.type + ' · ' + v.line : '') + '</p></div>' +
          '<span class="badge badge-plain" style="border:1px solid #888">' + UI.esc(r.result) + '</span>' +
        '</div>' +
        '<dl class="kv-grid">' +
          '<div class="kv"><dt>车辆编号</dt><dd class="mono">' + UI.esc(v ? v.code : '—') + '</dd></div>' +
          '<div class="kv"><dt>检修任务</dt><dd>' + UI.esc(r.taskTitle || '—') + '</dd></div>' +
          '<div class="kv"><dt>任务编号</dt><dd class="mono">' + UI.esc(t ? t.code : '—') + '</dd></div>' +
          '<div class="kv"><dt>检修日期</dt><dd class="mono">' + UI.day(r.date) + '</dd></div>' +
          '<div class="kv"><dt>检修人</dt><dd>' + UI.esc(r.inspector || '—') + '</dd></div>' +
          '<div class="kv"><dt>检修工时</dt><dd class="mono">' + (r.durationHours || '—') + ' h</dd></div>' +
          '<div class="kv"><dt>检查项</dt><dd class="mono">' + r.itemTotal + ' 项 · 合格 ' + r.itemPass + ' · 不合格 ' + r.itemFail + '</dd></div>' +
          '<div class="kv"><dt>所属车辆段</dt><dd>' + UI.esc(v ? v.depot : '—') + '</dd></div>' +
        '</dl>' +
        '<div class="divider"></div>' +
        '<h4 class="card-title" style="font-size:13px;margin-bottom:8px">检查项目与结果</h4>' +
        itemsTable(r.items) +
        '<div class="divider"></div>' +
        '<h4 class="card-title" style="font-size:13px;margin-bottom:8px">处理情况</h4>' +
        '<p class="fs-sm dim" style="line-height:1.8">' + UI.esc(r.handling || '—') + '</p>' +
        '<h4 class="card-title" style="font-size:13px;margin:14px 0 8px">最终结论</h4>' +
        '<p class="fs-sm dim" style="line-height:1.8">' + UI.esc(r.conclusion || '—') + '</p>' +
        '<p class="fs-xs muted mt-4">归档时间 ' + UI.esc(r.createdAt || '') + ' · 本记录由检修任务自动归档生成</p>' +
      '</div>';

      var side = '<div class="stack">' +
        '<div class="card">' + UI.cardHead('结果分布', '', '', 'chart') +
          '<div class="between"><span class="fs-sm muted">合格项</span><b class="mono">' + r.itemPass + '</b></div>' +
          '<div class="progress mt-2" data-tone="ok"><i style="width:' + (r.itemTotal ? Math.round(r.itemPass / r.itemTotal * 100) : 0) + '%"></i></div>' +
          '<div class="between mt-3"><span class="fs-sm muted">不合格项</span><b class="mono" style="color:#ff9aa3">' + r.itemFail + '</b></div>' +
          '<div class="progress mt-2" data-tone="warn"><i style="width:' + (r.itemTotal ? Math.round(r.itemFail / r.itemTotal * 100) : 0) + '%"></i></div>' +
        '</div>' +
        (v ? '<div class="card">' + UI.cardHead('车辆信息', '', '', 'train') +
          '<div class="between"><span class="fs-sm muted">状态</span>' + UI.badge(v.status) + '</div>' +
          '<div class="between mt-2"><span class="fs-sm muted">走行里程</span><b class="mono">' + UI.fmtNum(v.mileage) + ' km</b></div>' +
          '<div class="between mt-2"><span class="fs-sm muted">最近检修</span><b class="mono">' + UI.day(v.lastServiceAt) + '</b></div>' +
          '<a class="btn btn-sm btn-outline mt-4" href="#/vehicles/' + v.id + '">查看车辆档案</a>' +
          '</div>' : '') +
      '</div>';

      return '<section class="stack" id="page-record-detail">' +
        UI.pageBack('#/records', '返回检修记录') + hero +
        '<div class="grid cols-main">' + body + side + '</div>' +
      '</section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-record-detail');
      if (!page) return;
      var rec = store().recordById(ctx.params.id);
      if (!rec) return;
      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'edit') openRecordForm(rec);
        if (act === 'del') confirmDelete(rec);
        if (act === 'print') {
          var area = page.querySelector('#record-print');
          UI.printHtml('检修记录 ' + rec.code, area.innerHTML);
        }
      });
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.records = RecordsPage;
  global.Pages.recordDetail = RecordDetailPage;
})(typeof window !== 'undefined' ? window : globalThis);
