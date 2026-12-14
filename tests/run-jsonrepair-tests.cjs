/* 诊断结果 JSON 容错解析专项测试
   覆盖真实中转站/推理模型常见的返回格式问题：
   <think> 标签、JSON 后解释文字、markdown 代码块、尾随逗号、全角标点、
   字符串内大括号、多个 JSON 候选、不可修复内容降级时保留原始片段。 */
'use strict';

const assert = require('assert');
const path = require('path');

const root = path.join(__dirname, '..');
function memStorage() {
  const m = {};
  return {
    getItem(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem(k, v) { m[k] = String(v); },
    removeItem(k) { delete m[k]; }
  };
}

globalThis.localStorage = memStorage();
const CGStore = require(path.join(root, 'web/assets/js/core/store.js'));
const S = require(path.join(root, 'web/assets/js/core/services.js'));

const st = CGStore.create(memStorage());
S.init(st);
st.state.settings.ai = {
  enabled: true, endpoint: 'https://mock.local/v1', model: 'mock-model',
  apiKey: 'sk-test', toolCalls: false, timeout: 10
};

globalThis.CGServices = S;
globalThis.App = { store: st };
globalThis.CGUI = {
  icon: () => '', esc: (v) => String(v == null ? '' : v),
  nowLocal: () => new Date().toISOString(), fmtNum: (n) => String(n),
  day: (d) => String(d), relTime: () => '刚刚', debounce: (f) => f,
  empty: () => '', cardHead: () => '', field: () => '', clearErrors: () => {},
  setErrors: () => {}, formData: () => ({}), toast: () => {}, confirm: () => Promise.resolve(true)
};
globalThis.CGRouter = { go: () => {}, render: () => {} };
globalThis.CGStore = CGStore;

require(path.join(root, 'web/assets/js/pages/diagnosis.js'));
const Engine = globalThis.DiagnosisEngine;

const input = {
  vehicleId: (st.vehicles()[0] || {}).id || 'V-TEST',
  vehicleCode: 'CG-0001', vehicleType: 'A型车', system: '制动',
  symptom: '制动不缓解', occurredAt: '2026-12-12 08:00', description: ''
};

const good = {
  summary: '制动不缓解，疑似风缸压力不足', confidence: '较高',
  causes: [{ name: '缓解风缸压力不足', match: 72, reason: '与 KB-01 一致' }],
  evidence: ['压力偏低'], checks: ['检查风缸'], refs: ['KB-01'], advice: ['复测压力']
};
const goodJson = JSON.stringify(good);

function mockReturn(content) {
  globalThis.fetch = function () {
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({
        choices: [{ message: { content: content } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 }
      })
    });
  };
}

let passed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; console.log('  PASS  ' + name); }
  catch (err) { failures.push({ name, err }); console.log('  FAIL  ' + name + ' -> ' + err.message); }
}
function section(s) { console.log('\n' + s); }

(async () => {
  console.log('=== 诊断 JSON 容错解析专项测试 ===');

  section('[基准] 标准 JSON');
  await t('标准 JSON 解析为真实 AI 结果', async () => {
    mockReturn(goodJson);
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错1] 推理模型 <think> 标签');
  await t('剥离 think 思考过程后解析成功', async () => {
    mockReturn('<think>我需要先分析现象……这段不是 JSON</think>\n' + goodJson);
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai', '不应降级');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错2] JSON 后附带解释文字');
  await t('忽略 JSON 尾部解释文字（旧 lastIndexOf 会失败）', async () => {
    mockReturn(goodJson + '\n以上诊断仅供参考，请现场确认。');
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai', '不应降级');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错3] markdown 代码块');
  await t('去除 ```json 代码块包裹', async () => {
    mockReturn('```json\n' + goodJson + '\n```');
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错4] 尾随逗号');
  await t('删除数组/对象尾随逗号', async () => {
    mockReturn(goodJson.replace('"KB-01"]', '"KB-01",]'));
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai', '尾随逗号应被修复');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错5] 全角标点');
  await t('全角花括号/冒号/逗号归一后解析', async () => {
    mockReturn(goodJson.replace(/\{/g, '｛').replace(/\}/g, '｝').replace(/:/g, '：').replace(/,/g, '，'));
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai', '全角标点应被修复');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[容错6] 字符串内大括号');
  await t('字符串内的 } 不干扰平衡扫描', async () => {
    mockReturn(JSON.stringify(Object.assign({}, good, { summary: '制动{不缓解}现象' })));
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai');
    assert.strictEqual(r.summary, '制动{不缓解}现象');
  });

  section('[容错7] 多个 JSON 候选');
  await t('从"先分析后答案"两个 JSON 中挑出符合结构的答案', async () => {
    mockReturn('{"analysis":"先看制动系统"}\n' + goodJson);
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'ai', '应选中第二个 JSON');
    assert.strictEqual(r.summary, good.summary);
  });

  section('[不可修复] 降级并保留原始片段');
  await t('数组元素间缺逗号时降级，且降级信息含原文片段', async () => {
    mockReturn(goodJson.replace('"压力偏低"', '"压力偏低" "另一证据"'));
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'demo', '不可修复应降级');
    assert.ok(r.fallbackReason, '应说明降级原因');
    assert.ok(r.fallbackReason.indexOf('模型返回片段') > -1, '应保留模型原始返回片段');
    assert.ok(r.fallbackReason.indexOf('压力偏低') > -1, '片段应包含出错位置附近的原文');
  });

  await t('非 JSON 输出降级时同样保留片段', async () => {
    mockReturn('抱歉，我无法完成这个诊断任务。');
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'demo');
    assert.ok(r.fallbackReason.indexOf('抱歉') > -1, '应保留原文片段');
  });

  section('[不可修复] 输出截断提示');
  await t('completion_tokens 触及上限时明确提示 JSON 可能被截断', async () => {
    globalThis.fetch = function () {
      return Promise.resolve({
        ok: true, status: 200,
        json: () => Promise.resolve({
          choices: [{ message: { content: '{"summary":"制动","causes":[{"name":"风缸"' } }],
          usage: { prompt_tokens: 100, completion_tokens: 2400 }
        })
      });
    };
    const r = await Engine.run(input);
    assert.strictEqual(r.mode, 'demo');
    assert.ok(r.fallbackReason.indexOf('可能被截断') > -1, '应提示输出被截断');
  });

  console.log('\n========================================');
  console.log(`通过 ${passed} 项，失败 ${failures.length} 项`);
  if (failures.length) {
    failures.forEach((f) => console.log('  FAIL ' + f.name + ': ' + f.err.message));
    process.exit(1);
  }
  console.log('JSON 容错解析专项测试全部通过');
  process.exit(0);
})().catch((err) => {
  console.error('测试执行异常:', err);
  process.exit(1);
});
