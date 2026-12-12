/* =========================================================
   pages/kb.js — 故障知识库（状态机版）
   草稿 → 待审核 → 已发布 → 已停用
   · 仅「已发布」进入检索与诊断（FR-18 / AC-07）
   · 发布须审核人 ≠ 起草人；停用须填原因
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;
  var CS = global.CGStore;

  function store() { return global.App.store; }

  var filter = { q: '', system: '全部' };
  var view = '已发布';

  var TONE = { '草稿': 'muted', '待审核': 'warn', '已发布': 'ok', '已停用': 'muted' };

  /* 当前角色能看到哪些状态 */
  function visibleViews() {
    var out = ['已发布'];
    if (S.Guard.can('kb:draft') || S.Guard.can('kb:review')) out.unshift('草稿');
    if (S.Guard.can('kb:review')) out.splice(1, 0, '待审核');
    if (S.Guard.can('kb:disable')) out.push('已停用');
    return out;
  }

  function listOf(v) {
    var s = store();
    return v === '已发布' ? s.kb() : s.kbByStatus(v);
  }

  function cardHtml(k) {
    return '<a class="kb-card" href="#/kb/' + encodeURIComponent(k.id) + '">' +
      '<div class="between"><span class="chip">' + UI.esc(k.system) + '</span>' +
      '<span class="row-wrap" style="gap:6px">' + UI.badge(k.kb_status || '已发布', TONE[k.kb_status] || 'ok') +
      '<span class="mono fs-xs muted">' + UI.esc(k.code || k.id) + '</span></span></div>' +
      '<h3>' + UI.esc(k.name) + '</h3>' +
      '<p class="kb-symptom">' + UI.esc(k.symptom) + '</p>' +
      '<div class="kb-foot">' +
        '<span class="fs-xs muted">' + (k.causes || []).length + ' 条可能原因 · ' + (k.checks || []).length + ' 项检查' +
        ((k.version || 1) > 1 ? ' · v' + k.version : '') + '</span>' +
        '<span class="fs-xs" style="color:#7fe3ff">查看详情 →</span>' +
      '</div>' +
    '</a>';
  }

  function gridHtml() {
    var q = filter.q.trim();
    var list = listOf(view).filter(function (k) {
      if (filter.system !== '全部' && k.system !== filter.system) return false;
      if (!q) return true;
      var hay = [k.id, k.code, k.name, k.symptom, k.scope, k.handling,
        (k.causes || []).join(' '), (k.checks || []).join(' '), (k.tags || []).join(' '), (k.refs || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q.toLowerCase()) > -1;
    });
    if (!list.length) {
      return UI.empty('book', '没有匹配的知识条目',
        view === '已发布' ? '尝试更换关键词，或切换到其他系统分类' : '该状态下暂无条目');
    }
    return '<div class="grid grid-3" style="gap:12px">' + list.map(cardHtml).join('') + '</div>';
  }

  /* ---------------- 起草 ---------------- */
  function openDraft() {
    var guard = S.Guard.require('kb:draft');
    if (!guard.ok) return UI.toast(guard.error, 'danger');
    UI.modal({
      title: '新建知识条目',
      subtitle: '保存为草稿，提交审核并由他人复核后才生效',
      size: 'lg',
      body: '<form id="kbd-form"><div class="form-grid">' +
        UI.field({ name: 'name', label: '条目名称', required: true, className: 'col-span-2', placeholder: '如 制动缓解缓慢' }) +
        UI.field({ name: 'system', label: '所属系统', type: 'select', required: true, options: CS.SYSTEMS, value: '制动' }) +
        UI.field({ name: 'level', label: '难度等级', type: 'select', options: ['Ⅰ级', 'Ⅱ级', 'Ⅲ级'], value: 'Ⅱ级' }) +
        UI.field({ name: 'symptom', label: '故障现象', type: 'textarea', rows: 2, required: true, className: 'col-span-2' }) +
        UI.field({ name: 'causes', label: '可能原因（每行一条）', type: 'textarea', rows: 3, className: 'col-span-2' }) +
        UI.field({ name: 'checks', label: '检查方法（每行一条）', type: 'textarea', rows: 3, className: 'col-span-2' }) +
        UI.field({ name: 'handling', label: '处理措施', type: 'textarea', rows: 3, required: true, className: 'col-span-2' }) +
        UI.field({ name: 'scope', label: '适用范围', className: 'col-span-2', placeholder: '如 全段 1/2 号线' }) +
        UI.field({ name: 'refs', label: '参考资料', className: 'col-span-2', placeholder: '规程 / 工艺卡编号，逗号分隔' }) +
        '</div></form>',
      footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="kbd-ok">保存草稿</button>',
      onMount: function (el, close) {
        el.querySelector('#kbd-ok').addEventListener('click', function () {
          var form = el.querySelector('#kbd-form');
          var d = UI.formData(form);
          var errs = {};
          if (!d.name) errs.name = '请填写条目名称';
          if (!d.symptom) errs.symptom = '请填写故障现象';
          if (!d.handling) errs.handling = '请填写处理措施';
          if (Object.keys(errs).length) return UI.setErrors(form, errs);

          var lines = function (v) {
            return String(v || '').split(/\n/).map(function (x) { return x.trim(); }).filter(Boolean);
          };
          var res = store().kbDraft({
            name: d.name, system: d.system, symptom: d.symptom, handling: d.handling,
            causes: lines(d.causes), checks: lines(d.checks),
            scope: d.scope, level: d.level, refs: d.refs,
            author: S.Auth.name(), source: '自主起草'
          });
          if (!res.ok) return UI.toast(res.error, 'danger');
          S.Audit.write('新建知识草稿', 'kb', res.data.id, '',
            res.data.code + ' · ' + res.data.name + ' · ' + res.data.system, '成功');
          UI.toast('草稿已保存：' + res.data.code, 'ok');
          close();
          view = '草稿';
          Router.render();
        });
      }
    });
  }

  /* ---------------- 列表页 ---------------- */
  var KbPage = {
    nav: 'kb',
    title: '故障知识库',
    subtitle: '草稿 → 审核 → 发布 → 停用，只有已发布条目可被诊断引用',

    render: function (ctx) {
      filter.q = '';
      filter.system = ctx.query.system && CS.SYSTEMS.indexOf(ctx.query.system) > -1 ? ctx.query.system : '全部';
      var views = visibleViews();
      var want = ctx.query.status;
      view = views.indexOf(want) > -1 ? want : (filter.system !== '全部' ? '已发布' : view);
      if (views.indexOf(view) === -1) view = '已发布';

      var s = store();
      var counts = {};
      CS.SYSTEMS.forEach(function (sys) {
        counts[sys] = listOf(view).filter(function (k) { return k.system === sys; }).length;
      });

      var statusChips = '<div class="pill-tabs">' + views.map(function (v) {
        var n = listOf(v).length;
        return '<button data-view="' + v + '" class="' + (view === v ? 'is-active' : '') + '">' +
          UI.esc(v) + ' (' + n + ')</button>';
      }).join('') + '</div>';

      var chips = '<div class="pill-tabs">' +
        '<button data-sys="全部" class="' + (filter.system === '全部' ? 'is-active' : '') + '">全部 (' + listOf(view).length + ')</button>' +
        CS.SYSTEMS.map(function (sys) {
          return '<button data-sys="' + sys + '" class="' + (filter.system === sys ? ' is-active' : '') + '">' +
            UI.esc(sys) + ' (' + counts[sys] + ')</button>';
        }).join('') +
        '</div>';

      var search = '<div class="row-wrap" style="gap:10px">' +
        '<div class="global-search" style="width:min(420px,100%);display:block">' +
          '<svg class="gs-icon" viewBox="0 0 24 24"><use href="#i-search"></use></svg>' +
          '<input id="kb-q" placeholder="搜索故障名称、现象、原因、处理建议" autocomplete="off">' +
        '</div>' +
        '<span class="result-count" id="kb-count">共 <b>' + listOf(view).length + '</b> 条知识</span>' +
        (S.Guard.can('kb:draft') ? '<button class="btn btn-primary" id="kb-new">' + UI.icon('plus') + '新建条目</button>' : '') +
        '<a class="btn btn-outline" href="#/diagnosis" style="margin-left:auto">' + UI.icon('spark') + '用知识库辅助诊断</a>' +
      '</div>';

      return '<section class="stack" id="page-kb">' + search + statusChips + chips +
        '<div id="kb-grid">' + gridHtml() + '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-kb');
      if (!page) return;
      var q = page.querySelector('#kb-q');
      var grid = page.querySelector('#kb-grid');
      var count = page.querySelector('#kb-count');

      function refresh() {
        grid.innerHTML = gridHtml();
        var n = listOf(view).length;
        count.innerHTML = '共 <b>' + n + '</b> 条知识';
      }

      q.addEventListener('input', UI.debounce(function () { filter.q = q.value; refresh(); }, 150));

      page.addEventListener('click', function (e) {
        var v = e.target.closest('[data-view]');
        if (v) {
          view = v.getAttribute('data-view');
          Router.render();
          return;
        }
        var btn = e.target.closest('[data-sys]');
        if (!btn) return;
        filter.system = btn.getAttribute('data-sys');
        Array.prototype.forEach.call(page.querySelectorAll('[data-sys]'), function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        refresh();
      });

      var nw = page.querySelector('#kb-new');
      if (nw) nw.addEventListener('click', openDraft);
    }
  };

  /* ---------------- 详情 / 管理 ---------------- */
  var KbDetailPage = {
    nav: 'kb',
    title: function (ctx) {
      var k = store().kbById(ctx.params.id);
      return k ? k.name : '知识条目';
    },
    subtitle: '故障现象、可能原因、检查方法与处理建议',

    render: function (ctx) {
      var s = store();
      var k = s.kbById(ctx.params.id);
      if (!k) return '<div class="card">' + UI.empty('alert', '知识条目不存在', '', '<a class="btn btn-primary mt-3" href="#/kb">返回知识库</a>') + '</div>';

      var status = k.kb_status || '已发布';
      var published = status === '已发布';
      var me = S.Auth.name();

      var relatedFaults = s.faults().filter(function (f) { return f.system === k.system; });
      var relatedDiagnoses = s.diagnoses().filter(function (d) {
        return d.result && (d.result.refs || []).indexOf(k.id) > -1;
      });
      var sameSystem = s.kb().filter(function (x) { return x.system === k.system && x.id !== k.id; });

      /* 状态机操作按钮 */
      var actions = '';
      if (status === '草稿' && S.Guard.can('kb:submit')) {
        actions += '<button class="btn btn-sm btn-primary" data-kb-act="submit">提交审核</button>';
      }
      if (status === '待审核' && S.Guard.can('kb:review')) {
        actions += '<button class="btn btn-sm btn-primary" data-kb-act="pass">通过并发布</button>';
        actions += '<button class="btn btn-sm" data-kb-act="reject">退回修订</button>';
      }
      if (published && S.Guard.can('kb:disable')) {
        actions += '<button class="btn btn-sm btn-danger" data-kb-act="disable">停用条目</button>';
      }

      var stateLine = '<div class="kv-grid">' +
        '<div class="kv"><span>编号</span><b class="mono">' + UI.esc(k.code || k.id) + '</b></div>' +
        '<div class="kv"><span>状态</span><b>' + UI.badge(status, TONE[status] || 'ok') + '</b></div>' +
        '<div class="kv"><span>版本</span><b>v' + (k.version || 1) + '</b></div>' +
        '<div class="kv"><span>起草人</span><b>' + UI.esc(k.author || k.draftedBy || '—') + '</b></div>' +
        '<div class="kv"><span>审核人</span><b>' + UI.esc(k.reviewedBy || '—') + '</b></div>' +
        '<div class="kv"><span>' + (published ? '发布时间' : '创建时间') + '</span><b>' +
          UI.esc(published ? (k.publishedAt || '') : (k.createdAt || '')) + '</b></div>' +
        '</div>' +
        (k.draftReason ? '<div class="alert alert-warn mt-3">' + UI.icon('alert') +
          '<div><b>被退回理由</b><p>' + UI.esc(k.draftReason) + '</p></div></div>' : '') +
        (k.disabledReason ? '<div class="alert alert-warn mt-3">' + UI.icon('lock') +
          '<div><b>停用原因</b><p>' + UI.esc(k.disabledReason) + '</p></div></div>' : '') +
        (published ? '' : '<p class="hint mt-3">该条目当前不参与检索与 AI 诊断，仅管理员与工程师可见。</p>');

      var hero = '<div class="detail-hero">' +
        '<span class="dh-avatar">' + UI.icon('book') + '</span>' +
        '<div class="grow"><h2>' + UI.esc(k.name) + '</h2>' +
          '<div class="dh-sub"><span class="chip">' + UI.esc(k.system) + '</span> ' +
          UI.badge(status, TONE[status] || 'ok') + ' <span class="mono">' + UI.esc(k.code || k.id) + '</span> · 适用范围：' + UI.esc(k.scope || '—') + '</div></div>' +
        '<div class="dh-actions">' +
          (published ? '<a class="btn btn-sm btn-primary" href="#/diagnosis?system=' + encodeURIComponent(k.system) + '&symptom=' + encodeURIComponent(String(k.symptom).slice(0, 30)) + '">' +
            UI.icon('spark') + '用此条目诊断</a>' : '') +
          '<a class="btn btn-sm btn-outline" href="#/kb?system=' + encodeURIComponent(k.system) + '">同系统条目</a>' +
        '</div>' +
      '</div>';

      var manage = '<div class="card" id="kb-manage">' +
        '<div class="card-head"><h3>条目状态</h3>' +
        (actions ? '<div class="head-actions">' + actions + '</div>' : '<span class="muted-xs">当前角色无此状态的操作权限</span>') +
        '</div>' + stateLine + '</div>';

      var symptom = '<div class="card">' + UI.cardHead('故障现象', '', '', 'alert') +
        '<p class="fs-sm dim" style="line-height:1.85">' + UI.esc(k.symptom) + '</p></div>';

      var causes = '<div class="card">' + UI.cardHead('可能原因', '按排查优先级排列', '', 'filter') +
        '<ul class="steps">' + (k.causes || []).map(function (c) { return '<li>' + UI.esc(c) + '</li>'; }).join('') + '</ul></div>';

      var checks = '<div class="card">' + UI.cardHead('检查方法', '', '', 'check') +
        '<ul class="steps">' + (k.checks || []).map(function (c) { return '<li>' + UI.esc(c) + '</li>'; }).join('') + '</ul></div>';

      var handling = '<div class="card">' + UI.cardHead('处理建议', '', '', 'gear') +
        '<p class="fs-sm dim" style="line-height:1.85">' + UI.esc(k.handling || '—') + '</p>' +
        '<div class="divider"></div>' +
        '<div class="fs-xs muted">适用范围</div><div class="fs-sm mt-2">' + UI.esc(k.scope || '—') + '</div>' +
        '<div class="fs-xs muted mt-3">参考资料</div>' +
        '<ul class="fs-sm mt-2" style="display:flex;flex-direction:column;gap:4px">' +
          ((k.refs || []).length ? k.refs.map(function (r) { return '<li>· ' + UI.esc(r) + '</li>'; }).join('') : '<li class="muted">未填写</li>') +
        '</ul></div>';

      var tags = '<div class="card">' + UI.cardHead('关键词标签', '', '', 'link') +
        '<div class="row-wrap">' + ((k.tags || []).length
          ? k.tags.map(function (t) { return '<span class="chip">' + UI.esc(t) + '</span>'; }).join('')
          : '<span class="muted fs-sm">未设置标签</span>') + '</div></div>';

      var relation = '<div class="card">' + UI.cardHead('关联数据', '来自服务端业务数据', '', 'chart') +
        '<div class="between"><span class="fs-sm muted">同系统故障记录</span><b class="mono">' + relatedFaults.length + ' 条</b></div>' +
        '<div class="between mt-2"><span class="fs-sm muted">引用本条目的诊断</span><b class="mono">' + relatedDiagnoses.length + ' 条</b></div>' +
        '<div class="divider"></div>' +
        (relatedDiagnoses.length
          ? '<div class="list">' + relatedDiagnoses.slice(-3).reverse().map(function (d) {
            return '<div class="list-item"><div class="li-main"><div class="li-title">' +
              '<a href="#/diagnosis/' + d.id + '">' + UI.esc(String(d.symptom).slice(0, 16)) + '</a></div>' +
              '<div class="li-sub"><span>' + UI.esc(d.vehicleCode || '') + '</span><span>' + UI.relTime(d.createdAt) + '</span></div></div></div>';
          }).join('') + '</div>' : '<p class="fs-sm muted">暂无诊断引用该条目</p>') +
      '</div>';

      var same = '<div class="card">' + UI.cardHead('同系统已发布条目', '', '<a class="btn btn-sm btn-ghost" href="#/kb?system=' + encodeURIComponent(k.system) + '">全部</a>', 'book') +
        (sameSystem.length ? '<div class="list">' + sameSystem.map(function (x) {
          return '<div class="list-item"><div class="li-main"><div class="li-title">' +
            '<a href="#/kb/' + encodeURIComponent(x.id) + '">' + UI.esc(x.name) + '</a></div>' +
            '<div class="li-sub">' + UI.esc(String(x.symptom).slice(0, 30)) + '…</div></div></div>';
        }).join('') + '</div>' : '<p class="fs-sm muted">暂无同系统条目</p>') +
      '</div>';

      return '<section class="stack" id="page-kb-detail">' +
        UI.pageBack('#/kb', '返回故障知识库') + hero + manage +
        '<div class="grid cols-main">' +
          '<div class="stack">' + symptom + causes + checks + handling + '</div>' +
          '<div class="stack">' + tags + relation + same + '</div>' +
        '</div>' +
      '</section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-kb-detail');
      if (!page) return;
      var k = store().kbById(ctx.params.id);
      if (!k) return;

      page.addEventListener('click', function (e) {
        var b = e.target.closest('[data-kb-act]');
        if (!b) return;
        var act = b.getAttribute('data-kb-act');
        var me = S.Auth.name();

        if (act === 'submit') {
          var g1 = S.Guard.require('kb:submit');
          if (!g1.ok) return UI.toast(g1.error, 'danger');
          var r1 = store().kbSubmit(k.id);
          if (!r1.ok) return UI.toast(r1.error || '提交失败', 'danger');
          S.Audit.write('提交知识审核', 'kb', k.id, '草稿', '待审核 · ' + me, '成功');
          store().notify('王敏', '知识条目待审核', k.code + ' · ' + k.name + ' 已提交，请复核', '知识');
          UI.toast('已提交审核，审核人已收到通知', 'ok');
          Router.render();
        }

        if (act === 'pass') {
          var g2 = S.Guard.require('kb:review');
          if (!g2.ok) return UI.toast(g2.error, 'danger');
          UI.confirm({
            title: '确认发布该条目？',
            message: '发布后立即进入 AI 诊断检索范围，审核人记为「' + me + '」。若你就是起草人，系统会拒绝本次操作。',
            confirmText: '通过并发布',
            onOk: function () {
              var r = store().kbReview(k.id, me, true, '');
              if (!r.ok) return UI.toast(r.error, 'danger');
              S.Audit.write('知识审核通过', 'kb', k.id, '待审核', '已发布 · ' + me, '成功');
              store().notify(k.author || '全员', '知识条目已发布', k.code + ' · ' + k.name + ' 已通过审核', '知识');
              UI.toast('已发布', 'ok');
              Router.render();
            }
          });
        }

        if (act === 'reject') {
          var g3 = S.Guard.require('kb:review');
          if (!g3.ok) return UI.toast(g3.error, 'danger');
          UI.modal({
            title: '退回修订 · ' + (k.code || k.id),
            size: 'sm',
            body: '<form id="kr-form">' +
              UI.field({ name: 'reason', label: '退回理由', type: 'select', required: true, placeholder: '请选择理由',
                options: CS.REJECT_REASONS }) +
              UI.field({ name: 'note', label: '补充说明', type: 'textarea', rows: 2 }) +
              '</form>',
            footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-primary" id="kr-ok">确认退回</button>',
            onMount: function (el, close) {
              el.querySelector('#kr-ok').addEventListener('click', function () {
                var d = UI.formData(el.querySelector('#kr-form'));
                if (!d.reason) return UI.toast('请选择退回理由', 'warn');
                var reason = d.reason + (d.note ? '：' + d.note : '');
                var r = store().kbReview(k.id, me, false, reason);
                if (!r.ok) return UI.toast(r.error, 'danger');
                S.Audit.write('知识审核退回', 'kb', k.id, '待审核 · ' + reason, '草稿', '成功');
                store().notify(k.author || '全员', '知识条目被退回', k.code + ' · ' + reason, '知识');
                UI.toast('已退回', 'ok');
                close();
                Router.render();
              });
            }
          });
        }

        if (act === 'disable') {
          var g4 = S.Guard.require('kb:disable');
          if (!g4.ok) return UI.toast(g4.error, 'danger');
          UI.modal({
            title: '停用条目 · ' + (k.code || k.id),
            subtitle: '停用后立即退出检索与 AI 诊断，历史引用记录保留',
            size: 'sm',
            body: '<form id="kd-form">' +
              UI.field({ name: 'reason', label: '停用原因', required: true, className: 'col-span-2',
                placeholder: '如：检修规程已升版，该处置措施不再适用' }) +
              '</form>',
            footer: '<button class="btn" data-modal-close>取消</button><button class="btn btn-danger" id="kd-ok">确认停用</button>',
            onMount: function (el, close) {
              el.querySelector('#kd-ok').addEventListener('click', function () {
                var d = UI.formData(el.querySelector('#kd-form'));
                if (!String(d.reason || '').trim()) return UI.toast('停用须填写原因', 'warn');
                var r = store().kbDisable(k.id, d.reason);
                if (!r.ok) return UI.toast(r.error, 'danger');
                S.Audit.write('停用知识条目', 'kb', k.id, '已发布', '已停用 · ' + d.reason, '成功');
                UI.toast('已停用，检索索引已移除该条目', 'ok');
                close();
                Router.render();
              });
            }
          });
        }
      });
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.kb = KbPage;
  global.Pages.kbDetail = KbDetailPage;
})(typeof window !== 'undefined' ? window : globalThis);
