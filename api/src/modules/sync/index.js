/* sync — 离线队列批量上传：服务端为准的版本冲突裁决 + 能力校验 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, can } = api;

  const CAP_FOR = {
    'fault:create': 'fault:report',
    'fault:feedback': 'fault:feedback',
    'fault:close': 'fault:close',
    'task:status': 'task:execute',
    'task:checklist': 'task:execute',
    'diagnosis:save': 'diagnosis:run',
    'kb:draft': 'kb:draft'
  };

  function opName(item) {
    const t = String(item.objectType || '');
    const p = item.payload || {};
    if (t === 'fault') {
      if (p.actualCause) return 'fault:feedback';
      if (p.value === '已闭环' || p.status === '已闭环') return 'fault:close';
      return 'fault:create';
    }
    if (t === 'task') return p.checklist ? 'task:checklist' : 'task:status';
    if (t === 'diagnosis') return 'diagnosis:save';
    if (t === 'kb') return 'kb:draft';
    return '';
  }

  async function applyOne(item, name, ctx) {
    const p = item.payload || {};
    if (name === 'fault:create') {
      if (!p.vehicleId || !p.system || !p.symptom) return { status: 'rejected', reason: '缺少车辆/系统/现象' };
      const v = await db.get('SELECT id FROM vehicles WHERE id = ? OR code = ?', [p.vehicleId, p.vehicleId]);
      if (!v) return { status: 'rejected', reason: '车辆不存在' };
      const cnt = await db.get('SELECT COUNT(*) AS n FROM faults');
      const id = api.newId('F');
      const code = 'F-' + api.todayPrefix() + String(Number(cnt.n) + 1).padStart(3, '0');
      await db.run(
        `INSERT INTO faults (id, code, vehicle_id, system, symptom, description, occurred_at, severity,
          status, source, handling, feedback, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, code, v.id, p.system, p.symptom, p.description || '', p.occurredAt || now(),
          p.severity || '中', p.status || '待处理', p.source || '司机报修', '', null, now(), now()]
      );
      return { status: 'ok', objectId: id, code };
    }
    if (name === 'fault:feedback' || name === 'fault:close') {
      const row = await db.get('SELECT * FROM faults WHERE id = ?', [item.objectId]);
      if (!row) return { status: 'rejected', reason: '故障单不存在' };
      if (p.serverUpdatedAt && row.updated_at !== p.serverUpdatedAt) {
        return { status: 'conflict', field: p.field || 'status', serverValue: row.status, clientValue: p.value };
      }
      if (name === 'fault:feedback') {
        if (!p.actualCause) return { status: 'rejected', reason: '缺少实际原因' };
        await db.run('UPDATE faults SET feedback = ?, updated_at = ? WHERE id = ?',
          [JSON.stringify({ actualCause: p.actualCause, kbId: p.kbId || '', kbCode: p.kbCode || '', adopted: p.adopted !== false, note: p.note || '', at: now(), by: ctx.user.name }), now(), row.id]);
      } else {
        if (!row.feedback) return { status: 'rejected', reason: '未回填不得闭环' };
        await db.run("UPDATE faults SET status = '已闭环', closed_at = ?, updated_at = ? WHERE id = ?", [now(), now(), row.id]);
      }
      return { status: 'ok', objectId: row.id };
    }
    if (name === 'task:status' || name === 'task:checklist') {
      const row = await db.get('SELECT * FROM tasks WHERE id = ?', [item.objectId]);
      if (!row) return { status: 'rejected', reason: '任务不存在' };
      if (p.serverUpdatedAt && row.updated_at !== p.serverUpdatedAt) {
        return { status: 'conflict', field: p.field || 'status', serverValue: row.status, clientValue: p.value };
      }
      if (name === 'task:status') {
        const status = String(p.value || p.status || '');
        if (['待处理', '进行中', '已完成'].indexOf(status) === -1) return { status: 'rejected', reason: '状态不合法' };
        await db.run('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?', [status, now(), row.id]);
      } else {
        if (!Array.isArray(p.checklist)) return { status: 'rejected', reason: 'checklist 必须是数组' };
        await db.run('UPDATE tasks SET checklist = ?, conclusion = ?, updated_at = ? WHERE id = ?',
          [JSON.stringify(p.checklist), p.conclusion || row.conclusion, now(), row.id]);
      }
      return { status: 'ok', objectId: row.id };
    }
    if (name === 'diagnosis:save') {
      const id = api.newId('D');
      await db.run(
        'INSERT INTO diagnoses (id, at, fault_id, system, symptom, result_json, confidence, adopted, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [id, now(), p.faultId || '', p.system || '', String(p.symptom || '').slice(0, 500),
          JSON.stringify(p.result || {}), Number(p.confidence) || 0, 0, ctx.user.name, now(), now()]
      );
      return { status: 'ok', objectId: id };
    }
    if (name === 'kb:draft') {
      if (!p.system || !p.name || !p.symptom || !p.handling) return { status: 'rejected', reason: '知识条目必填项缺失' };
      const id = api.newId('K');
      await db.run(
        `INSERT INTO kb (id, code, system, name, symptom, causes, checks, handling, scope, refs, tags,
          kb_status, author, version) VALUES (?,?,?,?,?,?,?,?,?,?,?,'草稿',?,1)`,
        [id, p.code || id, p.system, p.name, p.symptom, JSON.stringify(p.causes || []), JSON.stringify(p.checks || []),
          p.handling, p.scope || '', JSON.stringify(p.refs || []), JSON.stringify(p.tags || []), ctx.user.name]
      );
      return { status: 'ok', objectId: id };
    }
    return { status: 'rejected', reason: '不支持的对象类型：' + item.objectType };
  }

  api.route('POST', '/api/sync/batch', 'home:view', async (ctx) => {
    const items = (ctx.body || {}).items;
    if (!Array.isArray(items)) return sendJson(ctx.res, 400, { error: 'items 必须是数组' });
    if (items.length > 200) return sendJson(ctx.res, 413, { error: '单次最多同步 200 项' });
    const results = [];
    for (const item of items) {
      const name = opName(item);
      const cap = CAP_FOR[name];
      if (!cap || !can(ctx.user.role, cap)) {
        results.push({ id: item.id, status: 'rejected', reason: '无权限：' + (cap || '未知操作') });
        continue;
      }
      try {
        const r = await applyOne(item, name, ctx);
        results.push(Object.assign({ id: item.id }, r));
        await api.writeAudit(ctx, {
          action: '离线同步', target: item.objectType, targetId: item.objectId || r.objectId || '-',
          result: r.status === 'ok' ? '成功' : r.status, after: name
        });
      } catch (e) {
        results.push({ id: item.id, status: 'rejected', reason: e.message });
      }
    }
    sendJson(ctx.res, 200, {
      total: results.length,
      ok: results.filter((r) => r.status === 'ok').length,
      conflict: results.filter((r) => r.status === 'conflict').length,
      rejected: results.filter((r) => r.status === 'rejected').length,
      results
    });
  });
};
