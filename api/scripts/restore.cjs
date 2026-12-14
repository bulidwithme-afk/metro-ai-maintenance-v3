/* 恢复：先生成「恢复前快照」，再覆盖数据库文件。执行前必须停止 API 服务。
   用法：node api/scripts/restore.cjs --from <backup-file> [--yes]
   PostgreSQL：请用 pg_restore，见 crontab/README 说明。 */
'use strict';

const fs = require('fs');
const path = require('path');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? (process.argv[i + 1] || true) : def;
}
const from = arg('from', '');
const yes = !!arg('yes', false);
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'mro.db');
if (!from || typeof from !== 'string') {
  console.error('必须指定 --from <备份文件>');
  process.exit(2);
}
if (!fs.existsSync(from)) { console.error('备份文件不存在：' + from); process.exit(3); }
if (!fs.existsSync(dbPath)) { console.error('目标数据库不存在：' + dbPath); process.exit(4); }

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const snapshot = dbPath + '.before-restore-' + stamp;
fs.copyFileSync(dbPath, snapshot);
if (!yes) {
  console.log('已生成恢复前快照：' + snapshot);
  console.error('确认恢复请加 --yes（执行前须停止 API 服务）');
  process.exit(5);
}
for (const suffix of ['', '-shm', '-wal']) {
  const f = dbPath + suffix;
  if (fs.existsSync(f)) fs.unlinkSync(f);
}
fs.copyFileSync(from, dbPath);
console.log(JSON.stringify({ ok: true, restoredFrom: from, snapshot, target: dbPath }));
