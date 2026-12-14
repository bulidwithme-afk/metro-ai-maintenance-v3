/* =========================================================
   v3.0 生产化验收测试（Node 运行，无需浏览器）
   覆盖 PRD v3.0 的 AC-01 ~ AC-10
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

const store = CGStore.create(globalThis.localStorage);
S.init(store);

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
function section(t) { console.log('\n' + t); }
function auditCount() { return (store.state.audit || []).length; }
function lastAudit() { const a = store.state.audit; return a[a.length - 1] || {}; }

/* =========================================================
   AC-01 登录：停用 / 锁定 / Token
   ========================================================= */
section('[AC-01] 账号登录与锁定');

test('种子 8 个账号，其中 1 个停用', () => {
  assert.strictEqual(store.state.users.length, 8);
  const off = store.state.users.filter((u) => u.status === '停用');
  assert.strictEqual(off.length, 1);
  assert.strictEqual(off[0].account, 'wk009');
});

test('停用账号登录被拒绝且写审计', () => {
  const before = auditCount();
  const r = S.Auth.login('wk009', 'Mro@2026');
  assert.strictEqual(r.ok, false);
  assert.ok(/停用/.test(r.error), '错误信息应说明停用，实际：' + r.error);
  assert.strictEqual(auditCount(), before + 1);
  assert.strictEqual(lastAudit().result, '拒绝');
});

test('不存在的工号登录被拒绝', () => {
  const r = S.Auth.login('nobody999', 'x');
  assert.strictEqual(r.ok, false);
  assert.ok(/不存在/.test(r.error));
});

test('密码错误累计 5 次后锁定 15 分钟', () => {
  const u = store.userByAccount('wk003');
  assert.strictEqual(u.lockedUntil, null, '该账号初始未锁定');
  let last = null;
  for (let i = 1; i <= 5; i++) last = S.Auth.login('wk003', 'wrong-pass');
  assert.strictEqual(last.ok, false);
  assert.ok(/锁定/.test(last.error), '第 5 次应提示锁定，实际：' + last.error);
  const locked = store.userByAccount('wk003');
  assert.ok(locked.lockedUntil, '应写入 lockedUntil');
});

test('锁定期间即使密码正确也拒绝', () => {
  const r = S.Auth.login('wk003', 'Mro@2026');
  assert.strictEqual(r.ok, false);
  assert.ok(/锁定/.test(r.error), '实际：' + r.error);
});

test('正常登录返回 token / 8 小时有效期 / 首登改密标记', () => {
  const r = S.Auth.login('eng001', 'Mro@2026');
  assert.strictEqual(r.ok, true);
  assert.ok(S.Auth.session.token, '应下发 token');
  const hours = (S.Auth.session.expireAt - Date.now()) / 3600000;
  assert.ok(hours > 7.9 && hours <= 8.01, '有效期应 ≤8 小时，实际 ' + hours.toFixed(2));
  assert.strictEqual(r.mustChange, true, '种子账号首次登录需改密');
});

test('密码强度校验：过短 / 无数字 / 两次不一致', () => {
  assert.strictEqual(S.Auth.changePassword('Mro@2026', 'abc1', 'abc1').ok, false);
  assert.strictEqual(S.Auth.changePassword('Mro@2026', 'abcdefgh', 'abcdefgh').ok, false);
  assert.strictEqual(S.Auth.changePassword('Mro@2026', 'Mro@2026', 'Mro@2026').ok, false);
});

test('改密成功后 mustChange 清除，改回原密码不影响后续用例', () => {
  const r = S.Auth.changePassword('Mro@2026', 'Mro@2026x', 'Mro@2026x');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(S.Auth.me().mustChange, false);
  assert.strictEqual(S.Auth.changePassword('Mro@2026x', 'Mro@2026', 'Mro@2026').ok, true);
});

/* =========================================================
   AC-02 越权 403 + 审计留痕
   ========================================================= */
section('[AC-02] 能力矩阵与 403 拦截');

test('检修工人的能力项严格少于系统管理员', () => {
  S.Auth.login('wk001', 'Mro@2026');
  const worker = S.Guard.caps().length;
  S.Auth.login('admin001', 'Mro@2026');
  const admin = S.Guard.caps().length;
  assert.ok(worker < admin, '工人 ' + worker + ' 应少于管理员 ' + admin);
  assert.strictEqual(admin, Object.keys(S.Guard.CAPS).length, '管理员应拥有全部能力');
});

test('检修工人无审核权限，require 返回 403 并写审计', () => {
  S.Auth.login('wk001', 'Mro@2026');
  assert.strictEqual(S.Guard.can('kb:review'), false);
  const before = auditCount();
  const r = S.Guard.require('kb:review');
  assert.strictEqual(r.ok, false);
  assert.ok(/403/.test(r.error), '错误信息应含 403，实际：' + r.error);
  assert.strictEqual(auditCount(), before + 1);
  const a = lastAudit();
  assert.strictEqual(a.action, '越权拦截');
  assert.strictEqual(a.result, '403 拒绝');
});

test('检修工程师无账号管理与备份权限', () => {
  S.Auth.login('eng001', 'Mro@2026');
  assert.strictEqual(S.Guard.can('user:manage'), false);
  assert.strictEqual(S.Guard.can('backup:manage'), false);
  assert.strictEqual(S.Guard.can('settings:data'), false);
  assert.strictEqual(S.Guard.can('kb:draft'), true);
});

test('技术/质量主管可审核但不可管理账号', () => {
  S.Auth.login('qc001', 'Mro@2026');
  assert.strictEqual(S.Guard.can('kb:review'), true);
  assert.strictEqual(S.Guard.can('report:export'), true);
  assert.strictEqual(S.Guard.can('user:manage'), false);
});

/* =========================================================
   AC-03 / AC-04 知识库状态机
   ========================================================= */
section('[AC-03] 知识库状态机（起草→审核→发布→停用）');

let newKbId = null;

test('起草生成草稿并自动编号', () => {
  const r = store.kbDraft({
    system: '制动', name: '单元制动机不缓解（测试）',
    symptom: '单元制动机不缓解，闸瓦抱死',
    causes: ['停放制动未缓解', '缓解风缸压力不足'],
    checks: ['检查停放制动施加状态', '测量缓解风缸压力'],
    handling: '先确认停放制动已缓解，再排查缓解风缸与管路',
    scope: '2 号线', refs: '检修规程 BRK-04', tags: ['制动', '抱死'],
    author: '李振国'
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.kb_status, '草稿');
  assert.ok(/^KB-BRK-/.test(r.data.code), '编号应带系统前缀，实际 ' + r.data.code);
  newKbId = r.data.id;
});

test('草稿不可直接审核，须先提交', () => {
  const r = store.kbReview(newKbId, '王敏', true);
  assert.strictEqual(r.ok, false);
  assert.ok(/待审核/.test(r.error));
});

test('提交后进入待审核', () => {
  assert.strictEqual(store.kbSubmit(newKbId).ok, true);
  assert.strictEqual(store.kbById(newKbId).kb_status, '待审核');
});

test('起草人不能审核自己的条目', () => {
  const r = store.kbReview(newKbId, '李振国', true);
  assert.strictEqual(r.ok, false);
  assert.ok(/自己起草/.test(r.error), '实际：' + r.error);
});

test('退回必须填理由，退回后回到草稿', () => {
  assert.strictEqual(store.kbReview(newKbId, '王敏', false, '').ok, false);
  const r = store.kbReview(newKbId, '王敏', false, '处置步骤缺少复测环节');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(store.kbById(newKbId).kb_status, '草稿');
  assert.ok(store.kbById(newKbId).draftReason);
});

test('他人审核通过后发布并记录审核人', () => {
  store.kbSubmit(newKbId);
  const r = store.kbReview(newKbId, '王敏', true);
  assert.strictEqual(r.ok, true);
  const k = store.kbById(newKbId);
  assert.strictEqual(k.kb_status, '已发布');
  assert.strictEqual(k.reviewedBy, '王敏');
  assert.ok(k.publishedAt);
});

test('已发布条目禁止修改编号', () => {
  const r = store.kbUpdate(newKbId, { code: 'KB-BRK-999' });
  assert.strictEqual(r.ok, false);
  assert.ok(/编号/.test(r.error));
});

section('[AC-04] 停用后立即退出检索与诊断');

test('停用必须填原因', () => {
  assert.strictEqual(store.kbDisable(newKbId, '').ok, false);
});

test('停用后不再出现在检索结果中', () => {
  assert.ok(store.searchKb('闸瓦抱死', '制动').length >= 1, '停用前应能检索到');
  const r = store.kbDisable(newKbId, '与 BRK-02 重复，合并处理');
  assert.strictEqual(r.ok, true);
  const hits = store.searchKb('闸瓦抱死', '制动');
  assert.ok(!hits.some((k) => k.id === newKbId), '停用条目不应再被检索到');
  assert.strictEqual(store.kbById(newKbId).kb_status, '已停用');
});

test('待审核 / 草稿条目不可停用', () => {
  const d = store.kbDraft({ system: '车门', name: '临时草稿', symptom: 'x' });
  const r = store.kbDisable(d.data.id, '测试');
  assert.strictEqual(r.ok, false);
  assert.ok(/已发布/.test(r.error));
});

test('检索只返回已发布条目', () => {
  const all = store.searchKb('', '全部');
  assert.ok(all.length > 0);
  assert.ok(all.every((k) => k.kb_status === '已发布'), '检索结果必须全为已发布');
});

/* =========================================================
   AC-05 诊断回填拦截故障闭环
   ========================================================= */
section('[AC-05] 无回填不得闭环');

test('未回填诊断的故障闭环被拦截', () => {
  const f = store.state.faults.filter((x) => x.status !== '已闭环' && !x.feedback)[0];
  assert.ok(f, '应存在未回填的未闭环故障');
  const r = store.closeFault(f.id, { note: '已处理' });
  assert.strictEqual(r.ok, false);
  assert.ok(/回填/.test(r.error), '实际：' + r.error);
});

test('回填缺少实际原因被拒绝', () => {
  const f = store.state.faults.filter((x) => x.status !== '已闭环' && !x.feedback)[0];
  assert.strictEqual(store.saveFaultFeedback(f.id, { actualCause: '' }).ok, false);
});

test('回填后闭环成功并记录闭环时间', () => {
  const f = store.state.faults.filter((x) => x.status !== '已闭环' && !x.feedback)[0];
  const kb = store.searchKb(f.symptom, f.system)[0] || store.state.kb[0];
  const fb = store.saveFaultFeedback(f.id, {
    actualCause: '缓解风缸压力不足', kbId: kb.id, adopted: true, note: '更换缓解风缸密封'
  });
  assert.strictEqual(fb.ok, true, fb.error || '');
  assert.strictEqual(fb.data.feedback.kbCode, kb.code, '回填应记录知识条目编号而非 id');
  const r = store.closeFault(f.id, { note: '已更换密封并复测' });
  assert.strictEqual(r.ok, true);
  const after = store.faultById(f.id);
  assert.strictEqual(after.status, '已闭环');
  assert.ok(after.closedAt, '应记录 closedAt');
});

/* =========================================================
   AC-06 / AC-07 离线队列与冲突
   ========================================================= */
section('[AC-06] 离线暂存与恢复同步');

test('离线写入进入待上传队列', () => {
  const t = store.state.tasks.filter((x) => x.status !== '已完成')[0];
  const q = S.Sync.enqueue({ op: 'update', objectType: 'tasks', objectId: t.id, payload: { field: 'progress', value: 60 } });
  assert.strictEqual(q.state, '待上传');
  assert.strictEqual(q.offlineCreated, true);
  assert.ok(S.Sync.pending().some((x) => x.id === q.id));
});

test('恢复网络后队列同步完成', () => {
  const r = store.flushOffline();
  assert.ok(r.ok >= 1, '应至少同步 1 条，实际 ' + r.ok);
  assert.ok(S.Sync.pending().length === 0, '待上传队列应清空');
});

section('[AC-07] 冲突留痕待裁决');

test('服务端已变更时生冲突而非覆盖', () => {
  const f = store.state.faults.filter((x) => x.status !== '已闭环')[0];
  store.pushOffline({
    op: 'update', objectType: 'faults', objectId: f.id,
    payload: { field: 'status', value: '处理中', serverUpdatedAt: '2000-01-01 00:00' }
  });
  const before = store.state.conflicts.length;
  const r = store.flushOffline();
  assert.strictEqual(r.conflict, 1, '应产生 1 条冲突');
  assert.strictEqual(store.state.conflicts.length, before + 1);
  const c = store.state.conflicts[store.state.conflicts.length - 1];
  assert.strictEqual(c.resolution, '待裁决');
  assert.ok(S.Sync.conflicts().some((x) => x.id === c.id));
});

test('裁决保留服务端时不覆盖服务端值', () => {
  const c = S.Sync.conflicts()[0];
  const srv = store.get(c.objectType, c.objectId);
  const origin = srv[c.field];
  const r = store.resolveConflict(c.id, 'server');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(store.get(c.objectType, c.objectId)[c.field], origin);
  assert.strictEqual(store.get('conflicts', c.id).resolution, '保留服务端');
});

/* =========================================================
   AC-08 备份恢复对账
   ========================================================= */
section('[AC-08] 备份与恢复对账');

let backupId = null;
let backupCounts = null;

test('创建备份，条数与实际一致', () => {
  const r = store.createBackup('测试全量备份', 'full');
  assert.strictEqual(r.ok, true);
  const b = r.data;
  backupId = b.id;
  backupCounts = Object.assign({}, b.counts);
  assert.strictEqual(b.counts.vehicles, store.state.vehicles.length);
  assert.strictEqual(b.counts.faults, store.state.faults.length);
  assert.strictEqual(b.counts.tasks, store.state.tasks.length);
  assert.strictEqual(b.counts.records, store.state.records.length);
  assert.strictEqual(b.counts.diagnoses, store.state.diagnoses.length);
  assert.strictEqual(b.counts.kb, store.state.kb.length);
  assert.strictEqual(b.payload.backups.length, 0, '备份内不应嵌套历史备份');
});

test('备份上限 30 份', () => {
  for (let i = 0; i < 35; i++) store.createBackup('压测 ' + i, 'increment');
  assert.ok(store.state.backups.length <= 30, '实际 ' + store.state.backups.length);
  // 找回被测备份（可能已被挤出）
  if (!store.get('backups', backupId)) {
    const r = store.createBackup('对账用备份', 'full');
    backupId = r.data.id;
    backupCounts = Object.assign({}, r.data.counts);
  }
});

test('确认码错误时拒绝恢复', () => {
  const r = store.restoreBackup(backupId, 'YES', '张启明');
  assert.strictEqual(r.ok, false);
  assert.ok(/RESTORE/.test(r.error));
});

test('恢复前自动生成快照', () => {
  const before = store.state.backups.length;
  const r = store.restoreBackup(backupId, 'RESTORE', '张启明');
  assert.strictEqual(r.ok, true);
  assert.ok(store.state.backups.length >= before + 1);
  const pre = store.state.backups.filter((b) => b.kind === 'pre-restore');
  assert.ok(pre.length >= 1, '应有恢复前快照');
});

test('六类数据条数对账全部一致', () => {
  const r = store.restoreBackup(backupId, 'RESTORE', '张启明');
  assert.strictEqual(r.ok, true);
  Object.keys(r.reconcile).forEach((k) => {
    const pair = r.reconcile[k];
    assert.strictEqual(pair[0], pair[1], k + ' 对账不一致：期望 ' + pair[0] + ' 实际 ' + pair[1]);
  });
  assert.deepStrictEqual(store.state.backups.filter((b) => b.kind !== 'pre-restore').length >= 1, true);
});

/* =========================================================
   AC-09 审计只追加
   ========================================================= */
section('[AC-09] 审计只追加');

test('数据层不暴露审计修改/删除接口', () => {
  ['updateAudit', 'deleteAudit', 'editAudit', 'removeAudit', 'clearAudit'].forEach((m) => {
    assert.strictEqual(typeof store[m], 'undefined', '不应存在 ' + m);
  });
});

test('审计条数只增不减', () => {
  const before = auditCount();
  S.Auth.login('admin001', 'Mro@2026');
  S.Audit.write('测试动作', 'test', 'T-1', 'a', 'b');
  assert.ok(auditCount() > before);
  const ids = store.state.audit.map((a) => a.id);
  assert.strictEqual(new Set(ids).size, ids.length, '审计 id 不应重复');
});

/* =========================================================
   AC-10 报表口径
   ========================================================= */
section('[AC-10] 考核报表口径');

test('报表字段齐全且比率在 0~100', () => {
  const month = String(store.state.faults[0].occurredAt).slice(0, 7);
  const r = store.report({ month: month });
  ['faultTotal', 'closed', 'closeRate', 'taskTotal', 'taskDone', 'onTimeRate',
    'avgHours', 'hitRate', 'adoptRate', 'overdue'].forEach((k) => {
    assert.ok(k in r, '缺少字段 ' + k);
  });
  assert.ok(r.closeRate >= 0 && r.closeRate <= 100, 'closeRate=' + r.closeRate);
  assert.ok(r.onTimeRate >= 0 && r.onTimeRate <= 100, 'onTimeRate=' + r.onTimeRate);
  assert.ok(r.hitRate >= 0 && r.hitRate <= 100, 'hitRate=' + r.hitRate);
  assert.ok(r.adoptRate >= 0 && r.adoptRate <= 100, 'adoptRate=' + r.adoptRate);
  assert.ok(Array.isArray(r.overdue));
});

test('闭环数不超过故障总数', () => {
  const month = String(store.state.faults[0].occurredAt).slice(0, 7);
  const r = store.report({ month: month });
  assert.ok(r.closed <= r.faultTotal, r.closed + ' > ' + r.faultTotal);
});

test('空月份不编造数据', () => {
  const r = store.report({ month: '1999-01' });
  assert.strictEqual(r.faultTotal, 0);
  assert.strictEqual(r.taskTotal, 0);
  assert.strictEqual(r.closeRate, 0);
  assert.strictEqual(r.avgHours, 0);
});

/* =========================================================
   补充：未命中清单 / 账号管理
   ========================================================= */
section('[补充] 未命中清单与账号管理');

test('同一现象重复未命中只累加次数', () => {
  const before = store.state.kbMiss.length;
  const a = store.logMiss('受电弓升不起（测试现象）', '牵引', 'U-003');
  assert.ok(a);
  store.logMiss('受电弓升不起（测试现象）', '牵引', 'U-003');
  assert.strictEqual(store.state.kbMiss.length, before + 1, '不应重复建单');
  const m = store.state.kbMiss.filter((x) => x.id === a.id)[0];
  assert.ok(m.count >= 2, '应累加命中次数，实际 ' + m.count);
});

test('未命中可标记为已扩充', () => {
  const m = store.state.kbMiss[store.state.kbMiss.length - 1];
  const r = store.setMissStatus(m.id, '已扩充');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(store.get('kbMiss', m.id).status, '已扩充');
});

test('重复工号无法新增账号', () => {
  const r = store.addUser({ account: 'eng001', name: '重复', role: '检修工人', team: '检修一班' });
  assert.strictEqual(r.ok, false);
  assert.ok(/已存在/.test(r.error));
});

test('新增账号默认启用且首登强制改密', () => {
  const r = store.addUser({ account: 'eng099', name: '测试工程师', role: '检修工程师', team: '检修一班' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.data.status, '启用');
  assert.strictEqual(r.data.mustChange, true);
});

test('停用账号后立即无法登录', () => {
  const u = store.userByAccount('eng099');
  assert.strictEqual(store.setUserStatus(u.id, '停用').ok, true);
  const r = S.Auth.login('eng099', 'Mro@2026');
  assert.strictEqual(r.ok, false);
  assert.ok(/停用/.test(r.error));
});

test('重置密码后再次强制改密并可解锁', () => {
  store.setUserStatus(store.userByAccount('wk003').id, '启用');
  const r = S.Auth.resetPassword(store.userByAccount('wk003').id, '张启明');
  assert.strictEqual(r.ok, true);
  const u = store.userByAccount('wk003');
  assert.strictEqual(u.mustChange, true);
  assert.strictEqual(u.lockedUntil, null);
  assert.strictEqual(S.Auth.login('wk003', 'Mro@2026').ok, true);
});

test('登出后能力矩阵为空', () => {
  S.Auth.logout();
  assert.strictEqual(S.Auth.isLoggedIn(), false);
  assert.deepStrictEqual(S.Guard.caps(), []);
  assert.strictEqual(S.Guard.can('home:view'), false);
});

/* =========================================================
   汇总
   ========================================================= */
console.log('\n' + '='.repeat(40));
console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
if (failures.length) {
  console.log('\n失败明细：');
  failures.forEach((f, i) => {
    console.log('\n[' + (i + 1) + '] ' + f.name);
    console.log(f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 4).join('\n') : f.err);
  });
  process.exit(1);
}
console.log('v3.0 验收测试全部通过');
