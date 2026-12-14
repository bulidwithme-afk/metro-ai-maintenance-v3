/* =========================================================
   pages/faults.js — 故障单：受理 / 派工 / 状态流转 / 回填闭环
   · 闭环前必须完成诊断回填（FR-07 / AC-05）
   · 派工写站内消息 + 审计；状态变更前后值入审计
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;

  function store() { return global.App.store; }

  var filter = { q: '', status: '全部', system: '全部', source: '全部', severity: '全部' };

  var SOURCE_TONE = { '司机报修': 'warn', '巡检': 'info', '车载监测': 'ai', '计划检修': 'muted' };

  /* ---------------- 派工 ---------------- */
  function openAssign(f) {
    var guard = S.Guard.require('fault:assign');
    if (!guard.ok) return UI.toast(guard.error, 'danger');

    var s = store();
    var users = s.state.users.filter(function (u) { return u.status === '启用' && (u.role === '检修工人' || u.role === '检修工程师'); });
    var kbList = s.kb().filter(function (k) { return k.system === f.system; });

    UI.modal({
      title: '派工 · ' + f.code,
      subtitle: f.system + ' · ' + f.symptom.slice(0, 28),
      body: '<form id="assign-form"><div class="form-grid">' +
        UI.field({ name: 'assigneeId', label: '执行人', type: 'select', required: true, placeholder: '请选择执行人',
          options: users.map(function (u) { return { value: u.id, label: u.name + ' · ' + u.role + ' · ' + u.team }; }),
          value: f.assigneeId || '' }) +
        UI.field({ name: 'dueAt', label: '计划完成时间', type: 'date', required: true, value: (f.plannedEnd || UI.today()).slice(0, 10) }) +
        UI.field({ name: 'kbRef', label: '关联知识条目（可选）', type: 'select', className: 'col-span-2',
          placeholder: kbList.length ? '不关联' : '该系统中暂无已发布条目',
          options: [{ value: '', label: '不关联' }].concat(kbList.map(function (k) { return { value: k.id, label: k.id + ' · ' + k.name }; })),
          value: f.kbRef || '' }) +
        '</div><p class="hint mt-3">派工后推送企业微信，失败自动降级为站内消息；执行人未读将显示红点。</p></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="assign-ok">确认派工</button>',
      onMount: function (el, close) {
        el.querySelector('#assign-ok').addEventListener('click', function () {
          var data = UI.formData(el.querySelector('#assign-form'));
          if (!data.assigneeId) return UI.toast('请选择执行人', 'warn');
          var u = store().userById(data.assigneeId);
          var before = f.status + ' / ' + (f.assignee || '未指派');
          var res = store().assignFault(f.id, {
            assignee: u.name, assigneeId: u.id, dueAt: data.dueAt + ' 18:00', kbRef: data.kbRef
          });
          if (!res.ok) return UI.toast(res.error, 'danger');
          f.plannedEnd = data.dueAt + ' 18:00';
          S.Audit.status('故障派工', 'fault', f.id, before, res.data.status + ' / ' + u.name);
          UI.toast('已派工给 ' + u.name + '，站内消息已发送', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  /* ---------------- 诊断结果回填（必填拦截） ---------------- */
  function openFeedback(f) {
    var guard = S.Guard.require('fault:feedback');
    if (!guard.ok) return UI.toast(guard.error, 'danger');

    var s = store();
    var kbList = s.kb().filter(function (k) { return k.system === f.system; });
    var fb = f.feedback || {};

    UI.modal({
      title: '诊断结果回填 · ' + f.code,
      subtitle: '回填数据进入采纳率统计，并反哺知识库扩充清单',
      body: '<form id="fb-form" novalidate><div class="form-grid">' +
        UI.field({ name: 'actualCause', label: '实际原因', required: true, value: fb.actualCause || '', className: 'col-span-2',
          placeholder: '如 缓解电磁阀卡滞，更换后复测正常' }) +
        UI.field({ name: 'kbId', label: '采用的知识条目', type: 'select', required: true, className: 'col-span-2',
          placeholder: kbList.length ? '请选择条目（诊断引用依赖编号）' : '该系统中暂无已发布条目',
          options: kbList.map(function (k) { return { value: k.id, label: k.id + ' · ' + k.name }; }),
          value: fb.kbId || '' }) +
        UI.field({ name: 'adopted', label: '是否采纳 AI 建议', type: 'select', required: true,
          options: ['是', '否'], value: fb.adopted === false ? '否' : '是' }) +
        UI.field({ name: 'reasonCode', label: '未采纳原因', type: 'select',
          options: [{ value: '', label: '（采纳时无需填写）' }].concat(CGStore.REJECT_REASONS.map(function (r) { return { value: r, label: r }; })),
          value: fb.reasonCode || '' }) +
        UI.field({ name: 'remark', label: '补充说明（可选）', type: 'textarea', className: 'col-span-2', rows: 2, value: fb.remark || '' }) +
        '</div></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="fb-ok">保存回填</button>',
      onMount: function (el, close) {
        var form = el.querySelector('#fb-form');
        el.querySelector('#fb-ok').addEventListener('click', function () {
          UI.clearErrors(form);
          var d = UI.formData(form);
          var me = S.Auth.me();
          var res = store().saveFaultFeedback(f.id, {
            actualCause: d.actualCause, kbId: d.kbId,
            adopted: d.adopted === '是', reasonCode: d.reasonCode,
            remark: d.remark, by: me ? me.name : ''
          });
          if (!res.ok) {
            var errs = {};
            if (/实际原因/.test(res.error)) errs.actualCause = res.error;
            else if (/知识条目/.test(res.error)) errs.kbId = res.error;
            else if (/未采纳/.test(res.error)) errs.reasonCode = res.error;
            else errs._ = res.error;
            UI.setErrors(form, errs);
            UI.toast(res.error, 'danger');
            highlight(form, errs);
            return;
          }
          S.Audit.write('诊断回填', 'fault', f.id, fb.actualCause || '—',
            '实际原因：' + d.actualCause + ' · ' + (d.adopted === '是' ? '采纳 AI 建议' : '未采纳（' + d.reasonCode + '）'));
          UI.toast('回填已保存，可执行闭环', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  function highlight(form, errs) {
    Object.keys(errs).forEach(function (k) {
      var input = form.elements[k];
      if (input) {
        input.classList.add('is-invalid');
        input.focus();
      }
    });
  }

  /* ---------------- 闭环 ---------------- */
  function openClose(f) {
    var guard = S.Guard.require('fault:close');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    if (!f.feedback) {
      UI.toast('请先完成诊断结果回填，再执行闭环', 'danger');
      return openFeedback(f);
    }
    UI.modal({
      title: '闭环 · ' + f.code,
      subtitle: '处置完成并经复测合格后闭环',
      body: '<form id="close-form">' +
        UI.field({ name: 'handling', label: '处理说明', type: 'textarea', rows: 3, required: true,
          value: f.handling || '按知识库流程处置，复测合格。' }) +
        '<div class="callout mt-3"><b>' + UI.icon('check') + ' 回填已就绪</b>' +
        '<p>实际原因：' + UI.esc(f.feedback.actualCause) + '　·　采用条目：' + UI.esc(f.feedback.kbId) + '　·　' +
        (f.feedback.adopted ? '已采纳 AI 建议' : '未采纳：' + UI.esc(f.feedback.reasonCode)) + '</p></div>' +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="close-ok">确认闭环</button>',
      onMount: function (el, close) {
        el.querySelector('#close-ok').addEventListener('click', function () {
          var d = UI.formData(el.querySelector('#close-form'));
          if (!d.handling.trim()) return UI.toast('请填写处理说明', 'warn');
          var before = f.status;
          var res = store().closeFault(f.id, d.handling);
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.status('故障闭环', 'fault', f.id, before, '已闭环');
          UI.toast('故障已闭环', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  /* ---------------- 新建故障（工程师手工录入） ---------------- */
  function openCreate() {
    var guard = S.Guard.require('fault:report');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    var s = store();
    UI.modal({
      title: '新建故障单',
      subtitle: '巡检 / 计划检修 / 车载监测发现的问题走此入口',
      body: '<form id="fault-form" novalidate><div class="form-grid">' +
        UI.field({ name: 'vehicleId', label: '车辆', type: 'select', required: true, placeholder: '请选择车辆',
          options: s.vehicles().map(function (v) { return { value: v.id, label: v.code + ' · ' + v.line }; }) }) +
        UI.field({ name: 'system', label: '所在系统', type: 'select', required: true, options: CGStore.SYSTEMS, value: '制动' }) +
        UI.field({ name: 'symptom', label: '故障现象', required: true, className: 'col-span-2', placeholder: '描述现象、数值、发生条件' }) +
        UI.field({ name: 'description', label: '详细描述', type: 'textarea', rows: 2, className: 'col-span-2' }) +
        UI.field({ name: 'severity', label: '严重度', type: 'select', required: true, options: CGStore.SEVERITY, value: '中' }) +
        UI.field({ name: 'source', label: '来源', type: 'select', required: true, options: CGStore.FAULT_SOURCES, value: '巡检' }) +
        '</div></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="fault-ok">提交故障单</button>',
      onMount: function (el, close) {
        el.querySelector('#fault-ok').addEventListener('click', function () {
          var form = el.querySelector('#fault-form');
          var d = UI.formData(form);
          if (!d.vehicleId || !d.symptom.trim()) return UI.toast('请填写车辆与故障现象', 'warn');
          var v = store().vehicleById(d.vehicleId);
          var res = store().createFault({
            vehicleId: d.vehicleId, vehicleCode: v.code, system: d.system,
            symptom: d.symptom, description: d.description,
            severity: d.severity, source: d.source,
            occurredAt: UI.nowLocal().replace('T', ' ')
          });
          if (!res.ok) return UI.toast('提交失败', 'danger');
          S.Audit.write('新增故障', 'fault', res.data.id, '', d.system + ' · ' + d.symptom.slice(0, 30) + ' · 来源 ' + d.source);
          UI.toast('故障单已创建', 'ok');
          close();
          Router.render();
        });
      }
    });
  }

  /* ---------------- 列表页 ---------------- */
  var FaultsPage = {
    nav: 'faults',
    title: '故障单',
    subtitle: '报修 → 受理 → 派工 → 处置 → 回填 → 闭环，全链路留痕',

    render: function () {
      var s = store();
      var all = s.faults();

      var kpi = function (label, val, tone, icon) {
        return '<div class="stat-card" data-tone="' + (tone || '') + '">' +
          '<div class="stat-top"><span class="stat-label">' + label + '</span><span class="stat-icon">' + UI.icon(icon) + '</span></div>' +
          '<div class="stat-value">' + val + '</div></div>';
      };

      var open = all.filter(function (f) { return f.status !== '已闭环'; });
      var count = function (st) { return all.filter(function (f) { return f.status === st; }).length; };
      var today = UI.today();
      var todayNew = all.filter(function (f) { return String(f.occurredAt).slice(0, 10) === today; }).length;
      var overdue = open.filter(function (f) { return f.plannedEnd && String(f.plannedEnd).slice(0, 10) < today; }).length;

      return '<section class="stack" id="page-faults">' +
        '<div class="grid grid-4">' +
          kpi('待处理', count('待处理'), 'warn', 'alert') +
          kpi('处理中', count('处理中'), 'info', 'refresh') +
          kpi('待复测', count('待复测'), 'warn', 'check') +
          kpi('已闭环', count('已闭环'), 'ok', 'shield') +
        '</div>' +
        '<div class="grid grid-4">' +
          kpi('高严重度未闭环', open.filter(function (f) { return f.severity === '高'; }).length, 'danger', 'alert') +
          kpi('今日新增', todayNew, '', 'plus') +
          kpi('已逾期未闭环', overdue, 'danger', 'clock') +
          kpi('回填完成率', (all.length ? Math.round(all.filter(function (f) { return f.feedback; }).length / all.length * 100) : 0) + '%', '', 'list') +
        '</div>' +
        '<div class="card">' +
          UI.cardHead('故障单列表', '按严重度与状态排序',
            S.Guard.can('fault:report') ? '<button class="btn btn-primary btn-sm" id="new-fault">' + UI.icon('plus') + '新建故障单</button>' : '') +
          '<div class="toolbar">' +
            '<div class="field grow"><label for="fq">搜索</label><input class="input" id="fq" placeholder="单号 / 现象 / 责任人 / 车号" value="' + UI.esc(filter.q) + '"></div>' +
            '<div class="field"><label for="fst">状态</label><select class="select" id="fst">' + opt(['全部'].concat(CGStore.FAULT_STATUS), filter.status) + '</select></div>' +
            '<div class="field"><label for="fsy">系统</label><select class="select" id="fsy">' + opt(['全部'].concat(CGStore.SYSTEMS), filter.system) + '</select></div>' +
            '<div class="field"><label for="fso">来源</label><select class="select" id="fso">' + opt(['全部'].concat(CGStore.FAULT_SOURCES), filter.source) + '</select></div>' +
            '<div class="field"><label for="fse">严重度</label><select class="select" id="fse">' + opt(['全部'].concat(CGStore.SEVERITY), filter.severity) + '</select></div>' +
            '<button class="btn btn-ghost btn-sm" id="freset">重置</button>' +
          '</div>' +
          '<div id="fault-list">' + listHtml() + '</div>' +
        '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-faults');
      if (!page) return;
      var s = store();

      var refresh = function () {
        page.querySelector('#fault-list').innerHTML = listHtml();
      };

      page.querySelector('#fq').addEventListener('input', UI.debounce(function (e) {
        filter.q = e.target.value; refresh();
      }, 200));
      [['#fst', 'status'], ['#fsy', 'system'], ['#fso', 'source'], ['#fse', 'severity']].forEach(function (pair) {
        page.querySelector(pair[0]).addEventListener('change', function (e) {
          filter[pair[1]] = e.target.value; refresh();
        });
      });
      page.querySelector('#freset').addEventListener('click', function () {
        filter = { q: '', status: '全部', system: '全部', source: '全部', severity: '全部' };
        page.querySelector('#fq').value = '';
        ['#fst', '#fsy', '#fso', '#fse'].forEach(function (sel) { page.querySelector(sel).value = '全部'; });
        refresh();
      });
      var nf = page.querySelector('#new-fault');
      if (nf) nf.addEventListener('click', openCreate);

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var f = s.faultById(btn.getAttribute('data-id'));
        if (!f) return;
        var act = btn.getAttribute('data-act');
        if (act === 'assign') openAssign(f);
        if (act === 'feedback') openFeedback(f);
        if (act === 'close') openClose(f);
      });
    }
  };

  function listHtml() {
    var s = store();
    var today = UI.today();
    var list = s.faults().filter(function (f) {
      if (filter.status !== '全部' && f.status !== filter.status) return false;
      if (filter.system !== '全部' && f.system !== filter.system) return false;
      if (filter.source !== '全部' && f.source !== filter.source) return false;
      if (filter.severity !== '全部' && f.severity !== filter.severity) return false;
      if (filter.q) {
        var v = s.vehicleById(f.vehicleId);
        var hay = [f.code, f.symptom, f.description, f.assignee, v ? v.code : ''].join(' ').toLowerCase();
        if (hay.indexOf(filter.q.toLowerCase()) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      var rank = function (x) { return (x.status === '已闭环' ? 10 : 0) + ({ '高': 0, '中': 1, '低': 2 })[x.severity]; };
      return rank(a) - rank(b) || String(b.occurredAt).localeCompare(String(a.occurredAt));
    });

    if (!list.length) {
      return UI.empty('alert', '没有符合条件的故障单', '调整筛选条件，或新建一张故障单');
    }

    var rows = list.map(function (f) {
      var v = s.vehicleById(f.vehicleId);
      var canAssign = S.Guard.can('fault:assign') && f.status !== '已闭环';
      var canFb = S.Guard.can('fault:feedback') && f.status !== '已闭环';
      var canClose = S.Guard.can('fault:close') && f.status !== '已闭环';
      var late = f.status !== '已闭环' && f.plannedEnd && String(f.plannedEnd).slice(0, 10) < today;
      return '<tr>' +
        '<td><a class="link mono" href="#/faults/' + f.id + '">' + UI.esc(f.code) + '</a>' +
          (f.feedback ? ' <i class="dot-mini ok" title="已回填"></i>' : '') + '</td>' +
        '<td>' + UI.esc(v ? v.code : '—') + '<br><small class="dim">' + UI.esc(f.system) + '</small></td>' +
        '<td class="cell-wide">' + UI.esc(f.symptom) + '</td>' +
        '<td>' + UI.badge(f.source, SOURCE_TONE[f.source] || 'muted') + '</td>' +
        '<td>' + UI.badge(f.severity) + '</td>' +
        '<td>' + UI.badge(f.status) + '</td>' +
        '<td>' + (f.assignee ? UI.esc(f.assignee) : '<span class="dim">未指派</span>') + '</td>' +
        '<td class="mono' + (late ? ' text-danger' : '') + '">' +
          (f.plannedEnd ? String(f.plannedEnd).slice(0, 10) : '—') + '</td>' +
        '<td class="cell-actions">' +
          (canAssign ? '<button class="btn btn-sm btn-outline" data-act="assign" data-id="' + f.id + '">派工</button>' : '') +
          (canFb ? '<button class="btn btn-sm btn-outline" data-act="feedback" data-id="' + f.id + '">' + (f.feedback ? '改回填' : '回填') + '</button>' : '') +
          (canClose ? '<button class="btn btn-sm btn-primary" data-act="close" data-id="' + f.id + '">闭环</button>' : '') +
          '<a class="btn btn-sm btn-ghost" href="#/faults/' + f.id + '">详情</a>' +
        '</td></tr>';
    }).join('');

    return '<p class="result-count">共 <b>' + list.length + '</b> 条</p>' +
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>单号</th><th>车辆 / 系统</th><th>故障现象</th><th>来源</th><th>严重度</th><th>状态</th><th>责任人</th><th>计划完成</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function opt(list, cur) {
    return list.map(function (o) {
      return '<option value="' + UI.esc(o) + '"' + (String(cur) === String(o) ? ' selected' : '') + '>' + UI.esc(o) + '</option>';
    }).join('');
  }

  /* ---------------- 详情页 ---------------- */
  var FaultDetailPage = {
    nav: 'faults',
    title: function (ctx) {
      var f = store().faultById(ctx.params.id);
      return f ? f.code + ' · ' + f.system : '故障单';
    },
    subtitle: function (ctx) {
      var f = store().faultById(ctx.params.id);
      return f ? f.symptom.slice(0, 40) : '';
    },

    render: function (ctx) {
      var s = store();
      var f = s.faultById(ctx.params.id);
      if (!f) {
        return '<div class="card">' + UI.empty('alert', '故障单不存在', '可能已被删除',
          '<a class="btn btn-primary mt-3" href="#/faults">返回列表</a>') + '</div>';
      }
      var v = s.vehicleById(f.vehicleId);
      var diag = f.diagnosisId ? s.diagnosisById(f.diagnosisId) : null;
      var task = f.taskId ? s.taskById(f.taskId) : null;
      var kbRef = f.kbRef ? s.kbById(f.kbRef) : null;
      var audit = s.auditOf(f.id).slice().reverse();
      var fb = f.feedback;

      var timeline = audit.length ? audit.map(function (a) {
        return '<li><b>' + UI.esc(a.action) + '</b><span class="dim"> ' + UI.esc(a.at) + ' · ' + UI.esc(a.actor) + '</span>' +
          (a.before || a.after ? '<p class="dim">' + UI.esc(a.before || '—') + ' → ' + UI.esc(a.after || '—') + '</p>' : '') + '</li>';
      }).join('') : '<li class="dim">暂无可显示的审计记录（v3.0 起的新操作全部留痕）</li>';

      var actionBtns = '';
      if (f.status !== '已闭环') {
        if (S.Guard.can('fault:assign')) actionBtns += '<button class="btn btn-outline btn-sm" data-act="assign">派工</button>';
        if (S.Guard.can('fault:feedback')) actionBtns += '<button class="btn btn-outline btn-sm" data-act="feedback">' + (fb ? '修改回填' : '诊断回填') + '</button>';
        if (S.Guard.can('fault:close')) actionBtns += '<button class="btn btn-primary btn-sm" data-act="close">闭环</button>';
      }

      return '<section class="stack" id="page-fault-detail">' +
        UI.pageBack('#/faults', '返回故障单列表') +
        '<div class="card">' +
          '<div class="card-head">' +
            '<div><h2>' + UI.esc(f.code) + ' ' + UI.badge(f.status) + ' ' + UI.badge(f.severity) + ' ' + UI.badge(f.source, SOURCE_TONE[f.source]) + '</h2>' +
            '<p class="card-sub">' + UI.esc(f.symptom) + '</p></div>' +
            '<div class="row gap-2">' + actionBtns + '</div>' +
          '</div>' +
          '<dl class="kv-grid">' +
            kv('车辆', v ? v.code + ' · ' + v.type + ' · ' + v.line : '—') +
            kv('所在系统', f.system) +
            kv('发生时间', f.occurredAt) +
            kv('责任人', f.assignee || '未指派') +
            kv('计划完成', f.plannedEnd || '—') +
            kv('闭环时间', f.closedAt || '—') +
            kv('关联任务', task ? '<a class="link" href="#/tasks/' + task.id + '">' + task.code + '</a>' : '—') +
            kv('关联诊断', diag ? '<a class="link" href="#/diagnosis/' + diag.id + '">' + diag.code + '</a>' : '—') +
            kv('关联知识', kbRef ? '<a class="link" href="#/kb/' + encodeURIComponent(kbRef.id) + '">' + kbRef.id + '</a>' : (f.kbRef || '—')) +
            kv('版本号', 'v' + (f.version || 1)) +
          '</dl>' +
          (f.description ? '<div class="callout mt-4"><b>详细描述</b><p>' + UI.esc(f.description) + '</p></div>' : '') +
        '</div>' +

        '<div class="grid cols-even">' +
          '<div class="card">' +
            UI.cardHead('诊断结果回填', fb ? '已回填 · ' + UI.esc(fb.at) : '未回填（闭环前必须完成）') +
            (fb
              ? '<dl class="kv-grid">' +
                  kv('实际原因', fb.actualCause) +
                  kv('采用条目', fb.kbId) +
                  kv('是否采纳 AI', fb.adopted ? UI.badge('已采纳', 'ok') : UI.badge('未采纳', 'warn')) +
                  kv('未采纳原因', fb.reasonCode || '—') +
                  kv('回填人', fb.by || '—') +
                  kv('补充说明', fb.remark || '—') +
                '</dl>'
              : '<div class="callout warn"><b>' + UI.icon('alert') + ' 尚未回填</b><p>闭环前须填写实际原因、采用的知识条目与是否采纳 AI 建议（用于采纳率统计）。</p></div>') +
          '</div>' +
          '<div class="card">' +
            UI.cardHead('变更审计链', '只增不改，保留 ≥3 年') +
            '<ol class="timeline">' + timeline + '</ol>' +
          '</div>' +
        '</div>' +

        (f.handling ? '<div class="card">' + UI.cardHead('处理说明') + '<p>' + UI.esc(f.handling) + '</p></div>' : '') +
        '</section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-fault-detail');
      if (!page) return;
      var f = store().faultById(ctx.params.id);
      if (!f) return;
      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'assign') openAssign(f);
        if (act === 'feedback') openFeedback(f);
        if (act === 'close') openClose(f);
      });
    }
  };

  function kv(k, v) {
    return '<div class="kv"><span class="k">' + k + '</span><span class="v">' + (v == null || v === '' ? '—' : v) + '</span></div>';
  }

  global.Pages = global.Pages || {};
  global.Pages.faults = FaultsPage;
  global.Pages.faultDetail = FaultDetailPage;
  global.Pages._faultActions = { openAssign: openAssign, openFeedback: openFeedback, openClose: openClose };
})(typeof window !== 'undefined' ? window : globalThis);
