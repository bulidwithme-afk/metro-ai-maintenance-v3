/* =========================================================
   pages/diagnosis.js — AI 故障诊断
   · 演示模式：本地知识库规则推理（明确标注，不伪造 AI）
   · 真实模式：需在系统设置中配置 OpenAI 兼容接口
   ========================================================= */
(function (global) {
  'use strict';

  var UI = global.CGUI;
  var Router = global.CGRouter;
  var S = global.CGServices;

  function store() { return global.App.store; }

  /* ---------------- 文本处理 ---------------- */
  function grams(str) {
    var s = String(str || '').replace(/[\s，。、；;,.()（）【】\[\]:：/\\]/g, '').toLowerCase();
    var out = {};
    for (var i = 0; i < s.length - 1; i++) {
      var g = s.substr(i, 2);
      if (/\d/.test(g)) continue;
      out[g] = true;
    }
    return out;
  }

  function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

  function fmtDraftTime(ts) {
    try {
      var d = new Date(ts);
      var p2 = function (n) { return n < 10 ? '0' + n : '' + n; };
      return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) +
        ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
    } catch (e) { return ''; }
  }

  /* ---------------- 本地规则推理（演示） ---------------- */
  function buildDemoResult(input, s) {
    var text = [input.symptom, input.description, input.system, input.vehicleType].join(' ');
    var inputGrams = grams(text);
    var kb = s.kb();

    var scored = kb.map(function (k) {
      var tagHits = (k.tags || []).filter(function (t) { return text.indexOf(t) > -1; });
      var nameHit = text.indexOf(k.name) > -1 ? 8 : 0;
      var kGrams = grams(k.name + ' ' + k.symptom + ' ' + (k.causes || []).join(' '));
      var shared = Object.keys(kGrams).filter(function (g) { return inputGrams[g]; });
      var sysMatch = k.system === input.system ? 12 : 0;
      // content 只反映文本证据，避免“仅选中系统”就被判为高置信
      var content = tagHits.length * 4 + shared.length * 1.1 + nameHit;
      var score = sysMatch + content;
      if (input.system && k.system !== input.system) score = score * 0.22;
      return { k: k, score: score, content: content, tagHits: tagHits, shared: shared };
    }).sort(function (a, b) { return b.score - a.score; });

    var top = scored[0];
    var picked;
    if (!top || top.content < 3) {
      // 信息不足：退回该系统的通用条目，并明确降低置信度
      picked = kb.filter(function (k) { return k.system === input.system; }).slice(0, 2).map(function (k) {
        return { k: k, score: 2, content: 0, tagHits: [], shared: [] };
      });
      if (!picked.length) picked = scored.slice(0, 2);
    } else {
      picked = scored.filter(function (x) { return x.score > 0 && x.k.system === top.k.system; }).slice(0, 3);
      if (!picked.length) picked = [top];
    }

    var maxScore = Math.max(1, picked[0].score);
    var causes = [];
    picked.forEach(function (p, i) {
      // 匹配度由文本证据强度决定：无关键词命中时不超过 45%
      var strength = Math.min(1, (p.content || 0) / 18);
      var base = clamp(Math.round(38 + strength * 50) - i * 7, 30, 94);
      var hitWords = p.tagHits.slice(0, 4).join('、');
      var reason = [];
      if (hitWords) reason.push('命中关键词：' + hitWords);
      if (p.shared.length) reason.push('描述与知识库《' + p.k.name + '》的故障现象存在 ' + p.shared.length + ' 处文本相似');
      if (!reason.length) reason.push('该条目属于「' + p.k.system + '」系统，与所选系统一致，作为基础排查方向');
      // 每个候选原因对应知识库条目中的具体原因
      (p.k.causes || []).slice(0, 2).forEach(function (c, ci) {
        if (causes.length >= 4) return;
        causes.push({
          name: c,
          match: clamp(base - ci * 8, 32, 94),
          reason: reason.join('；'),
          kbId: p.k.id
        });
      });
    });

    var checks = [];
    picked.forEach(function (p) {
      (p.k.checks || []).forEach(function (c) {
        if (checks.indexOf(c) < 0) checks.push(c);
      });
    });

    var refs = picked.map(function (p) { return p.k.id; });

    /* 真实业务数据作为判断依据 */
    var evidence = [];
    var vehicle = s.vehicleById(input.vehicleId);
    if (vehicle) {
      evidence.push('车辆 ' + vehicle.code + '（' + vehicle.type + ' · ' + vehicle.line + '）当前状态为「' + vehicle.status + '」，走行 ' + UI.fmtNum(vehicle.mileage) + ' km。');
      var hist = s.faultsOf(vehicle.id).filter(function (f) {
        return !input.system || f.system === input.system;
      });
      if (hist.length) {
        evidence.push('该车历史上有 ' + hist.length + ' 条' + (input.system || '') + '系统故障记录，最近一次为「' + hist[hist.length - 1].symptom + '」（' + UI.day(hist[hist.length - 1].occurredAt) + '）。');
      }
      var openTasks = s.tasksOf(vehicle.id).filter(function (t) { return t.status !== '已完成'; });
      if (openTasks.length) {
        evidence.push('该车当前有 ' + openTasks.length + ' 个未完成任务，诊断时需避免与在修作业冲突。');
      }
    }
    picked.forEach(function (p) {
      var hitWords = p.tagHits.slice(0, 3).join('、');
      evidence.push('知识库《' + p.k.name + '》（' + p.k.id + '）的故障现象描述与本次录入' +
        (hitWords ? '共同命中「' + hitWords + '」等特征' : '属于同一系统') + '。');
    });
    if (openFaultCount(input, s) > 0) {
      evidence.push('当前系统中已存在 ' + openFaultCount(input, s) + ' 条同系统未闭环故障，建议合并排查，避免重复开工。');
    }

    var advice = [];
    if (picked.length) advice.push(picked[0].k.handling);
    var sevText = input.symptom + ' ' + (input.description || '');
    if (/冒烟|起火|异味|焦糊|高温|过温|超温/.test(sevText)) {
      advice.unshift('存在过热风险：建议先行降载或退出服务，禁止强行复位后继续运行。');
    } else if (/接地|绝缘|漏电|触电/.test(sevText)) {
      advice.unshift('涉及电气绝缘：作业前必须断电、验电、挂接地线，禁止带电检查。');
    } else if (/制动|不缓解|闸|停不住/.test(sevText)) {
      advice.unshift('涉及制动安全：故障未定位前应隔离该车制动并限速回段。');
    }
    advice.push('按建议检查项逐项确认，保留测量数据与故障码截图，便于后续对比。');
    advice.push('处理完成后在任务中完成检修记录并闭环故障，必要时补充知识库条目。');

    var confidence = picked[0].content >= 10 ? '较高' : picked[0].content >= 5 ? '中等' : '较低';
    var sysName = input.system || (picked[0] ? picked[0].k.system : '车辆');
    var summary = '车辆 ' + (vehicle ? vehicle.code : input.vehicleCode || '—') + '（' + (input.vehicleType || (vehicle ? vehicle.type : '—')) +
      '）在「' + sysName + '」系统报告：' + input.symptom + '。' +
      '基于知识库规则匹配，' + (picked[0] ? '最可能指向《' + picked[0].k.name + '》，' : '') +
      '共归纳 ' + causes.length + ' 条候选原因，需按建议检查项逐项验证后确认。';

    return {
      summary: summary,
      causes: causes,
      evidence: evidence.slice(0, 6),
      checks: checks.slice(0, 6),
      refs: refs,
      advice: advice.slice(0, 4),
      confidence: confidence,
      basedOn: picked.length,
      mode: 'demo',
      model: '本地知识库规则推理（演示）'
    };
  }

  function openFaultCount(input, s) {
    return s.faults().filter(function (f) {
      return f.status !== '已闭环' && (!input.system || f.system === input.system);
    }).length;
  }

  /* ---------------- 真实 AI 接口 ----------------
     P0-3 成本与运行时治理：
     · 单次调用硬超时 20s（AbortController）
     · 输出 max_tokens 硬上限 2400，杜绝无限生成烧钱；推理模型的思考过程也占用 completion_tokens，1200 容易把 JSON 截在半途
     · 输入按 token 预算裁剪知识库，避免超长上下文
     · 用量记账 + 失败写审计，成本与故障都可追溯 */
  var AI_TIMEOUT_DEFAULT = 45000;  /* 推理模型较慢，默认 45s；可在设置页覆盖 */
  var AI_MAX_OUTPUT = 2400;
  var AI_INPUT_BUDGET = 6000;
  var AI_MAX_KB = 8;

  function timeoutMs(cfg) {
    var t = parseInt(cfg && cfg.timeout, 10);
    return isNaN(t) || t < 5 ? AI_TIMEOUT_DEFAULT : Math.min(t, 300) * 1000;
  }

  /* 粗粒度 token 估算：CJK 按 1.5/字，其余按 4 字符/token */
  function estimateTokens(text) {
    var str = String(text || '');
    var cjk = (str.match(/[\u4e00-\u9fff]/g) || []).length;
    var other = str.length - cjk;
    return Math.ceil(cjk * 1.5 + other / 4);
  }

  /* 按预算裁剪知识库候选，返回 { items, tokens } */
  function buildKbPayload(candidates, budget) {
    var items = [], used = 0;
    for (var i = 0; i < candidates.length; i++) {
      var k = candidates[i];
      var item = {
        id: k.id, system: k.system, name: k.name, symptom: k.symptom,
        causes: k.causes, checks: k.checks, handling: k.handling
      };
      var cost = estimateTokens(JSON.stringify(item));
      if (used + cost > budget && items.length) break;
      items.push(item);
      used += cost;
    }
    return { items: items, tokens: used };
  }

  var AI_SYSTEM_PROMPT = '你是城市轨道交通车辆检修专家。请依据给定的知识库条目和车辆信息做故障诊断。' +
    '只输出严格 JSON，不要输出 markdown 代码块或解释文字。JSON 结构：' +
    '{"summary":"故障现象归纳","confidence":"较高|中等|较低",' +
    '"causes":[{"name":"候选原因","match":0-100,"reason":"判断依据","kbId":"引用的知识库ID"}],' +
    '"evidence":["判断依据条目"],"checks":["建议检查项"],"refs":["KB-XXX"],"advice":["后续处理建议"]}。' +
    'match 表示与本次现象的匹配程度，不是概率；不确定时降低 confidence 并说明需要补充的信息。';

  /* 健壮的 JSON 提取：
     旧实现用 indexOf('{') + lastIndexOf('}') 粗暴截取，遇到以下情况就会解析失败：
       - 推理模型输出 <think>...</think> 思考过程
       - JSON 后面附带解释文字（lastIndexOf 会把解释里的 } 也截进来）
       - 模型输出了多个 JSON 对象（先分析、后答案）
       - 尾随逗号 / 全角标点 / 字符串内裸换行
     这里改为「平衡括号扫描 + 多候选逐个尝试 + 容错修复」，并保留原始片段便于排查。 */
  function extractJson(text, validate) {
    var raw = String(text == null ? '' : text);
    var lastErr = null;

    function stripWrappers(s) {
      s = s.trim();
      s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
      /* 去掉推理模型的思考标签（含未闭合的孤立标签） */
      s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
      s = s.replace(/<\/?think>/gi, '');
      return s.trim();
    }

    /* 状态机扫描：返回从 start 起第一个平衡的 } 位置；字符串内的括号忽略 */
    function balancedEnd(str, start) {
      var depth = 0, inStr = false, esc = false;
      for (var i = start; i < str.length; i++) {
        var ch = str.charAt(i);
        if (inStr) {
          if (esc) { esc = false; continue; }
          if (ch === '\\') { esc = true; continue; }
          if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) return i;
        }
      }
      return -1;
    }

    /* 容错修复：字符串外全角标点归一、尾随逗号删除、字符串内裸控制字符转义 */
    function repair(s) {
      var out = '', inStr = false, esc = false;
      for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        if (inStr) {
          if (esc) { out += c; esc = false; continue; }
          if (c === '\\') { out += c; esc = true; continue; }
          if (c === '"') { inStr = false; out += c; continue; }
          if (c === '\n') { out += '\\n'; continue; }
          if (c === '\r') { out += '\\r'; continue; }
          if (c === '\t') { out += '\\t'; continue; }
          out += c; continue;
        }
        if (c === '"') { inStr = true; out += c; continue; }
        if (c === '，') { out += ','; continue; }
        if (c === '：') { out += ':'; continue; }
        if (c === '［') { out += '['; continue; }
        if (c === '］') { out += ']'; continue; }
        if (c === '｛') { out += '{'; continue; }
        if (c === '｝') { out += '}'; continue; }
        out += c;
      }
      out = out.replace(/,\s*([}\]])/g, '$1');
      return out;
    }

    function tryParse(s) {
      try { return JSON.parse(s); }
      catch (e) { lastErr = e; }
      var fixed = repair(s);
      if (fixed !== s) {
        try { return JSON.parse(fixed); }
        catch (e2) { lastErr = e2; }
      }
      return null;
    }

    var t = stripWrappers(raw);
    var candidates = [t];
    var idx = -1;
    while ((idx = t.indexOf('{', idx + 1)) !== -1) {
      var end = balancedEnd(t, idx);
      if (end > idx) {
        var seg = t.slice(idx, end + 1);
        if (candidates.indexOf(seg) === -1) candidates.push(seg);
      }
    }

    var structuralOk = false;
    for (var i = 0; i < candidates.length; i++) {
      var p = tryParse(candidates[i]);
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      structuralOk = true;
      if (!validate || validate(p)) return p;
    }

    var m = /position\s+(\d+)/.exec(lastErr ? String(lastErr.message) : '');
    var pos = m ? parseInt(m[1], 10) : -1;
    var excerpt = pos >= 0 ? raw.slice(Math.max(0, pos - 90), pos + 90) : raw.slice(0, 180);
    var reason = structuralOk
      ? '模型返回的 JSON 不符合诊断结构'
      : '模型返回不是合法 JSON（' + (lastErr ? lastErr.message : '无法解析') + '）';
    var err = new Error(reason);
    err.rawExcerpt = excerpt.replace(/\s+/g, ' ').slice(0, 200);
    throw err;
  }

  /* ---------------- 工具调用（Tool Calling）----------------
     让模型按需调用本地工具取数，而不是一次性把所有上下文塞进 prompt。
     标准 OpenAI 兼容格式，中转站/DeepSeek 均支持。若服务方不支持 tools，
     首轮仍带预注入知识库（向后兼容），模型直接出答案即可。 */
  var DIAG_TOOLS = [
    {
      type: 'function',
      function: {
        name: 'search_knowledge_base',
        description: '检索城轨车辆检修知识库，返回与故障现象最相关的条目（故障原因、检查项、处理方法）。当已有信息不足或需要更多候选原因时调用。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: '故障现象关键词' },
            system: { type: 'string', description: '系统名称，如 制动、车门、牵引、转向架' },
            limit: { type: 'integer', description: '返回条数 1-8' }
          },
          required: ['query']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'get_vehicle_history',
        description: '查询指定车辆的历史故障记录与未完成任务，用于结合车况判断。',
        parameters: {
          type: 'object',
          properties: { vehicleId: { type: 'string', description: '车辆ID' } },
          required: ['vehicleId']
        }
      }
    }
  ];

  function executeTool(name, args, s) {
    args = args || {};
    try {
      if (name === 'search_knowledge_base') {
        var q = [args.system, args.query].filter(Boolean).join(' ');
        var limit = clamp(parseInt(args.limit, 10) || 4, 1, 8);
        var hits = s.searchKb(q, '全部').slice(0, limit);
        return {
          tool: name, count: hits.length,
          items: hits.map(function (k) {
            return {
              id: k.id, name: k.name, system: k.system, symptom: k.symptom,
              causes: k.causes, checks: k.checks, handling: k.handling
            };
          })
        };
      }
      if (name === 'get_vehicle_history') {
        var v = s.vehicleById(args.vehicleId);
        if (!v) return { tool: name, error: '车辆不存在' };
        return {
          tool: name, code: v.code, type: v.type, line: v.line,
          status: v.status, mileage: v.mileage,
          faults: s.faultsOf(v.id).slice(-5).map(function (f) {
            return { symptom: f.symptom, system: f.system, status: f.status, occurredAt: f.occurredAt };
          }),
          tasks: s.tasksOf(v.id).filter(function (t) { return t.status !== '已完成'; }).slice(-5).map(function (t) {
            return { title: t.title, status: t.status };
          })
        };
      }
      return { tool: name, error: '未知工具' };
    } catch (e) {
      return { tool: name, error: e.message };
    }
  }

  function callAi(input, s, opts) {
    opts = opts || {};
    var cfg = s.state.settings.ai || {};
    if (!cfg.enabled || !cfg.endpoint || !cfg.model) {
      return Promise.reject(new Error('未启用或未配置 AI 接口'));
    }
    var endpoint = cfg.endpoint.replace(/\/+$/, '');
    if (endpoint.indexOf('/chat/completions') === -1) endpoint += '/chat/completions';
    var timeout = timeoutMs(cfg);

    var candidates = s.searchKb(input.system + ' ' + input.symptom, '全部').slice(0, AI_MAX_KB);
    /* P0-3：按 token 预算裁剪知识库上下文 */
    var kbBudget = buildKbPayload(candidates, AI_INPUT_BUDGET);
    var kbPayload = kbBudget.items;

    var vehicle = s.vehicleById(input.vehicleId);
    var userPrompt = JSON.stringify({
      vehicle: vehicle ? {
        code: vehicle.code, type: vehicle.type, line: vehicle.line,
        mileage: vehicle.mileage, status: vehicle.status
      } : { code: input.vehicleCode, type: input.vehicleType },
      fault: {
        system: input.system, symptom: input.symptom,
        occurredAt: input.occurredAt, description: input.description
      },
      history: vehicle ? s.faultsOf(vehicle.id).slice(-5).map(function (f) {
        return { system: f.system, symptom: f.symptom, occurredAt: f.occurredAt, status: f.status };
      }) : [],
      knowledgeBase: kbPayload
    });

    var headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;

    /* P0-3 超时 + 用户取消。
       关键修复：必须能区分「用户主动取消」与「超时自动中断」。
       超时后 controller.abort() 抛出的 AbortError 若被当成普通取消，
       页面会用 return 静默跳过结果区更新，界面就永远卡在"分析中…"。
       这里超时时打上标记，让调用方把它当作一种可展示的失败。 */
    var controller = opts.controller || (typeof AbortController !== 'undefined' ? new AbortController() : null);
    var timer = null;
    var timedOut = false;
    if (controller) {
      timer = setTimeout(function () {
        timedOut = true;
        if (opts.onTimeout) opts.onTimeout();
        controller.abort();
      }, timeout);
      if (opts.onController) opts.onController(controller);
    }
    function clearTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    opts._state = opts._state || {};
    opts._state.timedOut = function () { return timedOut; };

    /* 工具调用开关：默认开启，可在设置里关闭（settings.ai.toolCalls === false） */
    var useTools = cfg.toolCalls !== false;
    var toolTrace = [];
    var systemPrompt = AI_SYSTEM_PROMPT +
      (useTools ? ' 你可以调用 search_knowledge_base / get_vehicle_history 工具补充依据；' +
        '工具返回的数据是唯一可信来源，不要编造知识库编号。' : '');

    function doFetch(body) {
      var fetchOpts = {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body)
      };
      if (controller) fetchOpts.signal = controller.signal;
      return fetch(endpoint, fetchOpts).then(function (res) {
        clearTimer();
        if (!res.ok) throw new Error('接口返回 HTTP ' + res.status);
        return res.json();
      });
    }

    /* 把模型输出解析成统一诊断结构（两轮共用） */
    function parseAnswer(json, content) {
      if (!content) throw new Error('接口返回内容为空');
      var usage = (json && json.usage) || {};
      var inTok = usage.prompt_tokens || kbBudget.tokens + estimateTokens(userPrompt) + estimateTokens(systemPrompt);
      var outTok = usage.completion_tokens || estimateTokens(content);
      S.Monitor.recordTokens('diagnosis', cfg.model, inTok, outTok);
      /* 传校验器：模型若输出多个 JSON（先分析后答案），逐个挑出符合诊断结构的那个 */
      var parsed;
      try {
        parsed = extractJson(content, function (p) {
          return !!(p.summary && Array.isArray(p.causes) && p.causes.length);
        });
      } catch (e) {
        /* 推理模型的思考过程也占 completion_tokens；触及上限说明 JSON 很可能被截断 */
        if (usage.completion_tokens && usage.completion_tokens >= AI_MAX_OUTPUT) {
          e.rawExcerpt = String(e.rawExcerpt || '') +
            '（输出已达 ' + AI_MAX_OUTPUT + ' tokens 上限，JSON 可能被截断）';
        }
        throw e;
      }
      return {
        summary: parsed.summary,
        causes: parsed.causes.slice(0, 5).map(function (c) {
          return {
            name: c.name || '未命名原因',
            match: clamp(Number(c.match) || 50, 0, 100),
            reason: c.reason || '',
            kbId: c.kbId || null
          };
        }),
        evidence: (parsed.evidence || []).slice(0, 8),
        checks: (parsed.checks || []).slice(0, 8),
        refs: (parsed.refs || []).filter(Boolean).slice(0, 5),
        advice: (parsed.advice || []).slice(0, 5),
        confidence: parsed.confidence || '中等',
        basedOn: candidates.length,
        mode: 'ai',
        model: cfg.model,
        toolTrace: toolTrace
      };
    }

    /* 首轮请求：messages[1].content 仍是 JSON（兼容既有断言与不设 tools 的服务方） */
    var firstMessages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ];
    var firstBody = {
      model: cfg.model,
      temperature: 0.2,
      max_tokens: AI_MAX_OUTPUT,
      messages: firstMessages
    };
    if (useTools) firstBody.tools = DIAG_TOOLS;

    return doFetch(firstBody).then(function (json) {
      var choice = json && json.choices && json.choices[0] && json.choices[0].message;
      if (!choice) throw new Error('接口返回内容为空');

      /* 无 tool_calls：模型直接作答（旧行为/服务方忽略 tools），立即返回 */
      var calls = choice.tool_calls || [];
      if (!calls.length || !useTools) {
        return parseAnswer(json, choice.content);
      }

      /* 有 tool_calls：本地执行工具，把结果作为 role=tool 消息喂回，再要一次答案 */
      var messages2 = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
        choice
      ];
      calls.forEach(function (call) {
        var fn = call.function || {};
        var args = {};
        try { args = JSON.parse(fn.arguments || '{}'); } catch (e) { args = {}; }
        var result = executeTool(fn.name, args, s);
        toolTrace.push({ name: fn.name, args: args, count: result.count != null ? result.count : (result.items ? result.items.length : 0), error: result.error || null });
        messages2.push({
          role: 'tool',
          tool_call_id: call.id || ('call_' + toolTrace.length),
          content: JSON.stringify(result)
        });
      });

      /* 第二轮重启超时计时（工具是本地执行，几乎不耗时） */
      if (controller && timer === null) {
        timer = setTimeout(function () {
          timedOut = true;
          if (opts.onTimeout) opts.onTimeout();
          controller.abort();
        }, timeout);
      }
      return doFetch({
        model: cfg.model,
        temperature: 0.2,
        max_tokens: AI_MAX_OUTPUT,
        messages: messages2
      }).then(function (json2) {
        var choice2 = json2 && json2.choices && json2.choices[0] && json2.choices[0].message;
        return parseAnswer(json2, choice2 && choice2.content);
      });
    });
  }

  /* ---------------- 诊断引擎 ---------------- */
  function runDiagnosis(input, opts) {
    var s = store();
    var cfg = s.state.settings.ai || {};
    if (cfg.enabled && cfg.endpoint && cfg.model) {
      var state = (opts && opts._state) || {};
      return callAi(input, s, opts).catch(function (err) {
        var isAbort = err && err.name === 'AbortError';
        var isTimeout = isAbort && state.timedOut && state.timedOut();
        /* 超时：按失败处理并降级，绝不静默 return —— 否则界面永久卡在"分析中" */
        if (isTimeout) {
          var msg = '请求超时（' + Math.round(timeoutMs(cfg) / 1000) + ' 秒无响应）';
          S.Monitor.record('ai:timeout', msg);
          S.Audit.write('AI 诊断超时', 'ai', cfg.model, '调用中', msg + ' · 已回退本地规则推理', '告警');
          var fb = buildDemoResult(input, s);
          fb.fallbackReason = msg + '，已自动回退到本地规则推理。可重试或检查接口地址/模型名。';
          fb.timedOut = true;
          return fb;
        }
        /* 用户主动取消：单独抛出，不写失败指标、不伪装成降级结果 */
        if (isAbort) {
          S.Audit.write('AI 诊断取消', 'ai', cfg.model, '调用中', '用户主动取消', '取消');
          throw err;
        }
        /* P0-2 + P0-3：真实失败计入可观测性并写审计，线上可追溯 */
        /* 解析类失败附带模型原始返回片段，便于定位是工具乱答/解释文字/格式问题 */
        var excerpt = (err && err.rawExcerpt) ? String(err.rawExcerpt) : '';
        var detail = err.message + (excerpt ? ' · 原文片段：' + excerpt : '') + ' · 已回退本地规则推理';
        S.Monitor.record('ai:fail', err.message);
        S.Audit.write('AI 诊断失败降级', 'ai', cfg.model, '真实接口', detail, '告警');
        var fallback = buildDemoResult(input, s);
        fallback.fallbackReason = '真实 AI 接口调用失败（' + err.message + '），已回退到本地规则推理。' +
          (excerpt ? ' 模型返回片段：' + excerpt : '') +
          ' 请检查模型名与返回格式，或关闭工具调用后重试。';
        return fallback;
      });
    }
    return Promise.resolve(buildDemoResult(input, s));
  }

  /* ---------------- 结果渲染 ---------------- */
  function renderResult(result, input, opts) {
    opts = opts || {};
    var s = store();
    var isDemo = result.mode === 'demo';
    var refs = s.kbRelated(result.refs || []);
    var vehicle = input && input.vehicleId ? s.vehicleById(input.vehicleId) : null;

    var banner = isDemo
      ? '<div class="alert ' + (result.fallbackReason ? 'alert-warn' : 'alert-ai') + '">' + UI.icon('alert') +
        '<div><b>' + (result.fallbackReason ? '真实 AI 接口不可用，已降级' : '演示模式：本地规则推理') + '</b><br>' +
        (result.fallbackReason ? UI.esc(result.fallbackReason) + '<br>' : '') +
        '本结果由本地知识库关键词与文本相似度匹配生成，<b>不是大模型推理</b>，也不代表已确认的故障原因；请在系统设置中配置真实 AI 接口，或按建议检查项人工确认。' +
        '</div></div>'
      : '<div class="alert alert-ok">' + UI.icon('check') +
        '<div><b>真实 AI 接口诊断</b> · 模型 ' + UI.esc(result.model || '—') +
        '<br>结果由所配置的大模型基于知识库上下文生成，仍需检修人员现场确认。</div></div>';

    var toolTrace = result.toolTrace || [];
    var toolHtml = toolTrace.length
      ? '<div class="alert alert-ai mt-2"><div><b>工具调用轨迹</b> · 模型主动调用了 ' + toolTrace.length + ' 次本地工具：<br>' +
        toolTrace.map(function (t, i) {
          var label = t.name === 'search_knowledge_base' ? '检索知识库' :
            t.name === 'get_vehicle_history' ? '查询车辆历史' : t.name;
          return (i + 1) + '. ' + UI.esc(label) +
            (t.count != null ? '（返回 ' + t.count + ' 条）' : '') +
            (t.error ? ' · <span class="text-danger">' + UI.esc(t.error) + '</span>' : '');
        }).join('<br>') +
        '</div></div>'
      : '';

    var meta = '<div class="row-wrap fs-xs muted">' +
      '<span class="chip ' + (isDemo ? 'chip-demo' : 'chip-ai') + '">' + (isDemo ? '演示 · 规则推理' : 'AI · 大模型') + '</span>' +
      '<span>置信度 <b class="dim">' + UI.esc(result.confidence || '—') + '</b></span>' +
      '<span>参考知识库 <b class="dim">' + (result.refs || []).length + '</b> 条</span>' +
      '<span>候选原因 <b class="dim">' + (result.causes || []).length + '</b> 项</span>' +
      (toolTrace.length ? '<span>工具调用 <b class="dim">' + toolTrace.length + '</b> 次</span>' : '') +
      (opts.createdAt ? '<span>生成于 ' + UI.esc(opts.createdAt) + '</span>' : '') +
      '</div>' + toolHtml;

    var causeHtml = (result.causes || []).map(function (c, i) {
      return '<div class="cause-item">' +
        '<span class="cause-rank">' + (i + 1) + '</span>' +
        '<div class="cause-main"><div class="cm-top"><b>' + UI.esc(c.name) + '</b>' +
          '<span class="row" style="gap:8px"><span class="match-meter"><i style="width:' + c.match + '%"></i></span>' +
          '<span class="match-num">' + c.match + '%</span></span></div>' +
          '<div class="cm-reason">' + UI.esc(c.reason || '') +
          (c.kbId ? ' · <a href="#/kb/' + encodeURIComponent(c.kbId) + '" style="color:#7fe3ff">' + UI.esc(c.kbId) + '</a>' : '') +
          '</div></div></div>';
    }).join('') || '<p class="fs-sm muted">未能匹配到明确的候选原因，请补充故障现象或直接查阅知识库。</p>';

    var evidenceHtml = (result.evidence || []).length
      ? '<ul class="steps">' + result.evidence.map(function (e) { return '<li>' + UI.esc(e) + '</li>'; }).join('') + '</ul>'
      : '<p class="fs-sm muted">无</p>';

    var checksHtml = (result.checks || []).length
      ? '<ul class="steps">' + result.checks.map(function (c) { return '<li>' + UI.esc(c) + '</li>'; }).join('') + '</ul>'
      : '<p class="fs-sm muted">无</p>';

    var refsHtml = refs.length
      ? refs.map(function (k) {
        return '<a class="ai-ref" href="#/kb/' + encodeURIComponent(k.id) + '" style="margin-bottom:8px">' +
          '<span class="ref-id">' + UI.esc(k.id) + '</span>' +
          '<span class="grow"><b>' + UI.esc(k.name) + '</b><p>' + UI.esc(k.system) + ' · ' + UI.esc(k.symptom.slice(0, 46)) + '…</p></span>' +
          '</a>';
      }).join('')
      : '<p class="fs-sm muted">未引用知识库资料</p>';

    var adviceHtml = (result.advice || []).length
      ? '<ul class="steps">' + result.advice.map(function (a) { return '<li>' + UI.esc(a) + '</li>'; }).join('') + '</ul>'
      : '<p class="fs-sm muted">无</p>';

    return '<div class="ai-result">' + banner + meta +
      '<div class="ai-block"><h4><span class="idx">1</span>故障现象归纳</h4>' +
        '<p class="fs-sm dim" style="line-height:1.85">' + UI.esc(result.summary) + '</p>' +
        (vehicle ? '<div class="fs-xs muted mt-2">车辆 ' + UI.esc(vehicle.code) + ' · ' + UI.esc(vehicle.type) +
          ' · ' + UI.esc(vehicle.line) + ' · 走行 ' + UI.fmtNum(vehicle.mileage) + ' km</div>' : '') +
      '</div>' +
      '<div class="ai-block"><h4><span class="idx">2</span>候选故障原因</h4><div class="cause-list">' + causeHtml + '</div></div>' +
      '<div class="ai-block"><h4><span class="idx">3</span>判断依据</h4>' + evidenceHtml + '</div>' +
      '<div class="ai-block"><h4><span class="idx">4</span>建议检查项</h4>' + checksHtml + '</div>' +
      '<div class="ai-block"><h4><span class="idx">5</span>参考知识库资料</h4>' + refsHtml + '</div>' +
      '<div class="ai-block"><h4><span class="idx">6</span>后续处理建议</h4>' + adviceHtml + '</div>' +
    '</div>';
  }

  /* ---------------- 诊断草稿持久化 ----------------
     路由切走再回来时 Router.render 会重建 DOM，若不落盘，
     用户填的表单与刚出的诊断结果会全部丢失（截图中"回到页面又是空的"）。
     草稿存 localStorage，仅保存输入与结果，不含密钥。 */
  var DRAFT_KEY = 'cg-ai-mro:v3:diagnosis-draft';
  function loadDraft() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || !d.input || !d.at) return null;
      /* 24 小时过期，避免陈旧草稿长期占位 */
      if (Date.now() - d.at > 24 * 3600 * 1000) { clearDraft(); return null; }
      return d;
    } catch (e) { return null; }
  }
  function saveDraft(d) {
    try {
      var payload = { input: d.input, result: d.result || null, status: d.status, at: d.at || Date.now() };
      if (global.localStorage) global.localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
    } catch (e) { /* 隐私模式/配额不足时静默降级，不影响诊断主流程 */ }
  }
  function clearDraft() {
    try { if (global.localStorage) global.localStorage.removeItem(DRAFT_KEY); } catch (e) { /* noop */ }
  }
  /* 暴露给测试与手动重置 */
  global.DiagnosisDraft = { load: loadDraft, save: saveDraft, clear: clearDraft, KEY: DRAFT_KEY };

  /* ---------------- 页面 ---------------- */
  var filter = { q: '', system: '全部', mode: '全部', vehicle: '全部' };

  var DiagnosisPage = {
    nav: 'diagnosis',
    title: 'AI故障诊断',
    subtitle: '录入故障现象，匹配知识库候选原因与检查项',

    render: function (ctx) {
      var s = store();
      var tab = ctx.query.tab === 'history' ? 'history' : 'new';
      var cfg = s.state.settings.ai || {};
      var aiReady = !!(cfg.enabled && cfg.endpoint && cfg.model);

      var tabs = '<div class="pill-tabs">' +
        '<a class="' + (tab === 'new' ? 'is-active' : '') + '" href="#/diagnosis" style="text-decoration:none">新建诊断</a>' +
        '<a class="' + (tab === 'history' ? 'is-active' : '') + '" href="#/diagnosis?tab=history" style="text-decoration:none">历史记录 (' + s.diagnoses().length + ')</a>' +
        '</div>';

      if (tab === 'history') return '<section class="stack" id="page-diagnosis">' + tabs + historyView(s) + '</section>';

      var draft = loadDraft();
      var dIn = draft ? draft.input : null;
      /* 优先级：URL 查询参数 > 草稿。这样从车辆档案跳转仍以 URL 为准 */
      var preVehicleId = ctx.query.vehicle || (dIn && dIn.vehicleId) || '';
      var preVehicle = preVehicleId && s.vehicleById(preVehicleId);
      var vehicleOpts = s.vehicles().map(function (v) {
        return { value: v.id, label: v.code + ' · ' + v.type + ' · ' + v.line };
      });

      var modeAlert = aiReady
        ? '<div class="alert alert-ok">' + UI.icon('check') +
          '<div><b>已启用真实 AI 接口</b>：' + UI.esc(cfg.endpoint) + ' · 模型 ' + UI.esc(cfg.model) +
          '<br>诊断结果由大模型基于知识库上下文生成；接口失败时会自动降级为本地规则推理并标注原因。</div></div>'
        : '<div class="alert alert-ai">' + UI.icon('alert') +
          '<div><b>当前为演示模式：本地知识库规则推理</b><br>' +
          '未检测到可用的大模型接口，诊断结果由关键词命中与文本相似度匹配生成，<b>不是大模型分析</b>，也不会伪造 AI 结论。' +
          '如需真实 AI 能力，请在<a href="#/settings" style="color:#c9b8ff;text-decoration:underline">系统设置</a>中配置 OpenAI 兼容接口。</div></div>';

      var form = '<div class="card">' + UI.cardHead('故障诊断表单', '带 * 为必填项', '', 'spark') +
        '<form id="diag-form" novalidate><div class="form-grid">' +
          UI.field({
            name: 'vehicleId', label: '车辆编号', type: 'select', required: true,
            options: vehicleOpts, value: preVehicle ? preVehicle.id : '', placeholder: '请选择车辆'
          }) +
          UI.field({ name: 'vehicleType', label: '车辆类型', type: 'select', options: CGStore.VEHICLE_TYPES,
            value: (dIn && dIn.vehicleType) || (preVehicle ? preVehicle.type : ''), placeholder: '选择或自动带出' }) +
          UI.field({ name: 'system', label: '所属系统', type: 'select', required: true, options: CGStore.SYSTEMS,
            value: ctx.query.system || (dIn && dIn.system) || '', placeholder: '请选择系统' }) +
          UI.field({ name: 'occurredAt', label: '发生时间', type: 'datetime-local', required: true,
            value: (dIn && dIn.occurredAt) || UI.nowLocal() }) +
          UI.field({ name: 'symptom', label: '故障现象', required: true, className: 'col-span-2',
            value: ctx.query.symptom || (dIn && dIn.symptom) || '', placeholder: '如：2 位轴箱温度 78℃，高于同侧 15K，运行中有周期性异响' }) +
          UI.field({ name: 'description', label: '补充描述', type: 'textarea', className: 'col-span-2', rows: 3,
            value: (dIn && dIn.description) || '', placeholder: '工况、持续时间、告警码、已做过的处理等（选填）' }) +
        '</div>' +
        '<div class="row-wrap mt-4">' +
          '<button type="submit" class="btn btn-primary" id="diag-submit">' + UI.icon('spark') + '开始诊断</button>' +
          '<button type="button" class="btn btn-outline" id="diag-cancel" disabled style="display:none">取消诊断</button>' +
          '<button type="button" class="btn btn-outline" id="diag-reset">重置</button>' +
          '<span class="fs-xs muted">车辆类型在选定车辆后会自动带出</span>' +
        '</div></form></div>';

      /* 恢复上次诊断结果：切走再回来不应丢失刚出的结论 */
      var restored = '<div class="card">' + UI.empty('spark', '还没有诊断结果', '填写上方表单并点击「开始诊断」，结果会展示在这里') + '</div>';
      if (draft && draft.status === 'done' && draft.result) {
        var dResult = draft.result;
        var dInput = draft.input;
        var restoredVehicle = dInput && dInput.vehicleId ? s.vehicleById(dInput.vehicleId) : null;
        restored = '<div class="card">' +
          UI.cardHead('上次诊断结果', '已自动恢复 · 请结合现场检查确认', '', 'spark') +
          renderResult(dResult, dInput || {}, { createdAt: fmtDraftTime(draft.at) }) +
          (restoredVehicle ? '' : '') +
          '<div class="alert alert-ai mt-3">' + UI.icon('clock') +
          '<div>这是本次会话上次生成的诊断结果（' + fmtDraftTime(draft.at) +
          '）。如需重新诊断，修改表单后再次点击「开始诊断」。</div></div>' +
          '<div class="row-wrap mt-3 no-print"><button class="btn btn-outline" id="diag-clear-draft">' +
          UI.icon('refresh') + '清除并重新填写</button></div>' +
          '</div>';
      } else if (draft && (draft.status === 'cancelled' || draft.status === 'failed')) {
        restored = '<div class="card">' + UI.empty('alert', '上次诊断未成功',
          '上一次诊断被取消或失败，可修改表单后重新发起') + '</div>';
      }
      var resultBox = '<div id="diag-result">' + restored + '</div>';

      var side = '<div class="stack">' +
        '<div class="card">' + UI.cardHead('诊断能力说明', '', '', 'alert') +
          '<ul class="steps">' +
            '<li>诊断结果包含现象归纳、候选原因、判断依据、检查项、知识库引用与处理建议。</li>' +
            '<li>演示模式使用本地规则，结论可能与实际不符，<b>必须由检修人员确认</b>。</li>' +
            '<li>真实模式需自行配置接口，本平台不内置任何大模型密钥。</li>' +
            '<li>诊断记录保存在本机浏览器，可随时查询与删除。</li>' +
          '</ul>' +
        '</div>' +
        '<div class="card">' + UI.cardHead('最近诊断', '', '<a class="btn btn-sm btn-ghost" href="#/diagnosis?tab=history">全部</a>', 'clock') +
          (s.diagnoses().length ? '<div class="list">' + s.diagnoses().slice(-3).reverse().map(function (d) {
            return '<div class="list-item"><div class="li-main">' +
              '<div class="li-title"><a href="#/diagnosis/' + d.id + '">' + UI.esc(d.symptom.slice(0, 18)) + '</a></div>' +
              '<div class="li-sub"><span>' + UI.esc(d.vehicleCode) + '</span><span>' + UI.esc(d.system) + '</span><span>' + UI.relTime(d.createdAt) + '</span></div>' +
              '</div><div class="li-side">' + (d.mode === 'demo' ? '<span class="chip chip-demo">演示</span>' : '<span class="chip chip-ai">AI</span>') + '</div></div>';
          }).join('') + '</div>' : '<p class="fs-sm muted">暂无诊断记录</p>') +
        '</div>' +
      '</div>';

      return '<section class="stack" id="page-diagnosis">' + tabs + modeAlert +
        '<div class="grid cols-main">' +
          '<div class="stack">' + form + resultBox + '</div>' + side +
        '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-diagnosis');
      if (!page) return;
      if (ctx.query.tab === 'history') { mountHistory(page); return; }

      var form = page.querySelector('#diag-form');
      var vehicleSel = form.querySelector('[name="vehicleId"]');
      var typeSel = form.querySelector('[name="vehicleType"]');
      var resultBox = page.querySelector('#diag-result');

      vehicleSel.addEventListener('change', function () {
        var v = store().vehicleById(vehicleSel.value);
        if (v) typeSel.value = v.type;
        persistFormInput();
      });

      /* 表单变更即保存输入草稿：即使没点诊断就切走，回来输入仍在 */
      function persistFormInput() {
        saveDraft({ input: UI.formData(form), result: null, status: 'typing', at: Date.now() });
      }
      ['input', 'change'].forEach(function (evt) {
        form.addEventListener(evt, function (e) {
          if (e.target && e.target.id === 'diag-submit') return;
          persistFormInput();
        });
      });

      var clearBtn = page.querySelector('#diag-clear-draft');
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          clearDraft();
          form.reset();
          resultBox.innerHTML = '<div class="card">' + UI.empty('spark', '还没有诊断结果', '填写上方表单并点击「开始诊断」，结果会展示在这里') + '</div>';
          UI.toast('已清除上次诊断草稿', 'ok');
        });
      }

      page.querySelector('#diag-reset').addEventListener('click', function () {
        clearDraft();
        form.reset();
        resultBox.innerHTML = '<div class="card">' + UI.empty('spark', '还没有诊断结果', '填写上方表单并点击「开始诊断」，结果会展示在这里') + '</div>';
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var data = UI.formData(form);
        var errors = {};
        if (!data.vehicleId) errors.vehicleId = '请选择车辆';
        if (!data.system) errors.system = '请选择所属系统';
        if (!String(data.symptom || '').trim()) errors.symptom = '请填写故障现象';
        if (!data.occurredAt) errors.occurredAt = '请选择发生时间';
        UI.clearErrors(form);
        if (Object.keys(errors).length) { UI.setErrors(form, errors); return; }

        var btn = page.querySelector('#diag-submit');
        var cancelBtn = page.querySelector('#diag-cancel');
        btn.disabled = true;
        btn.innerHTML = UI.icon('refresh') + '分析中…';
        /* P0-3：真实接口调用期间允许取消（演示模式瞬间返回，按钮不显示） */
        var cfgNow = store().state.settings.ai || {};
        var realMode = !!(cfgNow.enabled && cfgNow.endpoint && cfgNow.model);
        if (realMode && cancelBtn) { cancelBtn.disabled = false; cancelBtn.style.display = ''; }

        /* 进度提示：显示阶段 + 倒计时，超时自动降级后必定被结果替换，
           杜绝"分析中…"永久停留。 */
        var pageTimeout = timeoutMs(cfgNow);
        var progress = { n: 0, timer: null, deadline: Date.now() + pageTimeout };
        function paintProgress() {
          var left = Math.max(0, Math.ceil((progress.deadline - Date.now()) / 1000));
          var stage = realMode
            ? '正在调用大模型 · 检索知识库并生成候选原因'
            : '正在匹配知识库条目并生成候选原因';
          resultBox.innerHTML = '<div class="card"><div class="empty"><span class="em-icon">' + UI.icon('spark') + '</span>' +
            '<b>正在分析故障现象</b><p>' + stage + '</p>' +
            (realMode ? '<p class="fs-xs muted">最多等待 ' + Math.round(pageTimeout / 1000) +
              ' 秒，超时将自动回退本地推理 · 剩余 ' + left + 's</p>' : '') +
            '</div></div>';
        }
        paintProgress();
        if (realMode) progress.timer = setInterval(paintProgress, 1000);
        function stopProgress() { if (progress.timer) { clearInterval(progress.timer); progress.timer = null; } }

        var vehicle = store().vehicleById(data.vehicleId);
        var input = {
          vehicleId: data.vehicleId,
          vehicleCode: vehicle ? vehicle.code : '',
          vehicleType: data.vehicleType || (vehicle ? vehicle.type : ''),
          system: data.system,
          symptom: String(data.symptom).trim(),
          occurredAt: data.occurredAt,
          description: data.description || ''
        };

        /* v3.0 埋点：命中率统计 + 未命中回流（FR-06） */
        var hitList = store().searchKb(input.system + ' ' + input.symptom, '全部');
        var missLogged = false;
        store().metricSearch(hitList.length > 0);
        if (!hitList.length) {
          var mm = store().logMiss(input.symptom, input.system, (S.Auth.me() || {}).id);
          if (mm) {
            missLogged = true;
            S.Audit.write('检索未命中', 'kbMiss', mm.id, '—',
              input.system + ' · ' + input.symptom.slice(0, 24) + ' · 已进入未命中清单', '成功');
          }
        }
        store().metricDiagnosis();

        /* P0-3：controller 供用户取消；callAi 内部另设硬超时 */
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var aiState = {};
        function resetButtons() {
          stopProgress();
          btn.disabled = false;
          btn.innerHTML = UI.icon('spark') + '开始诊断';
          if (cancelBtn) { cancelBtn.disabled = true; cancelBtn.style.display = 'none'; }
        }
        if (cancelBtn) {
          cancelBtn.onclick = function () {
            if (controller) controller.abort();
            stopProgress();
            cancelBtn.disabled = true;
            btn.disabled = false;
            btn.innerHTML = UI.icon('spark') + '开始诊断';
            saveDraft({ input: input, result: null, status: 'cancelled', at: Date.now() });
            resultBox.innerHTML = '<div class="card"><div class="empty">' +
              '<span class="em-icon">' + UI.icon('alert') + '</span><b>诊断已取消</b>' +
              '<p>本次调用已中断，未产生费用或诊断记录。可重新发起。</p></div></div>';
          };
        }

        runDiagnosis(input, { controller: controller, _state: aiState }).then(function (result) {
          resetButtons();
          window.__lastDiagnosis = { input: input, result: result };
          saveDraft({ input: input, result: result, status: 'done', at: Date.now() });

          resultBox.innerHTML = '<div class="card">' +
            UI.cardHead('诊断结果', '请结合现场检查确认，勿直接作为处置依据', '', 'spark') +
            renderResult(result, input, { createdAt: UI.nowLocal().replace('T', ' ') }) +
            (missLogged
              ? '<div class="alert alert-warn mt-3">' + UI.icon('alert') +
                '<div><b>知识库未命中，已记入未命中清单</b><p>本次现象未匹配到已发布条目，' +
                '该查询已回流至「运营中心 · 未命中清单」，由技术质量主管决定是否补充条目。</p></div></div>'
              : '') +
            '<div class="row-wrap mt-4 no-print">' +
              '<button class="btn btn-primary" id="diag-save">' + UI.icon('check') + '保存诊断记录</button>' +
              '<button class="btn btn-outline" id="diag-to-fault">' + UI.icon('alert') + '生成故障记录</button>' +
              '<button class="btn btn-outline" id="diag-to-task">' + UI.icon('clipboard') + '创建检修任务</button>' +
            '</div>' +
          '</div>';

          page.querySelector('#diag-save').addEventListener('click', function () {
            var d = store().saveDiagnosis({
              vehicleId: input.vehicleId,
              vehicleCode: input.vehicleCode,
              vehicleType: input.vehicleType,
              system: input.system,
              symptom: input.symptom,
              occurredAt: input.occurredAt,
              description: input.description,
              mode: result.mode,
              model: result.model,
              result: result
            });
            UI.toast('诊断记录已保存', 'ok');
            Router.go('/diagnosis/' + d.data.id);
          });

          page.querySelector('#diag-to-fault').addEventListener('click', function () {
            var f = store().createFault({
              vehicleId: input.vehicleId,
              system: input.system,
              symptom: input.symptom,
              description: input.description,
              occurredAt: input.occurredAt.replace('T', ' '),
              severity: result.confidence === '较高' ? '高' : '中',
              status: '待处理',
              source: 'AI诊断'
            });
            if (f.ok) {
              UI.toast('已生成故障记录 ' + f.data.code, 'ok');
              Router.go('/vehicles/' + input.vehicleId + '?tab=faults');
            } else {
              UI.toast('生成失败：' + JSON.stringify(f.errors), 'err');
            }
          });

          page.querySelector('#diag-to-task').addEventListener('click', function () {
            Router.go('/tasks?new=1&vehicle=' + input.vehicleId);
          });
        }).catch(function (err) {
          resetButtons();
          /* 仅"用户主动取消"会走到这里（超时已在 runDiagnosis 内降级走 then），
             onclick 已渲染「已取消」，此处不再覆盖。 */
          if (err && err.name === 'AbortError') return;
          saveDraft({ input: input, result: null, status: 'failed', at: Date.now() });
          resultBox.innerHTML = '<div class="card"><div class="empty">' +
            '<span class="em-icon">' + UI.icon('alert') + '</span><b>诊断失败</b><p>' + UI.esc(err.message) + '</p>' +
            '<p class="fs-xs muted">请检查接口地址、模型名与密钥，或切换到演示模式验证流程。</p></div></div>';
        });
      });
    }
  };

  /* ---------------- 历史记录 ---------------- */
  function historyView(s) {
    var q = filter.q.trim().toLowerCase();
    var list = s.diagnoses().filter(function (d) {
      if (filter.system !== '全部' && d.system !== filter.system) return false;
      if (filter.mode !== '全部' && d.mode !== filter.mode) return false;
      if (filter.vehicle !== '全部' && d.vehicleId !== filter.vehicle) return false;
      if (!q) return true;
      return [d.code, d.vehicleCode, d.system, d.symptom, d.description].join(' ').toLowerCase().indexOf(q) > -1;
    }).slice().reverse();

    var vehicleOpts = [{ value: '全部', label: '全部车辆' }].concat(s.vehicles().map(function (v) {
      return { value: v.id, label: v.code };
    }));

    var toolbar = '<div class="toolbar">' +
      '<div class="field grow"><label for="dq">关键词</label><input class="input" id="dq" placeholder="车辆编号 / 故障现象"></div>' +
      '<div class="field"><label for="dsys">系统</label><select class="select" id="dsys">' +
        ['全部'].concat(CGStore.SYSTEMS).map(function (x) { return '<option>' + x + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="dmode">模式</label><select class="select" id="dmode">' +
        ['全部', '演示', 'AI'].map(function (x) { return '<option>' + x + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="dveh">车辆</label><select class="select" id="dveh">' +
        vehicleOpts.map(function (o) { return '<option value="' + o.value + '">' + UI.esc(o.label) + '</option>'; }).join('') + '</select></div>' +
      '<a class="btn btn-primary" href="#/diagnosis">' + UI.icon('plus') + '新建诊断</a>' +
      '</div>';

    var rows = list.map(function (d) {
      var causes = (d.result && d.result.causes) || [];
      return '<tr class="is-clickable" data-href="#/diagnosis/' + d.id + '">' +
        '<td class="mono">' + UI.esc(d.code) + '</td>' +
        '<td><b>' + UI.esc(d.symptom) + '</b><div class="fs-xs muted">' + UI.esc(d.vehicleCode) + ' · ' + UI.esc(d.system) + '</div></td>' +
        '<td>' + (d.mode === 'demo' ? '<span class="chip chip-demo">演示</span>' : '<span class="chip chip-ai">AI</span>') + '</td>' +
        '<td>' + causes.length + ' 项</td>' +
        '<td class="fs-sm">' + UI.esc(d.createdAt) + '</td>' +
        '<td class="col-actions">' +
          '<button class="btn btn-sm btn-ghost" data-act="view" data-id="' + d.id + '">详情</button>' +
          '<button class="btn btn-sm btn-ghost" data-act="del" data-id="' + d.id + '" style="color:#ff9aa3">删除</button>' +
        '</td></tr>';
    }).join('');

    return '<div class="stack">' + toolbar +
      '<div class="row-wrap" style="justify-content:space-between"><span class="result-count">共 <b>' + list.length + '</b> 条诊断记录</span>' +
        '<span class="fs-xs muted">诊断记录保存在本机浏览器</span></div>' +
      '<div class="card pad-0">' +
      (list.length
        ? '<div class="table-wrap"><table class="table"><thead><tr><th>编号</th><th>故障现象 / 车辆</th><th>模式</th><th>候选原因</th><th>时间</th><th class="col-actions">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : UI.empty('spark', '暂无诊断记录', '完成一次诊断后点击「保存诊断记录」即可归档')) +
      '</div></div>';
  }

  function mountHistory(page) {
    var q = page.querySelector('#dq');
    var sys = page.querySelector('#dsys');
    var mode = page.querySelector('#dmode');
    var veh = page.querySelector('#dveh');
    var box = page.querySelector('.stack');

    function refresh() {
      // 仅重建列表区域，保持焦点在筛选控件上
      var listBox = box.querySelector('.card.pad-0');
      var wrapper = document.createElement('div');
      wrapper.innerHTML = historyView(store());
      var newList = wrapper.querySelector('.card.pad-0');
      var countEl = box.querySelector('.result-count');
      var newCount = wrapper.querySelector('.result-count');
      if (listBox && newList) listBox.innerHTML = newList.innerHTML;
      if (countEl && newCount) countEl.innerHTML = newCount.innerHTML;
      bindRows();
    }

    function bindRows() {
      box.querySelectorAll('tr[data-href]').forEach(function (tr) {
        tr.addEventListener('click', function (e) {
          if (e.target.closest('[data-act]')) return;
          Router.go(tr.getAttribute('data-href').replace('#', ''));
        });
      });
      box.querySelectorAll('[data-act]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          var id = btn.getAttribute('data-id');
          var act = btn.getAttribute('data-act');
          if (act === 'view') Router.go('/diagnosis/' + id);
          if (act === 'del') {
            UI.confirm({
              title: '删除诊断记录',
              message: '删除后不可恢复，关联的车辆档案中也不再显示该诊断。',
              confirmText: '确认删除', danger: true
            }).then(function (ok) {
              if (!ok) return;
              store().deleteDiagnosis(id);
              UI.toast('诊断记录已删除', 'ok');
              Router.render();
            });
          }
        });
      });
    }

    q.addEventListener('input', UI.debounce(function () { filter.q = q.value; refresh(); }, 160));
    sys.addEventListener('change', function () { filter.system = sys.value; refresh(); });
    mode.addEventListener('change', function () { filter.mode = mode.value; refresh(); });
    veh.addEventListener('change', function () { filter.vehicle = veh.value; refresh(); });
    bindRows();
  }

  /* ---------------- 详情 ---------------- */
  var DiagnosisDetailPage = {
    nav: 'diagnosis',
    title: function (ctx) {
      var d = store().diagnosisById(ctx.params.id);
      return d ? '诊断 ' + d.code : '诊断详情';
    },
    subtitle: '诊断结果、知识库引用与后续动作',

    render: function (ctx) {
      var s = store();
      var d = s.diagnosisById(ctx.params.id);
      if (!d) return '<div class="card">' + UI.empty('alert', '诊断记录不存在', '可能已被删除', '<a class="btn btn-primary mt-3" href="#/diagnosis?tab=history">返回历史记录</a>') + '</div>';

      var vehicle = s.vehicleById(d.vehicleId);
      var input = {
        vehicleId: d.vehicleId, vehicleCode: d.vehicleCode, vehicleType: d.vehicleType,
        system: d.system, symptom: d.symptom, occurredAt: d.occurredAt, description: d.description
      };

      var hero = '<div class="detail-hero">' +
        '<span class="dh-avatar">' + UI.icon('spark') + '</span>' +
        '<div class="grow"><h2>' + UI.esc(d.symptom) +
          (d.mode === 'demo' ? '<span class="chip chip-demo">演示</span>' : '<span class="chip chip-ai">AI</span>') + '</h2>' +
          '<div class="dh-sub">' + UI.esc(d.code) + ' · ' + UI.esc(d.vehicleCode) + ' · ' + UI.esc(d.system) +
          ' · ' + UI.esc(d.createdAt) + '</div></div>' +
        '<div class="dh-actions">' +
          (vehicle ? '<a class="btn btn-sm btn-outline" href="#/vehicles/' + vehicle.id + '">车辆档案</a>' : '') +
          '<button class="btn btn-sm btn-outline" data-act="to-fault">生成故障记录</button>' +
          '<button class="btn btn-sm btn-outline" data-act="to-task">创建检修任务</button>' +
          '<button class="btn btn-sm btn-danger" data-act="del">删除</button>' +
        '</div>' +
      '</div>';

      var info = '<div class="card">' + UI.cardHead('诊断录入信息', '', '', 'file') +
        '<dl class="kv-grid">' +
          '<div class="kv"><dt>车辆编号</dt><dd class="mono">' + UI.esc(d.vehicleCode) + '</dd></div>' +
          '<div class="kv"><dt>车辆类型</dt><dd>' + UI.esc(d.vehicleType || '—') + '</dd></div>' +
          '<div class="kv"><dt>所属系统</dt><dd>' + UI.esc(d.system) + '</dd></div>' +
          '<div class="kv"><dt>发生时间</dt><dd class="mono">' + UI.esc(String(d.occurredAt).replace('T', ' ')) + '</dd></div>' +
          '<div class="kv"><dt>诊断模式</dt><dd>' + (d.mode === 'demo' ? '本地规则推理（演示）' : '大模型 · ' + UI.esc(d.model || '')) + '</dd></div>' +
          '<div class="kv"><dt>记录编号</dt><dd class="mono">' + UI.esc(d.code) + '</dd></div>' +
        '</dl>' +
        (d.description ? '<div class="divider"></div><div class="fs-sm muted">补充描述</div>' +
          '<p class="fs-sm dim mt-2" style="line-height:1.75">' + UI.esc(d.description) + '</p>' : '') +
      '</div>';

      return '<section class="stack" id="page-diagnosis-detail">' +
        UI.pageBack('#/diagnosis?tab=history', '返回诊断历史') +
        hero +
        '<div class="grid cols-main">' +
          '<div class="card">' + UI.cardHead('诊断结果', '', '<button class="btn btn-sm btn-outline" data-act="print">' + UI.icon('print') + '导出 PDF</button>', 'spark') +
            '<div id="saved-result">' +
              renderResult(Object.assign({}, d.result, { mode: d.mode, model: d.model }), input, { createdAt: d.createdAt }) +
            '</div>' +
          '</div>' +
          '<div class="stack">' + info + '</div>' +
        '</div></section>';
    },

    mount: function (ctx, root) {
      var page = root.querySelector('#page-diagnosis-detail');
      if (!page) return;
      var d = store().diagnosisById(ctx.params.id);
      if (!d) return;

      page.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        if (act === 'del') {
          UI.confirm({
            title: '删除诊断记录 ' + d.code,
            message: '删除后不可恢复。', confirmText: '确认删除', danger: true
          }).then(function (ok) {
            if (!ok) return;
            store().deleteDiagnosis(d.id);
            UI.toast('诊断记录已删除', 'ok');
            Router.go('/diagnosis?tab=history');
          });
        }
        if (act === 'to-fault') {
          var f = store().createFault({
            vehicleId: d.vehicleId, system: d.system, symptom: d.symptom,
            description: d.description, occurredAt: d.occurredAt.replace('T', ' '),
            severity: '中', status: '待处理', source: 'AI诊断', diagnosisId: d.id
          });
          if (f.ok) {
            UI.toast('已生成故障记录 ' + f.data.code, 'ok');
            Router.go('/vehicles/' + d.vehicleId + '?tab=faults');
          }
        }
        if (act === 'to-task') Router.go('/tasks?new=1&vehicle=' + d.vehicleId);
        if (act === 'print') {
          UI.printHtml('诊断报告 ' + d.code, page.querySelector('#saved-result').innerHTML);
        }
      });
    }
  };

  global.Pages = global.Pages || {};
  global.Pages.diagnosis = DiagnosisPage;
  global.Pages.diagnosisDetail = DiagnosisDetailPage;
  global.DiagnosisEngine = { run: runDiagnosis, demo: buildDemoResult };
})(typeof window !== 'undefined' ? window : globalThis);
