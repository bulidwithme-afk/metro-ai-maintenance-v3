/* 创建管理员账号
   用法：node api/scripts/create-admin.js --account admin999 --name 王五 [--password Mro@2026]
*/
'use strict';

const { createDb, migrate } = require('../src/db');
const pwd = require('../src/lib/password');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : fallback;
}

(async () => {
  const account = arg('account');
  const name = arg('name');
  const password = arg('password', process.env.DEFAULT_PWD || 'Mro@2026');
  if (!account || !name) {
    console.error('用法：node api/scripts/create-admin.js --account <工号> --name <姓名> [--password <初始密码>]');
    process.exit(1);
  }
  const db = await createDb({});
  await migrate(db);
  if (await db.get('SELECT id FROM users WHERE account = ?', [account])) {
    console.error('工号已存在：' + account);
    await db.close();
    process.exit(1);
  }
  const id = 'U-' + Date.now().toString(36);
  await db.run(
    `INSERT INTO users (id, account, name, role, team, line, phone, status, password_hash,
      must_change, fails, locked_until, last_login, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,0,NULL,NULL,?)`,
    [id, account, name, '系统管理员', '信息中心', '全段', '', '启用',
      pwd.hash(password), 1, new Date().toISOString()]
  );
  console.log('已创建管理员：' + account + ' / ' + name + '（首次登录须改密）');
  await db.close();
})().catch((e) => {
  console.error('创建失败：', e);
  process.exit(1);
});
