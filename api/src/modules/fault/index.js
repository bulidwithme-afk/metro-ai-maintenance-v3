/* fault — 报修、派工、诊断回填、闭环 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId, todayPrefix, mapFault, can } = api;

  api.route('GET', '/api/faults', 'fault:view', async (ctx) => {
    const rows = await db.all(
      `SELECT f.*, v.code AS vehicle_code FROM faults f
       LEFT JOIN vehicles v ON v.id = f.vehicle_id
       ORDER BY f.occurred_at DESC`
    );
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapFault) });
  });

  api.route('POST', '/api/faults', 'fault:report', async (ctx) => {
    const b = ctx.body || {};
    if (!b.vehicleId || !b.system || !b.symptom) return sendJson(ctx.res, 400, { error: '车辆、系统、故障现象为必填项' });
    const vehicle = await db.get('SELECT id FROM vehicles WHERE id = ? OR code = ?', [b.vehicleId, b.vehicleId]);
    if (!vehicle) return sendJson(ctx.res, 400, { error: '车辆不存在' });
    const cnt = await db.get('SELECT COUNT(*) AS n FROM faults');
    const code = 'F-' + todayPrefix() + String(Number(cnt.n) + 1).padStart(3, '0');
    const id = newId('F');
    const t = now();
    await db.run(
      `INSERT INTO faults (id, code, vehicle_id, system, symptom, description, occurred_at, severity,
        status, source, diagnosis_id, handling, feedback, closed_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, code, vehicle.id, b.system, b.symptom, b.description || '', b.occurredAt || t,
        b.severity || '中', '待处理', b.source || '现场报修', null, '', null, null, t, t]
    );
    await ctx.audit({ action: '故障上报', target: 'fault', targetId: id, after: code + ' · ' + b.symptom });
    const row = await db.get('SELECT f.*, v.code AS vehicle_code FROM faults f LEFT JOIN vehicles v ON v.id = f.vehicle_id WHERE f.id = ?', [id]);
    sendJson(ctx.res, 201, { data: mapFault(row) });
  });

  api.route('POST', '/api/faults/:id/assign', 'fault:assign', async (ctx) => {
    const row = await db.get('SELECT * FROM faults WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '故障单不存在' });
    const b = ctx.body || {};
    if (!b.assignee) return sendJson(ctx.res, 400, { error: '请指定接单人' });
    await db.run('UPDATE faults SET handling = ?, status = ?, updated_at = ? WHERE id = ?',
      ['已派工 · ' + b.assignee, '处理中', now(), row.id]);
    await ctx.audit({ action: '故障派工', target: 'fault', targetId: row.id, before: row.status, after: '处理中 · ' + b.assignee });
    const updated = await db.get('SELECT f.*, v.code AS vehicle_code FROM faults f LEFT JOIN vehicles v ON v.id = f.vehicle_id WHERE f.id = ?', [row.id]);
    sendJson(ctx.res, 200, { data: mapFault(updated) });
  });

  api.route('POST', '/api/faults/:id/feedback', 'fault:feedback', async (ctx) => {
    const row = await db.get('SELECT * FROM faults WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '故障单不存在' });
    const b = ctx.body || {};
    if (!b.actualCause || !String(b.actualCause).trim()) return sendJson(ctx.res, 400, { error: '请填写实际原因（诊断回填必填）' });
    let kbCode = b.kbCode || '';
    if (b.kbId) {
      const kb = await db.get('SELECT code FROM kb WHERE id = ?', [b.kbId]);
      if (kb) kbCode = kb.code;
    }
    const feedback = {
      actualCause: String(b.actualCause).trim(),
      kbId: b.kbId || '', kbCode,
      adopted: b.adopted == null ? true : !!b.adopted,
      note: b.note || '',
      at: now(), by: ctx.user.name
    };
    await db.run('UPDATE faults SET feedback = ?, updated_at = ? WHERE id = ?',
      [JSON.stringify(feedback), now(), row.id]);
    await ctx.audit({ action: '诊断回填', target: 'fault', targetId: row.id, after: '实际原因：' + feedback.actualCause });
    sendJson(ctx.res, 200, { data: feedback });
  });

  api.route('POST', '/api/faults/:id/close', 'fault:close', async (ctx) => {
    const row = await db.get('SELECT * FROM faults WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '故障单不存在' });
    if (row.status === '已闭环') return sendJson(ctx.res, 409, { error: '该故障已闭环' });
    if (!row.feedback) return sendJson(ctx.res, 400, { error: '无诊断回填不得闭环：请先完成回填（实际原因 + 采纳条目）' });
    const b = ctx.body || {};
    const t = now();
    await db.run('UPDATE faults SET status = ?, handling = ?, closed_at = ?, updated_at = ? WHERE id = ?',
      ['已闭环', b.note || row.handling || '处理完成并复测合格', t, t, row.id]);
    await ctx.audit({ action: '故障闭环', target: 'fault', targetId: row.id, before: row.status, after: '已闭环' });
    const updated = await db.get('SELECT * FROM faults WHERE id = ?', [row.id]);
    sendJson(ctx.res, 200, { data: mapFault(updated) });
  });
};
