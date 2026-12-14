/* vehicle — 车辆档案 CRUD */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId, mapVehicle } = api;

  api.route('GET', '/api/vehicles', 'vehicle:view', async (ctx) => {
    const rows = await db.all('SELECT * FROM vehicles ORDER BY code');
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapVehicle) });
  });

  api.route('POST', '/api/vehicles', 'vehicle:write', async (ctx) => {
    const b = ctx.body || {};
    const code = String(b.code || '').trim();
    if (!/^[A-Za-z0-9-]{3,16}$/.test(code)) return sendJson(ctx.res, 400, { error: '车辆编号需为 3-16 位字母、数字或短横线' });
    for (const f of ['type', 'line', 'depot']) {
      if (!b[f]) return sendJson(ctx.res, 400, { error: '缺少必填字段：' + f });
    }
    if (b.mileage != null && (!isFinite(Number(b.mileage)) || Number(b.mileage) < 0)) {
      return sendJson(ctx.res, 400, { error: '走行里程必须是非负数字' });
    }
    const exists = await db.get('SELECT id FROM vehicles WHERE code = ?', [code]);
    if (exists) return sendJson(ctx.res, 409, { error: '车辆编号已存在' });

    const id = newId('V');
    const t = now();
    await db.run(
      `INSERT INTO vehicles (id, code, type, line, depot, mileage, status, commissioned_at,
        coach_count, remark, last_service_at, next_service_due, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, code, b.type, b.line, b.depot, Number(b.mileage) || 0, b.status || '运营',
        b.commissionedAt || null, Number(b.coachCount) || 0, b.remark || '',
        null, null, t, t]
    );
    await ctx.audit({ action: '新增车辆', target: 'vehicle', targetId: id, after: code });
    const row = await db.get('SELECT * FROM vehicles WHERE id = ?', [id]);
    sendJson(ctx.res, 201, { data: mapVehicle(row) });
  });

  api.route('PUT', '/api/vehicles/:id', 'vehicle:write', async (ctx) => {
    const row = await db.get('SELECT * FROM vehicles WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '车辆不存在' });
    const b = ctx.body || {};
    const next = {
      type: b.type != null ? b.type : row.type,
      line: b.line != null ? b.line : row.line,
      depot: b.depot != null ? b.depot : row.depot,
      mileage: b.mileage != null ? Number(b.mileage) : row.mileage,
      status: b.status != null ? b.status : row.status,
      remark: b.remark != null ? b.remark : row.remark
    };
    await db.run(
      'UPDATE vehicles SET type = ?, line = ?, depot = ?, mileage = ?, status = ?, remark = ?, updated_at = ? WHERE id = ?',
      [next.type, next.line, next.depot, next.mileage, next.status, next.remark, now(), row.id]
    );
    await ctx.audit({ action: '编辑车辆', target: 'vehicle', targetId: row.id, before: row.status, after: next.status });
    const updated = await db.get('SELECT * FROM vehicles WHERE id = ?', [row.id]);
    sendJson(ctx.res, 200, { data: mapVehicle(updated) });
  });

  api.route('DELETE', '/api/vehicles/:id', 'vehicle:delete', async (ctx) => {
    const row = await db.get('SELECT * FROM vehicles WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '车辆不存在' });
    await db.run('DELETE FROM faults WHERE vehicle_id = ?', [row.id]);
    await db.run('DELETE FROM tasks WHERE vehicle_id = ?', [row.id]);
    await db.run('DELETE FROM vehicles WHERE id = ?', [row.id]);
    await ctx.audit({ action: '删除车辆', target: 'vehicle', targetId: row.id, before: row.code, after: '已删除（级联故障与任务）' });
    sendJson(ctx.res, 200, { ok: true, deleted: row.code });
  });
};
