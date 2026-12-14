/* system — 健康检查与容积状态（公开） */
'use strict';

module.exports = function register(api) {
  api.route('GET', '/healthz', null, async (ctx) => {
    const tables = ['users', 'vehicles', 'faults', 'tasks', 'kb', 'audit'];
    const counts = {};
    for (const t of tables) {
      const r = await api.db.get('SELECT COUNT(*) AS n FROM ' + t);
      counts[t] = Number(r.n);
    }
    api.sendJson(ctx.res, 200, {
      status: 'ok',
      driver: api.db.dialect,
      uptimeSec: Math.round((Date.now() - api.startedAt) / 1000),
      counts
    });
  }, true);

  api.route('GET', '/api/system/info', 'home:view', async (ctx) => {
    api.sendJson(ctx.res, 200, {
      version: '3.0.0',
      driver: api.db.dialect,
      caps: Object.keys(api.CAPS),
      timezone: 'Asia/Shanghai'
    });
  });
};
