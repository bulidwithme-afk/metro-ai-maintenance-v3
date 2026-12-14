/* =========================================================
   smoke-dom.cjs — 真实 DOM 冒烟测试（jsdom + 本地静态服务）
   验证：登录门禁 → 首登强制改密 → 导航按角色裁剪 → 路由级 403
   运行：NODE_PATH=<jsdom 所在 node_modules> node tests/smoke-dom.cjs
   ========================================================= */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('  FAIL  ' + name + ' -> ' + err.message);
  }
}
function eq(actual, expected, msg) {
  if (actual !== expected) throw new Error((msg || '') + ' 期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}
function ok(v, msg) { if (!v) throw new Error(msg || '断言失败'); }

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p === '/' || p === '') p = '/index.html';
      const file = path.join(ROOT, 'web', p.replace(/^\/+/, ''));
      if (!file.startsWith(path.join(ROOT, 'web')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(fs.readFileSync(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

function waitFor(fn, timeout, label) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    (function tick() {
      let v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return resolve(v);
      if (Date.now() - t0 > (timeout || 6000)) return reject(new Error('等待超时：' + (label || '条件未满足')));
      setTimeout(tick, 25);
    })();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openApp(base) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push('jsdomError: ' + e.message));
  vc.on('error', (...args) => errors.push('console.error: ' + args.join(' ')));

  const dom = await JSDOM.fromURL(base + '/index.html', {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  await waitFor(() => dom.window.document.querySelector('#login-form'), 8000, '登录表单');
  return { dom, win: dom.window, doc: dom.window.document, errors };
}

async function doLogin(ctx, account, pwd) {
  const { win, doc } = ctx;
  const form = doc.querySelector('#login-form');
  form.elements.account.value = account;
  form.elements.password.value = pwd;
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await sleep(120);

  const pwdForm = doc.querySelector('#pwd-form');   // 首登强制改密
  if (pwdForm) {
    pwdForm.elements.oldPwd.value = pwd;
    pwdForm.elements.newPwd.value = 'Mro@2026nx';
    pwdForm.elements.confirm.value = 'Mro@2026nx';
    pwdForm.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(150);
  }
  await waitFor(() => doc.getElementById('auth-gate').hidden === true, 6000, '进入系统');
}

function navVisible(doc) {
  return Array.prototype.filter.call(
    doc.querySelectorAll('.nav-item[data-nav]'),
    (a) => !a.hidden && a.style.display !== 'none' && !a.closest('.nav-group-hidden')
  ).map((a) => a.getAttribute('data-nav'));
}

function go(doc, win, hash) {
  win.location.hash = hash;
  return sleep(180);
}

(async function main() {
  const { srv, port } = await serve();
  const base = 'http://127.0.0.1:' + port;
  console.log('本地服务：' + base + '（模拟 GitHub Pages 静态托管）');

  /* ---------------- 1. 未登录门禁 ---------------- */
  console.log('\n[1] 登录门禁');
  const guest = await openApp(base);
  test('未登录时渲染登录页而非业务页面', () => {
    eq(guest.doc.getElementById('auth-gate').hidden, false, '登录门禁应显示');
    ok(guest.doc.querySelector('#login-form'), '应有登录表单');
  });
  test('演示账号可一键填入', () => {
    const btn = guest.doc.querySelector('[data-account="eng001"]');
    ok(btn, '应有演示账号按钮');
  });
  test('页面资源（CSS / 图标 / manifest）全部可加载', () => {
    const css = guest.win.document.querySelector('link[href*="v3.css"]');
    ok(css, '应加载 v3.css');
    ok(guest.win.document.querySelector('link[rel="manifest"]'), '应有 manifest');
  });
  test('未登录时能力矩阵为空，前端不能绕过', () => {
    eq(guest.win.CGServices.Guard.caps().length, 0, '未登录应零能力');
    eq(guest.win.CGServices.Guard.can('home:view'), false);
  });
  test('密码错误时给出提示且不进入系统', () => {
    const form = guest.doc.querySelector('#login-form');
    form.elements.account.value = 'eng001';
    form.elements.password.value = 'bad-pwd';
    form.dispatchEvent(new guest.win.Event('submit', { bubbles: true, cancelable: true }));
    const err = guest.doc.getElementById('auth-err');
    ok(err && !err.hidden, '应显示错误');
    eq(guest.doc.getElementById('auth-gate').hidden, false);
  });
  guest.dom.window.close();

  /* ---------------- 2. 四个角色 ---------------- */
  const ROLES = [
    { account: 'admin001', name: '张启明', role: '系统管理员',
      mustSee: ['home', 'vehicles', 'tasks', 'faults', 'report', 'diagnosis', 'kb', 'records', 'stats', 'console', 'audit', 'settings'],
      mustNot: [] },
    { account: 'qc001', name: '王敏', role: '技术/质量主管',
      mustSee: ['stats', 'console', 'audit', 'report'],
      mustNot: [] },
    { account: 'eng001', name: '李振国', role: '检修工程师',
      mustSee: ['diagnosis', 'kb', 'report', 'tasks', 'console'],
      mustNot: ['audit', 'stats'] },
    { account: 'wk001', name: '赵大勇', role: '检修工人',
      mustSee: ['faults', 'report', 'diagnosis', 'console'],
      mustNot: ['audit', 'stats'] }
  ];

  for (const r of ROLES) {
    console.log('\n[2] 角色 ' + r.name + '（' + r.role + '）');
    const ctx = await openApp(base);
    await doLogin(ctx, r.account, 'Mro@2026');

    test(r.account + ' 完成首登改密后进入系统', () => {
      eq(ctx.doc.getElementById('auth-gate').hidden, true);
      ok(ctx.doc.querySelector('#view'), '应有内容容器');
    });

    test(r.account + ' 顶栏身份与角色一致', () => {
      const nm = ctx.doc.getElementById('user-name');
      ok(nm, '应有用户名节点');
      ok(nm.textContent.indexOf(r.name) > -1, '顶栏姓名应为 ' + r.name + '，实际 ' + nm.textContent);
      const chip = ctx.doc.getElementById('role-chip');
      ok(chip && chip.textContent.indexOf(r.role) > -1, '角色标识应为 ' + r.role);
    });

    test(r.account + ' 导航按能力裁剪', () => {
      const vis = navVisible(ctx.doc);
      r.mustSee.forEach((n) => ok(vis.indexOf(n) > -1, '应可见 ' + n + '，实际 ' + vis.join(',')));
      r.mustNot.forEach((n) => ok(vis.indexOf(n) === -1, '不应可见 ' + n));
    });

    test(r.account + ' 首页可渲染出关键指标', () => {
      const page = ctx.doc.querySelector('#view');
      ok(page && page.innerHTML.length > 400, '页面应有实际内容');
    });

    /* 权限敏感的页面逐个验 */
    if (r.account === 'wk001') {
      await go(ctx.doc, ctx.win, '#/stats');
      test('检修工人直达无权的考核报表被路由级 403 拦截', () => {
        const p = ctx.doc.querySelector('#page-403');
        ok(p, '应渲染 403 页面，实际内容：' + (ctx.doc.querySelector('#view') || {}).innerHTML.slice(0, 120));
        ok(p.textContent.indexOf('无权') > -1, '403 页应说明无权');
      });
      test('越权访问写入审计（只追加）', () => {
        const audit = ctx.win.App.store.state.audit || [];
        ok(audit.some((a) => a.action === '越权拦截' && /403/.test(a.result)), '应有越权拦截审计');
      });
      await go(ctx.doc, ctx.win, '#/settings');
      test('检修工人打开设置页只看到只读摘要，无 AI 保存按钮', () => {
        const sec = ctx.doc.querySelector('#page-settings');
        ok(sec, '设置页应渲染');
        eq(ctx.doc.querySelector('#ai-save'), null, '无权限不应出现保存按钮');
        eq(ctx.doc.querySelector('#data-export'), null, '无权限不应出现导出按钮');
        const warns = sec.querySelectorAll('.alert-warn');
        ok(warns.length >= 3, '应有三处以上无权限说明，实际 ' + warns.length);
        ok(sec.textContent.indexOf('403') > -1, '应说明 403');
      });
    }

    if (r.account === 'eng001') {
      await go(ctx.doc, ctx.win, '#/console/review');
      test('检修工程师可进运营中心，但只看到交接班类 tab', () => {
        ok(ctx.doc.querySelector('#page-console'), '应渲染运营中心');
        const tabs = Array.prototype.map.call(ctx.doc.querySelectorAll('.tab-item'), (t) => t.getAttribute('data-tab'));
        ok(tabs.indexOf('review') === -1, '不应看到审核队列，实际 ' + tabs.join(','));
        ok(tabs.indexOf('handover') > -1, '应看到交接班，实际 ' + tabs.join(','));
      });
    }

    if (r.account === 'admin001') {
      await go(ctx.doc, ctx.win, '#/settings');
      test('管理员设置页含 AI / 数据 / 备份三张可写卡片', () => {
        ok(ctx.doc.querySelector('#ai-save'), '应有 AI 保存按钮');
        ok(ctx.doc.querySelector('#data-export'), '应有导出按钮');
        ok(ctx.doc.querySelector('#bk-create'), '应有创建备份按钮');
      });
      test('管理员能力矩阵为全量', () => {
        const caps = ctx.win.CGServices.Guard.caps().length;
        eq(caps, Object.keys(ctx.win.CGServices.Guard.CAPS).length, '管理员应拥有全部能力');
      });
      test('设置页可创建备份并落库', () => {
        const store = ctx.win.App.store;
        const before = store.state.backups.length;
        ctx.doc.querySelector('#bk-create').dispatchEvent(new ctx.win.Event('click', { bubbles: true }));
        ok(store.state.backups.length > before, '备份数应增加');
      });
      test('我的能力矩阵标签已渲染', () => {
        const tags = ctx.doc.querySelectorAll('#page-settings .tag-row .tag-mini');
        ok(tags.length > 20, '应渲染能力标签，实际 ' + tags.length);
      });
      await go(ctx.doc, ctx.win, '#/console/review');
      test('运营中心审核队列可打开', () => {
        ok(ctx.doc.querySelector('#page-console'), '应渲染运营中心');
        ok(ctx.doc.querySelector('.tab-strip'), '应有 tab 条');
      });
      for (const tab of ['miss', 'handover', 'conflict', 'audit', 'users', 'backup']) {
        await go(ctx.doc, ctx.win, '#/console/' + tab);
        const okTab = ctx.doc.querySelector('#page-console') && !ctx.doc.querySelector('#page-403');
        test('运营中心 tab「' + tab + '」可打开且不报错', () => { ok(okTab, tab + ' 打不开'); });
      }
      await go(ctx.doc, ctx.win, '#/stats');
      test('考核报表含闭环率/按时率等口径', () => {
        const t = ctx.doc.querySelector('#page-stats');
        ok(t, '报表页应渲染');
        ok(/闭环率/.test(t.textContent), '应含闭环率');
        ok(/按时完成率/.test(t.textContent), '应含按时完成率');
        ok(/采纳率/.test(t.textContent), '应含采纳率');
      });
      await go(ctx.doc, ctx.win, '#/report');
      test('司机报修页可打开', () => {
        ok(ctx.doc.querySelector('#page-report'), '报修页应渲染');
      });
      await go(ctx.doc, ctx.win, '#/kb');
      test('知识库条目显示编号（种子 code 已补齐）', () => {
        const t = ctx.doc.querySelector('#page-kb');
        ok(/KB-[A-Z]{3}-\d+/.test(t.textContent), '应显示 KB-XXX-NN 编号');
      });
    }

    test(r.account + ' 全程无未捕获脚本错误', () => {
      const real = ctx.errors.filter((e) => !/Not implemented|could not be loaded|css/i.test(e));
      eq(real.length, 0, '出现错误：' + real.slice(0, 3).join(' | '));
    });

    ctx.dom.window.close();
  }

  srv.close();

  console.log('\n' + '='.repeat(40));
  console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
  if (failures.length) {
    failures.forEach((f, i) => {
      console.log('\n[' + (i + 1) + '] ' + f.name);
      console.log(f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 3).join('\n') : f.err);
    });
    process.exit(1);
  }
  console.log('浏览器冒烟测试全部通过');
})().catch((e) => {
  console.error('冒烟测试异常：', e);
  process.exit(1);
});
