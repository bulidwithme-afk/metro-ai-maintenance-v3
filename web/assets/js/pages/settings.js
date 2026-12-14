/* =========================================================
   pages/settings.js — v3.0 系统设置
   · 账号与权限（我的能力矩阵）
   · AI 接口配置（settings:ai）
   · 数据管理（settings:data）
   · 备份与恢复（backup:manage）
   · 关于平台
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;

  function store() { return global.App.store; }
  function SV() { return global.CGServices || {}; }
  function can(cap) { return !!(SV().Guard && SV().Guard.can(cap)); }
  function guard(cap) {
    var sv = SV();
    if (!sv.Guard) return { ok: false, error: '权限服务未就绪' };
    return sv.Guard.require(cap);
  }

  var CAP_LABEL = {
    'home:view': '首页总览', 'vehicle:view': '车辆查看', 'vehicle:write': '车辆维护', 'vehicle:delete': '删除车辆',
    'task:view': '任务查看', 'task:write': '任务派工', 'task:execute': '执行任务',
    'fault:view': '故障查看', 'fault:report': '故障报修', 'fault:assign': '故障派工',
    'fault:close': '故障闭环', 'fault:feedback': '诊断回填',
    'diagnosis:run': 'AI 诊断', 'kb:view': '知识库查看', 'kb:draft': '知识起草', 'kb:submit': '知识提交',
    'kb:review': '知识审核', 'kb:disable': '知识停用', 'kb:miss': '未命中处置',
    'record:view': '记录查看', 'record:delete': '记录删除', 'record:export': '记录导出',
    'report:view': '考核报表', 'report:export': '报表导出', 'audit:view': '审计日志',
    'user:manage': '账号管理', 'backup:manage': '备份恢复',
    'settings:ai': 'AI 配置', 'settings:data': '数据管理',
    'handover:create': '交接创建', 'handover:accept': '交接接收', 'handover:watch': '交接监看'
  };

  function kv(label, val) {
    return '<div class="kv"><dt>' + label + '</dt><dd>' + val + '</dd></div>';
  }
  function emptyBox(icon, title, sub) {
    return '<div class="empty">' + UI.icon(icon) + '<b>' + title + '</b><p>' + (sub || '') + '</p></div>';
  }
  /* 无权限占位：说明真实原因，不放任何按钮 */
  function noPerm(cap, extra) {
    return '<div class="alert alert-warn">' + UI.icon('lock') +
      '<div><b>当前角色无「' + (CAP_LABEL[cap] || cap) + '」权限</b>' +
      '<p>该操作已在服务端做能力校验，前端不做任何绕过。如需开通请联系系统管理员。(403)' +
      (extra ? ' ' + extra : '') + '</p></div></div>';
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 200);
  }

  function fmtTs(ts) {
    if (!ts) return '—';
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
      ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function p2(n) { return n < 10 ? '0' + n : String(n); }

  /* ============ 卡片 1 · 账号与权限 ============ */
  function accountCard() {
    var sv = SV();
    var me = sv.Auth ? sv.Auth.me() : null;
    var caps = sv.Guard ? sv.Guard.caps() : [];
    var sess = sv.Auth ? sv.Auth.session : null;

    var chips = caps.map(function (c) {
      return '<span class="tag-mini">' + UI.esc(CAP_LABEL[c] || c) + '</span>';
    }).join('');

    return '<div class="card">' + UI.cardHead('账号与权限', '当前登录身份与可执行的操作范围', '', 'shield') +
      '<dl class="kv-grid">' +
        kv('姓名', UI.esc(me ? me.name : '—')) +
        kv('工号', '<span class="mono">' + UI.esc(me ? me.account : '—') + '</span>') +
        kv('角色', me ? UI.badge(me.role, 'info') : '—') +
        kv('最近登录', '<span class="mono">' + UI.esc(me && me.lastLogin ? me.lastLogin : '—') + '</span>') +
        kv('会话有效期至', '<span class="mono">' + fmtTs(sess && sess.expireAt) + '</span>') +
        kv('能力项', '<span class="mono">' + caps.length + ' / ' +
          (sv.Guard ? Object.keys(sv.Guard.CAPS).length : 0) + '</span>') +
      '</dl>' +
      '<div class="divider"></div>' +
      '<div class="fs-xs muted" style="margin-bottom:8px">我的操作权限（服务端能力矩阵判定，前端隐藏按钮不作为权限依据）</div>' +
      '<div class="tag-row">' + (chips || '<span class="muted-xs">无</span>') + '</div>' +
      '<div class="divider"></div>' +
      '<div class="row-wrap">' +
        '<button class="btn btn-outline btn-sm" id="pw-change">' + UI.icon('lock') + '修改密码</button>' +
        (can('user:manage') ? '<button class="btn btn-outline btn-sm" id="go-users">' + UI.icon('shield') + '账号管理</button>' : '') +
        (can('audit:view') ? '<button class="btn btn-outline btn-sm" id="go-audit">' + UI.icon('list') + '审计日志</button>' : '') +
      '</div>' +
    '</div>';
  }

  /* ============ 卡片 2 · AI 接口 ============ */
  function aiCard() {
    var s = store();
    var ai = s.state.settings.ai || {};
    var ok = can('settings:ai');

    var body;
    if (!ok) {
      body = noPerm('settings:ai') +
        '<dl class="kv-grid mt-4">' +
          kv('当前模式', ai.enabled ? UI.badge('真实接口', 'info') : UI.badge('演示模式', 'muted')) +
          kv('接口地址', '<span class="mono">' + UI.esc(ai.endpoint || '未配置') + '</span>') +
          kv('模型', '<span class="mono">' + UI.esc(ai.model || '未配置') + '</span>') +
        '</dl>';
    } else {
      body = '<div class="alert alert-ai">' + UI.icon('alert') +
          '<div>不配置时系统使用<b>本地知识库规则推理</b>（演示模式），诊断结果会明确标注为演示，不会伪造成 AI 输出。' +
          '配置后由你指定的模型生成诊断，接口失败会自动降级并说明原因。</div></div>' +
        '<form id="ai-form" class="mt-4">' +
          '<label class="check-row" style="margin-bottom:14px">' +
            '<input type="checkbox" id="ai-enabled"' + (ai.enabled ? ' checked' : '') + '>' +
            '<span><b>启用真实 AI 接口</b><br><span class="fs-xs muted">关闭时一律使用本地规则推理（演示）</span></span>' +
          '</label>' +
          '<div class="form-grid">' +
            UI.field({ name: 'endpoint', label: '接口地址', value: ai.endpoint, placeholder: 'https://api.example.com/v1', hint: 'OpenAI 兼容的 chat/completions 地址，可只填到 /v1' }) +
            UI.field({ name: 'model', label: '模型名称', value: ai.model, placeholder: 'deepseek-chat 等' }) +
            UI.field({ name: 'apiKey', label: 'API Key', type: 'password', value: ai.apiKey, placeholder: 'sk-...', className: 'col-span-2', hint: '仅保存在本机浏览器 localStorage，不会上传到其他服务' }) +
            UI.field({ name: 'timeout', label: '超时（秒）', type: 'number', value: ai.timeout || 45,
              hint: '推理模型较慢，建议 45-90 秒；超时自动回退本地推理' }) +
            '<label class="check-row">' +
              '<input type="checkbox" id="ai-toolcalls"' + (ai.toolCalls !== false ? ' checked' : '') + '>' +
              '<span><b>启用工具调用</b><br><span class="fs-xs muted">让模型按需检索知识库/车辆历史，减少等待、结果更准</span></span>' +
            '</label>' +
          '</div>' +
          '<div class="row-wrap mt-4">' +
            '<button type="button" class="btn btn-primary" id="ai-save">保存配置</button>' +
            '<button type="button" class="btn btn-outline" id="ai-test">测试连接</button>' +
            '<span class="fs-xs muted" id="ai-status">' + (ai.enabled ? '已启用真实 AI 接口' : '当前：演示模式') + '</span>' +
          '</div>' +
        '</form>';
    }

    return '<div class="card">' + UI.cardHead('AI 诊断接口', '可选：配置 OpenAI 兼容接口以启用真实 AI 诊断', '', 'spark') +
      body +
      '<div class="divider"></div>' +
      '<div class="fs-xs muted" style="line-height:1.8">' +
        '注意事项：<br>' +
        '· 浏览器直接调用第三方接口需要对方允许跨域（CORS）；若被拦截，请通过本地代理转发。<br>' +
        '· 平台不内置任何模型密钥，也不代你调用任何服务。' +
      '</div>' +
    '</div>';
  }

  /* ============ 卡片 3 · 数据管理 ============ */
  function dataCard() {
    var s = store();
    var st = s.stats();
    var bytes = 0;
    try { bytes = new Blob([s.exportJSON()]).size; } catch (e) { bytes = JSON.stringify(s.state).length; }
    var ok = can('settings:data');

    var counts = '<div class="grid grid-3" style="gap:12px">' +
      kv('车辆', '<span class="mono">' + st.vehicleTotal + ' 列</span>') +
      kv('故障', '<span class="mono">' + st.faultTotal + ' 条</span>') +
      kv('任务', '<span class="mono">' + st.taskTotal + ' 个</span>') +
      kv('检修记录', '<span class="mono">' + st.recordsTotal + ' 条</span>') +
      kv('诊断记录', '<span class="mono">' + st.diagnosisTotal + ' 条</span>') +
      kv('知识库', '<span class="mono">' + st.kbTotal + ' 条</span>') +
    '</div>';

    var actions = ok
      ? '<div class="grid grid-2" style="gap:10px">' +
          '<button class="btn btn-outline" id="data-export">' + UI.icon('file') + '导出全部数据 (JSON)</button>' +
          '<button class="btn btn-outline" id="data-import">' + UI.icon('plus') + '导入数据 (JSON)</button>' +
          '<button class="btn btn-outline" id="data-seed">' + UI.icon('refresh') + '恢复演示数据</button>' +
          '<button class="btn btn-danger" id="data-clear">' + UI.icon('trash') + '清空全部数据</button>' +
        '</div>' +
        '<input type="file" id="data-file" accept="application/json,.json" hidden>'
      : noPerm('settings:data');

    return '<div class="card">' + UI.cardHead('数据管理', '数据保存在本机浏览器，建议定期导出备份', '', 'file') +
      actions +
      '<div class="divider"></div>' + counts +
      '<div class="fs-xs muted mt-4">当前数据体积约 ' + (bytes / 1024).toFixed(1) + ' KB · 存储键 <span class="mono">' +
        (global.CGStore ? CGStore.STORAGE_KEY : '-') + '</span></div>' +
    '</div>';
  }

  /* ============ 卡片 4 · 备份与恢复 ============ */
  function backupCard() {
    var s = store();
    var list = s.state.backups || [];
    var ok = can('backup:manage');
    var last = list[0];

    if (!ok) {
      return '<div class="card">' + UI.cardHead('备份与恢复', '恢复是最高危操作，仅系统管理员可执行', '', 'database') +
        noPerm('backup:manage') +
        '<dl class="kv-grid mt-4">' +
          kv('已有备份', '<span class="mono">' + list.length + ' 份</span>') +
          kv('最近备份', '<span class="mono">' + UI.esc(last ? last.at : '暂无') + '</span>') +
          kv('保留策略', '30 份 / 30 天') +
        '</dl></div>';
    }

    var totalSize = list.reduce(function (a, b) { return a + (Number(b.size) || 0); }, 0);
    var top = list.slice(0, 5);
    var rows = top.map(function (b) {
      return '<tr>' +
        '<td class="cell-code">' + UI.esc(b.name) + '</td>' +
        '<td>' + UI.badge(b.kind === 'full' ? '全量' : (b.kind === 'pre-restore' ? '恢复前快照' : '增量'),
          b.kind === 'pre-restore' ? 'warn' : 'info') + '</td>' +
        '<td class="muted-xs">' + UI.esc(b.at || '') + '</td>' +
        '<td class="num">' + (b.size || 0) + ' KB</td>' +
        '<td class="cell-actions"><button class="btn btn-sm" data-act="bk-restore" data-id="' + b.id + '">恢复</button></td>' +
      '</tr>';
    }).join('');

    return '<div class="card">' + UI.cardHead('备份与恢复', '恢复前自动快照 + 确认码 + 六类条数对账', '', 'database') +
      '<div class="mini-stats">' +
        '<div class="mini-stat"><span>备份份数</span><b>' + list.length + '</b></div>' +
        '<div class="mini-stat"><span>占用空间</span><b>' + (Math.round(totalSize) / 1024).toFixed(2) + ' MB</b></div>' +
        '<div class="mini-stat"><span>保留策略</span><b>30 份 / 30 天</b></div>' +
      '</div>' +
      '<div class="row-wrap mt-4">' +
        '<button class="btn btn-primary btn-sm" id="bk-create">' + UI.icon('database') + '创建全量备份</button>' +
        '<button class="btn btn-outline btn-sm" id="bk-more">查看全部与对账记录</button>' +
      '</div>' +
      '<div class="divider"></div>' +
      (list.length
        ? '<div class="table-wrap"><table class="table"><thead><tr>' +
            '<th>备份名称</th><th>类型</th><th>时间</th><th>大小</th><th>操作</th>' +
          '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
          (list.length > 5 ? '<div class="fs-xs muted mt-3">仅显示最近 5 份，全部 ' + list.length + ' 份请在「查看全部」中浏览</div>' : '')
        : emptyBox('database', '还没有备份', '建议每天收工前创建一次全量备份')) +
    '</div>';
  }

  /* ============ 卡片 5 · 关于 ============ */
  function aboutCard() {
    var s = store();
    var st = s.stats();
    var sv = SV();
    var capN = sv.Guard ? Object.keys(sv.Guard.CAPS).length : 0;
    var roleN = 4;
    var userN = (s.state.users || []).length;

    return '<div class="card">' + UI.cardHead('关于平台', '', '', 'gear') +
      '<dl class="kv-grid">' +
        kv('平台名称', '城轨车辆 AI 检修') +
        kv('版本', 'v3.0 · 生产化') +
        kv('数据 Schema', '<span class="mono">v' + ((s.state.meta && s.state.meta.version) || 3) + '</span>') +
        kv('能力矩阵', '<span class="mono">' + capN + ' 项 / ' + roleN + ' 角色</span>') +
        kv('账号数', '<span class="mono">' + userN + ' 个</span>') +
        kv('数据属性', st.demo ? '演示数据' : '业务数据') +
        kv('最近更新', '<span class="mono">' + UI.esc(s.state.meta.updatedAt) + '</span>') +
      '</dl>' +
      '<div class="divider"></div>' +
      '<div class="fs-sm muted" style="line-height:1.9">' +
        'v3.0 在 2.0 单机版基础上补齐生产化差距：账号与能力矩阵、只追加审计、知识库状态机、' +
        '诊断回填拦截、离线队列与冲突裁决、备份恢复对账、考核报表口径。<br>' +
        '演示说明：为便于在浏览器中直接体验，登录、权限、审计、同步等「服务端行为」由前端服务层模拟，' +
        '数据落在本机 localStorage，不连接任何后端。' +
      '</div>' +
    '</div>';
  }

  function serverCard() {
    var api = global.CGAPI || {};
    var cfg = api.config ? api.config() : { mode: 'local', baseUrl: '' };
    var mode = cfg.mode === 'remote' ? 'remote' : 'local';
    var state = api.isRemote && api.isRemote() ? '已启用服务端' : '本地演示模式';
    return '<div class="card" id="server-card">' +
      '<div class="card-head"><h3>服务端连接</h3><span class="tag">' + state + '</span></div>' +
      '<p class="muted small">本地模式：数据存于浏览器；服务端模式：登录、数据与同步走真实 REST 接口（不可达时自动保留本地数据）。</p>' +
      '<div class="field"><label class="field-label">数据源</label>' +
        '<select class="input" id="api-mode">' +
          '<option value="local"' + (mode === 'local' ? ' selected' : '') + '>本地演示（localStorage）</option>' +
          '<option value="remote"' + (mode === 'remote' ? ' selected' : '') + '>服务端（REST + JWT）</option>' +
        '</select></div>' +
      '<div class="field"><label class="field-label">接口根地址（如 http://10.0.0.8:8080）</label>' +
        '<input class="input" id="api-base" value="' + UI.esc(cfg.baseUrl || '') + '" placeholder="留空则仅使用本地模式"></div>' +
      '<div class="btn-row">' +
        '<button class="btn btn-outline" id="api-save">保存配置</button>' +
        '<button class="btn btn-outline" id="api-test">测试连接</button>' +
        '<button class="btn btn-outline" id="api-pull">从服务端拉取</button>' +
        '<button class="btn btn-outline" id="api-push">上传离线队列</button>' +
      '</div>' +
      '<div class="muted small mt-2" id="api-state">当前令牌：' + (api.token && api.token() ? '已获取' : '无') + '</div>' +
    '</div>';
  }

  var SettingsPage = {
    nav: 'settings',
    title: '系统设置',
    subtitle: '账号权限、AI 接口、数据管理与备份恢复',

    render: function () {
      return '<section class="stack" id="page-settings">' +
        '<div class="grid cols-main">' +
          '<div class="stack">' + serverCard() + aiCard() + dataCard() + backupCard() + '</div>' +
          '<div class="stack">' + accountCard() + aboutCard() + '</div>' +
        '</div>' +
      '</section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-settings');
      if (!page) return;
      var s = store();
      var sv = SV();

      bindServer(page, s);
      bindAccount(page, sv);
      bindAi(page, s);
      bindData(page, s);
      bindBackup(page, s);
    }
  };

  /* ---------- 服务端连接卡事件 ---------- */
  function bindServer(page, s) {
    var api = global.CGAPI;
    if (!api || !page) return;
    var mode = page.querySelector('#api-mode');
    var base = page.querySelector('#api-base');
    var state = page.querySelector('#api-state');
    function note(text, kind) {
      UI.toast(text, kind || 'info', 3200);
      if (state) state.textContent = text;
    }
    var save = page.querySelector('#api-save');
    if (save) save.addEventListener('click', function () {
      var cfg = api.configure({ mode: mode.value, baseUrl: base.value.trim() });
      note(cfg.mode === 'remote' ? '服务端模式已保存，刷新后重新登录生效' : '已切回本地演示模式', 'ok');
    });
    var test = page.querySelector('#api-test');
    if (test) test.addEventListener('click', function () {
      api.testConnection().then(function (d) {
        note('连接正常 · 驱动 ' + (d.driver || '-') + ' · 账号 ' + (d.counts ? d.counts.users : '-'), 'ok');
      }).catch(function (e) { note('连接失败：' + e.message, 'danger'); });
    });
    var pull = page.querySelector('#api-pull');
    if (pull) pull.addEventListener('click', function () {
      api.pull(s).then(function (r) {
        note(r.skipped ? '当前为本地模式' : '拉取完成', 'ok');
        Router.render();
      }).catch(function (e) { note('拉取失败：' + e.message, 'danger'); });
    });
    var push = page.querySelector('#api-push');
    if (push) push.addEventListener('click', function () {
      api.pushQueue(s).then(function (r) {
        note(r.skipped ? '当前为本地模式' :
          ('同步完成：成功 ' + (r.ok || 0) + ' · 冲突 ' + (r.conflict || 0) + ' · 拒绝 ' + (r.rejected || 0)), 'ok');
        Router.render();
      }).catch(function (e) { note('同步失败：' + e.message, 'danger'); });
    });
  }

  /* ---------- 账号卡事件 ---------- */
  function bindAccount(page, sv) {
    var pw = page.querySelector('#pw-change');
    if (pw) pw.addEventListener('click', openChangePwd);

    var users = page.querySelector('#go-users');
    if (users) users.addEventListener('click', function () { Router.go('/console/users'); });

    var audit = page.querySelector('#go-audit');
    if (audit) audit.addEventListener('click', function () { Router.go('/console/audit'); });
  }

  function openChangePwd() {
    UI.modal({
      title: '修改密码',
      subtitle: '至少 8 位，需同时包含字母与数字',
      size: 'sm',
      body: '<form id="pw-form" novalidate>' +
        UI.field({ name: 'oldPwd', label: '当前密码', type: 'password', required: true }) +
        UI.field({ name: 'newPwd', label: '新密码', type: 'password', required: true, placeholder: '≥8 位，含字母与数字' }) +
        UI.field({ name: 'confirm', label: '确认新密码', type: 'password', required: true }) +
        '</form>',
      footer: '<button class="btn" data-modal-close>取消</button>' +
        '<button class="btn btn-primary" id="pw-ok">保存</button>',
      onMount: function (el, close) {
        el.querySelector('#pw-ok').addEventListener('click', function () {
          var f = el.querySelector('#pw-form');
          var res = SV().Auth.changePassword(f.elements.oldPwd.value, f.elements.newPwd.value, f.elements.confirm.value);
          if (!res.ok) return UI.toast(res.error, 'danger');
          var me = SV().Auth.me() || {};
          SV().Audit.write('修改密码', 'user', me.id, '—', '设置页自助修改', '成功');
          UI.toast('密码已更新', 'ok');
          close();
        });
      }
    });
  }

  /* ---------- AI 卡事件 ---------- */
  function bindAi(page, s) {
    var save = page.querySelector('#ai-save');
    var test = page.querySelector('#ai-test');
    if (!save && !test) return;

    if (save) {
      save.addEventListener('click', function () {
        var g = guard('settings:ai');
        if (!g.ok) return UI.toast(g.error, 'danger');
        var data = UI.formData(page.querySelector('#ai-form'));
        var ai = s.state.settings.ai;
        var before = ai.enabled ? '启用' : '演示';
        ai.enabled = page.querySelector('#ai-enabled').checked;
        ai.endpoint = String(data.endpoint || '').trim();
        ai.model = String(data.model || '').trim();
        ai.apiKey = String(data.apiKey || '').trim();
        var timeoutNum = parseInt(data.timeout, 10);
        ai.timeout = isNaN(timeoutNum) || timeoutNum < 5 ? 45 : Math.min(timeoutNum, 300);
        var tc = page.querySelector('#ai-toolcalls');
        ai.toolCalls = tc ? tc.checked : true;
        if (ai.enabled && (!ai.endpoint || !ai.model)) {
          UI.toast('启用真实接口需要填写接口地址与模型名称', 'err');
          return;
        }
        s._commit({ type: 'settings:ai' });
        SV().Audit.write('修改 AI 配置', 'settings', 'ai', before,
          (ai.enabled ? '启用' : '演示') + ' · ' + (ai.model || '未配置模型'), '成功');
        page.querySelector('#ai-status').textContent = ai.enabled ? '已启用真实 AI 接口' : '当前：演示模式';
        UI.toast('AI 配置已保存', 'ok');
      });
    }

    if (test) {
      test.addEventListener('click', function () {
        var g = guard('settings:ai');
        if (!g.ok) return UI.toast(g.error, 'danger');
        var btn = this;
        var endpoint = String(page.querySelector('[name="endpoint"]').value || '').trim().replace(/\/+$/, '');
        var model = String(page.querySelector('[name="model"]').value || '').trim();
        var key = String(page.querySelector('[name="apiKey"]').value || '').trim();
        if (!endpoint || !model) { UI.toast('请先填写接口地址与模型名称', 'warn'); return; }
        if (endpoint.indexOf('/chat/completions') === -1) endpoint += '/chat/completions';

        btn.disabled = true;
        var old = btn.textContent;
        btn.textContent = '测试中…';

        var headers = { 'Content-Type': 'application/json' };
        if (key) headers.Authorization = 'Bearer ' + key;

        /* P0-3：测试连接同样加 20s 硬超时，避免挂起请求 */
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 20000) : null;
        var fetchOpts = {
          method: 'POST', headers: headers,
          body: JSON.stringify({
            model: model, temperature: 0, max_tokens: 8,
            messages: [{ role: 'user', content: '回复：OK' }]
          })
        };
        if (controller) fetchOpts.signal = controller.signal;

        fetch(endpoint, fetchOpts).then(function (res) {
          if (timer) clearTimeout(timer);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        }).then(function (json) {
          var msg = json && json.choices && json.choices[0];
          if (!msg) throw new Error('返回格式不是 OpenAI 兼容格式');
          SV().Monitor.noteOp();
          if (json.usage) SV().Monitor.recordTokens('ai-test', model,
            json.usage.prompt_tokens || 0, json.usage.completion_tokens || 0);
          UI.toast('连接成功，接口可用', 'ok', 4000);
          page.querySelector('#ai-status').textContent = '连接测试成功 · ' + model;
        }).catch(function (err) {
          if (timer) clearTimeout(timer);
          var msg = err && err.name === 'AbortError' ? '请求超时（20s）' : err.message;
          SV().Monitor.record('ai:fail', '连接测试：' + msg);
          UI.toast('连接失败：' + msg + '（可能被 CORS 拦截，或地址/密钥有误）', 'err', 6000);
          page.querySelector('#ai-status').textContent = '连接测试失败：' + msg;
        }).then(function () {
          btn.disabled = false;
          btn.textContent = old;
        });
      });
    }
  }

  /* ---------- 数据卡事件 ---------- */
  function bindData(page, s) {
    var exp = page.querySelector('#data-export');
    var imp = page.querySelector('#data-import');
    var seed = page.querySelector('#data-seed');
    var clear = page.querySelector('#data-clear');
    if (!exp && !imp && !seed && !clear) return;

    exp.addEventListener('click', function () {
      var g = guard('settings:data');
      if (!g.ok) return UI.toast(g.error, 'danger');
      var d = new Date();
      var stamp = d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate());
      download('城轨车辆AI检修-数据备份-' + stamp + '.json', s.exportJSON());
      SV().Audit.write('导出数据', 'settings', 'data', '—', '全量 JSON 导出', '成功');
      UI.toast('数据已导出为 JSON 文件', 'ok');
    });

    var fileInput = page.querySelector('#data-file');
    imp.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        UI.confirm({
          title: '导入数据',
          html: '导入将<b>覆盖</b>当前全部车辆、任务、故障与记录数据（知识库会被文件中的内容替换）。<br>建议先导出备份。',
          confirmText: '确认导入', danger: true
        }).then(function (ok) {
          if (!ok) { fileInput.value = ''; return; }
          var g = guard('settings:data');
          if (!g.ok) { UI.toast(g.error, 'danger'); fileInput.value = ''; return; }
          var res = s.importJSON(String(reader.result));
          if (!res.ok) { UI.toast(res.error, 'err', 5000); fileInput.value = ''; return; }
          SV().Audit.write('导入数据', 'settings', 'data', '覆盖前数据', '导入 ' + file.name, '成功');
          UI.toast('数据导入成功', 'ok');
          fileInput.value = '';
          Router.render();
        });
      };
      reader.readAsText(file, 'utf-8');
    });

    seed.addEventListener('click', function () {
      UI.confirm({
        title: '恢复演示数据',
        html: '将用内置示例数据<b>替换</b>当前全部业务数据，已录入的内容会丢失。',
        confirmText: '恢复演示数据', danger: true
      }).then(function (ok) {
        if (!ok) return;
        var g = guard('settings:data');
        if (!g.ok) return UI.toast(g.error, 'danger');
        s.seed();
        SV().Audit.write('恢复演示数据', 'settings', 'data', '业务数据', '重置为内置演示数据集', '成功');
        UI.toast('已恢复演示数据', 'ok');
        Router.render();
      });
    });

    clear.addEventListener('click', function () {
      var extra = '<label class="check-row" style="margin-top:12px">' +
        '<input type="checkbox" id="clear-ack"><span>我已导出备份，确认清空全部业务数据</span></label>';
      UI.confirm({
        title: '清空全部数据',
        html: '车辆、故障、任务、检修记录与诊断记录将被全部删除，知识库保留。<br><b>此操作不可恢复。</b>',
        extra: extra,
        confirmText: '清空数据', danger: true,
        beforeResolve: function (el) {
          if (!el.querySelector('#clear-ack').checked) {
            UI.toast('请先勾选确认项', 'warn');
            return false;
          }
          return true;
        }
      }).then(function (ok) {
        if (!ok) return;
        var g = guard('settings:data');
        if (!g.ok) return UI.toast(g.error, 'danger');
        s.clearAll();
        SV().Audit.write('清空数据', 'settings', 'data', '业务数据', '清空全部业务数据，知识库保留', '预警');
        UI.toast('数据已清空，可开始录入真实数据', 'ok');
        Router.render();
      });
    });
  }

  /* ---------- 备份卡事件 ---------- */
  function bindBackup(page, s) {
    var create = page.querySelector('#bk-create');
    if (create) {
      create.addEventListener('click', function () {
        var g = guard('backup:manage');
        if (!g.ok) return UI.toast(g.error, 'danger');
        var res = s.createBackup('设置页手动全量备份', 'full');
        if (!res.ok) return UI.toast(res.error || '备份失败', 'danger');
        SV().Audit.write('创建备份', 'backup', res.data.id, '—',
          res.data.name + ' · ' + res.data.size + ' KB', '成功');
        UI.toast('备份已创建：' + res.data.name, 'ok');
        Router.render();
      });
    }

    var more = page.querySelector('#bk-more');
    if (more) {
      more.addEventListener('click', function () {
        var g = guard('backup:manage');
        if (!g.ok) return UI.toast(g.error, 'danger');
        Router.go('/console/backup');
      });
    }

    page.querySelectorAll('[data-act="bk-restore"]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var b = s.get('backups', btn.getAttribute('data-id'));
        if (b) openRestore(b);
      });
    });
  }

  function openRestore(b) {
    var g = guard('backup:manage');
    if (!g.ok) return UI.toast(g.error, 'danger');
    UI.modal({
      title: '恢复备份 · ' + b.name,
      subtitle: '此操作会覆盖当前全部业务数据',
      size: 'sm',
      body: '<div class="alert alert-danger">' + UI.icon('alert') +
        '<div><b>将覆盖当前数据</b><p>恢复后当前数据不可找回，仅能通过自动生成的「恢复前快照」回退。请确认已与现场核对。</p></div></div>' +
        '<dl class="kv-grid mt-3">' +
          kv('备份时间', '<span class="mono">' + UI.esc(b.at || '') + '</span>') +
          kv('包含条数', '车 ' + b.counts.vehicles + ' · 故 ' + b.counts.faults + ' · 务 ' + b.counts.tasks +
            ' · 录 ' + b.counts.records + ' · 知 ' + b.counts.kb) +
        '</dl>' +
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
          var res = store().restoreBackup(b.id, 'RESTORE', SV().Auth.name());
          if (!res.ok) return UI.toast(res.error, 'danger');
          close();
          showReconcile(b, res.reconcile);
        });
      }
    });
  }

  function showReconcile(b, rec) {
    var labels = { vehicles: '车辆档案', faults: '故障单', tasks: '检修任务', records: '检修记录', diagnoses: '诊断记录', kb: '知识条目' };
    var bad = 0;
    var rows = Object.keys(rec).map(function (k) {
      var expect = rec[k][0], actual = rec[k][1];
      var ok = expect === actual;
      if (!ok) bad++;
      return '<tr><td>' + labels[k] + '</td><td class="num">' + expect + '</td><td class="num">' + actual + '</td>' +
        '<td>' + UI.badge(ok ? '一致' : '不一致', ok ? 'ok' : 'danger') + '</td></tr>';
    }).join('');

    SV().Audit.write('数据恢复', 'backup', b.id, '当前数据',
      b.name + ' · 对账' + (bad ? '不一致 ' + bad + ' 类' : '全部一致'), bad ? '告警' : '成功');

    UI.modal({
      title: bad ? '恢复完成 · 对账异常' : '恢复完成 · 对账一致',
      subtitle: '备份 ' + b.name + ' 已还原，恢复前快照已自动保存',
      size: 'sm',
      body: (bad
        ? '<div class="alert alert-danger">' + UI.icon('alert') +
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

  global.Pages = global.Pages || {};
  global.Pages.settings = SettingsPage;
})(typeof window !== 'undefined' ? window : globalThis);
