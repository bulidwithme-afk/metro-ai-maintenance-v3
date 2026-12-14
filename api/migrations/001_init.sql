/* =========================================================
   001_init.sql — v3.0 生产化后端初始结构
   方言：SQLite / PostgreSQL 兼容子集（TEXT + INTEGER，无自增依赖）
   审计表只追加：应用层无 UPDATE/DELETE 接口，
   SQLite 侧另由 db.js 安装 BEFORE UPDATE/DELETE 触发器兜底。
   ========================================================= */

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  account       TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL,
  team          TEXT,
  line          TEXT,
  phone         TEXT,
  status        TEXT NOT NULL DEFAULT '启用',
  password_hash TEXT NOT NULL,
  must_change   INTEGER NOT NULL DEFAULT 1,
  fails         INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  last_login    TEXT,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS vehicles (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  type            TEXT,
  line            TEXT,
  depot           TEXT,
  mileage         INTEGER DEFAULT 0,
  status          TEXT,
  commissioned_at TEXT,
  coach_count     INTEGER,
  remark          TEXT,
  last_service_at TEXT,
  next_service_due TEXT,
  created_at      TEXT,
  updated_at      TEXT
);

CREATE TABLE IF NOT EXISTS faults (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  vehicle_id  TEXT REFERENCES vehicles(id),
  system      TEXT,
  symptom     TEXT,
  description TEXT,
  occurred_at TEXT,
  severity    TEXT,
  status      TEXT,
  source      TEXT,
  diagnosis_id TEXT,
  handling    TEXT,
  feedback    TEXT,
  closed_at   TEXT,
  created_at  TEXT,
  updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id              TEXT PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  vehicle_id      TEXT REFERENCES vehicles(id),
  title           TEXT,
  type            TEXT,
  priority        TEXT,
  status          TEXT,
  assignee        TEXT,
  planned_start   TEXT,
  planned_end     TEXT,
  completed_at    TEXT,
  checklist       TEXT,
  conclusion      TEXT,
  report          TEXT,
  related_fault_code TEXT,
  created_at      TEXT,
  updated_at      TEXT
);

CREATE TABLE IF NOT EXISTS kb (
  id           TEXT PRIMARY KEY,
  code         TEXT,
  system       TEXT,
  name         TEXT,
  symptom      TEXT,
  causes       TEXT,
  checks       TEXT,
  handling     TEXT,
  scope        TEXT,
  refs         TEXT,
  tags         TEXT,
  kb_status    TEXT NOT NULL DEFAULT '草稿',
  author       TEXT,
  reviewed_by  TEXT,
  submitted_at TEXT,
  published_at TEXT,
  off_reason   TEXT,
  off_by       TEXT,
  off_at       TEXT,
  review_note  TEXT,
  version      INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS audit (
  id         TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  actor      TEXT,
  role       TEXT,
  action     TEXT NOT NULL,
  target     TEXT,
  target_id  TEXT,
  before_val TEXT,
  after_val  TEXT,
  result     TEXT,
  ip         TEXT,
  ua         TEXT
);

CREATE INDEX IF NOT EXISTS idx_faults_vehicle  ON faults(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_faults_status   ON faults(status);
CREATE INDEX IF NOT EXISTS idx_tasks_vehicle   ON tasks(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_kb_status       ON kb(kb_status);
CREATE INDEX IF NOT EXISTS idx_audit_at        ON audit(at);
CREATE INDEX IF NOT EXISTS idx_audit_actor     ON audit(actor);
