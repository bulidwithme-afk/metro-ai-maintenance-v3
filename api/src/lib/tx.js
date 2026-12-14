/* 事务封装：PostgreSQL 用 BEGIN/COMMIT/ROLLBACK，SQLite 保持兼容 */
'use strict';

async function withTransaction(db, fn) {
  if (db.dialect === 'postgres') await db.exec('BEGIN');
  try {
    const out = await fn(db);
    if (db.dialect === 'postgres') await db.exec('COMMIT');
    return out;
  } catch (e) {
    if (db.dialect === 'postgres') {
      try { await db.exec('ROLLBACK'); } catch (_) { /* 连接已断开时忽略 */ }
    }
    throw e;
  }
}

module.exports = { withTransaction };
