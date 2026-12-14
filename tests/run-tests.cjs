/* 数据层与诊断引擎的自动化测试（Node 运行，无需浏览器） */
'use strict';

const path = require('path');
const assert = require('assert');

function memStorage() {
  const m = Object.create(null);
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; }
  };
}

const root = path.join(__dirname, '..');
const CGStore = require(path.join(root, 'web/assets/js/core/store.js'));
const UI = require(path.join(root, 'web/assets/js/core/ui.js'));
require(path.join(root, 'web/assets/js/pages/diagnosis.js'));
const Engine = globalThis.DiagnosisEngine;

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

console.log('\n[1] 种子数据与持久化');
const storage = memStorage();
const s = CGStore.create(storage);

test('演示数据标记为真', () => {
  assert.strictEqual(s.stats().demo, true);
});

test('种子数量正确', () => {
  const st = s.stats();
  assert.strictEqual(st.vehicleTotal, 8, '车辆 8');
  assert.strictEqual(st.faultTotal, 12, '故障 12');
  assert.strictEqual(st.taskTotal, 16, '任务 16');
  assert.strictEqual(st.kbTotal, 21, '知识库 21');
  assert.strictEqual(st.diagnosisTotal, 3, '诊断 3');
  assert.ok(st.recordsTotal >= 8, '记录由已完成任务生成，实际 ' + st.recordsTotal);
});

test('已完成任务与检修记录一一对应，无重复造数', () => {
  const done = s.tasks().filter((t) => t.status === '已完成');
  const recs = s.records();
  assert.strictEqual(recs.length, done.length, '记录数应等于已完成任务数');
  done.forEach((t) => {
    const r = s.recordOfTask(t.id);
    assert.ok(r, '任务 ' + t.code + ' 应有记录');
    assert.strictEqual(r.vehicleId, t.vehicleId);
  });
});

test('持久化后可重新加载', () => {
  const s2 = CGStore.create(storage);
  assert.strictEqual(s2.vehicles().length, 8);
  assert.strictEqual(s2.stats().demo, true);
});

console.log('\n[2] 车辆档案');
test('重复车辆编号被拒绝', () => {
  const res = s.createVehicle({
    code: 'CG-0101', type: 'A型车', line: '1号线', depot: '测试段',
    mileage: 100, status: '运营', commissionedAt: '2023-01-01'
  });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.code);
});

test('创建 / 编辑 / 查询车辆', () => {
  const c = s.createVehicle({
    code: 'cg-9901', type: 'A型车', line: '1号线', depot: '测试段',
    mileage: '1000', status: '运营', commissionedAt: '2023-01-01', coachCount: 6
  });
  assert.strictEqual(c.ok, true);
  assert.strictEqual(c.data.code, 'CG-9901', '编号统一大写');
  const v = s.vehicleByCode('cg-9901');
  assert.ok(v, '应按编号查询到');

  const u = s.updateVehicle(v.id, {
    code: 'CG-9901', type: 'B型车', line: '2号线', depot: '新段',
    mileage: '2000', status: '检修中', commissionedAt: '2023-01-01'
  });
  assert.strictEqual(u.ok, true);
  assert.strictEqual(s.vehicleById(v.id).type, 'B型车');
  assert.strictEqual(s.vehicleById(v.id).mileage, 2000);
});

test('未来投运日期被拒绝', () => {
  const res = s.createVehicle({
    code: 'CG-FUTURE', type: 'A型车', line: '1号线', depot: '测试段',
    mileage: 1, status: '运营', commissionedAt: '2999-01-01'
  });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.commissionedAt);
});

test('删除车辆级联删除关联数据', () => {
  const v = s.vehicleByCode('CG-0203');
  const before = s.vehicleRelations(v.id);
  assert.ok(before.tasks.length > 0);
  s.deleteVehicle(v.id);
  assert.strictEqual(s.vehicleById(v.id), null);
  assert.strictEqual(s.tasksOf(v.id).length, 0);
  assert.strictEqual(s.faultsOf(v.id).length, 0);
  assert.strictEqual(s.recordsOf(v.id).length, 0);
});

console.log('\n[3] 检修任务与记录');
test('任务必填校验', () => {
  const res = s.createTask({ title: '', type: '月检', status: '待处理' });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.vehicleId && res.errors.title && res.errors.assignee);
});

test('计划完成早于开始被拒绝', () => {
  const v = s.vehicles()[0];
  const res = s.createTask({
    vehicleId: v.id, title: '测试', type: '月检', status: '待处理',
    assignee: '张伟', plannedStart: '2026-05-10', plannedEnd: '2026-05-01'
  });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.plannedEnd);
});

test('创建任务自动生成检查清单', () => {
  const v = s.vehicles()[0];
  const res = s.createTask({
    vehicleId: v.id, title: '自动清单验证', type: '月检', status: '待处理',
    assignee: '李娜', plannedStart: '2026-05-01', plannedEnd: '2026-05-03'
  });
  assert.strictEqual(res.ok, true);
  assert.ok(res.data.checklist.length >= 5);
  assert.strictEqual(res.data.checklist[0].result, '未检');
});

test('完成任务生成记录，重复完成不重复生成', () => {
  const v = s.vehicles()[0];
  const t = s.createTask({
    vehicleId: v.id, title: '完成流程验证', type: '临修', status: '进行中',
    assignee: '王强', plannedStart: '2026-05-01', plannedEnd: '2026-05-02'
  }).data;
  t.checklist.forEach((c) => { c.result = '合格'; });

  const r1 = s.completeTask(t.id, { conclusion: '处理完成', report: '无遗留' });
  assert.strictEqual(r1.ok, true);
  assert.ok(r1.record.id);
  assert.strictEqual(s.recordOfTask(t.id).id, r1.record.id);

  const count1 = s.records().length;
  const r2 = s.completeTask(t.id, { conclusion: '再次完成', report: '' });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(s.records().length, count1, '记录数不应增加');
  assert.strictEqual(s.recordOfTask(t.id).handling, '再次完成');
});

test('完成任务自动闭环关联故障', () => {
  const v = s.vehicles()[0];
  const f = s.createFault({
    vehicleId: v.id, system: '车门', symptom: '测试故障：车门异响',
    occurredAt: '2026-05-01 08:00', severity: '中', status: '待处理'
  }).data;
  const t = s.createTask({
    vehicleId: v.id, title: '车门异响处理', type: '临修', status: '进行中',
    assignee: '赵敏', plannedStart: '2026-05-01', plannedEnd: '2026-05-02',
    relatedFaultCode: f.code
  }).data;
  t.checklist.forEach((c) => { c.result = '合格'; });
  s.completeTask(t.id, { conclusion: '更换密封条并调整，功能正常' });
  assert.strictEqual(s.faultById(f.id).status, '已闭环');
  assert.ok(s.faultById(f.id).handling.length > 0);
});

test('完成任务后记录与清单统计一致', () => {
  const v = s.vehicles()[1];
  const t = s.createTask({
    vehicleId: v.id, title: '统计一致性验证', type: '月检', status: '进行中',
    assignee: '刘洋', plannedStart: '2026-05-02', plannedEnd: '2026-05-03'
  }).data;
  t.checklist.forEach((c, i) => { c.result = i === 0 ? '不合格' : '合格'; });
  s.saveChecklist(t.id, t.checklist);
  const r = s.completeTask(t.id, { conclusion: '存在 1 项不合格' }).record;
  assert.strictEqual(r.itemTotal, t.checklist.length);
  assert.strictEqual(r.itemFail, 1);
  assert.strictEqual(r.result, '不合格');
});

test('编辑任务并把状态改为已完成也会生成记录', () => {
  const v = s.vehicles()[1];
  const t = s.createTask({
    vehicleId: v.id, title: '编辑归档验证', type: '月检', status: '待处理',
    assignee: '孙鹏', plannedStart: '2026-05-04', plannedEnd: '2026-05-05'
  }).data;
  assert.strictEqual(s.recordOfTask(t.id), null, '创建时不应有记录');
  const res = s.updateTask(t.id, {
    vehicleId: v.id, title: '编辑归档验证', type: '月检', status: '已完成',
    assignee: '孙鹏', plannedStart: '2026-05-04', plannedEnd: '2026-05-05'
  });
  assert.strictEqual(res.ok, true);
  assert.ok(s.recordOfTask(t.id), '应生成检修记录');
});

test('删除任务同时删除其检修记录', () => {
  const v = s.vehicles()[1];
  const t = s.createTask({
    vehicleId: v.id, title: '删除级联验证', type: '临修', status: '进行中',
    assignee: '周涛', plannedStart: '2026-05-04', plannedEnd: '2026-05-05'
  }).data;
  s.completeTask(t.id, { conclusion: '完成' });
  const rid = s.recordOfTask(t.id).id;
  s.deleteTask(t.id);
  assert.strictEqual(s.taskById(t.id), null);
  assert.strictEqual(s.recordById(rid), null);
});

console.log('\n[4] 统计口径');test('统计数字与原始数据一致', () => {
  const st = s.stats();
  const tasks = s.tasks();
  const pending = tasks.filter((t) => t.status === '待处理').length;
  const doing = tasks.filter((t) => t.status === '进行中').length;
  const done = tasks.filter((t) => t.status === '已完成').length;
  assert.strictEqual(st.taskPending, pending);
  assert.strictEqual(st.taskDoing, doing);
  assert.strictEqual(st.taskDone, done);
  assert.strictEqual(st.completionRate, Math.round((done / tasks.length) * 100));

  const faults = s.faults();
  assert.strictEqual(st.faultTotal, faults.length);
  assert.strictEqual(st.faultPending, faults.filter((f) => f.status === '待处理').length);
  assert.strictEqual(st.faultBySystem.reduce((a, b) => a + b.value, 0), faults.length);
  assert.strictEqual(st.months.length, 6);
});

console.log('\n[5] 知识库与诊断引擎');
test('知识库覆盖 7 个系统且各 3 条', () => {
  CGStore.SYSTEMS.forEach((sys) => {
    const n = s.kb().filter((k) => k.system === sys).length;
    assert.strictEqual(n, 3, sys + ' 应有 3 条，实际 ' + n);
  });
});

test('知识库搜索命中关键词', () => {
  const r = s.searchKb('轴温', '全部');
  assert.ok(r.length >= 1);
  assert.ok(r.some((k) => k.id === 'KB-BOG-01'));
  const r2 = s.searchKb('轴温', '车门');
  assert.strictEqual(r2.length, 0, '系统筛选应生效');
});

test('演示诊断返回完整结构并引用知识库', () => {
  const v = s.vehicles()[0];
  const input = {
    vehicleId: v.id, vehicleCode: v.code, vehicleType: v.type,
    system: '转向架', symptom: '轴箱温度偏高，运行中有异响，轴温报警',
    occurredAt: '2026-05-01 07:30', description: '同侧轴温 78℃，比另一侧高 15K'
  };
  const res = Engine.demo(input, s);
  assert.strictEqual(res.mode, 'demo');
  assert.ok(res.summary.indexOf('轴箱') > -1 || res.summary.length > 10);
  assert.ok(res.causes.length >= 1);
  assert.ok(res.checks.length >= 2);
  assert.ok(res.evidence.length >= 1);
  assert.ok(res.advice.length >= 1);
  assert.ok(res.refs.length >= 1);
  res.refs.forEach((id) => assert.ok(s.kbById(id), '引用条目应存在：' + id));
  res.causes.forEach((c) => {
    assert.ok(c.match >= 0 && c.match <= 100 && !isNaN(c.match), '匹配度合法');
  });
  assert.ok(res.causes.some((c) => c.kbId === 'KB-BOG-01'), '应命中轴箱轴承条目');
});

test('演示诊断对制动类现象命中制动知识库', () => {
  const v = s.vehicles()[0];
  const res = Engine.demo({
    vehicleId: v.id, vehicleCode: v.code, vehicleType: v.type,
    system: '制动', symptom: '制动缸压力波动，常用制动后不缓解，缓解迟缓',
    occurredAt: '2026-05-01 09:00', description: 'BCU 记录压力波动 ±40kPa'
  }, s);
  assert.ok(res.refs.some((id) => id.indexOf('KB-BRK') === 0), '应引用制动知识库：' + res.refs.join(','));
});

test('信息不足时不编造高置信度', () => {
  const v = s.vehicles()[0];
  const res = Engine.demo({
    vehicleId: v.id, vehicleCode: v.code, vehicleType: v.type,
    system: '牵引', symptom: '有点问题', occurredAt: '2026-05-01 09:00', description: ''
  }, s);
  assert.strictEqual(res.confidence, '较低', '置信度应为较低，实际 ' + res.confidence);
  res.causes.forEach((c) => {
    assert.ok(c.match <= 50, '缺少证据时匹配度不应超过 50%，实际 ' + c.match);
  });
});

console.log('\n[6] 导入导出');
test('导出后可完整导入', () => {
  const json = s.exportJSON();
  const s3 = CGStore.create(memStorage());
  const res = s3.importJSON(json);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(s3.vehicles().length, s.vehicles().length);
  assert.ok(s3.vehicleByCode('CG-9901'), '自定义车辆应被导入');
  assert.strictEqual(s3.tasks().length, s.tasks().length);
  assert.strictEqual(s3.stats().demo, false, '导入后应标记为业务数据');
});

test('非法 JSON 被拒绝', () => {
  const s4 = CGStore.create(memStorage());
  assert.strictEqual(s4.importJSON('{bad json').ok, false);
  assert.strictEqual(s4.importJSON('{"a":1}').ok, false);
});

console.log('\n[7] 清空数据保留知识库');
test('清空业务数据后知识库仍在', () => {
  const s5 = CGStore.create(memStorage());
  const kbCount = s5.kb().length;
  s5.clearAll();
  assert.strictEqual(s5.vehicles().length, 0);
  assert.strictEqual(s5.tasks().length, 0);
  assert.strictEqual(s5.kb().length, kbCount);
  assert.strictEqual(s5.stats().demo, false);
  assert.strictEqual(s5.stats().completionRate, 0, '空数据完成率为 0，不出现 NaN');
});

console.log('\n========================================');
console.log('通过 ' + passed + ' 项，失败 ' + failures.length + ' 项');
if (failures.length) {
  failures.forEach((f) => {
    console.log('\n--- ' + f.name + ' ---');
    console.log(f.err.stack);
  });
  process.exit(1);
}
console.log('全部测试通过');
