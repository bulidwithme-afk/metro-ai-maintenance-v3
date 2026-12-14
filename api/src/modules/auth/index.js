/* auth — 登录、会话、首登改密、锁定策略 */
'use strict';

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const TOKEN_HOURS = 8;

module.exports = function register(api) {
  const { db, pwd, jwt, secret, sendJson, now } = api;

  api.route('POST', '/api/auth/login', null, async (ctx) => {
    const body = ctx.body || {};
    const account = String(body.account || '').trim();
    const password = String(body.password || '');
    const user = await db.get('SELECT * FROM users WHERE account = ?', [account]);

    if (!user) {
      await ctx.audit({ actor: account || '未知', action: '登录', target: 'user', targetId: '-', result: '失败', after: '账号不存在' });
      return sendJson(ctx.res, 401, { error: '工号不存在，请核对后再试' });
    }
    if (user.status !== '启用') {
      await ctx.audit({ actor: user.name, role: user.role, action: '登录', target: 'user', targetId: user.id, result: '拒绝', after: '账号已停用' });
      return sendJson(ctx.res, 403, { error: '账号已停用，请联系管理员' });
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const mins = Math.ceil((new Date(user.locked_until) - Date.now()) / 60000);
      await ctx.audit({ actor: user.name, role: user.role, action: '登录', target: 'user', targetId: user.id, result: '拒绝', after: '账号锁定中，剩余 ' + mins + ' 分钟' });
      return sendJson(ctx.res, 423, { error: '账号已锁定，请 ' + mins + ' 分钟后重试或联系管理员解锁', lockedUntil: user.locked_until });
    }
    if (!pwd.verify(password, user.password_hash)) {
      const fails = Number(user.fails || 0) + 1;
      if (fails >= MAX_FAILS) {
        const until = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
        await db.run('UPDATE users SET fails = 0, locked_until = ? WHERE id = ?', [until, user.id]);
        await ctx.audit({ actor: user.name, role: user.role, action: '账号锁定', target: 'user', targetId: user.id, result: '锁定', after: '连续 5 次密码错误，锁定 15 分钟' });
        return sendJson(ctx.res, 423, { error: '连续 5 次密码错误，账号已锁定 15 分钟', lockedUntil: until });
      }
      await db.run('UPDATE users SET fails = ? WHERE id = ?', [fails, user.id]);
      await ctx.audit({ actor: user.name, role: user.role, action: '登录', target: 'user', targetId: user.id, result: '失败', after: '密码错误（第 ' + fails + ' 次）' });
      return sendJson(ctx.res, 401, { error: '密码错误，还可尝试 ' + (MAX_FAILS - fails) + ' 次' });
    }

    await db.run('UPDATE users SET fails = 0, locked_until = NULL, last_login = ? WHERE id = ?', [now(), user.id]);
    const token = jwt.sign(
      { sub: user.id, account: user.account, name: user.name, role: user.role },
      secret, TOKEN_HOURS * 3600
    );
    await ctx.audit({ actor: user.name, role: user.role, action: '登录', target: 'user', targetId: user.id, result: '成功', after: '登录成功' });
    sendJson(ctx.res, 200, {
      token,
      tokenType: 'Bearer',
      expireAt: Date.now() + TOKEN_HOURS * 3600 * 1000,
      mustChange: !!user.must_change,
      user: api.publicUser(user)
    });
  }, true);

  api.route('GET', '/api/auth/me', 'home:view', async (ctx) => {
    sendJson(ctx.res, 200, {
      user: api.publicUser(ctx.user),
      caps: Object.keys(api.CAPS).filter((c) => api.can(ctx.user.role, c))
    });
  });

  api.route('POST', '/api/auth/change-password', 'home:view', async (ctx) => {
    const body = ctx.body || {};
    const oldPwd = String(body.oldPassword || '');
    const newPwd = String(body.newPassword || '');
    if (!pwd.verify(oldPwd, ctx.user.password_hash)) return sendJson(ctx.res, 400, { error: '原密码不正确' });
    if (newPwd.length < 8) return sendJson(ctx.res, 400, { error: '密码至少 8 位' });
    if (!/[A-Za-z]/.test(newPwd) || !/\d/.test(newPwd)) return sendJson(ctx.res, 400, { error: '密码需同时包含字母与数字' });
    if (newPwd === oldPwd) return sendJson(ctx.res, 400, { error: '新密码不能与原密码相同' });

    await db.run('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?',
      [pwd.hash(newPwd), ctx.user.id]);
    await ctx.audit({ action: '修改密码', target: 'user', targetId: ctx.user.id, result: '成功', after: '首登强制改密/自助改密' });
    sendJson(ctx.res, 200, { ok: true, mustChange: false });
  });
};
