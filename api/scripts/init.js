/* 初始化数据库：建表 + 种子（幂等）
   用法：node api/scripts/init.js [--no-demo]
   --no-demo：仅写入账号与知识条目种子，不写入演示车辆/故障/任务/审计 */
'use strict';

const fs = require('fs');
const path = require('path');
const { createDb, migrate, seedIfEmpty } = require('../src/db');

async function seedProduction(db, defaultPassword) {
  const file = path.join(__dirname, '..', 'migrations', 'seed.json');
  const seed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const pwd = require('../src/lib/password');
  const t = new Date().toISOString();
  const counts = { users: 0, kb: 0 };

  for (const u of seed.users) {
    await db.run(
      `INSERT INTO users (id, account, name, role, team, line, phone, status, password_hash,
        must_change, fails, locked_until, last_login, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,0,NULL,NULL,?)`,
      [u.id, u.account, u.name, u.role, u.team || '', u.line || '', u.phone || '', u.status || '启用',
        pwd.hash(defaultPassword), u.mustChange ? 1 : 0, t]
    );
    counts.users++;
  }
  for (const k of seed.kb) {
    await db.run(
      `INSERT INTO kb (id, code, system, name, symptom, causes, checks, handling, scope, refs, tags,
        kb_status, author, reviewed_by, submitted_at, published_at, off_reason, off_by, off_at,
        review_note, version)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [k.id, k.code || k.id, k.system, k.name, k.symptom, JSON.stringify(k.causes || []),
        JSON.stringify(k.checks || []), k.handling, k.scope || '', JSON.stringify(k.refs || []),
        JSON.stringify(k.tags || []), k.kb_status || '已发布', k.author || '', k.reviewedBy || '',
        k.submittedAt || '', k.publishedAt || k.published_at || '', k.offReason || '', k.offBy || '',
        k.offAt || '', k.reviewNote || '', k.version || 1]
    );
    counts.kb++;
  }
  return counts;
}

(async () => {
  const noDemo = process.argv.includes('--no-demo');
  const password = process.env.DEFAULT_PWD || 'Mro@2026';
  const db = await createDb({});
  await migrate(db);
  const existing = await db.get('SELECT COUNT(*) AS n FROM users');
  let r;
  if (Number(existing.n) > 0) {
    r = { seeded: false };
  } else if (noDemo) {
    r = { seeded: true, counts: await seedProduction(db, password), mode: 'production' };
  } else {
    r = await seedIfEmpty(db, password);
  }
  console.log('数据库方言：' + db.dialect + (db.dbPath ? '  文件：' + db.dbPath : ''));
  console.log('初始化模式：' + (noDemo ? '生产（无演示业务数据）' : '演示'));
  console.log(r.seeded ? '种子写入完成：' + JSON.stringify(r.counts) :
    '已有数据，跳过种子写入' + (r.reason ? '（' + r.reason + '）' : ''));
  await db.close();
})().catch((e) => {
  console.error('初始化失败：', e);
  process.exit(1);
});
