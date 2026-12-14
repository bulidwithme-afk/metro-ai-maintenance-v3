/* =========================================================
   run-api-tests.cjs — v3.0 后端接口验收测试
   覆盖：JWT 鉴权、停用/锁定、RBAC 403+审计、知识库只读已发布、
        无回填不得闭环、审计只追加（含数据库触发器）、健康检查
   运行：node tests/run-api-tests.cjs
   ========================================================= */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const JWT_SECRET = 'test-secret-do-not-use-in-prod';
// 设置 TEST_DATABASE_URL 即可把同一套用例跑在 PostgreSQL 上
const PG_URL = process.env.TEST_DATABASE_URL || '';
const dbPath = path.join(os.tmpdir(), 'cg-mro-api-test-' + Date.now() + '.db');

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    failures.push({ name, err: e });
    console.log('  FAIL  ' + name + ' -> ' + e.message);
  }
}
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  PASS  ' + name);
  } catch (e) {
    failures.push({ name, err: e });
    console.log('  FAIL  ' + name + ' -> ' + e.message);
  }
}
function section(t) { console.log('\n' + t); }

let base = '';

async function api(method, p, opts) {
  const o = opts || {};
  const headers = { 'Content-Type': 'application/json' };
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  const res = await fetch(base + p, {
    method, headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body)
  });
  let json = null;
  try { json = await res.json(); } catch (e) { json = null; }
  return { status: res.status, json };
}

async function login(account, password) {
  return api('POST', '/api/auth/login', { body: { account, password } });
}

(async () => {
  const { createApp } = require(path.join(__dirname, '..', 'api', 'src', 'app.js'));
  const app = await createApp(PG_URL
    ? { url: PG_URL, jwtSecret: JWT_SECRET, corsOrigin: '*' }
    : { dbPath, jwtSecret: JWT_SECRET, corsOrigin: '*' });
  const { port } = await app.listen(0);
  base = 'http://127.0.0.1:' + port;
  console.log('测试服务：' + base + '（' + (PG_URL ? 'PostgreSQL' : 'SQLite 临时库') + '）');

  /* ---------------- 健康检查 ---------------- */
  section('[1] 健康检查与种子');
  await testAsync('GET /healthz 无需鉴权且返回真实条数', async () => {
    const r = await api('GET', '/healthz');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.status, 'ok');
    assert.strictEqual(r.json.driver, PG_URL ? 'postgres' : 'sqlite');
    assert.strictEqual(r.json.counts.users, 8);
    assert.strictEqual(r.json.counts.vehicles, 8);
    assert.strictEqual(r.json.counts.faults, 12);
    assert.strictEqual(r.json.counts.tasks, 16);
    assert.strictEqual(r.json.counts.kb, 27);
    assert.ok(r.json.counts.audit >= 10);
  });

  /* ---------------- 登录与锁定 ---------------- */
  section('[2] 登录 / 停用 / 锁定');
  await testAsync('密码错误返回 401', async () => {
    const r = await login('eng001', 'wrong-pass');
    assert.strictEqual(r.status, 401);
    assert.ok(/密码错误/.test(r.json.error));
  });
  await testAsync('工号不存在返回 401', async () => {
    const r = await login('nobody999', 'x');
    assert.strictEqual(r.status, 401);
    assert.ok(/不存在/.test(r.json.error));
  });
  await testAsync('停用账号登录被拒绝并写审计', async () => {
    const r = await login('wk009', 'Mro@2026');
    assert.strictEqual(r.status, 403);
    assert.ok(/停用/.test(r.json.error));
    const a = await app.db.get("SELECT * FROM audit WHERE actor = '吴晓东' ORDER BY at DESC");
    assert.ok(a && a.result === '拒绝');
  });
  await testAsync('连续 5 次错误后锁定，正确密码也被拒', async () => {
    let last = null;
    for (let i = 0; i < 5; i++) last = await login('wk003', 'bad-pass');
    assert.strictEqual(last.status, 423);
    assert.ok(/锁定/.test(last.json.error));
    const r = await login('wk003', 'Mro@2026');
    assert.strictEqual(r.status, 423);
  });
  await testAsync('正常登录下发 JWT，有效期 ≤8 小时，首登需改密', async () => {
    const r = await login('eng001', 'Mro@2026');
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.token && r.json.token.split('.').length === 3, '应为三段式 JWT');
    const hours = (r.json.expireAt - Date.now()) / 3600000;
    assert.ok(hours > 7.9 && hours <= 8.01, '有效期实际 ' + hours.toFixed(2));
    assert.strictEqual(r.json.mustChange, true);
    assert.strictEqual(r.json.user.name, '李振国');
    assert.ok(!('password_hash' in r.json.user), '不得返回密码哈希');
  });

  /* ---------------- JWT 与 RBAC ---------------- */
  section('[3] JWT 校验与 RBAC 403');
  let engToken = '';
  let wkToken = '';
  let adminToken = '';
  await testAsync('无 token 访问业务接口返回 401', async () => {
    const r = await api('GET', '/api/vehicles');
    assert.strictEqual(r.status, 401);
  });
  await testAsync('篡改 token 返回 401', async () => {
    const r0 = await login('eng001', 'Mro@2026');
    const parts = r0.json.token.split('.');
    const bad = parts[0] + '.' + parts[1] + '.' + 'AAAA' + parts[2].slice(4);
    const r = await api('GET', '/api/vehicles', { token: bad });
    assert.strictEqual(r.status, 401);
  });
  await testAsync('/api/auth/me 返回账号与能力矩阵', async () => {
    const a = await login('admin001', 'Mro@2026');
    adminToken = a.json.token;
    const w = await login('wk001', 'Mro@2026');
    wkToken = w.json.token;
    const e = await login('eng001', 'Mro@2026');
    engToken = e.json.token;

    const me = await api('GET', '/api/auth/me', { token: engToken });
    assert.strictEqual(me.status, 200);
    assert.strictEqual(me.json.user.name, '李振国');
    assert.ok(me.json.caps.indexOf('kb:draft') > -1);
    assert.ok(me.json.caps.indexOf('user:manage') === -1);

    const meAdmin = await api('GET', '/api/auth/me', { token: adminToken });
    assert.strictEqual(meAdmin.json.caps.length, 32, '管理员应拥有全部 32 项能力');
  });
  await testAsync('工人可查看车辆，但不能新增（403 且审计留痕）', async () => {
    const list = await api('GET', '/api/vehicles', { token: wkToken });
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.json.total, 8);

    const before = await app.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = '越权拦截'");
    const r = await api('POST', '/api/vehicles', {
      token: wkToken,
      body: { code: 'CG-9999', type: 'B型车', line: '9号线', depot: '测试段' }
    });
    assert.strictEqual(r.status, 403);
    assert.ok(/403/.test(r.json.error));
    const after = await app.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = '越权拦截'");
    assert.strictEqual(Number(after.n), Number(before.n) + 1);
  });

  /* ---------------- 知识库 ---------------- */
  section('[4] 知识库只返回已发布');
  await testAsync('工人查询只得到已发布条目（21 条）', async () => {
    const r = await api('GET', '/api/kb', { token: wkToken });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.total, 21);
    assert.ok(r.json.rows.every((k) => k.kbStatus === '已发布'));
  });
  await testAsync('工人查询全部状态被 403 拦截', async () => {
    const r = await api('GET', '/api/kb?status=all', { token: wkToken });
    assert.strictEqual(r.status, 403);
  });
  await testAsync('主管可查看全部状态（27 条）', async () => {
    const qc = await login('qc001', 'Mro@2026');
    const r = await api('GET', '/api/kb?status=all', { token: qc.json.token });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.total, 27);
  });
  await testAsync('检索命中的条目全部为已发布', async () => {
    const r = await api('GET', '/api/kb/search?q=' + encodeURIComponent('制动'), { token: wkToken });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.total > 0);
    assert.ok(r.json.rows.every((k) => k.kbStatus === '已发布'));
  });

  /* ---------------- 故障闭环 ---------------- */
  section('[5] 无回填不得闭环');
  let targetFaultId = '';
  await testAsync('未回填时闭环返回 400', async () => {
    const list = await api('GET', '/api/faults', { token: engToken });
    const f = list.json.rows.find((x) => x.status !== '已闭环' && !x.feedback);
    assert.ok(f, '应存在未回填的未闭环故障');
    targetFaultId = f.id;
    const r = await api('POST', '/api/faults/' + f.id + '/close', { token: engToken, body: { note: '已处理' } });
    assert.strictEqual(r.status, 400);
    assert.ok(/回填/.test(r.json.error));
  });
  await testAsync('回填缺实际原因被拒绝', async () => {
    const r = await api('POST', '/api/faults/' + targetFaultId + '/feedback', { token: engToken, body: { actualCause: '' } });
    assert.strictEqual(r.status, 400);
  });
  await testAsync('回填后闭环成功并记录闭环时间', async () => {
    const fb = await api('POST', '/api/faults/' + targetFaultId + '/feedback', {
      token: engToken,
      body: { actualCause: '缓解风缸压力不足', kbCode: 'KB-BRK-01', adopted: true, note: '更换密封' }
    });
    assert.strictEqual(fb.status, 200);
    assert.strictEqual(fb.json.data.kbCode, 'KB-BRK-01');

    const r = await api('POST', '/api/faults/' + targetFaultId + '/close', { token: engToken, body: { note: '已更换密封并复测' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.data.status, '已闭环');
    assert.ok(r.json.data.closedAt);
  });
  await testAsync('重复闭环返回 409', async () => {
    const r = await api('POST', '/api/faults/' + targetFaultId + '/close', { token: engToken, body: {} });
    assert.strictEqual(r.status, 409);
  });
  await testAsync('工人无闭环权限（fault:close）被 403', async () => {
    const list = await api('GET', '/api/faults', { token: wkToken });
    const f = list.json.rows.find((x) => x.status !== '已闭环' && x.feedback);
    const id = (f || list.json.rows.find((x) => x.status !== '已闭环')).id;
    const r = await api('POST', '/api/faults/' + id + '/close', { token: wkToken, body: {} });
    assert.strictEqual(r.status, 403);
  });

  /* ---------------- 任务 ---------------- */
  section('[6] 任务接口');
  await testAsync('工人可执行任务但不能派工', async () => {
    const list = await api('GET', '/api/tasks', { token: wkToken });
    assert.strictEqual(list.status, 200);
    assert.strictEqual(list.json.total, 16);
    const t = list.json.rows.find((x) => x.status !== '已完成');
    const r = await api('PATCH', '/api/tasks/' + t.id + '/status', { token: wkToken, body: { status: '进行中' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.data.status, '进行中');

    const p = await api('POST', '/api/tasks', { token: wkToken, body: { vehicleId: t.vehicleId, title: '越权派工' } });
    assert.strictEqual(p.status, 403);
  });

  /* ---------------- 审计只追加 ---------------- */
  section('[7] 审计只追加');
  await testAsync('管理员可查询审计，工程师被 403', async () => {
    const a = await api('GET', '/api/audit?limit=5', { token: adminToken });
    assert.strictEqual(a.status, 200);
    assert.strictEqual(a.json.rows.length, 5);
    assert.ok(a.json.total >= 10);
    const e = await api('GET', '/api/audit', { token: engToken });
    assert.strictEqual(e.status, 403);
  });
  await testAsync('审计无修改/删除接口（405）', async () => {
    const d = await api('DELETE', '/api/audit', { token: adminToken });
    assert.strictEqual(d.status, 405);
    assert.ok(/只追加/.test(d.json.error));
  });
  await testAsync('数据库层触发器阻止 UPDATE / DELETE 审计', async () => {
    let err = null;
    try { await app.db.run("UPDATE audit SET result = 'x' WHERE id = (SELECT id FROM audit LIMIT 1)"); } catch (e) { err = e; }
    assert.ok(err && /append-only/.test(String(err.message)), 'UPDATE 应被触发器拒绝');
    err = null;
    try { await app.db.run('DELETE FROM audit'); } catch (e) { err = e; }
    assert.ok(err && /append-only/.test(String(err.message)), 'DELETE 应被触发器拒绝');
  });

  /* ---------------- 改密 ---------------- */
  section('[8] 密码策略');
  await testAsync('弱密码被拒绝', async () => {
    const r = await api('POST', '/api/auth/change-password', {
      token: engToken, body: { oldPassword: 'Mro@2026', newPassword: 'abc1' }
    });
    assert.strictEqual(r.status, 400);
  });
  await testAsync('改密成功后 mustChange 清除，旧密码失效', async () => {
    const r = await api('POST', '/api/auth/change-password', {
      token: engToken, body: { oldPassword: 'Mro@2026', newPassword: 'Mro@2026x' }
    });
    assert.strictEqual(r.status, 200);
    const oldLogin = await login('eng001', 'Mro@2026');
    assert.strictEqual(oldLogin.status, 401);
    const newLogin = await login('eng001', 'Mro@2026x');
    assert.strictEqual(newLogin.status, 200);
    assert.strictEqual(newLogin.json.mustChange, false);
  });

  /* ---------------- 车辆写入与校验 ---------------- */
  section('[9] 车辆写入校验');
  await testAsync('重复编号 409 / 非法编号 400', async () => {
    const dup = await api('POST', '/api/vehicles', {
      token: adminToken, body: { code: 'CG-0101', type: 'A型车', line: '1号线', depot: '西直门车辆段' }
    });
    assert.strictEqual(dup.status, 409);
    const bad = await api('POST', '/api/vehicles', {
      token: adminToken, body: { code: '#bad code#', type: 'A型车', line: '1号线', depot: '段' }
    });
    assert.strictEqual(bad.status, 400);
  });
  await testAsync('新增车辆后条数 +1 并写审计', async () => {
    const r = await api('POST', '/api/vehicles', {
      token: adminToken, body: { code: 'CG-9999', type: 'B型车', line: '9号线', depot: '测试段', mileage: 100 }
    });
    assert.strictEqual(r.status, 201);
    const list = await api('GET', '/api/vehicles', { token: adminToken });
    assert.strictEqual(list.json.total, 9);
    const a = await app.db.get("SELECT * FROM audit WHERE action = '新增车辆'");
    assert.ok(a);
  });
  await testAsync('未知接口返回 404', async () => {
    const r = await api('GET', '/api/not-exists', { token: adminToken });
    assert.strictEqual(r.status, 404);
  });

  /* ---------------- 汇总 ---------------- */
  await app.close();
  if (!PG_URL) {
    ['', '-wal', '-shm'].forEach((s) => {
      try { fs.unlinkSync(dbPath + s); } catch (e) { /* ignore */ }
    });
  }

  console.log('\n' + '='.repeat(40));
  console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
  if (failures.length) {
    console.log('\n失败明细：');
    failures.forEach((f, i) => {
      console.log('\n[' + (i + 1) + '] ' + f.name);
      console.log(f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 5).join('\n') : f.err);
    });
    process.exit(1);
  }
  console.log('v3.0 后端接口测试全部通过');
})().catch((e) => {
  console.error('测试启动失败：', e);
  process.exit(1);
});
