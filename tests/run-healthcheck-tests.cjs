/* =========================================================
   run-healthcheck-tests.cjs — 独立巡检脚本验收
   覆盖：探活正常/异常、冷却窗口、恢复通知、降级站内消息落库、
         env 文件读取、dry-run、退出码契约
   运行：node tests/run-healthcheck-tests.cjs
   ========================================================= */
'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const assert = require('assert');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'api', 'scripts', 'healthcheck.cjs');
let passed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failures.push({ name, e }); console.log('  FAIL  ' + name + ' -> ' + e.message); }
}
function s(title) { console.log('\n' + title); }

async function run(args) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [SCRIPT].concat(args), { timeout: 20000 });
    return { code: 0, out: stdout };
  } catch (e) {
    return { code: e.code == null ? -1 : e.code, out: (e.stdout || '') + (e.stderr || '') };
  }
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-healthcheck-'));
  const dbPath = path.join(dir, 'mro.db');
  const stateFile = path.join(dir, 'state.json');
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, 'HEALTHCHECK_TIMEOUT_MS=3000\nWECOM_TIMEOUT_MS=300\n');

  let mode = 'ok'; // ok | down | http500
  const server = http.createServer((req, res) => {
    if (mode === 'ok') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', driver: 'sqlite' }));
    } else if (mode === 'http500') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    } else {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('bad gateway');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/healthz';
  const base = ['--url', url, '--db-path', dbPath, '--state-file', stateFile, '--env-file', envFile, '--cooldown-min', '30'];

  function messages() {
    const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(dbPath, { readOnly: true });
    const rows = d.prepare("SELECT title, body FROM messages WHERE kind='降级站内消息' ORDER BY at").all();
    d.close();
    return rows;
  }
  function resetState() { if (fs.existsSync(stateFile)) fs.unlinkSync(stateFile); }

  s('[1] 探活与退出码');
  await t('探活正常 → 退出码 0，不发送任何告警', async () => {
    resetState();
    mode = 'ok';
    const r = await run(base);
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(r.out.includes('探活'), r.out);
    assert.strictEqual(messages().length, 0);
  });
  await t('HTTP 500 → 退出码 1，发送降级站内消息', async () => {
    resetState();
    mode = 'http500';
    const r = await run(base);
    assert.strictEqual(r.code, 1, r.out);
    const m = messages();
    assert.ok(m.length >= 1, '应有降级站内消息，实际 ' + m.length);
    assert.ok(m[0].body.includes('健康检查失败'), m[0].body);
    assert.ok(m[0].body.includes('HTTP 500'), m[0].body);
  });
  await t('502 → 仍判定异常并告警，原因含状态码', async () => {
    resetState();
    mode = 'down';
    const r = await run(base);
    assert.strictEqual(r.code, 1, r.out);
    assert.ok(r.out.includes('HTTP 502'), r.out);
    assert.ok(messages().some((x) => x.body.includes('bad gateway')));
  });

  s('[2] 冷却窗口');
  await t('同一故障 30 分钟内重复巡检 → 不重复告警', async () => {
    resetState();
    mode = 'http500';
    const baseline = messages().length;
    await run(base);
    const afterFirst = messages().length;
    assert.strictEqual(afterFirst, baseline + 1, '首次应新增 1 条降级站内消息，实际新增 ' + (afterFirst - baseline));
    await run(base);
    const afterSecond = messages().length;
    assert.strictEqual(afterSecond, afterFirst, '冷却期内不应新增消息');
  });
  await t('冷却窗口设为 0 → 每次都告警', async () => {
    resetState();
    mode = 'http500';
    const args = base.concat(['--cooldown-min', '0']);
    await run(args);
    const a = messages().length;
    await run(args);
    const b = messages().length;
    assert.ok(b > a, 'cooldown=0 应每次新增消息');
  });

  s('[3] 恢复通知');
  await t('异常后恢复正常 → 发送恢复通知', async () => {
    resetState();
    mode = 'http500';
    await run(base);
    mode = 'ok';
    const r = await run(base);
    assert.strictEqual(r.code, 0, r.out);
    assert.ok(messages().some((x) => x.body.includes('恢复通知')), '应有恢复通知');
  });

  s('[4] dry-run 与配置载入');
  await t('dry-run → 不发告警、不写状态文件', async () => {
    resetState();
    mode = 'http500';
    const r = await run(base.concat(['--dry-run']));
    assert.strictEqual(r.code, 1, r.out);
    assert.ok(r.out.includes('dry-run'), r.out);
    assert.ok(!fs.existsSync(stateFile), 'dry-run 不应写状态文件');
  });
  await t('env 文件被读取（载入了 2 项）', async () => {
    mode = 'ok';
    const r = await run(base);
    assert.ok(r.out.includes('已载入环境配置：2 项'), r.out);
  });

  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true });

  console.log('\n============================================');
  console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
  if (failures.length) {
    console.log('失败清单：' + failures.map((f) => f.name).join('；'));
    process.exit(1);
  }
  console.log('健康检查脚本测试全部通过');
})().catch((e) => { console.error(e); process.exit(1); });
