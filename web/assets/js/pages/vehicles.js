/* =========================================================
   pages/vehicles.js — 车辆档案（列表 / 详情 / 增删改查）
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var LINES = ['1号线', '2号线', '3号线', '6号线', '10号线', '机场线'];

  function store() { return global.App.store; }

  var filter = { q: '', type: '全部', status: '全部', line: '全部', onlyFault: false };

  /* ---------------- 表单 ---------------- */
  function openVehicleForm(vehicle, onDone) {
    var isEdit = !!vehicle;
    var v = vehicle || {
      code: '', type: 'A型车', line: '1号线', depot: '', mileage: '',
      coachCount: 6, commissionedAt: '', status: '运营', remark: ''
    };

    var body = '<form id="vehicle-form" novalidate><div class="form-grid">' +
      UI.field({ name: 'code', label: '车辆编号', required: true, value: v.code, placeholder: '如 CG-0101', hint: '字母、数字与短横线，3-16 位' }) +
      UI.field({ name: 'type', label: '车辆类型', type: 'select', required: true, options: CGStore.VEHICLE_TYPES, value: v.type }) +
      UI.field({ name: 'line', label: '所属线路', type: 'select', required: true, options: LINES, value: v.line }) +
      UI.field({ name: 'depot', label: '所属车辆段', required: true, value: v.depot, placeholder: '如 西直门车辆段' }) +
      UI.field({ name: 'mileage', label: '走行里程（km）', type: 'number', required: true, value: v.mileage, min: 0, placeholder: '0' }) +
      UI.field({ name: 'coachCount', label: '编组辆数', type: 'number', value: v.coachCount, min: 1, placeholder: '6' }) +
      UI.field({ name: 'commissionedAt', label: '投运日期', type: 'date', required: true, value: v.commissionedAt }) +
      UI.field({ name: 'status', label: '车辆状态', type: 'select', required: true, options: CGStore.VEHICLE_STATUS, value: v.status }) +
      UI.field({ name: 'remark', label: '备注', type: 'textarea', className: 'col-span-2', rows: 2, value: v.remark, placeholder: '车辆运用或检修备注（选填）' }) +
      '</div></form>';

    var m = UI.modal({
      title: isEdit ? '编辑车辆信息' : '新增车辆',
      subtitle: isEdit ? '修改后立即生效，并同步到关联任务与记录' : '录入车辆台账基础信息',
      body: body,
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="vehicle-submit">' + (isEdit ? '保存修改' : '创建车辆') + '</button>',
      onMount: function (el, close) {
        var form = el.querySelector('#vehicle-form');
        el.querySelector('#vehicle-submit').addEventListener('click', function () {
          var data = UI.formData(form);
          var res = isEdit ? store().updateVehicle(v.id, data) : store().createVehicle(data);
          if (!res.ok) {
            UI.setErrors(form, res.errors || { _: '保存失败' });
            return;
          }
          UI.toast(isEdit ? '车辆信息已更新' : '车辆已创建', 'ok');
          close();
          if (onDone) onDone(res.data);
        });
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          el.querySelector('#vehicle-submit').click();
        });
      }
    });
    return m;
  }

  /* ---------------- 删除（二次确认） ---------------- */
  function confirmDeleteVehicle(v) {
    var rel = store().vehicleRelations(v.id);
    var counts = '<div class="alert alert-warn" style="margin-top:4px">' + UI.icon('alert') +
      '<div>该车辆下仍有 <b>' + rel.tasks.length + '</b> 个检修任务、<b>' + rel.faults.length +
      '</b> 条故障记录、<b>' + rel.records.length + '</b> 条检修记录、<b>' + rel.diagnoses.length +
      '</b> 条诊断记录，删除车辆将一并删除这些关联数据。</div></div>';

    var extra = '<label class="check-row" style="margin-top:12px">' +
      '<input type="checkbox" id="del-ack">' +
      '<span>我已知晓关联数据会被一并删除，且不可恢复</span></label>';

    UI.confirm({
      title: '删除车辆 ' + v.code,
      html: '删除后该车辆将从台账中移除，此操作不可撤销。',
      extra: counts + extra,
      confirmText: '确认删除',
      danger: true,
      beforeResolve: function (el) {
        var ack = el.querySelector('#del-ack');
        if (!ack.checked) {
          UI.toast('请先勾选确认项', 'warn');
          return false;
        }
        return true;
      }
    }).then(function (ok) {
      if (!ok) return;
      store().deleteVehicle(v.id);
      UI.toast('车辆及关联数据已删除', 'ok');
      Router.go('/vehicles');
      Router.render();
    });
  }

  /* ---------------- 列表渲染 ---------------- */
  function getFiltered() {
    var s = store();
    var q = filter.q.trim().toLowerCase();
    return s.vehicles().filter(function (v) {
      if (filter.type !== '全部' && v.type !== filter.type) return false;
      if (filter.status !== '全部' && v.status !== filter.status) return false;
      if (filter.line !== '全部' && v.line !== filter.line) return false;
      if (filter.onlyFault) {
        var open = s.faultsOf(v.id).some(function (f) { return f.status !== '已闭环'; });
        if (!open) return false;
      }
      if (!q) return true;
      var hay = [v.code, v.type, v.line, v.depot, v.remark, v.status].join(' ').toLowerCase();
      return hay.indexOf(q) > -1;
    });
  }

  function tableHtml() {
    var s = store();
    var rows = getFiltered();
    if (!rows.length) {
      return UI.empty('search', '没有匹配的车辆', '调整搜索关键词或筛选条件后重试');
    }
    return '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>车辆编号</th><th>类型 / 线路</th><th>所属车辆段</th><th>走行里程</th><th>状态</th>' +
      '<th>未闭环故障</th><th>进行中任务</th><th>最近检修</th><th class="col-actions">操作</th>' +
      '</tr></thead><tbody>' +
      rows.map(function (v) {
        var openFaults = s.faultsOf(v.id).filter(function (f) { return f.status !== '已闭环'; }).length;
        var doing = s.tasksOf(v.id).filter(function (t) { return t.status === '进行中'; }).length;
        return '<tr class="is-clickable" data-href="#/vehicles/' + v.id + '">' +
          '<td><b class="mono">' + UI.esc(v.code) + '</b><div class="fs-xs muted">' + v.coachCount + ' 辆编组</div></td>' +
          '<td>' + UI.esc(v.type) + '<div class="fs-xs muted">' + UI.esc(v.line) + '</div></td>' +
          '<td>' + UI.esc(v.depot) + '</td>' +
          '<td class="mono">' + UI.fmtNum(v.mileage) + ' km</td>' +
          '<td>' + UI.badge(v.status) + '</td>' +
          '<td>' + (openFaults ? '<span class="badge badge-danger">' + openFaults + '</span>' : '<span class="muted">0</span>') + '</td>' +
          '<td>' + (doing ? '<span class="badge badge-info">' + doing + '</span>' : '<span class="muted">0</span>') + '</td>' +
          '<td class="fs-sm">' + UI.day(v.lastServiceAt || '') + '</td>' +
          '<td class="col-actions">' +
            '<button class="btn btn-sm btn-ghost" data-act="view" data-id="' + v.id + '">详情</button>' +
            '<button class="btn btn-sm btn-ghost" data-act="edit" data-id="' + v.id + '">编辑</button>' +
            '<button class="btn btn-sm btn-ghost" data-act="del" data-id="' + v.id + '" style="color:#ff9aa3">删除</button>' +
          '</td></tr>';
      }).join('') +
      '</tbody></table></div>';
  }

  function refreshTable() {
    var box = document.getElementById('veh-table');
    if (box) box.innerHTML = tableHtml();
    var count = document.getElementById('veh-count');
    if (count) count.innerHTML = '共 <b>' + getFiltered().length + '</b> 辆车';
  }

  /* ---------------- 列表页 ---------------- */
  var VehiclesPage = {
    nav: 'vehicles',
    title: '车辆档案',
    subtitle: '车辆台账、运行状态与全生命周期记录',

    render: function (ctx) {
      if (ctx.query.fault === '1') filter.onlyFault = true;
      else filter.onlyFault = false;
      filter.q = '';
      filter.type = '全部';
      filter.status = '全部';
      filter.line = '全部';

      var s = store();
      var st = s.stats();

      var toolbar = '<div class="toolbar">' +
        '<div class="field grow"><label for="vq">关键词搜索</label>' +
          '<input class="input" id="vq" placeholder="车辆编号 / 车辆段 / 备注" autocomplete="off"></div>' +
        '<div class="field"><label for="vtype">车辆类型</label><select class="select" id="vtype">' +
          ['全部'].concat(CGStore.VEHICLE_TYPES).map(function (t) { return '<option>' + t + '</option>'; }).join('') +
          '</select></div>' +
        '<div class="field"><label for="vstatus">状态</label><select class="select" id="vstatus">' +
          ['全部'].concat(CGStore.VEHICLE_STATUS).map(function (t) { return '<option>' + t + '</option>'; }).join('') +
          '</select></div>' +
        '<div class="field"><label for="vline">线路</label><select class="select" id="vline">' +
          ['全部'].concat(LINES).map(function (t) { return '<option>' + t + '</option>'; }).join('') +
          '</select></div>' +
        '<label class="check-row" style="height:38px;align-items:center;padding:0 8px;white-space:nowrap;flex:none">' +
          '<input type="checkbox" id="vfault"><span>仅有未闭环故障</span></label>' +
        '<button class="btn btn-primary" id="vnew" style="margin-left:auto">' + UI.icon('plus') + '新增车辆</button>' +
        '</div>';

      var summary = '<div class="row-wrap" style="justify-content:space-between">' +
        '<span class="result-count" id="veh-count">共 <b>' + st.vehicleTotal + '</b> 辆车</span>' +
        '<div class="row-wrap">' +
          '<span class="chip">运营 ' + st.vehicleByStatus['运营'] + '</span>' +
          '<span class="chip">检修中 ' + st.vehicleByStatus['检修中'] + '</span>' +
          '<span class="chip">停用 ' + st.vehicleByStatus['停用'] + '</span>' +
        '</div></div>';

      return '<section class="stack" id="page-vehicles">' + toolbar + summary +
        '<div id="veh-table">' + tableHtml() + '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-vehicles');
      if (!page) return;
      var q = page.querySelector('#vq');
      var type = page.querySelector('#vtype');
      var status = page.querySelector('#vstatus');
      var line = page.querySelector('#vline');
      var onlyFault = page.querySelector('#vfault');

      if (filter.onlyFault && onlyFault) onlyFault.checked = true;

      q.addEventListener('input', UI.debounce(function () { filter.q = q.value; refreshTable(); }, 160));
      type.addEventListener('change', function () { filter.type = type.value; refreshTable(); });
      status.addEventListener('change', function () { filter.status = status.value; refreshTable(); });
      line.addEventListener('change', function () { filter.line = line.value; refreshTable(); });
      onlyFault.addEventListener('change', function () { filter.onlyFault = onlyFault.checked; refreshTable(); });

      page.querySelector('#vnew').addEventListener('click', function () {
        openVehicleForm(null, function () {
          Router.render();
        });
      });

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        var row = e.target.closest('[data-href]');
        if (btn && btn.getAttribute('data-act')) {
          e.stopPropagation();
          var id = btn.getAttribute('data-id');
          var v = store().vehicleById(id);
          if (!v) return;
          var act = btn.getAttribute('data-act');
          if (act === 'view') Router.go('/vehicles/' + id);
          if (act === 'edit') openVehicleForm(v, function () { Router.render(); });
          if (act === 'del') confirmDeleteVehicle(v);
          return;
        }
        if (row) Router.go(row.getAttribute('data-href').replace('#', ''));
      });
    }
  };

  /* ---------------- 详情页 ---------------- */
  var VehicleDetailPage = {
    nav: 'vehicles',
    title: function (ctx) {
      var v = store().vehicleById(ctx.params.id);
      return v ? '车辆 ' + v.code : '车辆详情';
    },
    subtitle: '车辆台账与关联的检修任务、故障记录、历史检修记录',

    render: function (ctx) {
      var s = store();
      var v = s.vehicleById(ctx.params.id);
      if (!v) {
        return '<div class="card">' + UI.empty('alert', '车辆不存在', '该车辆可能已被删除', '<a class="btn btn-primary mt-3" href="#/vehicles">返回车辆档案</a>') + '</div>';
      }

      var rel = s.vehicleRelations(v.id);
      var tab = ctx.query.tab || 'overview';
      var openFaults = rel.faults.filter(function (f) { return f.status !== '已闭环'; });
      var doneTasks = rel.tasks.filter(function (t) { return t.status === '已完成'; });

      var hero = '<div class="detail-hero">' +
        '<span class="dh-avatar">' + UI.icon('train') + '</span>' +
        '<div class="grow">' +
          '<h2>' + UI.esc(v.code) + UI.badge(v.status) + '</h2>' +
          '<div class="dh-sub">' + UI.esc(v.type) + ' · ' + UI.esc(v.line) + ' · ' + UI.esc(v.depot) +
          ' · 走行 ' + UI.fmtNum(v.mileage) + ' km</div>' +
        '</div>' +
        '<div class="dh-actions">' +
          '<button class="btn btn-sm btn-outline" data-act="edit">' + UI.icon('edit') + '编辑</button>' +
          '<button class="btn btn-sm btn-outline" data-act="new-task">' + UI.icon('clipboard') + '新建任务</button>' +
          '<button class="btn btn-sm btn-outline" data-act="diagnose">' + UI.icon('spark') + '发起诊断</button>' +
          '<button class="btn btn-sm btn-danger" data-act="del">' + UI.icon('trash') + '删除</button>' +
        '</div>' +
      '</div>';

      var tabs = [
        ['overview', '概览'], ['tasks', '检修任务 (' + rel.tasks.length + ')'],
        ['faults', '故障记录 (' + rel.faults.length + ')'], ['records', '检修记录 (' + rel.records.length + ')'],
        ['diagnoses', '诊断记录 (' + rel.diagnoses.length + ')']
      ];
      var tabsHtml = '<div class="pill-tabs">' + tabs.map(function (t) {
        return '<a class="' + (tab === t[0] ? 'is-active' : '') + '" style="text-decoration:none" ' +
          'href="#/vehicles/' + v.id + '?tab=' + t[0] + '">' + t[1] + '</a>';
      }).join('') + '</div>';

      var content = '';
      if (tab === 'overview') content = overviewTab(v, rel, s);
      else if (tab === 'tasks') content = tasksTab(rel);
      else if (tab === 'faults') content = faultsTab(rel);
      else if (tab === 'records') content = recordsTab(rel);
      else content = diagnosesTab(rel, v.id);

      var alert = openFaults.length
        ? '<div class="alert alert-warn">' + UI.icon('alert') +
          '<div><b>该车存在 ' + openFaults.length + ' 条未闭环故障</b>：' +
          UI.esc(openFaults.map(function (f) { return f.symptom; }).join('；')) +
          '。建议优先安排检修。</div></div>'
        : (doneTasks.length ? '<div class="alert alert-ok">' + UI.icon('check') +
          '<div>最近一次检修完成于 ' + UI.day(doneTasks[0].completedAt) + '，当前无未闭环故障。</div></div>' : '');

      return '<section class="stack" id="page-vehicle-detail">' +
        UI.pageBack('#/vehicles', '返回车辆档案') +
        hero + alert + tabsHtml + content +
        '</section>';
    },

    mount: function (ctx, root) {
      var s = store();
      var v = s.vehicleById(ctx.params.id);
      if (!v) return;
      var page = root.querySelector('#page-vehicle-detail');
      if (!page) return;
      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'edit') openVehicleForm(v, function () { Router.render(); });
        if (act === 'del') confirmDeleteVehicle(v);
        if (act === 'new-task') {
          Router.go('/tasks?new=1&vehicle=' + v.id);
        }
        if (act === 'diagnose') {
          Router.go('/diagnosis?vehicle=' + v.id);
        }
      });
    }
  };

  /* ---------------- 详情各标签 ---------------- */
  function overviewTab(v, rel, s) {
    var info = '<div class="card">' +
      UI.cardHead('车辆基本信息', '台账字段', '', 'train') +
      '<dl class="kv-grid">' +
        kv('车辆编号', '<span class="mono">' + UI.esc(v.code) + '</span>') +
        kv('车辆类型', UI.esc(v.type)) +
        kv('所属线路', UI.esc(v.line)) +
        kv('所属车辆段', UI.esc(v.depot)) +
        kv('编组辆数', v.coachCount + ' 辆') +
        kv('走行里程', '<span class="mono">' + UI.fmtNum(v.mileage) + ' km</span>') +
        kv('投运日期', UI.day(v.commissionedAt)) +
        kv('最近检修', UI.day(v.lastServiceAt)) +
        kv('车辆状态', UI.badge(v.status)) +
        kv('台账更新', UI.esc(v.updatedAt || '—')) +
      '</dl>' +
      (v.remark ? '<div class="divider"></div><div class="fs-sm muted">备注：' + UI.esc(v.remark) + '</div>' : '') +
      '</div>';

    var stats = '<div class="card">' + UI.cardHead('关联数据概览', '', '', 'chart') +
      '<div class="grid grid-2" style="gap:12px">' +
        miniStat('检修任务', rel.tasks.length, rel.tasks.filter(function (t) { return t.status === '已完成'; }).length + ' 项已完成', '#/vehicles/' + v.id + '?tab=tasks') +
        miniStat('故障记录', rel.faults.length, rel.faults.filter(function (f) { return f.status !== '已闭环'; }).length + ' 条未闭环', '#/vehicles/' + v.id + '?tab=faults') +
        miniStat('检修记录', rel.records.length, '最近 ' + (rel.records[0] ? UI.day(rel.records[0].date) : '—'), '#/vehicles/' + v.id + '?tab=records') +
        miniStat('诊断记录', rel.diagnoses.length, '含 AI 辅助诊断', '#/vehicles/' + v.id + '?tab=diagnoses') +
      '</div></div>';

    var timelineItems = [];
    rel.tasks.forEach(function (t) {
      timelineItems.push({
        time: t.completedAt || t.createdAt, tone: t.status === '已完成' ? 'ok' : t.status === '进行中' ? 'warn' : '',
        title: '检修任务 · ' + t.title, desc: t.status + ' · 负责人 ' + (t.assignee || '未指派'), href: '#/tasks/' + t.id
      });
    });
    rel.faults.forEach(function (f) {
      timelineItems.push({
        time: f.occurredAt, tone: f.status === '已闭环' ? 'ok' : 'danger',
        title: '故障 · ' + f.symptom, desc: f.system + ' · ' + f.status, href: '#/vehicles/' + v.id + '?tab=faults'
      });
    });
    rel.diagnoses.forEach(function (d) {
      timelineItems.push({
        time: d.createdAt, tone: 'warn', title: 'AI 诊断 · ' + d.symptom,
        desc: (d.mode === 'demo' ? '本地规则推理（演示）' : '大模型诊断') + ' · 候选原因 ' + ((d.result && d.result.causes) || []).length + ' 项',
        href: '#/diagnosis/' + d.id
      });
    });
    timelineItems.sort(function (a, b) { return String(b.time).localeCompare(String(a.time)); });

    var timeline = '<div class="card">' + UI.cardHead('最近动态', '任务、故障与诊断的时间线', '', 'clock') +
      (timelineItems.length ? '<div class="timeline">' + timelineItems.slice(0, 8).map(function (i) {
        return '<div class="tl-item" data-tone="' + i.tone + '">' +
          '<div class="tl-time">' + UI.esc(String(i.time).replace('T', ' ').slice(0, 16)) + '</div>' +
          '<div class="tl-title">' + UI.esc(i.title) + '</div>' +
          '<div class="tl-desc">' + UI.esc(i.desc) + '</div></div>';
      }).join('') + '</div>' : UI.empty('clock', '暂无动态', '该车辆还没有任务或故障记录')) +
      '</div>';

    return '<div class="grid cols-even">' + info + stats + '</div>' + timeline;
  }

  function kv(k, v) {
    return '<div class="kv"><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  }

  function miniStat(label, value, sub, href) {
    return '<a href="' + href + '" class="card flat" style="padding:14px;border-radius:12px">' +
      '<div class="fs-xs muted">' + label + '</div>' +
      '<div style="font-size:24px;font-weight:700;margin-top:2px">' + value + '</div>' +
      '<div class="fs-xs muted" style="margin-top:2px">' + UI.esc(sub) + '</div></a>';
  }

  function tasksTab(rel) {
    if (!rel.tasks.length) return '<div class="card">' + UI.empty('clipboard', '该车辆暂无检修任务', '可在车辆详情页直接新建任务', '<a class="btn btn-primary mt-3" href="#/tasks">去任务管理</a>') + '</div>';
    return '<div class="card pad-0"><div class="table-wrap"><table class="table">' +
      '<thead><tr><th>任务编号</th><th>任务标题</th><th>类型</th><th>负责人</th><th>计划完成</th><th>状态</th><th></th></tr></thead><tbody>' +
      rel.tasks.slice().reverse().map(function (t) {
        return '<tr><td class="mono">' + UI.esc(t.code) + '</td>' +
          '<td><b>' + UI.esc(t.title) + '</b></td>' +
          '<td>' + UI.esc(t.type) + '</td><td>' + UI.esc(t.assignee) + '</td>' +
          '<td class="mono">' + UI.day(t.plannedEnd) + '</td>' +
          '<td>' + UI.badge(t.status) + '</td>' +
          '<td class="col-actions"><a class="btn btn-sm btn-ghost" href="#/tasks/' + t.id + '">查看</a></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function faultsTab(rel) {
    if (!rel.faults.length) return '<div class="card">' + UI.empty('check', '该车辆暂无故障记录', '') + '</div>';
    return '<div class="card pad-0"><div class="table-wrap"><table class="table">' +
      '<thead><tr><th>故障编号</th><th>系统</th><th>故障现象</th><th>发生时间</th><th>严重度</th><th>状态</th></tr></thead><tbody>' +
      rel.faults.slice().reverse().map(function (f) {
        return '<tr><td class="mono">' + UI.esc(f.code) + '</td>' +
          '<td>' + UI.esc(f.system) + '</td>' +
          '<td><b>' + UI.esc(f.symptom) + '</b><div class="fs-xs muted">' + UI.esc(f.description || '') + '</div></td>' +
          '<td class="fs-sm">' + UI.esc(String(f.occurredAt).slice(0, 16)) + '</td>' +
          '<td>' + UI.severityBadge(f.severity) + '</td>' +
          '<td>' + UI.badge(f.status) + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function recordsTab(rel) {
    if (!rel.records.length) return '<div class="card">' + UI.empty('file', '该车辆暂无检修记录', '任务完成后会自动生成记录') + '</div>';
    return '<div class="card pad-0"><div class="table-wrap"><table class="table">' +
      '<thead><tr><th>记录编号</th><th>检修任务</th><th>检修日期</th><th>检查项</th><th>结果</th><th></th></tr></thead><tbody>' +
      rel.records.slice().reverse().map(function (r) {
        return '<tr><td class="mono">' + UI.esc(r.code) + '</td>' +
          '<td>' + UI.esc(r.taskTitle || '—') + '</td>' +
          '<td class="mono">' + UI.day(r.date) + '</td>' +
          '<td>' + r.itemPass + '/' + r.itemTotal + ' 合格</td>' +
          '<td>' + UI.badge(r.result) + '</td>' +
          '<td class="col-actions"><a class="btn btn-sm btn-ghost" href="#/records/' + r.id + '">查看</a></td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function diagnosesTab(rel, vehicleId) {
    if (!rel.diagnoses.length) {
      return '<div class="card">' + UI.empty('spark', '该车辆暂无诊断记录', '可通过 AI 故障诊断生成并保存',
        '<a class="btn btn-primary mt-3" href="#/diagnosis?vehicle=' + vehicleId + '">发起诊断</a>') + '</div>';
    }
    return '<div class="stack">' + rel.diagnoses.slice().reverse().map(function (d) {
      return '<a class="card card-hover" href="#/diagnosis/' + d.id + '">' +
        '<div class="between"><b>' + UI.esc(d.symptom) + '</b>' +
        (d.mode === 'demo' ? '<span class="chip chip-demo">演示</span>' : '<span class="chip chip-ai">AI</span>') + '</div>' +
        '<div class="fs-xs muted mt-2">' + UI.esc(d.system) + ' · ' + UI.esc(d.createdAt) + ' · 候选原因 ' +
        ((d.result && d.result.causes) || []).length + ' 项</div></a>';
    }).join('') + '</div>';
  }

  global.Pages = global.Pages || {};
  global.Pages.vehicles = VehiclesPage;
  global.Pages.vehicleDetail = VehicleDetailPage;
})(typeof window !== 'undefined' ? window : globalThis);
