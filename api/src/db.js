/* =========================================================
   db.js — 数据访问层
   默认：SQLite（Node 内置 node:sqlite，零依赖）
   可选：PostgreSQL（设置 DATABASE_URL 且安装 pg 驱动）
   对外统一：all / get / run / exec / dialect / close
   ========================================================= */
'use strict';

const fs = require('fs');
const path = require('path');

function normalizeParams(params) {
  return (params || []).map((v) => {
    if (v === undefined) return null;
    if (v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'object') return JSON.stringify(v);
    return v;
  });
}

function pgSql(sql) {
  let i = 0;
  return String(sql).replace(/\?/g, () => '$' + (++i));
}

async function createDb(opts) {
  const options = opts || {};
  const url = options.url || process.env.DATABASE_URL || '';
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(__dirname, '..', 'data', 'mro.db');

  if (url.startsWith('postgres')) {
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: url });
    return {
      dialect: 'postgres',
      async all(sql, params) { return (await pool.query(pgSql(sql), normalizeParams(params))).rows; },
      async get(sql, params) { return (await pool.query(pgSql(sql), normalizeParams(params))).rows[0] || null; },
      async run(sql, params) { return (await pool.query(pgSql(sql), normalizeParams(params))).rowCount; },
      async exec(sql) { await pool.query(sql); },
      async close() { await pool.end(); }
    };
  }

  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');

  return {
    dialect: 'sqlite',
    dbPath,
    async all(sql, params) { return raw.prepare(sql).all(...normalizeParams(params)); },
    async get(sql, params) { return raw.prepare(sql).get(...normalizeParams(params)) || null; },
    async run(sql, params) { raw.prepare(sql).run(...normalizeParams(params)); return 1; },
    async exec(sql) { raw.exec(sql); },
    async close() { raw.close(); },
    _raw: raw
  };
}

async function migrate(db) {
  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
  }
  if (db.dialect === 'postgres') {
    // pg_trgm：知识检索的 trigram 索引；扩展不可用时降级为 ILIKE（无索引）
    try {
      await db.exec('CREATE EXTENSION IF NOT EXISTS pg_trgm');
      await db.exec('CREATE INDEX IF NOT EXISTS idx_kb_trgm ON kb USING gin ((name || \' \' || symptom || \' \' || handling) gin_trgm_ops)');
    } catch (e) {
      console.warn('[db] pg_trgm 不可用，知识检索降级为 ILIKE：' + e.message);
    }
  }
  if (db.dialect === 'sqlite') {
    // 审计只追加：数据库层兜底，任何人（含误操作 SQL）都无法改删
    await db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
      BEFORE UPDATE ON audit
      BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
    `);
    await db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
      BEFORE DELETE ON audit
      BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
    `);
  }
  if (db.dialect === 'postgres') {
    // PostgreSQL 侧同等约束：审计只追加
    await db.exec(`
      CREATE OR REPLACE FUNCTION audit_block_change() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'audit is append-only';
      END;
      $$ LANGUAGE plpgsql;
    `);
    await db.exec('DROP TRIGGER IF EXISTS trg_audit_no_update ON audit');
    await db.exec('CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit FOR EACH ROW EXECUTE FUNCTION audit_block_change()');
    await db.exec('DROP TRIGGER IF EXISTS trg_audit_no_delete ON audit');
    await db.exec('CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit FOR EACH ROW EXECUTE FUNCTION audit_block_change()');
  }
}

async function seedIfEmpty(db, defaultPassword) {
  const row = await db.get('SELECT COUNT(*) AS n FROM users');
  if (row && Number(row.n) > 0) return { seeded: false };
  const seedFile = path.join(__dirname, '..', 'migrations', 'seed.json');
  if (!fs.existsSync(seedFile)) return { seeded: false, reason: 'seed.json 不存在，请先运行 api/scripts/generate-seed.cjs' };
  const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
  const pwd = require('./lib/password');

  for (const u of seed.users) {
    await db.run(
      `INSERT INTO users (id, account, name, role, team, line, phone, status, password_hash,
        must_change, fails, locked_until, last_login, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,0,NULL,NULL,?)`,
      [u.id, u.account, u.name, u.role, u.team || '', u.line || '', u.phone || '', u.status || '启用',
        pwd.hash(defaultPassword), u.mustChange ? 1 : 0, new Date().toISOString()]
    );
  }
  for (const v of seed.vehicles) {
    await db.run(
      `INSERT INTO vehicles (id, code, type, line, depot, mileage, status, commissioned_at, coach_count,
        remark, last_service_at, next_service_due, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [v.id, v.code, v.type, v.line, v.depot, v.mileage, v.status, v.commissionedAt, v.coachCount,
        v.remark, v.lastServiceAt, v.nextServiceDue, v.createdAt, v.updatedAt]
    );
  }
  for (const f of seed.faults) {
    await db.run(
      `INSERT INTO faults (id, code, vehicle_id, system, symptom, description, occurred_at, severity,
        status, source, diagnosis_id, handling, feedback, closed_at, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [f.id, f.code, f.vehicleId, f.system, f.symptom, f.description, f.occurredAt, f.severity,
        f.status, f.source, f.diagnosisId, f.handling, null,
        f.status === '已闭环' ? f.updatedAt : null, f.createdAt, f.updatedAt]
    );
  }
  for (const t of seed.tasks) {
    await db.run(
      `INSERT INTO tasks (id, code, vehicle_id, title, type, priority, status, assignee, planned_start,
        planned_end, completed_at, checklist, conclusion, report, related_fault_code, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [t.id, t.code, t.vehicleId, t.title, t.type, t.priority, t.status, t.assignee, t.plannedStart,
        t.plannedEnd, t.completedAt, t.checklist, t.conclusion, t.report, t.relatedFaultCode,
        t.createdAt, t.updatedAt]
    );
  }
  for (const k of seed.kb) {
    await db.run(
      `INSERT INTO kb (id, code, system, name, symptom, causes, checks, handling, scope, refs, tags,
        kb_status, author, reviewed_by, submitted_at, published_at, off_reason, off_by, off_at,
        review_note, version)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [k.id, k.code || k.id, k.system, k.name, k.symptom, k.causes, k.checks, k.handling, k.scope,
        k.refs, k.tags, k.kb_status, k.author, k.reviewedBy, k.submittedAt, k.publishedAt,
        k.offReason, k.offBy, k.offAt, k.reviewNote, k.version]
    );
  }
  for (const a of seed.audit) {
    await db.run(
      `INSERT INTO audit (id, at, actor, role, action, target, target_id, before_val, after_val, result, ip, ua)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [a.id, a.at, a.actor, a.role, a.action, a.target, a.targetId, a.beforeVal, a.afterVal, a.result, a.ip, a.ua]
    );
  }
  return { seeded: true, counts: {
    users: seed.users.length, vehicles: seed.vehicles.length, faults: seed.faults.length,
    tasks: seed.tasks.length, kb: seed.kb.length, audit: seed.audit.length
  } };
}

module.exports = { createDb, migrate, seedIfEmpty };
