/* =========================================================
   pages/home.js — 首页：车辆状态 / 故障预警 / 检修任务 / AI 诊断
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;

  function store() { return global.App.store; }

  function todayText() {
    var d = new Date();
    var week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · 星期' + week;
  }

  function statCard(opts) {
    return '<a class="stat-card" data-tone="' + (opts.tone || '') + '" href="' + opts.href + '">' +
      '<div class="stat-top"><span class="stat-label">' + UI.esc(opts.label) + '</span>' +
      '<span class="stat-icon">' + UI.icon(opts.icon) + '</span></div>' +
      '<div class="stat-value">' + UI.esc(String(opts.value)) +
      (opts.unit ? '<small>' + UI.esc(opts.unit) + '</small>' : '') + '</div>' +
      '<div class="stat-foot">' + opts.foot + '</div>' +
      '</a>';
  }

  function taskRow(t, vehicles) {
    var v = vehicles[t.vehicleId];
    var overdue = t.status !== '已完成' && t.plannedEnd && t.plannedEnd < UI.today();
    return '<div class="list-item">' +
      '<div class="li-main">' +
        '<div class="li-title">' +
          '<a href="#/tasks/' + t.id + '">' + UI.esc(t.title) + '</a>' +
          UI.badge(t.status) +
          (t.priority === '高' ? '<span class="badge badge-danger badge-plain">高优先级</span>' : '') +
        '</div>' +
        '<div class="li-sub">' +
          '<span>' + UI.icon('train', 'inline-ico') + UI.esc(v ? v.code : '—') + ' · ' + UI.esc(t.type) + '</span>' +
          '<span>负责人 ' + UI.esc(t.assignee || '未指派') + '</span>' +
          '<span' + (overdue ? ' style="color:#ff9aa3"' : '') + '>计划 ' + UI.day(t.plannedEnd) + (overdue ? ' · 已逾期' : '') + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="li-side">' +
        '<a class="btn btn-sm btn-outline" href="#/tasks/' + t.id + '">处理</a>' +
      '</div>' +
    '</div>';
  }

  function recordRow(r, vehicles) {
    var v = vehicles[r.vehicleId];
    return '<div class="list-item">' +
      '<div class="li-main">' +
        '<div class="li-title">' +
          '<a href="#/records/' + r.id + '">' + UI.esc(r.taskTitle || r.code) + '</a>' +
          UI.badge(r.result) +
        '</div>' +
        '<div class="li-sub">' +
          '<span>' + UI.esc(v ? v.code : '—') + '</span>' +
          '<span>' + UI.day(r.date) + '</span>' +
          '<span>检查项 ' + r.itemTotal + ' 项 / 合格 ' + r.itemPass + ' 项</span>' +
        '</div>' +
      '</div>' +
      '<div class="li-side"><a class="btn btn-sm btn-ghost" href="#/records/' + r.id + '">详情</a></div>' +
    '</div>';
  }

  function faultRow(f, vehicles) {
    var v = vehicles[f.vehicleId];
    return '<div class="list-item">' +
      '<div class="li-main">' +
        '<div class="li-title">' +
          '<a href="#/vehicles/' + f.vehicleId + '">' + UI.esc(f.symptom) + '</a>' +
          UI.severityBadge(f.severity) +
        '</div>' +
        '<div class="li-sub">' +
          '<span>' + UI.esc(v ? v.code : '—') + ' · ' + UI.esc(f.system) + '</span>' +
          '<span>' + UI.relTime(f.occurredAt) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="li-side">' + UI.badge(f.status) + '</div>' +
    '</div>';
  }

  var HomePage = {
    nav: 'home',
    title: '首页',
    subtitle: '车辆状态、故障预警与检修任务一屏掌握',

    render: function () {
      var s = store();
      var st = s.stats();
      var vehicles = {};
      s.vehicles().forEach(function (v) { vehicles[v.id] = v; });

      var pending = st.taskPending + st.taskDoing;
      var openFaults = s.openFaults(4);
      var recent = s.recentRecords(5);
      var tasks = s.pendingTasks(5);

      var faultTone = st.faultPending > 0 ? 'danger' : 'ok';
      var taskTone = st.taskPending > 0 ? 'warn' : 'ok';

      /* ---- 统计卡 ---- */
      var statsHtml =
        '<div class="grid grid-4">' +
          statCard({
            label: '车辆总数', value: st.vehicleTotal, unit: '列', icon: 'train', href: '#/vehicles',
            foot: '<span class="dot dot-ok"></span>运营 ' + st.vehicleByStatus['运营'] +
              ' · 检修 ' + st.vehicleByStatus['检修中'] + ' · 停用 ' + st.vehicleByStatus['停用']
          }) +
          statCard({
            label: '待处理故障', value: st.faultPending, unit: '项', icon: 'alert', tone: faultTone, href: '#/vehicles?fault=1',
            foot: '处理中 ' + st.faultDoing + ' 项 · 累计闭环率 ' + st.faultCloseRate + '%'
          }) +
          statCard({
            label: '待检修任务', value: pending, unit: '项', icon: 'clipboard', tone: taskTone, href: '#/tasks?status=待处理',
            foot: '待处理 ' + st.taskPending + ' · 进行中 ' + st.taskDoing +
              (st.overdueTasks ? ' · <span class="down">逾期 ' + st.overdueTasks + '</span>' : '')
          }) +
          statCard({
            label: '已完成检修任务', value: st.taskDone, unit: '项', icon: 'check', tone: 'ok', href: '#/tasks?status=已完成',
            foot: '任务完成率 ' + st.completionRate + '% · 本月新增 ' + st.monthTasks + ' 项'
          }) +
        '</div>';

      /* ---- 快捷入口 ---- */
      var quick = [
        { href: '#/diagnosis', icon: 'spark', name: 'AI故障诊断', desc: '按知识库推理候选原因' },
        { href: '#/vehicles', icon: 'train', name: '车辆档案', desc: '台账与全生命周期记录' },
        { href: '#/tasks', icon: 'clipboard', name: '检修任务', desc: '派工、清单与状态流转' },
        { href: '#/kb', icon: 'book', name: '故障知识库', desc: '7 大系统处置资料' },
        { href: '#/records', icon: 'file', name: '检修记录', desc: '查询与报告导出' },
        { href: '#/stats', icon: 'chart', name: '数据统计', desc: '故障分布与完成率' }
      ];
      var quickHtml = '<div class="quick-grid">' + quick.map(function (q) {
        return '<a class="quick-item" href="' + q.href + '">' +
          '<span class="qi-icon">' + UI.icon(q.icon) + '</span>' +
          '<b>' + q.name + '</b><span>' + q.desc + '</span></a>';
      }).join('') + '</div>';

      /* ---- 故障预警 ---- */
      var faultHtml = '<div class="card">' +
        UI.cardHead('故障预警', '未闭环故障，按严重度排序', '<a class="btn btn-sm btn-ghost" href="#/vehicles?fault=1">全部</a>', 'alert') +
        (openFaults.length
          ? '<div class="list">' + openFaults.map(function (f) { return faultRow(f, vehicles); }).join('') + '</div>'
          : UI.empty('check', '当前没有未闭环故障', '所有故障均已闭环处理')) +
        '</div>';

      /* ---- 待处理任务 ---- */
      var taskHtml = '<div class="card">' +
        UI.cardHead('待处理任务', '按计划完成时间排序', '<a class="btn btn-sm btn-ghost" href="#/tasks">全部任务</a>', 'clipboard') +
        (tasks.length
          ? '<div class="list">' + tasks.map(function (t) { return taskRow(t, vehicles); }).join('') + '</div>'
          : UI.empty('check', '暂无待处理任务', '可以创建新的检修任务')) +
        '</div>';

      /* ---- 最近记录 ---- */
      var recordHtml = '<div class="card">' +
        UI.cardHead('最近检修记录', '已完成检修的归档记录', '<a class="btn btn-sm btn-ghost" href="#/records">全部记录</a>', 'file') +
        (recent.length
          ? '<div class="list">' + recent.map(function (r) { return recordRow(r, vehicles); }).join('') + '</div>'
          : UI.empty('file', '暂无检修记录', '完成任务后会自动生成检修记录')) +
        '</div>';

      /* ---- 右侧：车辆状态 + AI 入口 ---- */
      var vStatus = st.vehicleByStatus;
      var vTotal = Math.max(1, st.vehicleTotal);
      var barH = function (label, val, tone) {
        var pct = Math.round((val / vTotal) * 100);
        return '<div style="margin-bottom:12px">' +
          '<div class="between" style="margin-bottom:5px"><span class="fs-sm dim">' + label + '</span>' +
          '<span class="fs-sm mono">' + val + ' 列</span></div>' +
          '<div class="progress" data-tone="' + tone + '"><i style="width:' + pct + '%"></i></div></div>';
      };
      var vHtml = '<div class="card">' +
        UI.cardHead('车辆状态', '共 ' + st.vehicleTotal + ' 列 · 总里程 ' + UI.fmtNum(st.totalMileage) + ' km', '', 'train') +
        barH('运营', vStatus['运营'], 'ok') +
        barH('检修中', vStatus['检修中'], 'warn') +
        barH('停用', vStatus['停用'], '') +
        '<div class="divider"></div>' +
        '<div class="between"><span class="fs-sm muted">本月检修记录</span><b class="mono">' + st.recordsThisMonth + ' 条</b></div>' +
        '<div class="between mt-2"><span class="fs-sm muted">知识库条目</span><b class="mono">' + st.kbTotal + ' 条</b></div>' +
        '<div class="between mt-2"><span class="fs-sm muted">诊断记录</span><b class="mono">' + st.diagnosisTotal + ' 条</b></div>' +
        '</div>';

      var aiHtml = '<div class="card" style="border-color:rgba(167,139,250,0.3);background:' +
        'radial-gradient(320px 160px at 100% 0%, rgba(167,139,250,0.18), transparent 70%),' +
        'linear-gradient(180deg, rgba(25,32,72,0.9), rgba(8,25,45,0.94))">' +
        '<div class="row" style="align-items:flex-start;gap:12px">' +
          '<span class="stat-icon" style="color:#c9b8ff;background:rgba(167,139,250,0.14);border-color:rgba(167,139,250,0.3)">' +
            UI.icon('spark') + '</span>' +
          '<div class="grow"><b style="font-size:14px">AI 故障诊断</b>' +
          '<p class="fs-xs muted" style="margin-top:4px;line-height:1.6">' +
            '录入故障现象，从知识库匹配候选原因、检查项与处置建议。' +
            '未配置大模型接口时使用<b style="color:#c9b8ff">本地规则推理（演示）</b>，结果会明确标注。' +
          '</p></div>' +
        '</div>' +
        '<div class="row mt-4">' +
          '<a class="btn btn-primary grow" href="#/diagnosis">' + UI.icon('spark') + '开始诊断</a>' +
          '<a class="btn btn-outline" href="#/diagnosis?tab=history">历史</a>' +
        '</div>' +
        '</div>';

      return '' +
        '<section class="stack" style="gap:18px">' +
          '<div class="between wrap" style="align-items:flex-end">' +
            '<div><h2 style="font-size:18px;font-weight:700">运行总览</h2>' +
            '<p class="fs-xs muted" style="margin-top:3px">' + todayText() + ' · 数据更新于 ' +
            UI.esc((s.state.meta && s.state.meta.updatedAt) || '—') + '</p></div>' +
          '</div>' +
          statsHtml +
          '<div class="card" style="padding:16px">' + UI.cardHead('快捷入口', '常用功能一键直达', '', 'spark') + quickHtml + '</div>' +
          '<div class="grid cols-main">' +
            taskHtml + faultHtml +
          '</div>' +
          '<div class="grid cols-main">' +
            recordHtml +
            '<div class="stack">' + aiHtml + vHtml + '</div>' +
          '</div>' +
        '</section>';
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.home = HomePage;
})(typeof window !== 'undefined' ? window : globalThis);
