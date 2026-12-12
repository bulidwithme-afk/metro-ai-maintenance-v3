/* =========================================================
   pages/console.js — 运营中心（管控台，7 个 tab）
   审核队列 / 未命中清单 / 交接班 / 冲突处理 / 审计日志 / 账号管理 / 备份恢复
   · 每个 tab 受能力矩阵（CAPS）控制，越权即拦截并留痕
   · 审计只追加，页面不提供任何修改或删除入口
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;
  var CS = global.CGStore;

  function store() { return global.App.store; }

  var TABS = [
    { key: 'review',   label: '审核队列',   cap: 'kb:review',       icon: 'shield' },
    { key: 'miss',     label: '未命中清单', cap: 'kb:miss',         icon: 'search' },
    { key: 'handover', label: '交接班',     cap: 'handover:watch',  icon: 'shuffle' },
    { key: 'conflict', label: '冲突处理',   cap: 'fault:view',      icon: 'alert' },
    { key: 'audit',    label: '审计日志',   cap: 'audit:view',      icon: 'list' },
    { key: 'users',    label: '账号管理',   cap: 'user:manage',     icon: 'user' },
    { key: 'backup',   label: '备份恢复',   cap: 'backup:manage',   icon: 'database' }
  ];

  var current = 'review';
  var auditFilter = { q: '', action: '', actor: '', result: '' };
  var auditPage = 1;
  var AUDIT_PAGE_SIZE = 20;

  function tabDef(k) {
    for (var i = 0; i < TABS.length; i++) if (TABS[i].key === k) return TABS[i];
    return null;
  }

  /* 交接班对工程师/工人也开放（他们能发起），故单独放宽可见性 */
  function canSee(t) {
    if (t.key === 'handover') {
      return S.Guard.can('handover:watch') || S.Guard.can('handover:create') || S.Guard.can('handover:accept');
    }
    return S.Guard.can(t.cap);
  }

  function visibleTabs() { return TABS.filter(canSee); }

  function tabCount(k) {
    var s = store();
    if (k === 'review') return s.kbByStatus('待审核').length;
    if (k === 'miss') return s.state.kbMiss.filter(function (m) { return m.status === '待扩充'; }).length;
    if (k === 'handover') return s.state.handovers.filter(function (h) { return h.status === '待接收' || h.status === '超时挂起'; }).length;
    if (k === 'conflict') return s.state.conflicts.filter(function (c) { return c.resolution === '待裁决'; }).length;
    if (k === 'audit') return s.state.audit.length;
    if (k === 'users') return s.state.users.filter(function (u) { return u.status === '启用'; }).length;
    if (k === 'backup') return s.state.backups.length;
    return 0;
  }

  function kv(label, val) {
    return '<div class="kv"><span>' + label + '</span><b>' + val + '</b></div>';
  }
  function emptyBox(icon, title, sub) {
    return '<div class="empty">' + UI.icon(icon) + '<b>' + title + '</b><p>' + (sub || '') + '</p></div>';
  }

  /* =========================================================
     Tab 1 · 审核队列
     ========================================================= */
  function reviewBody() {
    var s = store();
    var pending = s.kbByStatus('待审核');
    var drafts = s.kbByStatus('草稿');
    var canReview = S.Guard.can('kb:review');

    var head = '<div class="console-hint">' + UI.icon('shield') +
      '<div><b>发布须双重确认</b><p>审核人不得与起草人相同；退回必须选择理由，理由随审计留存。通过后条目立即进入 AI 诊断检索范围。</p></div></div>';

    if (!pending.length) {
      return head + '<div class="card">' + emptyBox('check', '当前没有待审核条目',
        drafts.length ? '另有 ' + drafts.length + ' 条草稿尚未提交审核' : '所有条目均已处理完毕') + '</div>';
    }

    var rows = pending.map(function (k) {
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(k.code) + '</td>' +
        '<td><b>' + UI.esc(k.name) + '</b><p class="muted-xs">' + UI.esc(String(k.symptom || '').slice(0, 40)) + '</p></td>' +
        '<td>' + UI.badge(k.system, 'info') + '</td>' +
        '<td>' + UI.esc(k.author || k.draftedBy || '—') + '</td>' +
        '<td class="num">v' + (k.version || 1) + '</td>' +
        '<td class="muted-xs">' + UI.esc(k.updatedAt || k.createdAt || '') + '</td>' +
        '<td class="cell-actions">' +
        '<button class="btn btn-sm btn-primary" data-act="kb-pass" data-id="' + k.id + '">通过</button>' +
        '<button class="btn btn-sm" data-act="kb-reject" data-id="' + k.id + '">退回</button>' +
        '<a class="btn btn-sm btn-ghost" href="#/kb/' + encodeURIComponent(k.id) + '">查看</a>' +
        '</td></tr>';
    }).join('');

    return head +
      '<div class="card">' +
      '<div class="card-head"><h3>待审核（' + pending.length + '）</h3>' +
      (canReview ? '<span class="muted-xs">当前身份：' + UI.esc(S.Auth.name()) + ' · ' + UI.esc(S.Auth.role()) + '</span>' : '') +
      '</div>' +
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>编号</th><th>条目名称 / 现象</th><th>系统</th><th>起草人</th><th>版本</th><th>提交时间</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
      (drafts.length ? '<div class="card"><div class="card-head"><h3>草稿（' + drafts.length + '）</h3>' +
        '<span class="muted-xs">草稿不参与检索与诊断</span></div>' +
        '<div class="stack gap-2">' + drafts.map(function (k) {
          return '<div class="row-item"><span class="grow"><b>' + UI.esc(k.code) + '</b> · ' + UI.esc(k.name) + '</span>' +
            UI.badge(k.system, 'muted') +
            '<span class="muted-xs">' + UI.esc(k.author || '未署名') + '</span>' +
            '<a class="btn btn-sm btn-ghost" href="#/kb/' + encodeURIComponent(k.id) + '">打开</a></div>';
        }).join('') + '</div></div>' : '');
  }

  function openReject(k) {
    var guard = S.Guard.require('kb:review');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.modal({
      title: '退回 · ' + k.code,
      subtitle: '退回后条目回到草稿，起草人需修订后重新提交',
      size: 'sm',
      body: '<form id="reject-form">' +
        UI.field({ name: 'reason', label: '退回理由', type: 'select', required: true, placeholder: '请选择理由',
          options: CS.REJECT_REASONS }) +
        UI.field({ name: 'note', label: '补充说明', type: 'textarea', rows: 2, placeholder: '指出需补充的规程依据或数据' }) +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="reject-ok">确认退回</button>',
      onMount: function (el, close) {
        el.querySelector('#reject-ok').addEventListener('click', function () {
          var d = UI.formData(el.querySelector('#reject-form'));
          if (!d.reason) return UI.toast('请选择退回理由', 'warn');
          var reason = d.reason + (d.note ? '：' + d.note : '');
          var res = store().kbReview(k.id, S.Auth.name(), false, reason);
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('知识审核退回', 'kb', k.id, k.kb_status + ' · ' + reason, '草稿', '成功');
          store().notify(k.author || '全员', '知识条目被退回', k.code + ' · ' + k.name + ' · 理由：' + reason, '知识');
          UI.toast('已退回，起草人已收到通知', 'ok');
          close();
          refresh();
        });
      }
    });
  }

  function passKb(k) {
    var guard = S.Guard.require('kb:review');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.confirm({
      title: '确认发布 ' + k.code + '？',
      message: '发布后该条目立即进入 AI 诊断检索范围，并对全体检修人员可见。审核人将记录为「' +
        S.Auth.name() + '」，编号与版本同步锁定。',
      confirmText: '确认发布',
      onOk: function () {
        var res = store().kbReview(k.id, S.Auth.name(), true, '');
        if (!res.ok) return UI.toast(res.error, 'danger');
        S.Audit.write('知识审核通过', 'kb', k.id, '待审核', '已发布 v' + (res.data.version || 1), '成功');
        store().notify(k.author || '全员', '知识条目已发布', k.code + ' · ' + k.name + ' 已通过审核', '知识');
        UI.toast('已发布，检索索引已更新', 'ok');
        refresh();
      }
    });
  }

  /* =========================================================
     Tab 2 · 未命中清单
     ========================================================= */
  function missBody() {
    var s = store();
    var list = s.state.kbMiss.slice().sort(function (a, b) {
      var d = String(b.lastAt || '').localeCompare(String(a.lastAt || ''));
      return d !== 0 ? d : b.count - a.count;
    });
    var open = list.filter(function (m) { return m.status === '待扩充'; });
    var done = list.filter(function (m) { return m.status !== '待扩充'; });

    var head = '<div class="console-hint">' + UI.icon('search') +
      '<div><b>未命中 = 知识缺口</b><p>检索无结果的查询会被自动记录并按次数聚合。处置方式：转为知识条目（推荐）或标记忽略，处理结果回流命中率统计。</p></div></div>';

    if (!list.length) return head + '<div class="card">' + emptyBox('search', '暂无未命中记录', '在 AI 诊断中进行几次检索后回来看') + '</div>';

    var rows = open.map(function (m) {
      return '<tr>' +
        '<td><b>' + UI.esc(m.query) + '</b></td>' +
        '<td>' + UI.badge(m.system || '全部', 'muted') + '</td>' +
        '<td class="num">' + m.count + '</td>' +
        '<td class="muted-xs">' + UI.esc(m.createdAt || m.firstAt || '') + '</td>' +
        '<td class="muted-xs">' + UI.esc(m.lastAt || '') + '</td>' +
        '<td class="cell-actions">' +
        '<button class="btn btn-sm btn-primary" data-act="miss-draft" data-id="' + m.id + '">转为条目</button>' +
        '<button class="btn btn-sm" data-act="miss-ignore" data-id="' + m.id + '">忽略</button>' +
        '</td></tr>';
    }).join('');

    return head +
      '<div class="card"><div class="card-head"><h3>待扩充（' + open.length + '）</h3></div>' +
      (open.length ? '<div class="table-wrap"><table class="table"><thead><tr>' +
        '<th>查询内容</th><th>系统</th><th>次数</th><th>首次</th><th>最近</th><th>处置</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : emptyBox('check', '没有待扩充的查询', '知识缺口已全部处理')) + '</div>' +
      (done.length ? '<div class="card"><div class="card-head"><h3>已处理（' + done.length + '）</h3></div>' +
        '<div class="stack gap-2">' + done.map(function (m) {
          return '<div class="row-item"><span class="grow">' + UI.esc(m.query) + '</span>' +
            UI.badge(m.system || '全部', 'muted') + '<span class="muted-xs">' + m.count + ' 次</span>' +
            UI.badge(m.status, m.status === '已扩充' ? 'ok' : 'muted') + '</div>';
        }).join('') + '</div></div>' : '');
  }

  function openMissDraft(m) {
    var guard = S.Guard.require('kb:draft');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.modal({
      title: '从未命中转为知识条目',
      subtitle: '查询「' + m.query + '」已被检索 ' + m.count + ' 次无结果',
      body: '<form id="miss-form"><div class="form-grid">' +
        UI.field({ name: 'name', label: '条目名称', required: true, value: m.query, className: 'col-span-2' }) +
        UI.field({ name: 'system', label: '所属系统', type: 'select', required: true,
          options: CS.SYSTEMS, value: m.system && m.system !== '全部' ? m.system : CS.SYSTEMS[1] }) +
        UI.field({ name: 'level', label: '难度', type: 'select', options: ['Ⅰ级', 'Ⅱ级', 'Ⅲ级'] }) +
        UI.field({ name: 'symptom', label: '故障现象', type: 'textarea', rows: 2, required: true, className: 'col-span-2',
          value: m.query }) +
        UI.field({ name: 'handling', label: '处置措施', type: 'textarea', rows: 3, required: true, className: 'col-span-2',
          placeholder: '按步描述处置过程，供一线直接执行' }) +
        UI.field({ name: 'refs', label: '参考资料', className: 'col-span-2', placeholder: '规程 / 工艺卡编号，逗号分隔' }) +
        '</div><p class="hint mt-3">保存后为「草稿」状态，需提交审核并由他人复核后才可进入检索。</p></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="miss-ok">保存为草稿</button>',
      onMount: function (el, close) {
        el.querySelector('#miss-ok').addEventListener('click', function () {
          var form = el.querySelector('#miss-form');
          var d = UI.formData(form);
          var errs = {};
          if (!d.name) errs.name = '请填写条目名称';
          if (!d.symptom) errs.symptom = '请填写故障现象';
          if (!d.handling) errs.handling = '请填写处置措施';
          if (Object.keys(errs).length) return UI.setErrors(form, errs);
          var res = store().kbDraft({
            name: d.name, system: d.system, symptom: d.symptom, handling: d.handling,
            level: d.level, refs: d.refs, author: S.Auth.name(), source: '未命中转化', missId: m.id
          });
          if (!res.ok) return UI.toast(res.error, 'danger');
          store().setMissStatus(m.id, '已扩充');
          S.Audit.write('未命中转条目', 'kb', res.data.id, m.query, res.data.code + ' · 草稿', '成功');
          UI.toast('已生成草稿 ' + res.data.code + '，请到知识库完善后提交审核', 'ok', 3600);
          close();
          refresh();
        });
      }
    });
  }

  /* =========================================================
     Tab 3 · 交接班
     ========================================================= */
  function handoverBody() {
    var s = store();
    var me = S.Auth.me() || {};
    var list = s.state.handovers.slice().sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
    var canCreate = S.Guard.can('handover:create');
    var canAccept = S.Guard.can('handover:accept');

    var head = '<div class="console-hint">' + UI.icon('shuffle') +
      '<div><b>责任随移交转移</b><p>移交单被接收后，未完成故障与任务的责任人自动改派接收人；超过 8 小时未接收标记「超时挂起」并提醒主管。</p></div></div>';

    var stat = '<div class="mini-stats">' +
      '<div class="mini-stat"><span>待接收</span><b>' + list.filter(function (h) { return h.status === '待接收'; }).length + '</b></div>' +
      '<div class="mini-stat"><span>超时挂起</span><b class="text-danger">' + list.filter(function (h) { return h.status === '超时挂起'; }).length + '</b></div>' +
      '<div class="mini-stat"><span>已接收</span><b>' + list.filter(function (h) { return h.status === '已接收'; }).length + '</b></div>' +
      '</div>';

    var rows = list.map(function (h) {
      var mine = h.toName === me.name || h.toUser === me.id;
      var canI = canAccept && h.status !== '已接收' && (mine || S.Auth.role() === '系统管理员');
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(h.code) + '</td>' +
        '<td>' + UI.badge(h.shift || '白班', 'info') + '</td>' +
        '<td>' + UI.esc(h.fromName || h.from || '—') + ' → <b>' + UI.esc(h.toName || h.to || '—') + '</b></td>' +
        '<td class="num">' + (h.items || []).length + '</td>' +
        '<td>' + UI.statusBadge(h.status) + '</td>' +
        '<td class="muted-xs">' + UI.esc(h.createdAt || '') + '</td>' +
        '<td class="cell-actions">' +
        (canI ? '<button class="btn btn-sm btn-primary" data-act="ho-accept" data-id="' + h.id + '">接收</button>' : '') +
        '<button class="btn btn-sm btn-ghost" data-act="ho-view" data-id="' + h.id + '">明细</button>' +
        '</td></tr>';
    }).join('');

    return head + stat +
      (canCreate ? '<div class="card"><div class="card-head"><h3>发起移交</h3>' +
        '<button class="btn btn-primary btn-sm" id="ho-create">新建移交单</button></div>' +
        '<p class="hint">把手上未完成的故障与任务一次性交给下一班，避免口头交接漏项。</p></div>' : '') +
      '<div class="card"><div class="card-head"><h3>移交记录（' + list.length + '）</h3></div>' +
      (list.length ? '<div class="table-wrap"><table class="table"><thead><tr>' +
        '<th>单号</th><th>班次</th><th>移交 / 接收</th><th>项数</th><th>状态</th><th>发起时间</th><th>操作</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : emptyBox('shuffle', '还没有移交记录', '点击「新建移交单」发起第一张')) + '</div>';
  }
  function openHandoverCreate() {
    var guard = S.Guard.require('handover:create');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    var s = store();
    var me = S.Auth.me() || {};
    var targets = s.state.users.filter(function (u) { return u.status === '启用' && u.id !== me.id; });
    var myFaults = s.faults().filter(function (f) {
      return f.status !== '已闭环' && (f.assignee === me.name || !f.assignee);
    });
    var myTasks = s.tasks().filter(function (t) {
      return t.status !== '已完成' && (t.assignee === me.name || !t.assignee);
    });

    var itemRow = function (type, obj, title, meta) {
      return '<label class="check-row"><input type="checkbox" name="item" value="' + type + ':' + obj.id + '">' +
        '<span class="grow"><b>' + UI.esc(title) + '</b><span class="muted-xs">' + UI.esc(meta) + '</span></span>' +
        '</label>';
    };

    UI.modal({
      title: '新建交接班移交单',
      subtitle: '勾选需移交的事项，接收人确认后责任自动转移',
      size: 'lg',
      body: '<form id="ho-form">' +
        '<div class="form-grid">' +
        UI.field({ name: 'toUser', label: '接收人', type: 'select', required: true, placeholder: '请选择接收人',
          options: targets.map(function (u) { return { value: u.id, label: u.name + ' · ' + u.role + ' · ' + u.team }; }) }) +
        UI.field({ name: 'shift', label: '移交班次', type: 'select', required: true, options: ['白班', '中班', '夜班'], value: '白班' }) +
        '</div>' +
        '<div class="field"><label>移交事项 <span class="req">*</span></label>' +
        '<div class="check-list">' +
        (myFaults.length ? '<p class="check-group">未闭环故障（' + myFaults.length + '）</p>' +
          myFaults.map(function (f) {
            return itemRow('fault', f, f.code + ' · ' + f.symptom.slice(0, 24), f.system + ' · ' + f.severity + '级 · ' + f.status);
          }).join('') : '') +
        (myTasks.length ? '<p class="check-group">未完成任务（' + myTasks.length + '）</p>' +
          myTasks.map(function (t) {
            return itemRow('task', t, t.title, t.code + ' · ' + t.status + ' · 计划 ' + String(t.plannedEnd || '').slice(0, 10));
          }).join('') : '') +
        (!myFaults.length && !myTasks.length ? '<p class="hint">当前没有未完成事项可移交</p>' : '') +
        '</div></div>' +
        UI.field({ name: 'risk', label: '风险提示', className: 'col-span-2', placeholder: '如：03015 车制动缓解缓慢，需持续盯控' }) +
        UI.field({ name: 'note', label: '备注', type: 'textarea', rows: 2, className: 'col-span-2' }) +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="ho-ok">发起移交</button>',
      onMount: function (el, close) {
        el.querySelector('#ho-ok').addEventListener('click', function () {
          var d = UI.formData(el.querySelector('#ho-form'));
          if (!d.toUser) return UI.toast('请选择接收人', 'warn');
          var picked = Array.prototype.slice.call(el.querySelectorAll('input[name="item"]:checked')).map(function (c) {
            var p = c.value.split(':');
            return { type: p[0], id: p[1] };
          });
          if (!picked.length) return UI.toast('请至少勾选一项移交事项', 'warn');

          var to = store().userById(d.toUser);
          var res = store().createHandover({
            shift: d.shift, fromUser: me.id, fromName: me.name,
            toUser: to.id, toName: to.name, items: picked,
            note: d.note || '', risk: d.risk || ''
          });
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('发起交接班', 'handover', res.data.id, '', res.data.code + ' · ' +
            me.name + '→' + to.name + ' · ' + picked.length + ' 项', '成功');
          UI.toast('移交单已发起，已通知 ' + to.name, 'ok');
          close();
          refresh();
        });
      }
    });
  }

  function openHandoverView(h) {
    var items = h.items || [];
    var s = store();
    var body = '<div class="kv-grid">' +
      kv('单号', UI.esc(h.code)) + kv('班次', UI.esc(h.shift || '白班')) +
      kv('移交人', UI.esc(h.fromName || h.from || '—')) + kv('接收人', UI.esc(h.toName || h.to || '—')) +
      kv('状态', UI.statusBadge(h.status)) + kv('发起时间', UI.esc(h.createdAt || '')) +
      (h.acceptedAt ? kv('接收时间', UI.esc(h.acceptedAt)) : '') +
      '</div>' +
      (h.risk ? '<div class="alert alert-warn mt-3">' + UI.icon('alert') + '<div><b>风险提示</b><p>' + UI.esc(h.risk) + '</p></div></div>' : '') +
      (h.note ? '<p class="hint mt-3">备注：' + UI.esc(h.note) + '</p>' : '') +
      '<h4 class="mt-4">移交事项（' + items.length + '）</h4>' +
      '<div class="stack gap-2 mt-2">' + items.map(function (it) {
        var obj = it.type === 'fault' ? s.faultById(it.id) : s.taskById(it.id);
        var title = obj ? (obj.code || '') + ' · ' + (obj.symptom || obj.title || '') : '(已删除)';
        return '<div class="row-item"><span class="grow">' + UI.esc(title) + '</span>' +
          UI.badge(it.type === 'fault' ? '故障' : '任务', it.type === 'fault' ? 'warn' : 'info') +
          (obj ? UI.statusBadge(obj.status) : '') + '</div>';
      }).join('') + '</div>';

    UI.modal({
      title: '移交单明细',
      subtitle: h.code,
      body: body,
      footer: '<button class="btn" data-modal-close>关闭</button>' +
        (h.status !== '已接收' && S.Guard.can('handover:accept')
          ? '<button class="btn btn-primary" id="ho-accept2">接收并转移责任</button>' : ''),
      onMount: function (el, close) {
        var b = el.querySelector('#ho-accept2');
        if (!b) return;
        b.addEventListener('click', function () {
          var res = store().acceptHandover(h.id, S.Auth.name());
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('接收交接班', 'handover', h.id, '待接收', '已接收 · ' + S.Auth.name(), '成功');
          UI.toast('已接收，' + items.length + ' 项责任已转移', 'ok');
          close();
          refresh();
        });
      }
    });
  }

  /* =========================================================
     Tab 4 · 冲突处理
     ========================================================= */
  function conflictBody() {
    var s = store();
    var list = s.state.conflicts.slice().sort(function (a, b) {
      return String(b.at || '').localeCompare(String(a.at || ''));
    });
    var pending = list.filter(function (c) { return c.resolution === '待裁决'; });
    var done = list.filter(function (c) { return c.resolution !== '待裁决'; });

    var head = '<div class="console-hint">' + UI.icon('alert') +
      '<div><b>冲突策略：服务端为准 + 冲突留痕待裁决</b><p>离线期间的修改在联网后若与服务器版本不一致，不静默覆盖，统一进入本清单由人工裁决，全过程留痕。</p></div></div>';

    if (!list.length) return head + '<div class="card">' + emptyBox('check', '当前没有数据冲突', '离线队列同步时如发现版本不一致会自动出现在这里') + '</div>';

    var rows = pending.map(function (c) {
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(c.objectType) + '</td>' +
        '<td class="muted-xs">' + UI.esc(c.objectId || '—') + '</td>' +
        '<td>' + UI.esc(c.field) + '</td>' +
        '<td><span class="tag-diff srv">' + UI.esc(c.serverValue) + '</span></td>' +
        '<td><span class="tag-diff cli">' + UI.esc(c.clientValue) + '</span></td>' +
        '<td class="muted-xs">' + UI.esc(c.at || '') + '</td>' +
        '<td class="cell-actions">' +
        '<button class="btn btn-sm" data-act="cf-server" data-id="' + c.id + '">保留服务端</button>' +
        '<button class="btn btn-sm btn-primary" data-act="cf-client" data-id="' + c.id + '">采用客户端</button>' +
        '</td></tr>';
    }).join('');

    return head +
      '<div class="card"><div class="card-head"><h3>待裁决（' + pending.length + '）</h3></div>' +
      (pending.length ? '<div class="table-wrap"><table class="table"><thead><tr>' +
        '<th>对象</th><th>对象 ID</th><th>字段</th><th>服务端值</th><th>客户端值</th><th>产生时间</th><th>裁决</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : emptyBox('check', '没有待裁决冲突', '同步过程未发现版本不一致')) + '</div>' +
      (done.length ? '<div class="card"><div class="card-head"><h3>已裁决（' + done.length + '）</h3></div>' +
        '<div class="stack gap-2">' + done.map(function (c) {
          return '<div class="row-item"><span class="grow">' + UI.esc(c.objectType) + ' · ' + UI.esc(c.field) + '</span>' +
            UI.badge(c.resolution, c.resolution === '保留服务端' ? 'info' : 'ok') +
            '<span class="muted-xs">' + UI.esc(c.resolvedAt || '') + '</span></div>';
        }).join('') + '</div></div>' : '');
  }

  /* =========================================================
     Tab 5 · 审计日志
     ========================================================= */
  function filteredAudit() {
    var s = store();
    var f = auditFilter;
    var kw = f.q.trim().toLowerCase();
    return s.state.audit.filter(function (a) {
      if (f.action && a.action !== f.action) return false;
      if (f.actor && a.actor !== f.actor) return false;
      if (f.result && a.result !== f.result) return false;
      if (kw) {
        var hay = [a.action, a.actor, a.target, a.targetId, a.before, a.after, a.result].join(' ').toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    }).sort(function (a, b) { return String(b.at || '').localeCompare(String(a.at || '')); });
  }

  function auditBody() {
    var s = store();
    var all = filteredAudit();
    var total = s.state.audit.length;
    var pages = Math.max(1, Math.ceil(all.length / AUDIT_PAGE_SIZE));
    if (auditPage > pages) auditPage = pages;
    var from = (auditPage - 1) * AUDIT_PAGE_SIZE;
    var slice = all.slice(from, from + AUDIT_PAGE_SIZE);

    var actions = [];
    s.state.audit.forEach(function (a) { if (a.action && actions.indexOf(a.action) === -1) actions.push(a.action); });
    var actors = [];
    s.state.audit.forEach(function (a) { if (a.actor && actors.indexOf(a.actor) === -1) actors.push(a.actor); });

    var rows = slice.map(function (a) {
      var tone = a.result && a.result.indexOf('403') > -1 ? 'danger' : (a.result === '成功' ? 'ok' : 'warn');
      return '<tr>' +
        '<td class="muted-xs nowrap">' + UI.esc(a.at || '') + '</td>' +
        '<td><b>' + UI.esc(a.actor || '系统') + '</b><p class="muted-xs">' + UI.esc(a.role || '—') + '</p></td>' +
        '<td>' + UI.esc(a.action) + '</td>' +
        '<td class="muted-xs">' + UI.esc(a.target || a.objectType || '') + '<br>' + UI.esc(a.targetId || a.objectId || '') + '</td>' +
        '<td class="cell-wide"><span class="muted-xs">' + UI.esc(String(a.before || '—').slice(0, 60)) + '</span>' +
        '<p class="audit-arrow">→ ' + UI.esc(String(a.after || '—').slice(0, 60)) + '</p></td>' +
        '<td>' + UI.badge(a.result || '成功', tone) + '</td>' +
        '<td class="muted-xs">' + UI.esc(a.terminal || '—') + '</td>' +
        '</tr>';
    }).join('');

    var pager = '';
    if (pages > 1) {
      var btns = '';
      for (var i = 1; i <= pages; i++) {
        if (pages > 7 && Math.abs(i - auditPage) > 2 && i !== 1 && i !== pages) {
          if (Math.abs(i - auditPage) === 3) btns += '<span class="muted-xs">…</span>';
          continue;
        }
        btns += '<button class="page-btn' + (i === auditPage ? ' is-on' : '') + '" data-act="audit-page" data-page="' + i + '">' + i + '</button>';
      }
      pager = '<div class="pager">' + btns + '</div>';
    }

    return '<div class="console-hint">' + UI.icon('lock') +
      '<div><b>审计只追加，不可修改删除</b><p>共 ' + total + ' 条记录。数据层未提供 update / delete 接口，任何权限拦截（403）同样入账，便于事后追责。</p></div></div>' +
      '<div class="card">' +
      '<div class="card-head"><h3>操作审计</h3>' +
      '<div class="head-actions">' +
      '<input class="input input-sm" id="audit-q" placeholder="搜索动作 / 对象 / 操作人" value="' + UI.esc(auditFilter.q) + '">' +
      '<select class="select select-sm" id="audit-action"><option value="">全部动作</option>' +
      actions.map(function (x) { return '<option value="' + UI.esc(x) + '"' + (auditFilter.action === x ? ' selected' : '') + '>' + UI.esc(x) + '</option>'; }).join('') +
      '</select>' +
      '<select class="select select-sm" id="audit-actor"><option value="">全部操作人</option>' +
      actors.map(function (x) { return '<option value="' + UI.esc(x) + '"' + (auditFilter.actor === x ? ' selected' : '') + '>' + UI.esc(x) + '</option>'; }).join('') +
      '</select>' +
      '<button class="btn btn-sm" id="audit-export">导出 CSV</button>' +
      '</div></div>' +
      '<p class="muted-xs mb-3">筛选结果 ' + all.length + ' 条' + (all.length !== total ? '（共 ' + total + ' 条）' : '') + '</p>' +
      (slice.length ? '<div class="table-wrap"><table class="table table-audit"><thead><tr>' +
        '<th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>变更内容</th><th>结果</th><th>终端</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>' + pager
        : emptyBox('list', '没有匹配的审计记录', '调整筛选条件试试')) +
      '</div>';
  }
  /* =========================================================
     Tab 6 · 账号管理
     ========================================================= */
  function usersBody() {
    var s = store();
    var users = s.state.users.slice().sort(function (a, b) {
      var ra = CS.ROLES.indexOf(a.role), rb = CS.ROLES.indexOf(b.role);
      return ra !== rb ? ra - rb : String(a.account).localeCompare(String(b.account));
    });
    var capCount = function (role) {
      var n = 0;
      Object.keys(S.CAPS).forEach(function (cap) {
        if (S.CAPS[cap].indexOf(role) > -1) n++;
      });
      return n;
    };

    var rows = users.map(function (u) {
      var on = u.status === '启用';
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(u.account) + '</td>' +
        '<td><b>' + UI.esc(u.name) + '</b>' + (u.mustChange ? ' <span class="tag-mini">待改密</span>' : '') + '</td>' +
        '<td><span class="chip-role role-' + (CS.ROLES.indexOf(u.role) + 1) + '">' + UI.esc(u.role) + '</span></td>' +
        '<td>' + UI.esc(u.team || '—') + '<p class="muted-xs">' + UI.esc(u.line || '全段') + '</p></td>' +
        '<td>' + UI.badge(u.status, on ? 'ok' : 'muted') + '</td>' +
        '<td class="num">' + (u.fails || 0) + '</td>' +
        '<td class="muted-xs">' + UI.esc(u.lastLogin || '从未登录') + '</td>' +
        '<td class="cell-actions">' +
        '<button class="btn btn-sm" data-act="user-toggle" data-id="' + u.id + '">' + (on ? '停用' : '启用') + '</button>' +
        '<button class="btn btn-sm btn-ghost" data-act="user-reset" data-id="' + u.id + '">重置密码</button>' +
        '</td></tr>';
    }).join('');

    return '<div class="console-hint">' + UI.icon('user') +
      '<div><b>角色即权限，权限即审计</b><p>四类角色共 ' + Object.keys(S.CAPS).length +
      ' 项能力。停用立即失效（含在线会话）；重置密码后首次登录强制修改。</p></div></div>' +
      '<div class="role-matrix card"><div class="card-head"><h3>能力矩阵概览</h3></div>' +
      '<div class="role-row">' + CS.ROLES.map(function (r) {
        return '<div class="role-cell"><b>' + r + '</b><span>' + capCount(r) + ' 项能力</span></div>';
      }).join('') + '</div></div>' +
      '<div class="card"><div class="card-head"><h3>账号列表（' + users.length + '）</h3>' +
      '<button class="btn btn-primary btn-sm" id="user-add">新增账号</button></div>' +
      '<div class="table-wrap"><table class="table"><thead><tr>' +
      '<th>工号</th><th>姓名</th><th>角色</th><th>班组</th><th>状态</th><th>失败次数</th><th>最近登录</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function openUserAdd() {
    var guard = S.Guard.require('user:manage');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.modal({
      title: '新增账号',
      subtitle: '默认初始密码 Mro@2026，首次登录强制修改',
      body: '<form id="user-form"><div class="form-grid">' +
        UI.field({ name: 'account', label: '工号', required: true, placeholder: '如 eng003' }) +
        UI.field({ name: 'name', label: '姓名', required: true }) +
        UI.field({ name: 'role', label: '角色', type: 'select', required: true, options: CS.ROLES, value: '检修工人' }) +
        UI.field({ name: 'team', label: '班组', required: true, placeholder: '如 检修一班' }) +
        UI.field({ name: 'line', label: '线路', type: 'select', options: ['1号线', '2号线', '3号线', '全段'], value: '全段' }) +
        UI.field({ name: 'phone', label: '手机号', placeholder: '用于企业微信推送' }) +
        '</div></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="user-ok">创建</button>',
      onMount: function (el, close) {
        el.querySelector('#user-ok').addEventListener('click', function () {
          var form = el.querySelector('#user-form');
          var d = UI.formData(form);
          var errs = {};
          if (!d.account) errs.account = '请填写工号';
          if (!d.name) errs.name = '请填写姓名';
          if (!d.team) errs.team = '请填写班组';
          if (Object.keys(errs).length) return UI.setErrors(form, errs);
          var res = store().addUser(d);
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('新增账号', 'user', res.data.id, '',
            res.data.account + ' · ' + res.data.name + ' · ' + res.data.role, '成功');
          UI.toast('账号已创建，初始密码 Mro@2026', 'ok');
          close();
          refresh();
        });
      }
    });
  }

  function toggleUser(u) {
    var guard = S.Guard.require('user:manage');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    var me = S.Auth.me() || {};
    if (u.id === me.id) return UI.toast('不能停用当前登录的账号', 'warn');
    var next = u.status === '启用' ? '停用' : '启用';
    UI.confirm({
      title: next + '账号「' + u.name + '」？',
      message: next === '停用'
        ? '停用后该账号立即无法登录，已产生的审计与业务记录不受影响。'
        : '启用后账号恢复登录权限，失败次数与锁定状态一并清零。',
      confirmText: '确认' + next,
      danger: next === '停用',
      onOk: function () {
        var res = store().setUserStatus(u.id, next);
        if (!res.ok) return UI.toast(res.error, 'danger');
        S.Audit.write(next + '账号', 'user', u.id, u.status, next, '成功');
        UI.toast('已' + next + ' ' + u.name, 'ok');
        refresh();
      }
    });
  }

  function resetUser(u) {
    var guard = S.Guard.require('user:manage');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.confirm({
      title: '重置「' + u.name + '」的密码？',
      message: '密码将重置为 Mro@2026，并要求该账号下次登录时强制修改。',
      confirmText: '确认重置',
      onOk: function () {
        var res = S.Auth.resetPassword(u.id, S.Auth.name());
        if (!res.ok) return UI.toast(res.error, 'danger');
        S.Audit.write('重置密码', 'user', u.id, '—', '重置为初始密码，需首登改密', '成功');
        UI.toast('已重置，新密码 Mro@2026', 'ok');
        refresh();
      }
    });
  }

  /* =========================================================
     Tab 7 · 备份恢复
     ========================================================= */
  function backupBody() {
    var s = store();
    var list = s.state.backups || [];
    var counts = {
      vehicles: s.state.vehicles.length, faults: s.state.faults.length, tasks: s.state.tasks.length,
      records: s.state.records.length, diagnoses: s.state.diagnoses.length, kb: s.state.kb.length
    };
    var totalSize = list.reduce(function (a, b) { return a + (Number(b.size) || 0); }, 0);

    var stat = '<div class="mini-stats">' +
      '<div class="mini-stat"><span>备份份数</span><b>' + list.length + '</b></div>' +
      '<div class="mini-stat"><span>占用空间</span><b>' + (Math.round(totalSize) / 1024).toFixed(2) + ' MB</b></div>' +
      '<div class="mini-stat"><span>保留策略</span><b>30 份 / 30 天</b></div>' +
      '</div>';

    var rows = list.map(function (b) {
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(b.name) + '</td>' +
        '<td>' + UI.badge(b.kind === 'full' ? '全量' : (b.kind === 'pre-restore' ? '恢复前快照' : '增量'),
          b.kind === 'pre-restore' ? 'warn' : 'info') + '</td>' +
        '<td class="muted-xs">' + UI.esc(b.at || '') + '</td>' +
        '<td class="num">' + (b.size || 0) + ' KB</td>' +
        '<td class="muted-xs">车 ' + (b.counts.vehicles) + ' · 故 ' + (b.counts.faults) +
        ' · 务 ' + (b.counts.tasks) + ' · 录 ' + (b.counts.records) + ' · 知 ' + (b.counts.kb) + '</td>' +
        '<td>' + UI.esc(b.note || '') + '</td>' +
        '<td class="cell-actions">' +
        '<button class="btn btn-sm" data-act="bk-restore" data-id="' + b.id + '">恢复</button>' +
        '</td></tr>';
    }).join('');

    return '<div class="console-hint">' + UI.icon('database') +
      '<div><b>恢复是最高危操作</b><p>恢复前系统自动生成「恢复前快照」，需输入确认码 RESTORE；完成后逐类比对条数，对账不一致立即告警。</p></div></div>' +
      stat +
      '<div class="card"><div class="card-head"><h3>立即备份</h3>' +
      '<button class="btn btn-primary btn-sm" id="bk-create">创建全量备份</button></div>' +
      '<div class="kv-grid">' + kv('车辆档案', counts.vehicles + ' 条') + kv('故障单', counts.faults + ' 条') +
      kv('检修任务', counts.tasks + ' 条') + kv('检修记录', counts.records + ' 条') +
      kv('诊断记录', counts.diagnoses + ' 条') + kv('知识条目', counts.kb + ' 条') + '</div></div>' +
      '<div class="card"><div class="card-head"><h3>备份记录（' + list.length + '）</h3></div>' +
      (list.length ? '<div class="table-wrap"><table class="table"><thead><tr>' +
        '<th>备份名称</th><th>类型</th><th>时间</th><th>大小</th><th>数据条数</th><th>说明</th><th>操作</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div>'
        : emptyBox('database', '还没有备份', '建议每天收工前创建一次全量备份')) + '</div>';
  }

  function openRestore(b) {
    var guard = S.Guard.require('backup:manage');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.modal({
      title: '恢复备份 · ' + b.name,
      subtitle: '此操作会覆盖当前全部业务数据',
      size: 'sm',
      body: '<div class="alert alert-danger">' + UI.icon('alert') +
        '<div><b>将覆盖当前数据</b><p>恢复后当前数据不可找回，仅能通过自动生成的「恢复前快照」回退。请确认已与现场核对。</p></div></div>' +
        '<div class="kv-grid mt-3">' + kv('备份时间', UI.esc(b.at || '')) + kv('包含条数',
          '车 ' + b.counts.vehicles + ' · 故 ' + b.counts.faults + ' · 务 ' + b.counts.tasks +
          ' · 录 ' + b.counts.records + ' · 知 ' + b.counts.kb) + '</div>' +
        '<form id="restore-form" class="mt-4">' +
        UI.field({ name: 'code', label: '输入确认码 RESTORE 以继续', required: true, placeholder: 'RESTORE' }) +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-danger" id="restore-ok">执行恢复</button>',
      onMount: function (el, close) {
        el.querySelector('#restore-ok').addEventListener('click', function () {
          var d = UI.formData(el.querySelector('#restore-form'));
          if (String(d.code || '').trim().toUpperCase() !== 'RESTORE') {
            return UI.toast('确认码不正确，请输入 RESTORE', 'danger');
          }
          var res = store().restoreBackup(b.id, 'RESTORE', S.Auth.name());
          if (!res.ok) return UI.toast(res.error, 'danger');
          close();
          showReconcile(b, res.reconcile);
        });
      }
    });
  }

  function showReconcile(b, rec) {
    var keys = Object.keys(rec);
    var labels = { vehicles: '车辆档案', faults: '故障单', tasks: '检修任务', records: '检修记录', diagnoses: '诊断记录', kb: '知识条目' };
    var bad = 0;
    var rows = keys.map(function (k) {
      var expect = rec[k][0], actual = rec[k][1];
      var ok = expect === actual;
      if (!ok) bad++;
      return '<tr><td>' + labels[k] + '</td><td class="num">' + expect + '</td><td class="num">' + actual + '</td>' +
        '<td>' + UI.badge(ok ? '一致' : '不一致', ok ? 'ok' : 'danger') + '</td></tr>';
    }).join('');

    S.Audit.write('数据恢复', 'backup', b.id, '当前数据',
      b.name + ' · 对账' + (bad ? '不一致 ' + bad + ' 类' : '全部一致'), bad ? '告警' : '成功');

    UI.modal({
      title: bad ? '恢复完成 · 对账异常' : '恢复完成 · 对账一致',
      subtitle: '备份 ' + b.name + ' 已还原，恢复前快照已自动保存',
      size: 'sm',
      body: (bad ? '<div class="alert alert-danger">' + UI.icon('alert') +
        '<div><b>' + bad + ' 类数据条数不一致</b><p>请立即联系系统管理员排查，必要时用「恢复前快照」回退。</p></div></div>'
        : '<div class="alert alert-ok">' + UI.icon('check') +
        '<div><b>六类数据条数全部一致</b><p>页面数据将在关闭后刷新。</p></div></div>') +
        '<table class="table mt-3"><thead><tr><th>数据类别</th><th>备份条数</th><th>实际条数</th><th>结果</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table>',
      footer: '<button class="btn btn-primary" id="rc-close">我知道了</button>',
      onMount: function (el, close) {
        el.querySelector('#rc-close').addEventListener('click', function () {
          close();
          Router.render();
        });
      }
    });
  }

  /* =========================================================
     页面壳
     ========================================================= */
  function bodyOf(k) {
    if (k === 'review') return reviewBody();
    if (k === 'miss') return missBody();
    if (k === 'handover') return handoverBody();
    if (k === 'conflict') return conflictBody();
    if (k === 'audit') return auditBody();
    if (k === 'users') return usersBody();
    if (k === 'backup') return backupBody();
    return '';
  }

  function tabsHtml() {
    var vis = visibleTabs();
    return '<div class="tab-strip" id="console-tabs">' + vis.map(function (t) {
      var n = tabCount(t.key);
      return '<button class="tab-item' + (t.key === current ? ' is-active' : '') + '" data-tab="' + t.key + '">' +
        UI.icon(t.icon) + '<span>' + t.label + '</span>' +
        (n ? '<i class="tab-num">' + n + '</i>' : '') + '</button>';
    }).join('') + '</div>';
  }

  var ConsolePage = {
    nav: function () { return current === 'audit' ? 'audit' : 'console'; },
    /* Router 在 render 之前读取 title/subtitle，因此不能用 render 里改写的
       this.title（会慢一拍）。改为按当前路由 tab 实时计算。 */
    title: function (ctx) {
      var k = (ctx && ctx.params && ctx.params.tab) ||
              (ctx && ctx.query && ctx.query.tab) || 'review';
      var allowed = visibleTabs();
      var hit = allowed.filter(function (t) { return t.key === k; })[0];
      var key = hit ? k : (allowed[0] && allowed[0].key);
      var def = key ? tabDef(key) : null;
      return def ? '运营中心 · ' + def.label : '运营中心';
    },
    subtitle: function (ctx) {
      var k = (ctx && ctx.params && ctx.params.tab) || 'review';
      return k === 'audit'
        ? '全量操作留痕，只追加不可篡改'
        : 'v3.0 生产化管控台 · 当前身份 ' + S.Auth.name() + '（' + S.Auth.role() + '）';
    },

    render: function (ctx) {
      var want = (ctx && ctx.params && ctx.params.tab) || (ctx && ctx.query && ctx.query.tab) || 'review';
      var allowed = visibleTabs();
      if (!allowed.length) {
        return '<section class="stack" id="page-console"><div class="card">' +
          emptyBox('lock', '无权访问运营中心',
            '当前角色「' + UI.esc(S.Auth.role() || '未登录') + '」不具备任何管控能力，请联系系统管理员') +
          '</div></section>';
      }
      var hit = allowed.filter(function (t) { return t.key === want; })[0];
      current = hit ? want : allowed[0].key;

      /* title/subtitle 由上方函数式定义按 ctx 实时计算，切勿在此改写，
         否则函数会被覆盖成字符串，Router 下次读到的是上一次的旧值 */

      return '<section class="stack" id="page-console">' + tabsHtml() +
        '<div id="console-body">' + bodyOf(current) + '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-console');
      if (!page) return;

      /* tab 切换：走路由，便于分享链接 */
      page.addEventListener('click', function (e) {
        var t = e.target.closest('[data-tab]');
        if (t) {
          var k = t.getAttribute('data-tab');
          if (k !== current) Router.go('/console/' + k);
          return;
        }
        handleAction(e, page);
      });

      /* 首次进入即绑定本地控件（筛选框、创建备份、交接班等）。
         此前只在 refresh() 重绘后才绑定，导致首次进入这些按钮无响应。 */
      bindLocal(page);
    }
  };

  /* ---------------- 动作分发 ---------------- */
  function handleAction(e, page) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    var id = btn.getAttribute('data-id');
    var s = store();

    if (act === 'kb-pass') {
      var k = s.kbById(id);
      if (k) passKb(k);
    } else if (act === 'kb-reject') {
      var k2 = s.kbById(id);
      if (k2) openReject(k2);
    } else if (act === 'miss-draft') {
      var m = s.get('kbMiss', id);
      if (m) openMissDraft(m);
    } else if (act === 'miss-ignore') {
      guardThen('kb:miss', function () {
        s.setMissStatus(id, '已忽略');
        S.Audit.write('未命中标记忽略', 'kbMiss', id, '待扩充', '已忽略', '成功');
        UI.toast('已标记忽略', 'ok');
        refresh();
      });
    } else if (act === 'ho-accept') {
      var h = s.get('handovers', id);
      if (!h) return;
      var res = s.acceptHandover(id, S.Auth.name());
      if (!res.ok) return UI.toast(res.error, 'danger');
      S.Audit.write('接收交接班', 'handover', id, '待接收', '已接收 · ' + S.Auth.name(), '成功');
      UI.toast('已接收，' + (h.items || []).length + ' 项责任已转移', 'ok');
      refresh();
    } else if (act === 'ho-view') {
      var h2 = s.get('handovers', id);
      if (h2) openHandoverView(h2);
    } else if (act === 'cf-server' || act === 'cf-client') {
      var keep = act === 'cf-client' ? 'client' : 'server';
      var r = s.resolveConflict(id, keep);
      if (!r.ok) return UI.toast(r.error, 'danger');
      S.Audit.write('冲突裁决', 'conflict', id, '待裁决', keep === 'client' ? '保留客户端' : '保留服务端', '成功');
      UI.toast('已裁决', 'ok');
      refresh();
    } else if (act === 'audit-page') {
      auditPage = Number(btn.getAttribute('data-page')) || 1;
      paintBody(page);
    } else if (act === 'user-toggle') {
      var u = s.userById(id);
      if (u) toggleUser(u);
    } else if (act === 'user-reset') {
      var u2 = s.userById(id);
      if (u2) resetUser(u2);
    } else if (act === 'bk-restore') {
      var b = s.get('backups', id);
      if (b) openRestore(b);
    }
  }

  function guardThen(cap, fn) {
    var g = S.Guard.require(cap);
    if (!g.ok) return UI.toast(g.error, 'danger');
    fn();
  }

  /* 只重绘 tab 内容，保持筛选与滚动位置 */
  function paintBody(page) {
    page = page || document.querySelector('#page-console');
    if (!page) return;
    var body = page.querySelector('#console-body');
    if (body) body.innerHTML = bodyOf(current);
    var strip = page.querySelector('#console-tabs');
    if (strip) strip.outerHTML = tabsHtml();
    bindLocal(page);
  }

  function refresh() { paintBody(); }

  /* 局部控件绑定（筛选框、按钮） */
  function bindLocal(page) {
    var q = page.querySelector('#audit-q');
    if (q) {
      q.addEventListener('input', UI.debounce(function () {
        auditFilter.q = q.value;
        auditPage = 1;
        var body = page.querySelector('#console-body');
        if (body) { body.innerHTML = auditBody(); bindLocal(page); }
      }, 220));
    }
    var fa = page.querySelector('#audit-action');
    if (fa) fa.addEventListener('change', function () {
      auditFilter.action = fa.value; auditPage = 1;
      var body = page.querySelector('#console-body');
      if (body) { body.innerHTML = auditBody(); bindLocal(page); }
    });
    var fu = page.querySelector('#audit-actor');
    if (fu) fu.addEventListener('change', function () {
      auditFilter.actor = fu.value; auditPage = 1;
      var body = page.querySelector('#console-body');
      if (body) { body.innerHTML = auditBody(); bindLocal(page); }
    });
    var ex = page.querySelector('#audit-export');
    if (ex) ex.addEventListener('click', exportAudit);
    var add = page.querySelector('#user-add');
    if (add) add.addEventListener('click', openUserAdd);
    var bkc = page.querySelector('#bk-create');
    if (bkc) bkc.addEventListener('click', createBackupNow);
    var hoc = page.querySelector('#ho-create');
    if (hoc) hoc.addEventListener('click', openHandoverCreate);
  }

  function createBackupNow() {
    var guard = S.Guard.require('backup:manage');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    var res = store().createBackup('手动全量备份 · ' + S.Auth.name(), 'full');
    if (!res.ok) return UI.toast(res.error, 'danger');
    S.Audit.write('创建备份', 'backup', res.data.id, '—',
      res.data.name + ' · ' + res.data.size + 'KB', '成功');
    UI.toast('备份完成：' + res.data.name + '（' + res.data.size + 'KB）', 'ok');
    refresh();
  }

  function exportAudit() {
    var guard = S.Guard.require('audit:view');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    var rows = filteredAudit();
    var head = ['时间', '操作人', '角色', '动作', '对象', '对象ID', '变更前', '变更后', '结果', '终端'];
    var esc = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var csv = [head.map(esc).join(',')].concat(rows.map(function (a) {
      return [a.at, a.actor, a.role, a.action, a.target || a.objectType, a.targetId || a.objectId,
        a.before, a.after, a.result, a.terminal].map(esc).join(',');
    })).join('\r\n');

    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '审计日志-' + S.Auth.name() + '-' + UI.today() + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    S.Audit.write('导出审计日志', 'audit', 'export', '—', rows.length + ' 条记录', '成功');
    UI.toast('已导出 ' + rows.length + ' 条审计记录', 'ok');
  }

  global.Pages = global.Pages || {};
  global.Pages.console = ConsolePage;
})(typeof window !== 'undefined' ? window : globalThis);
