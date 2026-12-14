/* handover — 交接班：建立、接收、旁观查询 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId } = api;

  api.route('POST', '/api/handovers', 'handover:create', async (ctx) => {
    const b = ctx.body || {};
    if (!b.toUser || !b.line || !b.shift) {
      return sendJson(ctx.res, 400, { error: '交接对象、线路、班次为必填项' });
    }
    if (!Array.isArray(b.items)) return sendJson(ctx.res, 400, { error: '交接事项必须是数组' });
    const id = newId('H');
    const t = now();
    await db.run(
      'INSERT INTO handovers (id, at, from_user, to_user, line, shift, items_json, status, accepted_at, note) VALUES (?,?,?,?,?,?,?,\'待接收\',NULL,?)',
      [id, t, ctx.user.name, b.toUser, b.line, b.shift, JSON.stringify(b.items), b.note || '']
    );
    await ctx.audit({ action: '交接班建立', target: 'handover', targetId: id, after: b.line + ' · ' + b.shift + ' → ' + b.toUser });
    sendJson(ctx.res, 201, { data: { id, at: t, status: '待接收' } });
  });

  api.route('POST', '/api/handovers/:id/accept', 'handover:accept', async (ctx) => {
    const row = await db.get('SELECT * FROM handovers WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '交接单不存在' });
    if (row.status === '已接收') return sendJson(ctx.res, 409, { error: '该交接单已接收' });
    await db.run('UPDATE handovers SET status = ?, accepted_at = ?, note = ? WHERE id = ?',
      ['已接收', now(), String((ctx.body || {}).note || row.note || ''), row.id]);
    await ctx.audit({ action: '交接班接收', target: 'handover', targetId: row.id, before: row.status, after: '已接收' });
    sendJson(ctx.res, 200, { ok: true, status: '已接收' });
  });

  api.route('GET', '/api/handovers', 'handover:watch', async (ctx) => {
    const rows = await db.all('SELECT * FROM handovers ORDER BY at DESC LIMIT 200');
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });
};
