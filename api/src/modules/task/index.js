/* task — 派工、状态流转、检查清单 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId, todayPrefix, mapTask } = api;

  api.route('GET', '/api/tasks', 'task:view', async (ctx) => {
    const rows = await db.all(
      `SELECT t.*, v.code AS vehicle_code FROM tasks t
       LEFT JOIN vehicles v ON v.id = t.vehicle_id
       ORDER BY t.planned_start DESC`
    );
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapTask) });
  });

  api.route('POST', '/api/tasks', 'task:write', async (ctx) => {
    const b = ctx.body || {};
    if (!b.vehicleId || !b.title) return sendJson(ctx.res, 400, { error: '车辆与任务标题为必填项' });
    const vehicle = await db.get('SELECT id FROM vehicles WHERE id = ? OR code = ?', [b.vehicleId, b.vehicleId]);
    if (!vehicle) return sendJson(ctx.res, 400, { error: '车辆不存在' });
    const cnt = await db.get('SELECT COUNT(*) AS n FROM tasks');
    const code = 'T-' + todayPrefix() + String(Number(cnt.n) + 1).padStart(3, '0');
    const id = newId('T');
    const t = now();
    await db.run(
      `INSERT INTO tasks (id, code, vehicle_id, title, type, priority, status, assignee,
        planned_start, planned_end, completed_at, checklist, conclusion, report,
        related_fault_code, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, code, vehicle.id, b.title, b.type || '月检', b.priority || '中', '待处理',
        b.assignee || '', b.plannedStart || t, b.plannedEnd || t, null,
        JSON.stringify(b.checklist || []), '', '', b.relatedFaultCode || null, t, t]
    );
    await ctx.audit({ action: '任务派工', target: 'task', targetId: id, after: code });
    const row = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    sendJson(ctx.res, 201, { data: mapTask(row) });
  });

  api.route('PATCH', '/api/tasks/:id/status', 'task:execute', async (ctx) => {
    const row = await db.get('SELECT * FROM tasks WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '任务不存在' });
    const status = String((ctx.body || {}).status || '');
    if (['待处理', '进行中', '已完成'].indexOf(status) === -1) return sendJson(ctx.res, 400, { error: '状态只能是 待处理 / 进行中 / 已完成' });
    const t = now();
    await db.run('UPDATE tasks SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?',
      [status, status === '已完成' ? t : null, t, row.id]);
    await ctx.audit({ action: '任务状态变更', target: 'task', targetId: row.id, before: row.status, after: status });
    const updated = await db.get('SELECT * FROM tasks WHERE id = ?', [row.id]);
    sendJson(ctx.res, 200, { data: mapTask(updated) });
  });

  api.route('PATCH', '/api/tasks/:id/checklist', 'task:execute', async (ctx) => {
    const row = await db.get('SELECT * FROM tasks WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '任务不存在' });
    const b = ctx.body || {};
    if (!Array.isArray(b.checklist)) return sendJson(ctx.res, 400, { error: 'checklist 必须是数组' });
    await db.run('UPDATE tasks SET checklist = ?, conclusion = ?, updated_at = ? WHERE id = ?',
      [JSON.stringify(b.checklist), b.conclusion || row.conclusion, now(), row.id]);
    await ctx.audit({ action: '检查清单更新', target: 'task', targetId: row.id, after: b.checklist.length + ' 项' });
    const updated = await db.get('SELECT * FROM tasks WHERE id = ?', [row.id]);
    sendJson(ctx.res, 200, { data: mapTask(updated) });
  });
};
