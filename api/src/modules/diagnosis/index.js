/* diagnosis — AI 诊断调用记录、采纳率统计与失败兜底 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId } = api;

  api.route('POST', '/api/diagnosis', 'diagnosis:run', async (ctx) => {
    const b = ctx.body || {};
    if (!b.system || !b.symptom) return sendJson(ctx.res, 400, { error: '系统与故障现象为必填项' });
    const id = newId('D');
    const t = now();
    await db.run(
      'INSERT INTO diagnoses (id, at, fault_id, system, symptom, result_json, confidence, adopted, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [id, t, b.faultId || '', b.system, String(b.symptom).slice(0, 500),
        JSON.stringify(b.result || {}), Number(b.confidence) || 0, 0, ctx.user.name, t, t]
    );
    await ctx.audit({ action: 'AI 诊断记录', target: 'diagnosis', targetId: id, after: b.system + ' · ' + String(b.symptom).slice(0, 40) });
    sendJson(ctx.res, 201, { data: { id, at: t, confidence: Number(b.confidence) || 0 } });
  });

  api.route('GET', '/api/diagnosis', 'diagnosis:run', async (ctx) => {
    const rows = await db.all('SELECT * FROM diagnoses ORDER BY at DESC LIMIT 200');
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });

  api.route('POST', '/api/diagnosis/:id/adopt', 'diagnosis:run', async (ctx) => {
    const row = await db.get('SELECT * FROM diagnoses WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '诊断记录不存在' });
    const adopted = (ctx.body || {}).adopted === false ? 0 : 1;
    await db.run('UPDATE diagnoses SET adopted = ?, updated_at = ? WHERE id = ?', [adopted, now(), row.id]);
    await ctx.audit({ action: '诊断采纳标记', target: 'diagnosis', targetId: row.id, after: adopted ? '已采纳' : '未采纳' });
    sendJson(ctx.res, 200, { ok: true, adopted: !!adopted });
  });

  api.route('GET', '/api/diagnosis/stats', 'report:view', async (ctx) => {
    const total = await db.get('SELECT COUNT(*) AS n FROM diagnoses');
    const adopted = await db.get('SELECT COUNT(*) AS n FROM diagnoses WHERE adopted = 1');
    const failed = await db.get("SELECT COUNT(*) AS n FROM diagnoses WHERE result_json LIKE '%\"error\"%'");
    const n = Number(total.n) || 0;
    sendJson(ctx.res, 200, {
      total: n,
      adopted: Number(adopted.n) || 0,
      failed: Number(failed.n) || 0,
      adoptionRate: n ? Math.round((Number(adopted.n) / n) * 1000) / 10 : 0
    });
  });
};
