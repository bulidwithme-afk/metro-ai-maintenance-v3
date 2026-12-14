/* =========================================================
   login.js — v3.0 登录门禁 / 首登强制改密
   · 工号 + 密码，连续 5 次失败锁 15 分钟
   · 停用账号拒绝登录并提示联系管理员
   · 首登必须改密（≥8 位含字母数字），否则不得进入
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var S = global.CGServices;

  var DEMO_ACCOUNTS = [
    { account: 'admin001', name: '张启明', role: '系统管理员', tag: '账号 / 备份 / 审计' },
    { account: 'qc001', name: '王敏', role: '技术/质量主管', tag: '审核发布 / 报表' },
    { account: 'eng001', name: '李振国', role: '检修工程师', tag: '派工 / 闭环 / 回填' },
    { account: 'wk001', name: '赵大勇', role: '检修工人', tag: '我的任务 / 报修' }
  ];

  function gate() { return document.getElementById('auth-gate'); }

  var Login = {
    render: function () {
      var g = gate();
      if (!g) return;
      g.hidden = false;
      document.body.classList.add('auth-locked');
      g.innerHTML =
        '<div class="auth-wrap">' +
          '<section class="auth-hero" aria-hidden="false">' +
            '<div class="auth-hero-inner">' +
              '<span class="auth-logo">' + UI.icon('train') + '</span>' +
              '<h1>城轨车辆AI检修平台</h1>' +
              '<p class="auth-ver">v3.0 · 生产化版本</p>' +
              '<ul class="auth-points">' +
                '<li><b>数据可信</b>服务端集中存储 + 每日自动备份，任一记录可追溯到人</li>' +
                '<li><b>动作可溯</b>登录、增删改、状态流转全量审计，只增不改</li>' +
                '<li><b>知识可运营</b>草稿 → 审核 → 发布 → 停用，未命中自动回流</li>' +
                '<li><b>离线可用</b>断网可执行清单与报修，回网自动同步、冲突留痕</li>' +
              '</ul>' +
              '<p class="auth-note">诊断结论仅为辅助参考，现场处置必须以官方检修规程与工艺卡为准。</p>' +
            '</div>' +
          '</section>' +
          '<section class="auth-panel">' +
            '<div class="auth-card" id="auth-card"></div>' +
          '</section>' +
        '</div>';
      this.renderForm();
    },

    renderForm: function (prefill) {
      var card = document.getElementById('auth-card');
      if (!card) return;
      var demo = DEMO_ACCOUNTS.map(function (a) {
        return '<button type="button" class="auth-demo" data-account="' + a.account + '">' +
          '<b>' + a.account + '</b><span>' + a.name + ' · ' + a.role + '</span><em>' + a.tag + '</em></button>';
      }).join('');

      card.innerHTML =
        '<div class="auth-head">' +
          '<h2>登录</h2>' +
          '<p>使用工号登录 · 账号由系统管理员开通</p>' +
        '</div>' +
        '<form id="login-form" novalidate>' +
          UI.field({ name: 'account', label: '工号', placeholder: '如 eng001', required: true, value: prefill || '' }) +
          UI.field({ name: 'password', label: '密码', type: 'password', placeholder: '输入密码', required: true }) +
          '<div class="auth-err" id="auth-err" hidden></div>' +
          '<button class="btn btn-primary btn-block auth-submit" type="submit">登录</button>' +
        '</form>' +
        '<div class="auth-demo-box">' +
          '<p class="auth-demo-title">演示账号（点击自动填入，初始密码 <code>' + S.DEFAULT_PWD + '</code>）</p>' +
          '<div class="auth-demo-grid">' + demo + '</div>' +
        '</div>' +
        '<p class="auth-foot">连续 5 次密码错误将锁定账号 15 分钟；账号停用请联系管理员。</p>';

      var form = document.getElementById('login-form');
      var errBox = document.getElementById('auth-err');

      function showErr(msg) {
        errBox.textContent = msg;
        errBox.hidden = false;
      }

      card.querySelectorAll('[data-account]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          form.elements.account.value = btn.getAttribute('data-account');
          form.elements.password.value = S.DEFAULT_PWD;
          errBox.hidden = true;
          form.elements.password.focus();
        });
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        errBox.hidden = true;
        var account = form.elements.account.value.trim();
        var pwd = form.elements.password.value;
        if (!account) return showErr('请输入工号');
        if (!pwd) return showErr('请输入密码');

        var res = S.Auth.login(account, pwd);
        function applyLogin(r) {
          if (!r || !r.ok) return showErr((r && r.error) || '登录失败');
          if (r.mustChange) return Login.renderChangePwd(r.data);
          Login.enter();
        }
        if (res && typeof res.then === 'function') {
          res.then(applyLogin).catch(function (e) { showErr(e.message || '登录失败'); });
          return;
        }
        applyLogin(res);
      });

      var first = form.elements[prefill ? 'password' : 'account'];
      if (first) setTimeout(function () { first.focus(); }, 60);
    },

    /* 首登强制改密 */
    renderChangePwd: function (user) {
      var card = document.getElementById('auth-card');
      if (!card) return;
      card.innerHTML =
        '<div class="auth-head">' +
          '<h2>首次登录，请修改密码</h2>' +
          '<p>' + UI.esc(user.name) + '（' + UI.esc(user.account) + '）· 密码至少 8 位，须同时包含字母与数字</p>' +
        '</div>' +
        '<form id="pwd-form" novalidate>' +
          UI.field({ name: 'oldPwd', label: '当前密码', type: 'password', required: true, value: S.DEFAULT_PWD }) +
          UI.field({ name: 'newPwd', label: '新密码', type: 'password', required: true, placeholder: '≥8 位，含字母与数字' }) +
          UI.field({ name: 'confirm', label: '确认新密码', type: 'password', required: true }) +
          '<div class="auth-err" id="pwd-err" hidden></div>' +
          '<button class="btn btn-primary btn-block auth-submit" type="submit">保存并进入系统</button>' +
        '</form>' +
        '<p class="auth-foot">修改后本次登录即生效；忘记密码请联系系统管理员重置。</p>';

      var form = document.getElementById('pwd-form');
      var errBox = document.getElementById('pwd-err');

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        errBox.hidden = true;
        var res = S.Auth.changePassword(
          form.elements.oldPwd.value, form.elements.newPwd.value, form.elements.confirm.value
        );
        function applyChange(r) {
          if (!r || !r.ok) {
            errBox.textContent = (r && r.error) || '修改失败';
            errBox.hidden = false;
            return;
          }
          UI.toast('密码已更新，欢迎回来', 'ok');
          Login.enter();
        }
        if (res && typeof res.then === 'function') {
          res.then(applyChange).catch(function (e) { applyChange({ ok: false, error: e.message }); });
          return;
        }
        applyChange(res);
      });
      setTimeout(function () { form.elements.newPwd.focus(); }, 60);
    },

    enter: function () {
      var g = gate();
      if (g) { g.hidden = true; g.innerHTML = ''; }
      document.body.classList.remove('auth-locked');
      if (global.App && global.App.onLogin) global.App.onLogin();
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.login = Login;
})(typeof window !== 'undefined' ? window : globalThis);
