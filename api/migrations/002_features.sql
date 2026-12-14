-- v3.0 扩展能力表：诊断/未命中/交接班/站内消息/附件/备份台账
-- 兼容 SQLite 与 PostgreSQL（TEXT 主键、无自增方言）

CREATE TABLE IF NOT EXISTS diagnoses (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  fault_id TEXT,
  system TEXT,
  symptom TEXT,
  result_json TEXT,
  confidence REAL DEFAULT 0,
  adopted INTEGER DEFAULT 0,
  created_by TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS kb_misses (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  system TEXT,
  symptom TEXT,
  actor TEXT,
  resolved INTEGER DEFAULT 0,
  note TEXT
);

CREATE TABLE IF NOT EXISTS handovers (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  from_user TEXT,
  to_user TEXT,
  line TEXT,
  shift TEXT,
  items_json TEXT,
  status TEXT,
  accepted_at TEXT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT,
  kind TEXT,
  level TEXT,
  title TEXT,
  body TEXT,
  is_read INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  owner_type TEXT,
  owner_id TEXT,
  name TEXT,
  mime TEXT,
  size INTEGER,
  path TEXT,
  uploader TEXT
);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT,
  path TEXT,
  size INTEGER DEFAULT 0,
  status TEXT,
  operator TEXT,
  note TEXT
);

CREATE INDEX IF NOT EXISTS idx_diagnoses_fault ON diagnoses(fault_id);
CREATE INDEX IF NOT EXISTS idx_kb_misses_resolved ON kb_misses(resolved);
CREATE INDEX IF NOT EXISTS idx_handovers_status ON handovers(status);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_attachments_owner ON attachments(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_backups_at ON backups(at);
