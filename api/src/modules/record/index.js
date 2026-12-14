/* record — 检修记录查询、导出、删除（删除需主管权限并写审计） */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, mapTask, mapFault } = api;

  api.route('GET', '/api/records', 'record:view', async (ctx) => {
    const q = ctx.query;
    const where = [];
    const params = [];
    if (q.vehicleId) { where.push('vehicle_id = ?'); params.push(q.vehicleId); }
    if (q.from) { where.push('completed_at >= ?'); params.push(q.from); }
    if (q.to) { where.push('completed_at <= ?'); params.push(q.to); }
    const sql = 'SELECT * FROM tasks' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY completed_at DESC LIMIT 500';
    const rows = await db.all(sql, params);
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapTask) });
  });

  api.route('GET', '/api/records/export', 'record:export', async (ctx) => {
    const rows = await db.all('SELECT * FROM tasks ORDER BY completed_at DESC LIMIT 2000');
    const header = 'code,vehicle_id,title,status,assignee,completed_at,conclusion';
    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const csv = [header].concat(rows.map((r) => [r.code, r.vehicle_id, r.title, r.status, r.assignee, r.completed_at, r.conclusion].map(esc).join(','))).join('\n');
    await ctx.audit({ action: '检修记录导出', target: 'record', targetId: '-', after: rows.length + ' 条' });
    ctx.res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="records.csv"'
    });
    ctx.res.end('\ufeff' + csv);
  });

  api.route('GET', '/api/records/:id', 'record:view', async (ctx) => {
    const row = await db.get('SELECT * FROM tasks WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '检修记录不存在' });
    sendJson(ctx.res, 200, { data: mapTask(row) });
  });

  api.route('DELETE', '/api/records/:id', 'record:delete', async (ctx) => {
    const row = await db.get('SELECT * FROM tasks WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '检修记录不存在' });
    await db.run('UPDATE tasks SET status = ?, conclusion = ? WHERE id = ?', ['已撤销', '主管撤销', row.id]);
    await ctx.audit({ action: '检修记录撤销', target: 'record', targetId: row.id, before: row.status, after: '已撤销' });
    sendJson(ctx.res, 200, { ok: true });
  });
};
