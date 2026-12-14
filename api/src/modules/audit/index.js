/* audit — 只读审计查询；写操作由 ctx.audit 统一追加 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson } = api;

  api.route('GET', '/api/audit', 'audit:view', async (ctx) => {
    const q = ctx.query;
    const where = [];
    const params = [];
    if (q.action) { where.push('action LIKE ?'); params.push('%' + q.action + '%'); }
    if (q.actor) { where.push('actor LIKE ?'); params.push('%' + q.actor + '%'); }
    if (q.from) { where.push('at >= ?'); params.push(q.from); }
    if (q.to) { where.push('at <= ?'); params.push(q.to); }
    const limit = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), 500);
    const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const totalRow = await db.get('SELECT COUNT(*) AS n FROM audit' + whereSql, params);
    const rows = await db.all(
      'SELECT * FROM audit' + whereSql + ' ORDER BY at DESC, id DESC LIMIT ' + limit, params
    );
    sendJson(ctx.res, 200, {
      total: Number(totalRow.n),
      limit,
      rows: rows.map((a) => ({
        id: a.id, at: a.at, actor: a.actor, role: a.role, action: a.action,
        target: a.target, targetId: a.target_id, before: a.before_val, after: a.after_val,
        result: a.result, ip: a.ip, ua: a.ua
      }))
    });
  });
};
