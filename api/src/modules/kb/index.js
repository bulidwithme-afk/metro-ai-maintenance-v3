/* kb — 知识条目状态机（草稿→待审核→已发布→已停用）与检索、未命中清单 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId, mapKb, can } = api;

  const STATUSES = ['草稿', '待审核', '已发布', '已停用'];

  api.route('GET', '/api/kb', 'kb:view', async (ctx) => {
    const q = ctx.query;
    const status = q.status || '已发布';
    if (status === 'all' && !can(ctx.user.role, 'kb:review')) {
      await ctx.audit({ action: '越权拦截', target: 'api', targetId: 'cap:kb:review', result: '403 拒绝', after: '无权查看全部状态的知识条目' });
      return sendJson(ctx.res, 403, { error: '无权查看全部状态的知识条目（403）', cap: 'kb:review' });
    }
    if (status !== 'all' && STATUSES.indexOf(status) === -1) return sendJson(ctx.res, 400, { error: '状态不合法' });
    let sql = 'SELECT * FROM kb';
    const params = [];
    if (status !== 'all') { sql += ' WHERE kb_status = ?'; params.push(status); }
    sql += ' ORDER BY id';
    const rows = await db.all(sql, params);
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapKb) });
  });

  api.route('GET', '/api/kb/search', 'kb:view', async (ctx) => {
    const q = String(ctx.query.q || '').trim();
    const system = String(ctx.query.system || '').trim();
    let sql = "SELECT * FROM kb WHERE kb_status = '已发布'";
    const params = [];
    if (system && system !== '全部') { sql += ' AND system = ?'; params.push(system); }
    if (q) {
      // PostgreSQL 装了 pg_trgm 时用 ILIKE（可用 trigram 索引）；SQLite 用 LIKE。
      const op = db.dialect === 'postgres' ? 'ILIKE' : 'LIKE';
      sql += ' AND (name ' + op + ' ? OR symptom ' + op + ' ? OR handling ' + op + ' ? OR tags ' + op + ' ?)';
      const like = '%' + q + '%';
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY id LIMIT 20';
    const rows = await db.all(sql, params);
    if (ctx.query.log === '1') {
      await ctx.audit({ action: '知识检索', target: 'kb', targetId: '-', after: q || '（空）· 命中 ' + rows.length + ' 条' });
    }
    if (!rows.length && q) {
      await db.run('INSERT INTO kb_misses (id, at, system, symptom, actor, resolved) VALUES (?,?,?,?,?,0)',
        [newId('M'), now(), system || '', q.slice(0, 200), ctx.user.name]);
    }
    sendJson(ctx.res, 200, { total: rows.length, rows: rows.map(mapKb) });
  });

  api.route('POST', '/api/kb', 'kb:draft', async (ctx) => {
    const b = ctx.body || {};
    if (!b.system || !b.name || !b.symptom || !b.handling) {
      return sendJson(ctx.res, 400, { error: '系统、名称、现象、处置方法为必填项' });
    }
    const id = newId('K');
    const t = now();
    const code = b.code || ('KB-' + Date.now().toString(36).toUpperCase());
    const dup = await db.get('SELECT id FROM kb WHERE code = ?', [code]);
    if (dup) return sendJson(ctx.res, 409, { error: '知识编号已存在' });
    await db.run(
      `INSERT INTO kb (id, code, system, name, symptom, causes, checks, handling, scope, refs, tags,
        kb_status, author, reviewed_by, submitted_at, published_at, off_reason, off_by, off_at,
        review_note, version)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'草稿',?,NULL,NULL,NULL,NULL,NULL,NULL,'',1)`,
      [id, code, b.system, b.name, b.symptom, JSON.stringify(b.causes || []), JSON.stringify(b.checks || []),
        b.handling, b.scope || '', JSON.stringify(b.refs || []), JSON.stringify(b.tags || []), ctx.user.name]
    );
    await ctx.audit({ action: '知识起草', target: 'kb', targetId: id, after: code });
    sendJson(ctx.res, 201, { data: { id, code, kbStatus: '草稿' } });
  });

  api.route('POST', '/api/kb/import', 'kb:draft', async (ctx) => {
    const rows = (ctx.body || {}).rows;
    if (!Array.isArray(rows)) return sendJson(ctx.res, 400, { error: 'rows 必须是数组' });
    if (rows.length > 500) return sendJson(ctx.res, 413, { error: '单次最多导入 500 条' });
    const results = [];
    for (const b of rows) {
      if (!b.system || !b.name || !b.symptom || !b.handling) {
        results.push({ name: b.name || '', status: 'rejected', reason: '必填项缺失' });
        continue;
      }
      const code = b.code || ('KB-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase());
      const dup = await db.get('SELECT id FROM kb WHERE code = ?', [code]);
      if (dup) { results.push({ name: b.name, status: 'rejected', reason: '编号已存在' }); continue; }
      const id = newId('K');
      await db.run(
        `INSERT INTO kb (id, code, system, name, symptom, causes, checks, handling, scope, refs, tags,
          kb_status, author, reviewed_by, submitted_at, published_at, off_reason, off_by, off_at,
          review_note, version) VALUES (?,?,?,?,?,?,?,?,?,?,?,'草稿',?,NULL,NULL,NULL,NULL,NULL,NULL,'',1)`,
        [id, code, b.system, b.name, b.symptom, JSON.stringify(b.causes || []), JSON.stringify(b.checks || []),
          b.handling, b.scope || '', JSON.stringify(b.refs || []), JSON.stringify(b.tags || []), ctx.user.name]
      );
      results.push({ name: b.name, status: 'ok', id, code });
    }
    await ctx.audit({ action: '知识批量导入', target: 'kb', targetId: '-',
      after: results.filter((r) => r.status === 'ok').length + ' 条草稿待审核' });
    sendJson(ctx.res, 200, {
      total: results.length,
      ok: results.filter((r) => r.status === 'ok').length,
      rejected: results.filter((r) => r.status === 'rejected').length,
      results
    });
  });

  api.route('POST', '/api/kb/:id/submit', 'kb:submit', async (ctx) => {
    const row = await db.get('SELECT * FROM kb WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '知识条目不存在' });
    if (row.kb_status !== '草稿' && row.kb_status !== '待审核') {
      return sendJson(ctx.res, 409, { error: '仅草稿可提交审核，已发布条目不可重复提交' });
    }
    await db.run('UPDATE kb SET kb_status = ?, submitted_at = ? WHERE id = ?', ['待审核', now(), row.id]);
    await ctx.audit({ action: '知识提交审核', target: 'kb', targetId: row.id, before: row.kb_status, after: '待审核' });
    sendJson(ctx.res, 200, { ok: true, kbStatus: '待审核' });
  });

  api.route('POST', '/api/kb/:id/review', 'kb:review', async (ctx) => {
    const row = await db.get('SELECT * FROM kb WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '知识条目不存在' });
    if (row.kb_status !== '待审核') return sendJson(ctx.res, 409, { error: '仅待审核条目可审核' });
    const b = ctx.body || {};
    const decision = String(b.decision || '');
    if (['通过', '驳回'].indexOf(decision) === -1) return sendJson(ctx.res, 400, { error: '审核结论只能是 通过 / 驳回' });
    if (decision === '驳回' && !b.note) return sendJson(ctx.res, 400, { error: '驳回必须填写原因' });
    const next = decision === '通过' ? '已发布' : '草稿';
    await db.run('UPDATE kb SET kb_status = ?, reviewed_by = ?, review_note = ?, published_at = ?, version = ? WHERE id = ?',
      [next, ctx.user.name, b.note || '', decision === '通过' ? now() : null, Number(row.version || 1) + (decision === '通过' ? 1 : 0), row.id]);
    await ctx.audit({ action: '知识审核', target: 'kb', targetId: row.id, before: row.kb_status, after: next + ' · ' + decision });
    sendJson(ctx.res, 200, { ok: true, kbStatus: next });
  });

  api.route('POST', '/api/kb/:id/disable', 'kb:disable', async (ctx) => {
    const row = await db.get('SELECT * FROM kb WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '知识条目不存在' });
    if (row.kb_status === '已停用') return sendJson(ctx.res, 409, { error: '该条目已停用' });
    const reason = String((ctx.body || {}).reason || '');
    if (!reason) return sendJson(ctx.res, 400, { error: '停用必须填写原因' });
    // 条目 ID 与 code 一经发布不可变更，此处只改状态。
    await db.run('UPDATE kb SET kb_status = ?, off_reason = ?, off_by = ?, off_at = ? WHERE id = ?',
      ['已停用', reason, ctx.user.name, now(), row.id]);
    await ctx.audit({ action: '知识停用', target: 'kb', targetId: row.id, before: row.kb_status, after: '已停用 · ' + reason });
    sendJson(ctx.res, 200, { ok: true, kbStatus: '已停用' });
  });

  api.route('GET', '/api/kb/misses', 'kb:miss', async (ctx) => {
    const rows = await db.all('SELECT * FROM kb_misses ORDER BY at DESC LIMIT 200');
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });

  api.route('PATCH', '/api/kb/misses/:id', 'kb:miss', async (ctx) => {
    const row = await db.get('SELECT * FROM kb_misses WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '未命中记录不存在' });
    await db.run('UPDATE kb_misses SET resolved = 1, note = ? WHERE id = ?', [String((ctx.body || {}).note || ''), row.id]);
    await ctx.audit({ action: '未命中处理', target: 'kb_miss', targetId: row.id, after: '已处理' });
    sendJson(ctx.res, 200, { ok: true });
  });
};
