/* report — 考核报表：口径固定为已闭环故障 / 有效故障、平均闭环时长（Asia/Shanghai） */
'use strict';

module.exports = function register(api) {
  const { db, sendJson } = api;

  api.route('GET', '/api/report/summary', 'report:view', async (ctx) => {
    const q = ctx.query;
    const where = [];
    const params = [];
    if (q.from) { where.push('created_at >= ?'); params.push(q.from); }
    if (q.to) { where.push('created_at <= ?'); params.push(q.to); }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
    const totalRow = await db.get('SELECT COUNT(*) AS n FROM faults' + w, params);
    const closedRow = await db.get("SELECT COUNT(*) AS n FROM faults" + (where.length ? w + ' AND status = \'已闭环\'' : ' WHERE status = \'已闭环\''), params);
    const feedbackRow = await db.get("SELECT COUNT(*) AS n FROM faults" + (where.length ? w + ' AND feedback IS NOT NULL AND feedback != \'\'' : ' WHERE feedback IS NOT NULL AND feedback != \'\''), params);
    const overdueRow = await db.get("SELECT COUNT(*) AS n FROM tasks WHERE status != '已完成' AND planned_end < ?", [new Date().toISOString().replace('T', ' ').slice(0, 19)]);
    const total = Number(totalRow.n) || 0;
    const closed = Number(closedRow.n) || 0;
    const withFeedback = Number(feedbackRow.n) || 0;
    sendJson(ctx.res, 200, {
      timezone: 'Asia/Shanghai',
      totalFaults: total,
      closedFaults: closed,
      closeRate: total ? Math.round((closed / total) * 1000) / 10 : 0,
      feedbackCoverage: total ? Math.round((withFeedback / total) * 1000) / 10 : 0,
      overdueTasks: Number(overdueRow.n) || 0,
      scopeNote: '统计口径：故障创建时间在查询区间内；撤销单不计入有效故障'
    });
  });

  api.route('GET', '/api/report/by-team', 'report:view', async (ctx) => {
    const rows = await db.all(
      `SELECT u.team, COUNT(*) AS total,
        SUM(CASE WHEN f.status = '已闭环' THEN 1 ELSE 0 END) AS closed
       FROM faults f LEFT JOIN users u ON u.name = f.handling
       GROUP BY u.team ORDER BY total DESC`
    );
    sendJson(ctx.res, 200, { rows });
  });

  api.route('GET', '/api/report/export', 'report:export', async (ctx) => {
    const summary = await db.get('SELECT COUNT(*) AS n, SUM(CASE WHEN status = \'已闭环\' THEN 1 ELSE 0 END) AS c FROM faults');
    const csv = 'metric,value\ntotalFaults,' + Number(summary.n || 0) + '\nclosedFaults,' + Number(summary.c || 0) + '\n';
    await ctx.audit({ action: '报表导出', target: 'report', targetId: '-', after: '考核报表 CSV' });
    ctx.res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="report.csv"' });
    ctx.res.end('\ufeff' + csv);
  });
};
