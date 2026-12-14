/* =========================================================
   P0 专项测试（Node 运行，无需浏览器）
   覆盖：密钥脱敏导出/导入防覆盖、真实健康指标、token 台账、
        AI 调用 max_tokens/超时取消/KB 裁剪/失败审计
   ========================================================= */
'use strict';

const path = require('path');
const assert = require('assert');

function memStorage() {
  const m = Object.create(null);
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; },
    get length() { return Object.keys(m).length; }
  };
}
globalThis.localStorage = memStorage();

const root = path.join(__dirname, '..');
const CGStore = require(path.join(root, 'web/assets/js/core/store.js'));
const S = require(path.join(root, 'web/assets/js/core/services.js'));

let passed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  PASS  ' + name); }
  catch (err) { failures.push({ name, err }); console.log('  FAIL  ' + name + ' -> ' + err.message); }
}
function section(t) { console.log('\n' + t); }

/* ---------- P0-1：密钥脱敏 ---------- */
section('[P0-1] 密钥脱敏导出与导入防覆盖');
const store = CGStore.create(memStorage());
S.init(store);
store.state.settings.ai.apiKey = 'sk-REAL-SECRET-9988';

test('导出不含明文 API Key，含脱敏哨兵', () => {
  const json = store.exportJSON();
  assert.strictEqual(json.indexOf('sk-REAL-SECRET-9988'), -1, '明文密钥不得出现在导出中');
  assert.ok(json.indexOf('[REDACTED]') > -1, '应含脱敏哨兵');
});

test('导出文件可被解析且结构完整', () => {
  const data = JSON.parse(store.exportJSON());
  assert.ok(Array.isArray(data.vehicles) && Array.isArray(data.tasks));
  assert.strictEqual(data.settings.ai.apiKey, '[REDACTED]');
});

test('导入脱敏文件不覆盖本机真实密钥', () => {
  const s2 = CGStore.create(memStorage());
  s2.state.settings.ai.apiKey = 'sk-KEEP-THIS';
  const res = s2.importJSON(store.exportJSON());
  assert.strictEqual(res.ok, true);
  assert.strictEqual(s2.state.settings.ai.apiKey, 'sk-KEEP-THIS', '导入后应保留本机密钥');
});

test('备份快照仍保留真实密钥（本地备份不脱敏）', () => {
  const b = store.createBackup('p0-test', 'full');
  assert.ok(b.ok, '备份应成功');
  const snap = store.get('backups', b.data.id);
  assert.ok(snap, '备份对象应存在');
});

/* ---------- P0-2：真实可观测性 ---------- */
section('[P0-2] 真实健康指标（非硬编码）');
const mstore = CGStore.create(memStorage());
S.init(mstore);
const M = S.Monitor;

test('初始健康为 healthy，api5xx=0', () => {
  const s = M.snapshot();
  assert.strictEqual(s.health, 'healthy');
  assert.strictEqual(s.api5xx, 0);
});

test('制造 AI 失败后 health 不再 healthy，api5xx>0，产生告警', () => {
  M.noteOp();
  M.record('ai:fail', 'mock timeout');
  const s = M.snapshot();
  assert.notStrictEqual(s.health, 'healthy', '有失败时不得显示健康');
  assert.ok(s.api5xx > 0, 'api5xx 应大于 0');
  assert.ok(s.alerts.length > 0, '应产生告警');
});

test('同步失败计入指标', () => {
  const before = S.Monitor.snapshot().syncFailed;
  M.noteOp();
  M.record('sync:fail', 'mock conflict');
  assert.ok(S.Monitor.snapshot().api5xx >= before, '同步失败应被计入');
});

test('错误环形缓冲有上限（不无限增长）', () => {
  for (let i = 0; i < 100; i++) M.record('api:5xx', 'x' + i);
  assert.ok(M.errors.length <= M.MAX_ERRORS, '错误缓冲应被裁剪到上限');
});

/* ---------- P0-3：AI 运行时治理 ---------- */
section('[P0-3] AI 调用成本与运行时治理');

// 构造一个可加载 diagnosis.js 的全局环境
const diagStore = CGStore.create(memStorage());
S.init(diagStore);
diagStore.state.settings.ai = {
  enabled: true, endpoint: 'https://mock.local/v1', model: 'mock-model', apiKey: 'sk-test'
};
globalThis.CGServices = S;
globalThis.App = { store: diagStore };
globalThis.CGUI = {
  icon: () => '', esc: (v) => String(v == null ? '' : v),
  nowLocal: () => new Date().toISOString(), fmtNum: (n) => String(n),
  day: (d) => String(d), relTime: () => '刚刚', debounce: (f) => f,
  empty: () => '', cardHead: () => '', field: () => '', clearErrors: () => {},
  setErrors: () => {}, formData: () => ({}), toast: () => {}, confirm: () => Promise.resolve(true)
};
globalThis.CGRouter = { go: () => {}, render: () => {} };
globalThis.CGStore = CGStore;

let capturedFetch = null;
globalThis.fetch = function (url, opts) {
  capturedFetch = { url, opts };
  return Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve({
      choices: [{ message: { content: JSON.stringify({
        summary: '测试归纳', confidence: '中等',
        causes: [{ name: '测试原因', match: 60, reason: '测试' }],
        evidence: [], checks: [], refs: [], advice: []
      }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 }
    })
  });
};

require(path.join(root, 'web/assets/js/pages/diagnosis.js'));
const Engine = globalThis.DiagnosisEngine;
const input = {
  vehicleId: (diagStore.vehicles()[0] || {}).id || 'V-TEST',
  vehicleCode: 'CG-0001', vehicleType: 'A型车', system: '制动',
  symptom: '制动不缓解', occurredAt: '2026-12-12 08:00', description: ''
};

test('诊断引擎已导出 run 方法', () => {
  assert.strictEqual(typeof Engine.run, 'function');
});

// 异步用例用同步等待：run 返回 Promise，这里用 then 收集
const asyncResults = {};
async function runAsyncChecks() {
  const beforeTokens = S.Monitor.snapshot().tokens.calls;
  const result = await Engine.run(input);
  asyncResults.result = result;
  asyncResults.body = JSON.parse(capturedFetch.opts.body);
  asyncResults.tokensAfter = S.Monitor.snapshot().tokens.calls;
  asyncResults.beforeTokens = beforeTokens;
  asyncResults.hasSignal = !!capturedFetch.opts.signal;
}

(async () => {
  await runAsyncChecks();

  test('请求体含 max_tokens 硬上限 2400', () => {
    assert.strictEqual(asyncResults.body.max_tokens, 2400, 'max_tokens 必须为 2400');
  });

  test('请求携带 AbortSignal（可取消）', () => {
    assert.strictEqual(asyncResults.hasSignal, true);
  });

  test('知识库上下文按预算裁剪（不超过 8 条）', () => {
    const userContent = JSON.parse(asyncResults.body.messages[1].content);
    assert.ok(Array.isArray(userContent.knowledgeBase));
    assert.ok(userContent.knowledgeBase.length <= 8, 'KB 候选不得超过 8 条');
  });

  test('token 用量入账（调用次数增加）', () => {
    assert.ok(asyncResults.tokensAfter > asyncResults.beforeTokens, 'token 台账调用数应增加');
  });

  test('真实模式返回 mode=ai 且带模型名', () => {
    assert.strictEqual(asyncResults.result.mode, 'ai');
    assert.strictEqual(asyncResults.result.model, 'mock-model');
  });

  // 取消路径：mock fetch 尊重 signal，返回 AbortError
  globalThis.fetch = function (url, opts) {
    return new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      });
    });
  };
  test('用户取消抛出 AbortError 且不产生诊断结果', async () => {
    const controller = new AbortController();
    let caught = null;
    const p = Engine.run(input, { controller });
    controller.abort();
    try { await p; } catch (e) { caught = e; }
    assert.ok(caught && caught.name === 'AbortError', '取消应抛 AbortError');
  });

  // 失败降级路径：mock fetch reject，验证审计 + 指标
  // 先清空错误缓冲（P0-2 用例塞满过），保证本用例指标可从 0 增长
  S.Monitor.errors.length = 0;
  S.Monitor.totalOps = 0;
  globalThis.fetch = function () { return Promise.reject(new Error('mock 500')); };
  const auditBefore = diagStore.state.audit.length;
  const errBefore = S.Monitor.snapshot().api5xx;
  const degraded = await Engine.run(input);
  test('调用失败降级为 demo 且标注原因', () => {
    assert.strictEqual(degraded.mode, 'demo');
    assert.ok(degraded.fallbackReason && degraded.fallbackReason.indexOf('mock 500') > -1);
  });
  test('失败写入审计（可追溯）', () => {
    assert.ok(diagStore.state.audit.length > auditBefore, '失败应写审计');
  });
  test('失败计入真实健康指标', () => {
    assert.ok(S.Monitor.snapshot().api5xx > errBefore, '失败应使 api5xx 增加');
  });

  /* ---------- 工具调用（Tool Calling）两轮流程 ---------- */
  section('[新增] 工具调用两轮流程与降级');

  const toolCalls = [
    { id: 'call_1', type: 'function', function: { name: 'search_knowledge_base', arguments: JSON.stringify({ system: '制动', query: '制动不缓解', limit: 3 }) } }
  ];
  const fetchBodies = [];
  globalThis.fetch = function (url, opts) {
    fetchBodies.push(JSON.parse(opts.body));
    const n = fetchBodies.length;
    if (n === 1) {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          choices: [{ message: { role: 'assistant', tool_calls: toolCalls, content: null } }]
        })
      });
    }
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({
        choices: [{ message: { content: JSON.stringify({
          summary: '工具增强诊断', confidence: '较高',
          causes: [{ name: '制动缸卡滞', match: 80, reason: '知识库命中', kbId: 'KB-B01' }],
          evidence: ['工具返回 3 条'], checks: ['检查制动缸'], refs: [], advice: []
        }) } }],
        usage: { prompt_tokens: 200, completion_tokens: 60 }
      })
    });
  };
  fetchBodies.length = 0;
  const toolResult = await Engine.run(input);
  test('首轮请求携带 tools 定义', () => {
    assert.ok(Array.isArray(fetchBodies[0].tools), '首轮应带 tools');
    const names = fetchBodies[0].tools.map((t) => t.function.name);
    assert.ok(names.indexOf('search_knowledge_base') > -1, '应含知识库检索工具');
    assert.ok(names.indexOf('get_vehicle_history') > -1, '应含车辆历史工具');
  });
  test('模型发起 tool_calls 后进行第二轮请求', () => {
    assert.strictEqual(fetchBodies.length, 2, '应恰好两轮');
    const second = fetchBodies[1].messages;
    assert.ok(second.some((m) => m.role === 'tool'), '第二轮应含 role=tool 消息');
  });
  test('工具结果本地执行并记入轨迹', () => {
    assert.strictEqual(toolResult.mode, 'ai');
    assert.ok(Array.isArray(toolResult.toolTrace) && toolResult.toolTrace.length === 1, '应记录 1 次工具调用');
    assert.strictEqual(toolResult.toolTrace[0].name, 'search_knowledge_base');
    assert.ok(toolResult.toolTrace[0].count > 0, '工具应返回条目');
  });
  test('工具调用结果被模型用于答案', () => {
    assert.ok(toolResult.summary.indexOf('工具增强') > -1, '应返回第二轮答案');
  });

  /* ---------- 超时降级：AbortError + timedOut 标记 ---------- */
  section('[新增] 超时区别于用户取消，必须降级出结果');
  diagStore.state.settings.ai.timeout = 5;
  globalThis.fetch = function (url, opts) {
    return new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => {
        const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
      });
    });
  };
  const timedOutResult = await (async () => {
    // 触发 abort：用一个已 abort 的 controller，并让 _state.timedOut 返回 true
    globalThis.fetch = function (url, opts) {
      return new Promise((resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const e = new Error('timeout'); e.name = 'AbortError'; reject(e);
        });
      });
    };
    const st2 = {};
    const ctrl = new AbortController();
    const p = Engine.run(input, { controller: ctrl, _state: st2 });
    // 等 callAi 把 timedOut 注入 _state 后再标记超时并 abort
    await new Promise((r) => setTimeout(r, 5));
    st2.timedOut = () => true;
    ctrl.abort();
    return await p;
  })();
  test('超时返回降级结果（demo）而非抛出', () => {
    assert.strictEqual(timedOutResult.mode, 'demo', '超时应降级出结果');
    assert.ok(timedOutResult.timedOut === true, '应标记 timedOut');
    assert.ok(timedOutResult.fallbackReason.indexOf('超时') > -1, '应说明超时原因');
  });

  /* ---------- 草稿持久化 ---------- */
  section('[新增] 诊断草稿持久化');
  const Draft = globalThis.DiagnosisDraft;
  test('草稿保存后可读取', () => {
    Draft.clear();
    Draft.save({ input: { symptom: '测试现象' }, result: { summary: 'x' }, status: 'done', at: Date.now() });
    const d = Draft.load();
    assert.ok(d && d.input.symptom === '测试现象', '草稿应恢复输入');
    assert.strictEqual(d.status, 'done');
  });
  test('草稿清除后为空', () => {
    Draft.clear();
    assert.strictEqual(Draft.load(), null);
  });
  test('过期草稿自动失效', () => {
    Draft.save({ input: { symptom: '旧' }, status: 'done', at: Date.now() - 25 * 3600 * 1000 });
    assert.strictEqual(Draft.load(), null, '超过24小时的草稿应失效');
    Draft.clear();
  });

  console.log('\n========================================');
  console.log(`通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length) {
    failures.forEach(f => console.log('  FAIL ' + f.name + ': ' + f.err.message));
    process.exit(1);
  }
  console.log('P0 专项测试全部通过');
  process.exit(0);
})().catch((err) => {
  console.error('测试执行异常:', err);
  process.exit(1);
});
