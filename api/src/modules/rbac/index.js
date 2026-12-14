/* rbac — 角色与能力矩阵下发、用户管理 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now } = api;

  api.route('GET', '/api/rbac/caps', 'home:view', async (ctx) => {
    const role = ctx.query.role || ctx.user.role;
    sendJson(ctx.res, 200, {
      role,
      caps: Object.keys(api.CAPS).filter((c) => api.can(role, c)),
      all: Object.keys(api.CAPS).length
    });
  });

  api.route('GET', '/api/rbac/users', 'user:manage', async (ctx) => {
    const rows = await db.all('SELECT id, account, name, role, team, line, phone, status, must_change, last_login FROM users ORDER BY account');
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });

  api.route('PATCH', '/api/rbac/users/:id/status', 'user:manage', async (ctx) => {
    const row = await db.get('SELECT * FROM users WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '账号不存在' });
    const status = String((ctx.body || {}).status || '');
    if (['启用', '停用'].indexOf(status) === -1) return sendJson(ctx.res, 400, { error: '状态只能是 启用 / 停用' });
    await db.run('UPDATE users SET status = ?, fails = 0, locked_until = NULL WHERE id = ?', [status, row.id]);
    await ctx.audit({ action: '账号状态变更', target: 'user', targetId: row.id, before: row.status, after: status });
    sendJson(ctx.res, 200, { ok: true, status });
  });

  api.route('POST', '/api/rbac/users/import', 'user:manage', async (ctx) => {
    const rows = (ctx.body || {}).rows;
    if (!Array.isArray(rows)) return sendJson(ctx.res, 400, { error: 'rows 必须是数组' });
    if (rows.length > 500) return sendJson(ctx.res, 413, { error: '单次最多导入 500 行' });
    const roles = ['检修工人', '检修工程师', '技术/质量主管', '系统管理员'];
    const results = [];
    for (const r of rows) {
      const account = String(r.account || '').trim();
      if (!/^[A-Za-z0-9_-]{3,20}$/.test(account)) { results.push({ account, status: 'rejected', reason: '工号格式不合法' }); continue; }
      if (roles.indexOf(r.role) === -1) { results.push({ account, status: 'rejected', reason: '角色不合法' }); continue; }
      const exists = await db.get('SELECT id FROM users WHERE account = ?', [account]);
      if (exists) { results.push({ account, status: 'rejected', reason: '工号已存在' }); continue; }
      const id = 'U-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      await db.run(
        `INSERT INTO users (id, account, name, role, team, line, phone, status, password_hash,
          must_change, fails, locked_until, last_login, created_at)
         VALUES (?,?,?,?,?,?,?,'启用',?,1,0,NULL,NULL,?)`,
        [id, account, String(r.name || account), r.role, r.team || '', r.line || '', r.phone || '',
          api.pwd.hash(process.env.DEFAULT_PWD || 'Mro@2026'), now()]
      );
      results.push({ account, status: 'ok', id });
    }
    await ctx.audit({ action: '账号批量导入', target: 'user', targetId: '-',
      after: results.filter((r) => r.status === 'ok').length + ' 成功 / ' + results.filter((r) => r.status === 'rejected').length + ' 失败' });
    sendJson(ctx.res, 200, {
      total: results.length,
      ok: results.filter((r) => r.status === 'ok').length,
      rejected: results.filter((r) => r.status === 'rejected').length,
      results
    });
  });

  api.route('POST', '/api/rbac/users/:id/reset-password', 'user:manage', async (ctx) => {
    const row = await db.get('SELECT * FROM users WHERE id = ?', [ctx.params.id]);
    if (!row) return sendJson(ctx.res, 404, { error: '账号不存在' });
    const pwd = String((ctx.body || {}).password || '');
    if (pwd.length < 8 || !/[A-Za-z]/.test(pwd) || !/\d/.test(pwd)) {
      return sendJson(ctx.res, 400, { error: '密码至少 8 位且同时包含字母与数字' });
    }
    await db.run('UPDATE users SET password_hash = ?, must_change = 1, fails = 0, locked_until = NULL WHERE id = ?',
      [api.pwd.hash(pwd), row.id]);
    await ctx.audit({ action: '重置密码', target: 'user', targetId: row.id, result: '成功', after: '下次登录强制改密' });
    sendJson(ctx.res, 200, { ok: true });
  });
};
