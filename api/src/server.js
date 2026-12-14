/* 服务入口：node src/server.js（或 npm start） */
'use strict';

const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 3000);

(async () => {
  const app = await createApp();
  const { port } = await app.listen(PORT);
  console.log('[cg-mro-api] ' + app.db.dialect + ' 已就绪，监听 http://127.0.0.1:' + port);
  console.log('[cg-mro-api] 健康检查：GET /healthz');
  if (app.seedResult && app.seedResult.seeded) {
    console.log('[cg-mro-api] 已写入种子数据：' + JSON.stringify(app.seedResult.counts));
  }

  const shutdown = async (sig) => {
    console.log('\n[cg-mro-api] 收到 ' + sig + '，正在关闭…');
    try { await app.close(); } catch (e) { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
})().catch((err) => {
  console.error('[cg-mro-api] 启动失败：', err);
  process.exit(1);
});
