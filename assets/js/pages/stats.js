/* =========================================================
   pages/stats.js — 数据统计
   所有图表均由 store 中的真实记录计算；演示数据会显式标注
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;

  function store() { return global.App.store; }

  /* 考核报表筛选状态（跨渲染保留） */
  var rep = { month: '', team: '全部', line: '全部' };

  function monthNow() {
    var d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  }

  function repOptions() {
    var s = store();
    var teams = [];
    var lines = ['全部'];
    s.state.users.forEach(function (u) {
      if (u.team && teams.indexOf(u.team) === -1) teams.push(u.team);
      if (u.line && u.line !== '全段' && lines.indexOf(u.line) === -1) lines.push(u.line);
    });
    lines.push('1号线'); lines.push('2号线'); lines.push('3号线');
    var uniq = function (a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); };
    return { teams: ['全部'].concat(uniq(teams).sort()), lines: uniq(lines) };
  }

  function pctCard(label, value, sub, tone) {
    return '<div class="stat-card" data-tone="' + (tone || '') + '">' +
      '<div class="stat-top"><span class="stat-label">' + label + '</span></div>' +
      '<div class="stat-value">' + value + '</div>' +
      '<div class="muted-xs" style="margin-top:2px">' + (sub || '') + '</div></div>';
  }

  function reportBlock() {
    if (!S.Guard.can('report:view')) return '';
    var s = store();
    if (!rep.month) rep.month = monthNow();
    var opts = repOptions();
    var r = s.report({ month: rep.month, team: rep.team, line: rep.line });

    var overdueRows = (r.overdue || []).slice(0, 8).map(function (t) {
      return '<tr><td class="cell-code">' + UI.esc(t.code) + '</td><td>' + UI.esc(t.title) + '</td>' +
        '<td>' + UI.esc(t.assignee || '未指派') + '</td>' +
        '<td class="muted-xs">' + UI.esc(String(t.plannedEnd || '').slice(0, 10)) + '</td>' +
        '<td>' + UI.statusBadge(t.status) + '</td></tr>';
    }).join('');

    var controls = '<div class="head-actions">' +
      '<input class="input input-sm" type="month" id="rep-month" value="' + UI.esc(rep.month) + '" aria-label="统计月份">' +
      '<select class="select select-sm" id="rep-team" aria-label="班组">' +
        opts.teams.map(function (t) {
          return '<option value="' + UI.esc(t) + '"' + (rep.team === t ? ' selected' : '') + '>' +
            (t === '全部' ? '全部班组' : t) + '</option>';
        }).join('') + '</select>' +
      '<select class="select select-sm" id="rep-line" aria-label="线路">' +
        opts.lines.map(function (l) {
          return '<option value="' + UI.esc(l) + '"' + (rep.line === l ? ' selected' : '') + '>' +
            (l === '全部' ? '全部线路' : l) + '</option>';
        }).join('') + '</select>' +
      '<button class="btn btn-sm" id="rep-export">' + UI.icon('print') + '导出考核表</button>' +
      '</div>';

    return '<div class="card" id="report-card">' +
      UI.cardHead('考核报表 · ' + rep.month, '按月份 / 班组 / 线路统计，口径见页末说明', '', 'chart') +
      controls +
      '<div class="grid grid-4 mt-4">' +
        pctCard('故障闭环率', r.closeRate + '%', '闭环 ' + r.closed + ' / 故障 ' + r.faultTotal, 'ok') +
        pctCard('任务按时完成率', r.onTimeRate + '%', '任务 ' + r.taskTotal + ' · 完成 ' + r.taskDone, 'info') +
        pctCard('平均处置时长', r.avgHours + '<small>h</small>', '故障发生 → 闭环', 'warn') +
        pctCard('逾期未完成', r.overdue.length, '计划完成日已过', 'danger') +
      '</div>' +
      '<div class="grid grid-2 mt-4" style="gap:12px">' +
        pctCard('知识检索命中率', r.hitRate + '%', '命中 / 总检索次数', 'info') +
        pctCard('诊断建议采纳率', r.adoptRate + '%', '已回填 ' + r.diagReviewed + ' / 诊断 ' + r.diagTotal, 'ok') +
      '</div>' +
      '<div class="mt-4"><div class="between" style="margin-bottom:6px">' +
        '<b class="fs-sm">逾期任务清单</b><span class="muted-xs">共 ' + r.overdue.length + ' 项</span></div>' +
        (r.overdue.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>任务编号</th><th>任务名称</th><th>责任人</th><th>计划完成</th><th>状态</th></tr></thead><tbody>' + overdueRows + '</tbody></table></div>'
          : UI.empty('check', '本月没有逾期任务', '所有任务均在计划时间内完成')) + '</div>' +
      '<p class="hint mt-3">导出件含导出人与时间水印，用于留档追溯；统计口径与系统内一致，不做人工调整。</p>' +
      '</div>';
  }

  var SYSTEMS_COLORS = {
    '转向架': '#2f86ff', '制动': '#37d2ff', '牵引': '#a78bfa',
    '辅助供电': '#23c98a', '车门': '#ffb224', '空调': '#ff5f6d', '列车网络控制': '#5b8def'
  };

  function monthlyRecords(records) {
    var months = [];
    var now = new Date();
    for (var i = 5; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      var key = d.getFullYear() + '-' + (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
      months.push({ key: key, label: (d.getMonth() + 1) + '月', value: 0 });
    }
    records.forEach(function (r) {
      var k = (r.date || '').slice(0, 7);
      months.forEach(function (m) { if (m.key === k) m.value++; });
    });
    return months;
  }

  var StatsPage = {
    nav: 'stats',
    title: '数据统计',
    subtitle: '故障分布、月度任务、完成率与车辆故障排行',

    render: function () {
      var s = store();
      var st = s.stats();
      var records = monthlyRecords(s.records());

      var kpis = '<div class="grid grid-4">' +
        kpi('车辆总数', st.vehicleTotal, '列', 'train', '#2f86ff') +
        kpi('故障记录', st.faultTotal, '条', 'alert', '#ff5f6d') +
        kpi('任务完成率', st.completionRate + '%', '', 'check', '#23c98a') +
        kpi('检修记录', st.recordsTotal, '条', 'file', '#37d2ff') +
        '</div>';

      /* 故障类型统计 */
      var systemBars = st.faultBySystem.map(function (x) {
        return { name: x.name, value: x.value, color: SYSTEMS_COLORS[x.name] };
      });
      var systemTotal = st.faultBySystem.reduce(function (a, b) { return a + b.value; }, 0);
      var faultTypeCard = '<div class="card">' +
        UI.cardHead('故障类型统计', '按车辆系统分类 · 共 ' + systemTotal + ' 条故障', '', 'chart') +
        (systemTotal
          ? UI.chart.hbar(systemBars, { labelWidth: 92, unit: ' 条' })
          : UI.empty('chart', '暂无故障数据', '录入故障记录后自动生成统计')) +
        '<div class="chart-legend">' + st.faultBySystem.map(function (x) {
          return '<span><i style="background:' + SYSTEMS_COLORS[x.name] + '"></i>' + UI.esc(x.name) + ' ' + x.value + '</span>';
        }).join('') + '</div>' +
        '</div>';

      /* 月度任务统计 */
      var monthCard = '<div class="card">' +
        UI.cardHead('月度检修任务统计', '近 6 个月 · 新建与完成数量', '', 'chart') +
        UI.chart.bars({
          labels: st.months.map(function (m) { return m.label; }),
          series: [
            { name: '新建任务', color: '#2f86ff', data: st.months.map(function (m) { return m.created; }) },
            { name: '完成任务', color: '#23c98a', data: st.months.map(function (m) { return m.completed; }) }
          ],
          height: 250, showValue: true, unit: ' 个'
        }) +
        '<div class="chart-legend"><span><i style="background:#2f86ff"></i>新建任务</span><span><i style="background:#23c98a"></i>完成任务</span></div>' +
        '</div>';

      /* 完成率 */
      var totalTask = Math.max(1, st.taskTotal);
      var rateCard = '<div class="card">' +
        UI.cardHead('任务完成率', '按任务状态计算', '', 'check') +
        '<div class="row" style="justify-content:center">' + UI.chart.gauge(st.completionRate, { label: '任务完成率' }) + '</div>' +
        '<div class="grid grid-2" style="gap:10px;margin-top:8px">' +
          miniRow('待处理', st.taskPending, '#ffb224') +
          miniRow('进行中', st.taskDoing, '#2f86ff') +
          miniRow('已完成', st.taskDone, '#23c98a') +
          miniRow('逾期未完成', st.overdueTasks, '#ff5f6d') +
        '</div>' +
        '<div class="mt-4"><div class="between fs-xs muted" style="margin-bottom:5px">' +
          '<span>任务状态构成</span><span>共 ' + st.taskTotal + ' 个</span></div>' +
          '<div style="display:flex;height:10px;border-radius:99px;overflow:hidden;background:rgba(255,255,255,.06)">' +
            (st.taskPending ? '<i style="width:' + (st.taskPending / totalTask * 100) + '%;background:#ffb224"></i>' : '') +
            (st.taskDoing ? '<i style="width:' + (st.taskDoing / totalTask * 100) + '%;background:#2f86ff"></i>' : '') +
            (st.taskDone ? '<i style="width:' + (st.taskDone / totalTask * 100) + '%;background:#23c98a"></i>' : '') +
          '</div></div>' +
        '</div>';

      /* 车辆故障排行 */
      var vehicleCard = '<div class="card">' +
        UI.cardHead('车辆故障记录统计', '故障数量前 6 的车辆', '<a class="btn btn-sm btn-ghost" href="#/vehicles">车辆档案</a>', 'train') +
        (st.faultByVehicle.length && st.faultByVehicle[0].value
          ? UI.chart.hbar(st.faultByVehicle.map(function (v, i) {
            return { name: v.name, value: v.value, color: ['#37d2ff', '#2f86ff', '#5b8def', '#a78bfa', '#ffb224', '#23c98a'][i % 6] };
          }), { labelWidth: 84, unit: ' 条' })
          : UI.empty('train', '暂无车辆故障数据', '')) +
        '</div>';

      /* 故障状态/严重度 */
      var severityBars = ['高', '中', '低'].map(function (lv) {
        return {
          name: lv + '级',
          value: st.faultBySeverity[lv] || 0,
          color: lv === '高' ? '#ff5f6d' : lv === '中' ? '#ffb224' : '#5b8def'
        };
      });
      var severityCard = '<div class="card">' +
        UI.cardHead('故障严重度分布', '未闭环 ' + (st.faultPending + st.faultDoing) + ' 条 · 闭环率 ' + st.faultCloseRate + '%', '', 'alert') +
        UI.chart.donut(
          [{ name: '待处理', value: st.faultPending, color: '#ffb224' },
           { name: '处理中', value: st.faultDoing, color: '#2f86ff' },
           { name: '已闭环', value: st.faultClosed, color: '#23c98a' }],
          { size: 170, thickness: 18, centerValue: st.faultTotal, centerLabel: '故障总数' }
        ) +
        '<div class="chart-legend"><span><i style="background:#ffb224"></i>待处理 ' + st.faultPending + '</span>' +
        '<span><i style="background:#2f86ff"></i>处理中 ' + st.faultDoing + '</span>' +
        '<span><i style="background:#23c98a"></i>已闭环 ' + st.faultClosed + '</span></div>' +
        '<div class="divider"></div>' +
        UI.chart.hbar(severityBars, { labelWidth: 46, rowH: 30, unit: ' 条' }) +
        '</div>';

      /* 月度检修记录 */
      var recordTrend = '<div class="card">' +
        UI.cardHead('月度检修记录趋势', '近 6 个月归档记录数', '', 'file') +
        UI.chart.line({
          labels: records.map(function (m) { return m.label; }),
          series: [{ name: '检修记录', color: '#37d2ff', data: records.map(function (m) { return m.value; }) }],
          height: 220
        }) +
        '</div>';

      var demoNote = st.demo
        ? '<div class="alert alert-warn">' + UI.icon('alert') +
          '<div><b>当前统计基于内置演示数据</b>：车辆 ' + st.vehicleTotal + ' 列、故障 ' + st.faultTotal +
          ' 条、任务 ' + st.taskTotal + ' 个、检修记录 ' + st.recordsTotal + ' 条，均为示例数据，用于演示统计口径。' +
          '可在<a href="#/settings" style="color:#ffd479;text-decoration:underline">系统设置</a>中清空演示数据并录入真实数据，清空后本页标记会自动变为「业务数据」。</div></div>'
        : '<div class="alert alert-ok">' + UI.icon('check') +
          '<div>当前统计基于本机录入的业务数据（' + st.vehicleTotal + ' 列车辆、' + st.faultTotal + ' 条故障、' +
          st.taskTotal + ' 个任务、' + st.recordsTotal + ' 条记录）。</div></div>';

      return '<section class="stack" id="page-stats" style="gap:18px">' +
        '<div class="between wrap">' +
          '<div><h2 style="font-size:18px;font-weight:700">运营与检修数据看板</h2>' +
          '<p class="fs-xs muted" style="margin-top:3px">统计口径：全部来自车辆、故障、任务与检修记录，无硬编码数字</p></div>' +
        '</div>' +
        demoNote + reportBlock() + kpis +
        '<div class="grid cols-wide">' + faultTypeCard + rateCard + '</div>' +
        '<div class="grid cols-wide">' + monthCard + severityCard + '</div>' +
        '<div class="grid cols-even">' + vehicleCard + recordTrend + '</div>' +
        '<div class="card flat">' + UI.cardHead('统计口径说明', '', '', 'alert') +
          '<dl class="kv-grid">' +
            kv('待处理故障', '故障状态为「待处理」的记录数') +
            kv('待检修任务', '任务状态为「待处理」与「进行中」之和') +
            kv('任务完成率', '已完成任务 ÷ 任务总数（四舍五入）') +
            kv('故障闭环率', '已闭环故障 ÷ 故障总数') +
            kv('月度任务', '按任务创建时间与完成时间分别归入自然月') +
            kv('车辆故障统计', '按车辆聚合故障记录，取数量前 6') +
            kv('按时完成率', '已完成任务中，完成日 ≤ 计划完成日的占比') +
            kv('平均处置时长', '已闭环故障「闭环时间 − 发生时间」的算术平均（小时）') +
            kv('知识检索命中率', '检索有结果的次数 ÷ 总检索次数（含诊断页与全局搜索）') +
            kv('诊断建议采纳率', '回填「采纳」的诊断数 ÷ 已回填诊断数') +
          '</dl>' +
        '</div>' +
      '</section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-stats');
      if (!page) return;
      var card = page.querySelector('#report-card');
      if (!card) return;

      function repaint() {
        var host = page.querySelector('#report-card');
        if (!host) return;
        var html = reportBlock();
        if (!html) return;
        host.outerHTML = html;
        bind();
      }

      function bind() {
        var c = page.querySelector('#report-card');
        if (!c) return;
        var m = c.querySelector('#rep-month');
        if (m) m.addEventListener('change', function () { rep.month = m.value || monthNow(); repaint(); });
        var t = c.querySelector('#rep-team');
        if (t) t.addEventListener('change', function () { rep.team = t.value; repaint(); });
        var l = c.querySelector('#rep-line');
        if (l) l.addEventListener('change', function () { rep.line = l.value; repaint(); });
        var e = c.querySelector('#rep-export');
        if (e) e.addEventListener('click', exportReport);
      }

      bind();
    }
  };

  /* ---------------- 导出考核表（带水印信息） ---------------- */
  function exportReport() {
    var g = S.Guard.require('report:export');
    if (!g.ok) return UI.toast(g.error, 'danger');

    var s = store();
    var r = s.report({ month: rep.month, team: rep.team, line: rep.line });
    var who = S.Auth.name();
    var at = UI.nowLocal().replace('T', ' ');

    var rows = [
      ['考核报表', rep.month],
      ['统计范围', '班组：' + rep.team + '；线路：' + rep.line],
      ['导出人', who + '（' + S.Auth.role() + '）'],
      ['导出时间', at],
      ['', ''],
      ['指标', '数值'],
      ['故障闭环率(%)', r.closeRate],
      ['故障总数', r.faultTotal],
      ['已闭环', r.closed],
      ['任务按时完成率(%)', r.onTimeRate],
      ['任务总数', r.taskTotal],
      ['已完成任务', r.taskDone],
      ['逾期未完成', r.overdue.length],
      ['平均处置时长(h)', r.avgHours],
      ['知识检索命中率(%)', r.hitRate],
      ['诊断建议采纳率(%)', r.adoptRate],
      ['', ''],
      ['逾期任务清单', ''],
      ['任务编号', '任务名称', '责任人', '计划完成', '状态']
    ];
    (r.overdue || []).forEach(function (t) {
      rows.push([t.code, t.title, t.assignee || '未指派', String(t.plannedEnd || '').slice(0, 10), t.status]);
    });
    rows.push(['', '']);
    rows.push(['水印', '内部考核材料 · 导出人 ' + who + ' · ' + at + ' · 禁止外传']);

    var esc = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var csv = rows.map(function (r2) { return r2.map(esc).join(','); }).join('\r\n');
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '考核报表-' + rep.month + '-' + rep.team + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);

    S.Audit.write('导出考核报表', 'report', rep.month, rep.team + ' / ' + rep.line,
      '闭环率 ' + r.closeRate + '% · 按时率 ' + r.onTimeRate + '%', '成功');
    UI.toast('考核表已导出，含导出人水印', 'ok');
  }

  function kpi(label, value, unit, icon, color) {
    return '<div class="stat-card">' +
      '<div class="stat-top"><span class="stat-label">' + label + '</span>' +
      '<span class="stat-icon" style="color:' + color + ';background:' + color + '1a;border-color:' + color + '33">' +
      UI.icon(icon) + '</span></div>' +
      '<div class="stat-value">' + value + (unit ? '<small>' + unit + '</small>' : '') + '</div>' +
      '</div>';
  }

  function miniRow(label, value, color) {
    return '<div class="card flat" style="padding:10px 12px;border-radius:10px">' +
      '<div class="fs-xs muted">' + label + '</div>' +
      '<div style="font-size:18px;font-weight:700;color:' + color + '">' + value + '</div></div>';
  }

  function kv(k, v) {
    return '<div class="kv"><dt>' + k + '</dt><dd style="font-weight:500;font-size:12.5px">' + v + '</dd></div>';
  }

  global.Pages = global.Pages || {};
  global.Pages.stats = StatsPage;
})(typeof window !== 'undefined' ? window : globalThis);
