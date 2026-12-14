/* =========================================================
   generate-seed.cjs — 从 web 端 store.js 的种子函数导出后端种子数据
   用法：node api/scripts/generate-seed.cjs
   产物：api/migrations/seed.json
   说明：后端不直接依赖前端代码；仅在生成种子时复用一次，保证数据口径一致。
   ========================================================= */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const STORE = path.join(ROOT, 'assets', 'js', 'core', 'store.js');
const OUT = path.join(__dirname, '..', 'migrations', 'seed.json');

const CGStore = require(STORE);
const mem = { getItem: () => null, setItem: () => {}, removeItem: () => {}, length: 0 };
const state = CGStore.create(mem).state;

const pick = (o, keys) => {
  const out = {};
  keys.forEach((k) => { if (o[k] !== undefined) out[k] = o[k]; });
  return out;
};

const seed = {
  generatedAt: new Date().toISOString(),
  users: state.users.map((u) => pick(u, [
    'id', 'account', 'name', 'role', 'team', 'line', 'phone', 'status', 'mustChange'
  ])),
  vehicles: state.vehicles.map((v) => pick(v, [
    'id', 'code', 'type', 'line', 'depot', 'mileage', 'status', 'commissionedAt',
    'coachCount', 'remark', 'lastServiceAt', 'nextServiceDue', 'createdAt', 'updatedAt'
  ])),
  faults: state.faults.map((f) => pick(f, [
    'id', 'code', 'vehicleId', 'system', 'symptom', 'description', 'occurredAt',
    'severity', 'status', 'source', 'diagnosisId', 'handling', 'createdAt', 'updatedAt'
  ])),
  tasks: state.tasks.map((t) => pick(t, [
    'id', 'code', 'vehicleId', 'title', 'type', 'priority', 'status', 'assignee',
    'plannedStart', 'plannedEnd', 'completedAt', 'checklist', 'conclusion', 'report',
    'relatedFaultCode', 'createdAt', 'updatedAt'
  ])),
  kb: state.kb.map((k) => pick(k, [
    'id', 'code', 'system', 'name', 'symptom', 'causes', 'checks', 'handling',
    'scope', 'refs', 'tags', 'kb_status', 'author', 'reviewedBy', 'submittedAt',
    'publishedAt', 'offReason', 'offBy', 'offAt', 'reviewNote', 'version'
  ])),
  audit: (state.audit || []).map((a) => ({
    id: a.id,
    at: a.at,
    actor: a.user || a.actor || '系统',
    role: a.role || '',
    action: a.action,
    target: a.objectType || a.target || '',
    targetId: a.objectId || a.targetId || '',
    beforeVal: a.before || '',
    afterVal: a.after || '',
    result: a.result || '成功',
    ip: a.ip || '',
    ua: a.terminal || ''
  }))
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(seed, null, 2), 'utf8');

console.log('种子已生成：' + OUT);
console.log('  users=' + seed.users.length +
  ' vehicles=' + seed.vehicles.length +
  ' faults=' + seed.faults.length +
  ' tasks=' + seed.tasks.length +
  ' kb=' + seed.kb.length +
  ' (published=' + seed.kb.filter((k) => k.kb_status === '已发布').length + ')' +
  ' audit=' + seed.audit.length);
