/* =========================================================
   pages/tasks.js — 检修任务：创建 / 分配 / 状态流转 / 清单 / 报告
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var ASSIGNEES = ['张伟', '李娜', '王强', '赵敏', '陈晨', '刘洋', '孙鹏', '周涛'];

  function store() { return global.App.store; }

  var filter = { q: '', status: '全部', type: '全部', vehicle: '全部', from: '', to: '' };

  /* ---------------- 任务表单 ---------------- */
  function openTaskForm(task, preset, onDone) {
    var isEdit = !!task;
    var s = store();
    var t = task || Object.assign({
      vehicleId: (preset && preset.vehicleId) || '',
      title: '', type: '月检', priority: '中', status: '待处理',
      assignee: '', plannedStart: UI.today(), plannedEnd: UI.today(),
      relatedFaultCode: ''
    }, {});

    var vehicleOpts = s.vehicles().map(function (v) {
      return { value: v.id, label: v.code + ' · ' + v.type + ' · ' + v.line };
    });
    var faultOpts = [{ value: '', label: '不关联故障' }].concat(
      s.faults().filter(function (f) { return f.status !== '已闭环'; }).map(function (f) {
        var v = s.vehicleById(f.vehicleId);
        return { value: f.code, label: f.code + ' · ' + (v ? v.code : '') + ' · ' + f.symptom };
      })
    );

    var body = '<form id="task-form" novalidate><div class="form-grid">' +
      UI.field({ name: 'vehicleId', label: '作业车辆', type: 'select', required: true, options: vehicleOpts, value: t.vehicleId, placeholder: '请选择车辆' }) +
      UI.field({ name: 'title', label: '任务标题', required: true, value: t.title, placeholder: '如 二级修（月检）' }) +
      UI.field({ name: 'type', label: '任务类型', type: 'select', required: true, options: CGStore.TASK_TYPES, value: t.type }) +
      UI.field({ name: 'priority', label: '优先级', type: 'select', options: CGStore.PRIORITY, value: t.priority }) +
      UI.field({ name: 'assignee', label: '负责人', type: 'select', required: true, options: ASSIGNEES, value: t.assignee, placeholder: '请选择负责人' }) +
      UI.field({ name: 'status', label: '任务状态', type: 'select', required: true, options: CGStore.TASK_STATUS, value: t.status }) +
      UI.field({ name: 'plannedStart', label: '计划开始', type: 'date', required: true, value: t.plannedStart }) +
      UI.field({ name: 'plannedEnd', label: '计划完成', type: 'date', required: true, value: t.plannedEnd }) +
      UI.field({ name: 'relatedFaultCode', label: '关联故障（选填）', type: 'select', options: faultOpts, value: t.relatedFaultCode || '', className: 'col-span-2' }) +
      '</div>' +
      (isEdit ? '<p class="hint mt-3">修改任务类型不会重置已有检查清单；如需重置，请在任务详情中操作。</p>' : '<p class="hint mt-3">创建后将按任务类型自动生成检修项目清单。</p>') +
      '</form>';

    UI.modal({
      title: isEdit ? '编辑检修任务' : '创建检修任务',
      subtitle: isEdit ? '任务信息会同步到车辆档案与检修记录' : '选择车辆与类型后自动生成检查项模板',
      body: body,
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="task-submit">' + (isEdit ? '保存修改' : '创建任务') + '</button>',
      onMount: function (el, close) {
        var form = el.querySelector('#task-form');
        el.querySelector('#task-submit').addEventListener('click', function () {
          var data = UI.formData(form);
          var res = isEdit ? store().updateTask(t.id, data) : store().createTask(data);
          if (!res.ok) { UI.setErrors(form, res.errors || { _: '保存失败' }); return; }
          UI.toast(isEdit ? '任务已更新' : '任务已创建', 'ok');
          close();
          if (onDone) onDone(res.data);
          else Router.render();
        });
        form.addEventListener('submit', function (e) { e.preventDefault(); el.querySelector('#task-submit').click(); });
      }
    });
  }

  function openAssign(task) {
    UI.modal({
      title: '分配任务 ' + task.code,
      subtitle: task.title,
      body: '<form id="assign-form">' +
        UI.field({ name: 'assignee', label: '负责人', type: 'select', required: true, options: ASSIGNEES, value: task.assignee, placeholder: '请选择负责人' }) +
        '<p class="hint mt-3">分配后任务详情与列表会立即更新，历史处理人记录不保留。</p></form>',
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="assign-submit">确认分配</button>',
      onMount: function (el, close) {
        el.querySelector('#assign-submit').addEventListener('click', function () {
          var val = el.querySelector('[name="assignee"]').value;
          if (!val) { UI.toast('请选择负责人', 'warn'); return; }
          store().assignTask(task.id, val);
          UI.toast('已分配给 ' + val, 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  /* ---------------- 完成检修 ---------------- */
  function openComplete(task) {
    var unchecked = task.checklist.filter(function (c) { return c.result === '未检'; }).length;
    var fail = task.checklist.filter(function (c) { return c.result === '不合格'; }).length;
    var s = store();
    var vehicle = s.vehicleById(task.vehicleId);

    var body = '<div class="stack" style="gap:14px">' +
      (unchecked ? '<div class="alert alert-warn">' + UI.icon('alert') +
        '<div>还有 <b>' + unchecked + '</b> 项未录入检查结果。完成后将按已录入结果生成检修记录。</div></div>' : '') +
      (fail ? '<div class="alert alert-warn">' + UI.icon('alert') +
        '<div>存在 <b>' + fail + '</b> 项不合格，完成后记录结论会标记为不合格并保留整改说明。</div></div>' : '') +
      '<div class="card flat" style="padding:14px">' +
        '<div class="between"><span class="fs-sm muted">车辆</span><b class="mono">' + UI.esc(vehicle ? vehicle.code : '—') + '</b></div>' +
        '<div class="between mt-2"><span class="fs-sm muted">任务</span><b>' + UI.esc(task.title) + '</b></div>' +
        '<div class="between mt-2"><span class="fs-sm muted">检查项</span><b>' + task.checklist.length + ' 项 / 合格 ' +
          task.checklist.filter(function (c) { return c.result === '合格'; }).length + ' 项</b></div>' +
      '</div>' +
      '<form id="complete-form">' +
        UI.field({ name: 'conclusion', label: '处理情况 / 检修结论', type: 'textarea', rows: 3, required: true, value: task.conclusion || (fail ? '存在不合格项，已安排整改。' : '检查项目全部合格，功能试验通过。') }) +
        UI.field({ name: 'report', label: '检修报告摘要', type: 'textarea', rows: 3, value: task.report || '检修过程中未发现遗留问题，关键力矩与尺寸已记录，车辆具备投入运用条件。' }) +
        UI.field({ name: 'durationHours', label: '检修工时（小时）', type: 'number', min: 0, step: 0.5, value: 3 }) +
      '</form></div>';

    UI.modal({
      title: '完成检修任务',
      subtitle: '完成后自动生成检修记录，并同步闭环关联故障',
      body: body,
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="complete-submit">确认完成</button>',
      onMount: function (el, close) {
        el.querySelector('#complete-submit').addEventListener('click', function () {
          var data = UI.formData(el.querySelector('#complete-form'));
          if (!String(data.conclusion || '').trim()) { UI.toast('请填写检修结论', 'warn'); return; }
          var res = store().completeTask(task.id, data);
          if (!res.ok) { UI.toast(res.error || '操作失败', 'err'); return; }
          UI.toast('任务已完成，检修记录已生成', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  /* ---------------- 报告 ---------------- */
  function openReport(task) {
    var s = store();
    var vehicle = s.vehicleById(task.vehicleId);
    var rec = s.recordOfTask(task.id);
    var body = '<div class="print-area" id="task-report">' +
      '<div class="between" style="margin-bottom:14px">' +
        '<div><h3 style="font-size:16px">检修报告 · ' + UI.esc(task.title) + '</h3>' +
        '<p class="fs-xs muted" style="margin-top:3px">任务编号 ' + UI.esc(task.code) + ' · ' +
        UI.esc(vehicle ? vehicle.code : '') + ' · ' + UI.esc(task.type) + '</p></div>' +
        '<span class="badge badge-info badge-plain">' + UI.esc(task.status) + '</span>' +
      '</div>' +
      '<div class="table-wrap"><table class="table table-compact"><tbody>' +
        '<tr><th style="width:110px">车辆</th><td>' + UI.esc(vehicle ? vehicle.code + ' · ' + vehicle.type + ' · ' + vehicle.line : '—') + '</td>' +
        '<th style="width:110px">负责人</th><td>' + UI.esc(task.assignee || '—') + '</td></tr>' +
        '<tr><th>计划周期</th><td>' + UI.day(task.plannedStart) + ' ~ ' + UI.day(task.plannedEnd) + '</td>' +
        '<th>完成时间</th><td>' + UI.esc(task.completedAt || '未完成') + '</td></tr>' +
      '</tbody></table></div>' +
      '<h4 style="margin:16px 0 8px;font-size:13px">检修项目与结果</h4>' +
      '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>#</th><th>检查项目</th><th>标准</th><th>结果</th><th>备注</th></tr></thead><tbody>' +
      task.checklist.map(function (c, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + UI.esc(c.item) + '</td><td class="fs-xs muted">' + UI.esc(c.standard) + '</td>' +
          '<td>' + UI.badge(c.result) + '</td><td class="fs-xs">' + UI.esc(c.note || '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<h4 style="margin:16px 0 8px;font-size:13px">结论与处理</h4>' +
      '<p class="fs-sm dim" style="line-height:1.8">' + UI.esc(task.conclusion || '（未填写）') + '</p>' +
      '<p class="fs-sm dim" style="line-height:1.8;margin-top:6px">' + UI.esc(task.report || '') + '</p>' +
      (rec ? '<p class="fs-xs muted" style="margin-top:10px">已归档检修记录：' + UI.esc(rec.code) + ' · ' + UI.day(rec.date) + '</p>' : '') +
      '</div>';

    UI.modal({
      title: '检修报告',
      size: 'lg',
      body: body,
      footer: '<button class="btn" data-modal-close>关闭</button>' +
        '<button class="btn btn-outline" id="print-task-report">' + UI.icon('print') + '打印 / 导出 PDF</button>',
      onMount: function (el) {
        el.querySelector('#print-task-report').addEventListener('click', function () {
          var area = el.querySelector('#task-report');
          UI.printHtml('检修报告 · ' + task.code, area.innerHTML);
        });
      }
    });
  }

  /* ---------------- 列表 ---------------- */
  function getFiltered() {
    var s = store();
    var q = filter.q.trim().toLowerCase();
    return s.tasks().filter(function (t) {
      if (filter.status !== '全部' && t.status !== filter.status) return false;
      if (filter.type !== '全部' && t.type !== filter.type) return false;
      if (filter.vehicle !== '全部' && t.vehicleId !== filter.vehicle) return false;
      if (filter.from && (t.plannedStart || '') < filter.from) return false;
      if (filter.to && (t.plannedStart || '') > filter.to) return false;
      if (!q) return true;
      var v = s.vehicleById(t.vehicleId);
      var hay = [t.code, t.title, t.type, t.assignee, t.status, v ? v.code : ''].join(' ').toLowerCase();
      return hay.indexOf(q) > -1;
    });
  }

  function tableHtml() {
    var s = store();
    var rows = getFiltered();
    if (!rows.length) return UI.empty('clipboard', '没有匹配的检修任务', '调整筛选条件，或新建一个任务');
    return '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>任务编号</th><th>任务 / 车辆</th><th>类型</th><th>负责人</th><th>计划完成</th><th>进度</th><th>状态</th><th class="col-actions">操作</th>' +
      '</tr></thead><tbody>' + rows.map(function (t) {
        var v = s.vehicleById(t.vehicleId);
        var done = t.checklist.filter(function (c) { return c.result !== '未检'; }).length;
        var pct = t.checklist.length ? Math.round((done / t.checklist.length) * 100) : 0;
        var overdue = t.status !== '已完成' && t.plannedEnd < UI.today();
        return '<tr class="is-clickable" data-href="#/tasks/' + t.id + '">' +
          '<td class="mono">' + UI.esc(t.code) + '</td>' +
          '<td><b>' + UI.esc(t.title) + '</b><div class="fs-xs muted mono">' + UI.esc(v ? v.code : '—') + '</div></td>' +
          '<td>' + UI.esc(t.type) + '</td>' +
          '<td>' + UI.esc(t.assignee || '未指派') + '</td>' +
          '<td class="mono fs-sm"' + (overdue ? ' style="color:#ff9aa3"' : '') + '>' + UI.day(t.plannedEnd) + '</td>' +
          '<td style="min-width:96px"><div class="progress"><i style="width:' + pct + '%"></i></div>' +
            '<div class="fs-xs muted" style="margin-top:3px">' + done + '/' + t.checklist.length + ' 项</div></td>' +
          '<td>' + UI.badge(t.status) + '</td>' +
          '<td class="col-actions">' +
            '<button class="btn btn-sm btn-ghost" data-act="view" data-id="' + t.id + '">详情</button>' +
            (t.status !== '已完成' ? '<button class="btn btn-sm btn-ghost" data-act="assign" data-id="' + t.id + '">分配</button>' : '') +
            '<button class="btn btn-sm btn-ghost" data-act="del" data-id="' + t.id + '" style="color:#ff9aa3">删除</button>' +
          '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function refreshTable() {
    var box = document.getElementById('task-table');
    if (box) box.innerHTML = tableHtml();
    var c = document.getElementById('task-count');
    if (c) c.innerHTML = '共 <b>' + getFiltered().length + '</b> 个任务';
  }

  var TasksPage = {
    nav: 'tasks',
    title: '检修任务',
    subtitle: '任务创建、派工、检修清单与状态流转',

    render: function (ctx) {
      filter.q = '';
      filter.status = ctx.query.status && CGStore.TASK_STATUS.indexOf(ctx.query.status) > -1 ? ctx.query.status : '全部';
      filter.type = '全部';
      filter.vehicle = '全部';
      filter.from = '';
      filter.to = '';

      var s = store();
      var st = s.stats();
      var vehicleOpts = [{ value: '全部', label: '全部车辆' }].concat(s.vehicles().map(function (v) {
        return { value: v.id, label: v.code };
      }));

      var toolbar = '<div class="toolbar">' +
        '<div class="field grow"><label for="tq">关键词</label><input class="input" id="tq" placeholder="任务编号 / 标题 / 负责人"></div>' +
        '<div class="field"><label for="tstatus">状态</label><select class="select" id="tstatus">' +
          ['全部'].concat(CGStore.TASK_STATUS).map(function (x) {
            return '<option' + (x === filter.status ? ' selected' : '') + '>' + x + '</option>';
          }).join('') + '</select></div>' +
        '<div class="field"><label for="ttype">类型</label><select class="select" id="ttype">' +
          ['全部'].concat(CGStore.TASK_TYPES).map(function (x) { return '<option>' + x + '</option>'; }).join('') +
          '</select></div>' +
        '<div class="field"><label for="tvehicle">车辆</label><select class="select" id="tvehicle">' +
          vehicleOpts.map(function (o) { return '<option value="' + o.value + '">' + UI.esc(o.label) + '</option>'; }).join('') +
          '</select></div>' +
        '<div class="field"><label for="tfrom">开始日期起</label><input class="input" type="date" id="tfrom"></div>' +
        '<div class="field"><label for="tto">开始日期止</label><input class="input" type="date" id="tto"></div>' +
        '</div>';

      var summary = '<div class="row-wrap" style="justify-content:space-between">' +
        '<span class="result-count" id="task-count">共 <b>' + st.taskTotal + '</b> 个任务</span>' +
        '<div class="row-wrap">' +
          '<span class="chip">待处理 ' + st.taskPending + '</span>' +
          '<span class="chip">进行中 ' + st.taskDoing + '</span>' +
          '<span class="chip">已完成 ' + st.taskDone + '</span>' +
          (st.overdueTasks ? '<span class="badge badge-danger">逾期 ' + st.overdueTasks + '</span>' : '') +
          '<button class="btn btn-primary" id="tnew">' + UI.icon('plus') + '新建任务</button>' +
        '</div></div>';

      return '<section class="stack" id="page-tasks">' + toolbar + summary +
        '<div id="task-table">' + tableHtml() + '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-tasks');
      if (!page) return;
      var q = page.querySelector('#tq');
      var status = page.querySelector('#tstatus');
      var type = page.querySelector('#ttype');
      var vehicle = page.querySelector('#tvehicle');
      var from = page.querySelector('#tfrom');
      var to = page.querySelector('#tto');

      q.addEventListener('input', UI.debounce(function () { filter.q = q.value; refreshTable(); }, 160));
      status.addEventListener('change', function () { filter.status = status.value; refreshTable(); });
      type.addEventListener('change', function () { filter.type = type.value; refreshTable(); });
      vehicle.addEventListener('change', function () { filter.vehicle = vehicle.value; refreshTable(); });
      from.addEventListener('change', function () { filter.from = from.value; refreshTable(); });
      to.addEventListener('change', function () { filter.to = to.value; refreshTable(); });

      page.querySelector('#tnew').addEventListener('click', function () {
        openTaskForm(null, null, function (t) {
          Router.go('/tasks/' + t.id);
        });
      });

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        var row = e.target.closest('[data-href]');
        if (btn) {
          e.stopPropagation();
          var id = btn.getAttribute('data-id');
          var t = store().taskById(id);
          if (!t) return;
          var act = btn.getAttribute('data-act');
          if (act === 'view') Router.go('/tasks/' + id);
          if (act === 'assign') openAssign(t);
          if (act === 'del') confirmDeleteTask(t);
          return;
        }
        if (row) Router.go(row.getAttribute('data-href').replace('#', ''));
      });

      // 首页/详情页跳转进入时自动打开新建表单
      if (ctx.query.new === '1') {
        openTaskForm(null, { vehicleId: ctx.query.vehicle || '' }, function (t) {
          Router.go('/tasks/' + t.id);
        });
      }
    }
  };

  function confirmDeleteTask(t) {
    var rec = store().recordOfTask(t.id);
    UI.confirm({
      title: '删除任务 ' + t.code,
      html: '删除后该任务将从列表与车辆档案中移除，此操作不可撤销。' +
        (rec ? '<br><br><b>注意：</b>该任务已生成检修记录 <b>' + UI.esc(rec.code) + '</b>，删除任务会同时删除该记录。' : ''),
      confirmText: '确认删除',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      store().deleteTask(t.id);
      UI.toast('任务已删除', 'ok');
      Router.render();
    });
  }

  /* ---------------- 详情 ---------------- */
  var TaskDetailPage = {
    nav: 'tasks',
    title: function (ctx) {
      var t = store().taskById(ctx.params.id);
      return t ? t.title : '任务详情';
    },
    subtitle: '检查清单、结果录入与检修报告',

    render: function (ctx) {
      var s = store();
      var t = s.taskById(ctx.params.id);
      if (!t) return '<div class="card">' + UI.empty('alert', '任务不存在', '该任务可能已被删除', '<a class="btn btn-primary mt-3" href="#/tasks">返回任务列表</a>') + '</div>';
      var v = s.vehicleById(t.vehicleId);
      var rec = s.recordOfTask(t.id);
      var fault = t.relatedFaultCode ? s.faults().filter(function (f) { return f.code === t.relatedFaultCode; })[0] : null;
      var done = t.checklist.filter(function (c) { return c.result !== '未检'; }).length;
      var pct = t.checklist.length ? Math.round((done / t.checklist.length) * 100) : 0;

      var hero = '<div class="detail-hero">' +
        '<span class="dh-avatar">' + UI.icon('clipboard') + '</span>' +
        '<div class="grow">' +
          '<h2>' + UI.esc(t.title) + UI.badge(t.status) + UI.badge(t.priority + '优先级', t.priority === '高' ? 'danger' : t.priority === '中' ? 'warn' : 'muted') + '</h2>' +
          '<div class="dh-sub">' + UI.esc(t.code) + ' · ' + UI.esc(t.type) + ' · 车辆 ' +
            (v ? '<a href="#/vehicles/' + v.id + '" style="color:#7fe3ff">' + UI.esc(v.code) + '</a>' : '—') +
            ' · 负责人 ' + UI.esc(t.assignee || '未指派') + '</div>' +
        '</div>' +
        '<div class="dh-actions">' +
          (t.status === '待处理' ? '<button class="btn btn-sm btn-primary" data-act="start">' + UI.icon('arrow') + '开始检修</button>' : '') +
          (t.status === '进行中' ? '<button class="btn btn-sm btn-primary" data-act="complete">' + UI.icon('check') + '完成检修</button>' : '') +
          (t.status === '已完成' ? '<button class="btn btn-sm btn-outline" data-act="report">' + UI.icon('file') + '查看报告</button>' : '') +
          '<button class="btn btn-sm btn-outline" data-act="assign">分配</button>' +
          '<button class="btn btn-sm btn-outline" data-act="edit">编辑</button>' +
          '<button class="btn btn-sm btn-danger" data-act="del">删除</button>' +
        '</div>' +
      '</div>';

      var meta = '<div class="card">' + UI.cardHead('任务信息', '', '', 'clipboard') +
        '<dl class="kv-grid">' +
          '<div class="kv"><dt>任务编号</dt><dd class="mono">' + UI.esc(t.code) + '</dd></div>' +
          '<div class="kv"><dt>任务类型</dt><dd>' + UI.esc(t.type) + '</dd></div>' +
          '<div class="kv"><dt>负责人</dt><dd>' + UI.esc(t.assignee || '未指派') + '</dd></div>' +
          '<div class="kv"><dt>计划周期</dt><dd class="mono">' + UI.day(t.plannedStart) + ' ~ ' + UI.day(t.plannedEnd) + '</dd></div>' +
          '<div class="kv"><dt>完成时间</dt><dd class="mono">' + (t.completedAt ? UI.esc(t.completedAt) : '—') + '</dd></div>' +
          '<div class="kv"><dt>创建时间</dt><dd class="mono">' + UI.esc(t.createdAt) + '</dd></div>' +
        '</dl>' +
        '<div class="divider"></div>' +
        '<div class="between"><span class="fs-sm muted">清单完成进度</span><b class="mono">' + done + '/' + t.checklist.length + '</b></div>' +
        '<div class="progress mt-2"><i style="width:' + pct + '%"></i></div>' +
        (fault ? '<div class="divider"></div><div class="fs-xs muted">关联故障</div>' +
          '<div class="mt-2"><b class="fs-sm">' + UI.esc(fault.symptom) + '</b> ' + UI.badge(fault.status) +
          '<div class="fs-xs muted mt-2">' + UI.esc(fault.code) + ' · ' + UI.esc(fault.system) + '</div></div>' : '') +
        (rec ? '<div class="divider"></div><a class="btn btn-sm btn-outline" href="#/records/' + rec.id + '">' + UI.icon('file') + '查看检修记录 ' + UI.esc(rec.code) + '</a>' : '') +
      '</div>';

      var checklist = '<div class="card">' +
        UI.cardHead('检修项目清单', '录入每项检查结果与备注，保存后生效',
          '<div class="row"><button class="btn btn-sm btn-outline" data-act="reset-checklist">重置清单</button>' +
          '<button class="btn btn-sm btn-primary" data-act="save-checklist">保存清单</button></div>', 'check') +
        '<div class="checklist" id="task-checklist">' +
          t.checklist.map(function (c, i) {
            return '<div class="check-item" data-cid="' + c.id + '">' +
              '<div class="ci-name">' + (i + 1) + '. ' + UI.esc(c.item) + '<small>' + UI.esc(c.standard) + '</small></div>' +
              '<select class="select ci-result">' +
                ['未检', '合格', '不合格', '不适用'].map(function (r) {
                  return '<option' + (c.result === r ? ' selected' : '') + '>' + r + '</option>';
                }).join('') + '</select>' +
              '<input class="input ci-note" placeholder="备注" value="' + UI.esc(c.note || '') + '">' +
              '<button class="icon-btn" data-act="remove-item" title="移除该项" style="width:32px;height:32px">' + UI.icon('trash') + '</button>' +
            '</div>';
          }).join('') +
        '</div>' +
        '<div class="row mt-4"><button class="btn btn-sm btn-outline" data-act="add-item">' + UI.icon('plus') + '添加检查项</button>' +
        '<span class="fs-xs muted">清单变更会保存到任务，并影响检修记录中的项目统计</span></div>' +
      '</div>';

      var resultBlock = '<div class="card">' + UI.cardHead('检查结果与检修报告', '', '', 'file') +
        '<form id="task-result-form">' +
          UI.field({ name: 'conclusion', label: '处理情况 / 检修结论', type: 'textarea', rows: 3, value: t.conclusion, placeholder: '说明处理措施与结果' }) +
          UI.field({ name: 'report', label: '检修报告摘要', type: 'textarea', rows: 3, value: t.report, placeholder: '记录关键数据、更换件与遗留问题' }) +
          '<div class="row mt-3"><button type="button" class="btn btn-sm btn-primary" data-act="save-result">保存结论</button>' +
          '<button type="button" class="btn btn-sm btn-outline" data-act="report">预览报告</button></div>' +
        '</form>' +
        (t.status === '已完成' && rec ? '<div class="alert alert-ok mt-4">' + UI.icon('check') +
          '<div>任务已归档为检修记录 <b>' + UI.esc(rec.code) + '</b>，' + UI.day(rec.date) + ' 完成。</div></div>' : '') +
      '</div>';

      return '<section class="stack" id="page-task-detail">' +
        UI.pageBack('#/tasks', '返回任务列表') +
        hero +
        '<div class="grid cols-main">' +
          '<div class="stack">' + checklist + resultBlock + '</div>' +
          meta +
        '</div>' +
      '</section>';
    },

    mount: function (ctx, root) {
      var s = store();
      var t = s.taskById(ctx.params.id);
      if (!t) return;
      var page = root.querySelector('#page-task-detail');
      if (!page) return;

      function collectChecklist() {
        return Array.prototype.map.call(page.querySelectorAll('#task-checklist .check-item'), function (row) {
          var box = row.querySelector('.ci-name');
          var input = box.querySelector('.ci-title');
          var name = input
            ? input.value.trim()
            : String(box.firstChild && box.firstChild.textContent || '').replace(/^\s*\d+\.\s*/, '').trim();
          var stdEl = box.querySelector('small');
          return {
            id: row.getAttribute('data-cid'),
            item: name || '未命名检查项',
            standard: stdEl ? stdEl.textContent : '',
            result: row.querySelector('.ci-result').value,
            note: row.querySelector('.ci-note').value
          };
        });
      }

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        var latest = store().taskById(t.id);

        if (act === 'edit') openTaskForm(latest, null, function () { Router.render(); });
        if (act === 'assign') openAssign(latest);
        if (act === 'del') confirmDeleteTask(latest);
        if (act === 'start') {
          var r = store().updateTaskStatus(t.id, '进行中');
          if (r.ok) { UI.toast('任务已开始，可录入检查结果', 'ok'); Router.render(); }
        }
        if (act === 'complete') openComplete(latest);
        if (act === 'report') openReport(latest);
        if (act === 'save-checklist') {
          store().saveChecklist(t.id, collectChecklist());
          UI.toast('检查清单已保存', 'ok');
          Router.render();
        }
        if (act === 'reset-checklist') {
          UI.confirm({
            title: '重置检查清单',
            message: '将按任务类型重新生成检查项，已录入的结果会全部清空。',
            confirmText: '重置', danger: true
          }).then(function (ok) {
            if (!ok) return;
            store().saveChecklist(t.id, CGStore.makeChecklist(latest.type));
            UI.toast('清单已重置', 'ok');
            Router.render();
          });
        }
        if (act === 'add-item') {
          var box = page.querySelector('#task-checklist');
          var row = document.createElement('div');
          row.className = 'check-item';
          row.setAttribute('data-cid', 'C' + Date.now().toString(36));
          row.innerHTML = '<div class="ci-name"><input class="input ci-title" placeholder="检查项目名称" style="min-height:32px"><small>自定义检查项</small></div>' +
            '<select class="select ci-result"><option>未检</option><option>合格</option><option>不合格</option><option>不适用</option></select>' +
            '<input class="input ci-note" placeholder="备注">' +
            '<button class="icon-btn" data-act="remove-item" style="width:32px;height:32px">' + UI.icon('trash') + '</button>';
          box.appendChild(row);
          row.querySelector('.ci-title').focus();
        }
        if (act === 'remove-item') {
          var item = btn.closest('.check-item');
          if (item) item.remove();
        }
        if (act === 'save-result') {
          var data = UI.formData(page.querySelector('#task-result-form'));
          store().saveTaskResult(t.id, {
            conclusion: data.conclusion,
            report: data.report,
            checklist: collectChecklist()
          });
          UI.toast('检修结论已保存', 'ok');
          Router.render();
        }
      });
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.tasks = TasksPage;
  global.Pages.taskDetail = TaskDetailPage;
})(typeof window !== 'undefined' ? window : globalThis);
