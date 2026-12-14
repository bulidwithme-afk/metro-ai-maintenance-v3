/* backup — 备份台账与触发；具体 pg_dump / WAL 归档由 scripts/backup.cjs 执行 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

module.exports = function register(api) {
  const { db, sendJson, now, newId } = api;
  const backupDir = process.env.BACKUP_DIR || api.config.backupDir;
  fs.mkdirSync(backupDir, { recursive: true });

  api.route('GET', '/api/backup', 'backup:manage', async (ctx) => {
    const rows = await db.all('SELECT * FROM backups ORDER BY at DESC LIMIT 100');
    sendJson(ctx.res, 200, { total: rows.length, rows, dir: backupDir });
  });

  api.route('POST', '/api/backup', 'backup:manage', async (ctx) => {
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const id = newId('B');
    let file = '';
    let size = 0;
    if (db.dialect === 'postgres') {
      file = path.join(backupDir, 'pg-full-' + stamp + '.sql');
      const url = new URL(process.env.DATABASE_URL);
      const r = spawnSync('pg_dump', ['-Fc', '-f', file, url.pathname.slice(1)], {
        env: Object.assign({}, process.env, { PGPASSWORD: decodeURIComponent(url.password || '') })
      });
      if (r.status !== 0) return sendJson(ctx.res, 500, { error: 'pg_dump 失败：' + String(r.stderr || '未知错误').slice(0, 300) });
      size = fs.statSync(file).size;
    } else {
      file = path.join(backupDir, 'sqlite-full-' + stamp + '.db');
      const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', '..', 'scripts', 'backup.cjs'), '--out', file], {
        encoding: 'utf8'
      });
      if (r.status !== 0) return sendJson(ctx.res, 500, { error: 'SQLite 备份失败：' + String(r.stderr || r.stdout || '').slice(0, 300) });
      size = fs.existsSync(file) ? fs.statSync(file).size : 0;
    }
    await db.run('INSERT INTO backups (id, at, kind, path, size, status, operator, note) VALUES (?,?,?,?,?,\'成功\',?,\'全量备份\')',
      [id, now(), db.dialect === 'postgres' ? 'pg_dump 全量 + WAL 归档' : 'SQLite 全量', path.basename(file), size, ctx.user.name]);
    await ctx.audit({ action: '备份创建', target: 'backup', targetId: id, after: path.basename(file) + ' · ' + size + ' bytes' });
    sendJson(ctx.res, 201, { data: { id, file: path.basename(file), size } });
  });

  api.backupDir = backupDir;
};
