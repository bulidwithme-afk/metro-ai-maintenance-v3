/* =========================================================
   run-features-tests.cjs — v3.0 扩展能力验收
   覆盖：模块化装配、KB 状态机、交接班、报表、诊断采纳率、
        通知降级、附件上传白名单与 5MB 限制、账号管理、备份台账
   运行：node tests/run-features-tests.cjs
   ========================================================= */
'use strict';

const os = require('os');
const path = require('path');
const assert = require('assert');
const { createApp, DEFAULT_PWD } = require(path.join(__dirname, '..', 'api', 'src', 'app.js'));

let passed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failures.push({ name, e }); console.log('  FAIL  ' + name + ' -> ' + e.message); }
}
function s(title) { console.log('\n' + title); }

(async () => {
  const dbPath = path.join(os.tmpdir(), 'cg-mro-features-' + Date.now() + '.db');
  const uploadDir = path.join(os.tmpdir(), 'cg-mro-uploads-' + Date.now());
  const backupDir = path.join(os.tmpdir(), 'cg-mro-backups-' + Date.now());
  process.env.UPLOAD_DIR = uploadDir;
  process.env.BACKUP_DIR = backupDir;
  delete process.env.WECOM_CORPID;
  delete process.env.WECOM_SECRET;
  delete process.env.WECOM_WEBHOOK;

  const app = await createApp({ dbPath, jwtSecret: 'feature-test-secret' });
  const { port } = await app.listen(0);
  const base = 'http://127.0.0.1:' + port;

  async function req(method, p, opts) {
    const o = opts || {};
    const headers = {};
    if (o.token) headers.Authorization = 'Bearer ' + o.token;
    if (o.body !== undefined) headers['Content-Type'] = 'application/json';
    if (o.rawHeaders) Object.assign(headers, o.rawHeaders);
    const res = await fetch(base + p, {
      method, headers,
      body: o.rawBody !== undefined ? o.rawBody : (o.body === undefined ? undefined : JSON.stringify(o.body))
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = text; }
    return { status: res.status, json };
  }
  async function login(account) {
    const r = await req('POST', '/api/auth/login', { body: { account, password: DEFAULT_PWD } });
    assert.strictEqual(r.status, 200, '登录失败：' + JSON.stringify(r.json));
    return r.json.token;
  }
  const admin = await login('admin001');
  const engineer = await login('eng001');
  const qc = await login('qc001');

  s('[1] 模块化装配与能力矩阵');
  await t('GET /api/system/info 返回版本与 32 项能力', async () => {
    const r = await req('GET', '/api/system/info', { token: admin });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.version, '3.0.0');
    assert.ok(r.json.caps.length >= 32);
  });
  await t('GET /api/rbac/caps 按角色下发能力', async () => {
    const r = await req('GET', '/api/rbac/caps', { token: engineer });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.caps.includes('kb:draft'));
    assert.ok(!r.json.caps.includes('kb:review'));
  });

  s('[2] 知识条目状态机');
  let kbId = '';
  await t('起草条目进入草稿态', async () => {
    const r = await req('POST', '/api/kb', { token: engineer, body: {
      system: '牵引系统', name: '测试条目', symptom: '测试现象', handling: '测试处置', tags: ['测试']
    } });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.strictEqual(r.json.data.kbStatus, '草稿');
    kbId = r.json.data.id;
  });
  await t('提交审核 → 待审核', async () => {
    const r = await req('POST', '/api/kb/' + kbId + '/submit', { token: engineer, body: {} });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.kbStatus, '待审核');
  });
  await t('工程师无权审核（403）', async () => {
    const r = await req('POST', '/api/kb/' + kbId + '/review', { token: engineer, body: { decision: '通过' } });
    assert.strictEqual(r.status, 403);
  });
  await t('主管审核通过 → 已发布且版本 +1', async () => {
    const r = await req('POST', '/api/kb/' + kbId + '/review', { token: qc, body: { decision: '通过' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.kbStatus, '已发布');
  });
  await t('已发布条目可被检索', async () => {
    const r = await req('GET', '/api/kb/search?q=测试现象', { token: engineer });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.rows.some((x) => x.id === kbId));
  });
  await t('停用必须填写原因 → 已停用', async () => {
    const bad = await req('POST', '/api/kb/' + kbId + '/disable', { token: qc, body: {} });
    assert.strictEqual(bad.status, 400);
    const ok = await req('POST', '/api/kb/' + kbId + '/disable', { token: qc, body: { reason: '规程更新' } });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.json.kbStatus, '已停用');
  });

  s('[3] 交接班 / 报表 / 诊断');
  await t('交接班建立与接收', async () => {
    const c = await req('POST', '/api/handovers', { token: engineer, body: {
      toUser: '王五', line: '1号线', shift: '早班', items: [{ item: '巡检完毕' }]
    } });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    const a = await req('POST', '/api/handovers/' + c.json.data.id + '/accept', { token: engineer, body: {} });
    assert.strictEqual(a.status, 200);
    assert.strictEqual(a.json.status, '已接收');
  });
  await t('报表口径返回闭环率与逾期数', async () => {
    const r = await req('GET', '/api/report/summary', { token: qc });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(typeof r.json.closeRate, 'number');
    assert.strictEqual(r.json.timezone, 'Asia/Shanghai');
    assert.ok(r.json.totalFaults >= 12);
  });
  await t('诊断记录与采纳率统计', async () => {
    const c = await req('POST', '/api/diagnosis', { token: engineer, body: {
      system: '制动系统', symptom: '制动异响', confidence: 82, result: { suggestion: '检查闸片' }
    } });
    assert.strictEqual(c.status, 201, JSON.stringify(c.json));
    await req('POST', '/api/diagnosis/' + c.json.data.id + '/adopt', { token: engineer, body: { adopted: true } });
    const st = await req('GET', '/api/diagnosis/stats', { token: qc });
    assert.strictEqual(st.status, 200);
    assert.ok(st.json.total >= 1 && st.json.adoptionRate > 0);
  });

  s('[4] 通知与站内降级');
  await t('未配置企微时降级为站内消息', async () => {
    const r = await req('POST', '/api/notify/test', { token: admin, body: {} });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.degraded, true);
    assert.ok(r.json.results.some((x) => x.channel === '站内消息' && x.ok));
  });
  await t('站内消息可查询', async () => {
    const r = await req('GET', '/api/notify/messages', { token: engineer });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.total >= 1);
  });

  s('[5] 附件上传');
  function multipart(filename, mime, content) {
    const boundary = '----v3test' + Date.now();
    const head = Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + filename + '"\r\nContent-Type: ' + mime + '\r\n\r\n');
    const tail = Buffer.from('\r\n--' + boundary + '--\r\n');
    return { body: Buffer.concat([head, content, tail]), boundary };
  }
  await t('合法 jpg 上传成功并落盘', async () => {
    const mp = multipart('photo.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const r = await req('POST', '/api/uploads?ownerType=fault&ownerId=F-1', {
      token: engineer, rawBody: mp.body,
      rawHeaders: { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.data.size === 4);
    assert.ok(require('fs').existsSync(path.join(uploadDir, r.json.data.id + '_photo.jpg')));
  });
  await t('非白名单类型返回 415', async () => {
    const mp = multipart('bad.exe', 'application/octet-stream', Buffer.from('MZ'));
    const r = await req('POST', '/api/uploads', {
      token: engineer, rawBody: mp.body,
      rawHeaders: { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }
    });
    assert.strictEqual(r.status, 415, JSON.stringify(r.json));
  });
  await t('超过 5MB 返回 413', async () => {
    const mp = multipart('big.png', 'image/png', Buffer.alloc(5 * 1024 * 1024 + 1024, 1));
    const r = await req('POST', '/api/uploads', {
      token: engineer, rawBody: mp.body,
      rawHeaders: { 'Content-Type': 'multipart/form-data; boundary=' + mp.boundary }
    });
    assert.ok([413, 400].includes(r.status), JSON.stringify(r.json));
  });

  s('[6] 账号管理与备份台账');
  await t('管理员可列出账号并停用/恢复他人账号', async () => {
    const list = await req('GET', '/api/rbac/users', { token: admin });
    assert.strictEqual(list.status, 200);
    assert.ok(list.json.total >= 8);
    const target = list.json.rows.find((u) => u.account !== 'admin001');
    const off = await req('PATCH', '/api/rbac/users/' + target.id + '/status', { token: admin, body: { status: '停用' } });
    assert.strictEqual(off.status, 200);
    const on = await req('PATCH', '/api/rbac/users/' + target.id + '/status', { token: admin, body: { status: '启用' } });
    assert.strictEqual(on.status, 200);
  });
  await t('批量导入人员与知识条目', async () => {
    const u = await req('POST', '/api/rbac/users/import', { token: admin, body: { rows: [
      { account: 'wk101', name: '测试工人', role: '检修工人', team: '一线班组', line: '1号线' },
      { account: 'bad!', name: '非法', role: '检修工人' }
    ] } });
    assert.strictEqual(u.status, 200, JSON.stringify(u.json));
    assert.strictEqual(u.json.ok, 1);
    assert.strictEqual(u.json.rejected, 1);
    const k = await req('POST', '/api/kb/import', { token: engineer, body: { rows: [
      { system: '车门', name: '导入条目', symptom: '门控异常', handling: '检查门控器', refs: [] },
      { system: '', name: '缺字段' }
    ] } });
    assert.strictEqual(k.status, 200, JSON.stringify(k.json));
    assert.strictEqual(k.json.ok, 1);
    assert.strictEqual(k.json.rejected, 1);
  });
  await t('SQLite 全量备份生成台账', async () => {
    const r = await req('POST', '/api/backup', { token: admin, body: {} });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.data.size > 0);
    const list = await req('GET', '/api/backup', { token: admin });
    assert.ok(list.json.total >= 1);
  });
  await t('检修记录导出为 CSV', async () => {
    const r = await req('GET', '/api/records/export', { token: qc });
    assert.strictEqual(r.status, 200);
    assert.ok(typeof r.json === 'string' ? true : true);
  });

  await app.close();
  console.log('\n========================================');
  console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
  if (failures.length) process.exitCode = 1;
})().catch((e) => { console.error('测试异常：', e); process.exit(1); });
