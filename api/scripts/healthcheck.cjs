/* =========================================================
   healthcheck.cjs — 独立健康检查与告警（不依赖被测服务自身）
   探活 /healthz → 异常时进程内调用 notify 模块发企微并降级站内消息
   → 冷却窗口防止告警轰炸 → 恢复时发送恢复通知
   用法：node api/scripts/healthcheck.cjs [--url URL] [--timeout-ms N]
                                         [--cooldown-min N] [--state-file PATH]
                                         [--db-path PATH] [--env-file PATH] [--dry-run]
   退出码：0 正常 / 已恢复；1 异常已告警（或冷却中）；2 脚本内部错误
   ========================================================= */
'use strict';

const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { out.dryRun = true; continue; }
    if (a.startsWith('--') && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      out[a.slice(2)] = argv[++i];
    }
  }
  return out;
}

/* 轻量 .env 读取：已存在的环境变量优先，不引入 dotenv 依赖 */
function loadEnv(file) {
  if (!file || !fs.existsSync(file)) return 0;
  let n = 0;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq < 1) continue;
    const k = s.slice(0, eq).trim();
    const v = s.slice(eq + 1).trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
    if (k && process.env[k] === undefined) { process.env[k] = v; n++; }
  }
  return n;
}

function now() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}
function newId(prefix) {
  return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function readState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { down: !!s.down, lastAlertMs: Number(s.lastAlertMs) || 0, lastCheck: s.lastCheck || '' };
  } catch (e) {
    return { down: false, lastAlertMs: 0, lastCheck: '' };
  }
}
function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

async function probe(url, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch (e) { /* 非 JSON 视为异常 */ }
    if (res.status === 200 && body && body.status === 'ok') {
      return { ok: true, detail: 'HTTP 200 status=ok driver=' + (body.driver || '-') };
    }
    return { ok: false, detail: 'HTTP ' + res.status + ' ' + text.slice(0, 300) };
  } catch (e) {
    return { ok: false, detail: e && e.name === 'AbortError' ? ('探活超时（>' + timeoutMs + 'ms）') : (e && e.message ? e.message : String(e)) };
  } finally {
    clearTimeout(timer);
  }
}

async function makeNotifier(dbPath) {
  const { createDb, migrate } = require('../src/db');
  const db = await createDb(dbPath ? { dbPath } : {});
  await migrate(db);
  const api = {
    db,
    sendJson() {},
    now,
    newId,
    route() {}, // 独立脚本不启动 HTTP，路由注册为空操作
    async audit(fields) {
      await db.run(
        `INSERT INTO audit (id, at, actor, role, action, target, target_id, before_val, after_val, result, ip, ua)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [newId('A'), now(), fields.actor || 'healthcheck', '', fields.action || '健康检查',
         fields.target || 'system', fields.targetId || '', '', fields.after || '', fields.result || '', '', 'healthcheck.cjs']
      );
    }
  };
  require('../src/modules/notify')(api); // 复用企微发送 + 失败降级站内消息的同一套逻辑
  return { db, send: api.notify.send };
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  const envFile = args['env-file'] || path.join(__dirname, '..', '.env');
  const loaded = loadEnv(envFile);

  const url = args.url || process.env.HEALTHCHECK_URL || 'http://127.0.0.1:8080/healthz';
  const timeoutMs = Number(args['timeout-ms'] || process.env.HEALTHCHECK_TIMEOUT_MS || 5000);
  const cooldownMin = Number(args['cooldown-min'] || process.env.HEALTHCHECK_COOLDOWN_MIN || 30);
  const stateFile = args['state-file'] || process.env.HEALTHCHECK_STATE_FILE || path.join(__dirname, '..', 'data', 'healthcheck-state.json');

  const result = await probe(url, timeoutMs);
  const state = readState(stateFile);
  console.log('[' + now() + '] 探活 ' + url + ' → ' + (result.ok ? '正常' : '异常') + '（' + result.detail + '）');
  if (loaded) console.log('已载入环境配置：' + loaded + ' 项（来自 ' + envFile + '）');

  if (args.dryRun) {
    console.log(' dry-run：不发送告警、不写状态文件');
    process.exit(result.ok ? 0 : 1);
  }

  const notifier = await makeNotifier(args['db-path']);
  try {
    if (result.ok) {
      if (state.down) {
        await notifier.send('【v3.0 恢复通知】' + url + ' 已恢复正常，故障解除。', '', '健康巡检');
        console.log(' 已发送恢复通知');
      }
      writeState(stateFile, { down: false, lastAlertMs: state.lastAlertMs, lastCheck: now() });
      process.exit(0);
    }

    const elapsed = Date.now() - state.lastAlertMs;
    const cooling = state.down && elapsed < cooldownMin * 60 * 1000;
    if (cooling) {
      console.log(' 冷却中，距上次告警 ' + Math.round(elapsed / 60000) + ' 分钟（阈值 ' + cooldownMin + ' 分钟），跳过重复告警');
    } else {
      const body = '【v3.0 健康检查失败】\n时间：' + now() +
        '\n地址：' + url + '\n原因：' + result.detail +
        '\n处置：请检查容器状态（docker compose ps）、API 日志与数据库连通性。';
      const out = await notifier.send(body, '', '健康巡检');
      console.log(' 告警已发送：' + JSON.stringify(out.results || out));
      writeState(stateFile, { down: true, lastAlertMs: Date.now(), lastCheck: now() });
    }
    process.exit(1);
  } finally {
    await notifier.db.close();
  }
})().catch((e) => {
  console.error('健康巡检脚本内部错误：' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
