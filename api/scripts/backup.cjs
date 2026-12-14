/* 全量备份：SQLite 用 VACUUM INTO；PostgreSQL 用 pg_dump（见 backup 模块）
   用法：node api/scripts/backup.cjs --out <path> [--offsite <dir>]
   异地留存：--offsite 指定目录时再复制一份（异盘/异地由挂载点决定） */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'mro.db');
const out = arg('out', '');
const offsite = arg('offsite', '');
if (!out) {
  console.error('必须指定 --out');
  process.exit(2);
}
if (!fs.existsSync(dbPath)) {
  console.error('数据库不存在：' + dbPath);
  process.exit(3);
}
fs.mkdirSync(path.dirname(out), { recursive: true });

try {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'");
  db.close();
} catch (e) {
  console.error('备份失败：' + e.message);
  process.exit(1);
}
if (offsite) {
  fs.mkdirSync(offsite, { recursive: true });
  fs.copyFileSync(out, path.join(offsite, path.basename(out)));
}
console.log(JSON.stringify({ ok: true, file: out, size: fs.statSync(out).size, offsite: !!offsite, host: os.hostname() }));
