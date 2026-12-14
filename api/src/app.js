/* =========================================================
   app.js — v3.0 生产化后端装配器
   Node.js REST + JWT + RBAC + 只追加审计
   业务能力分布在 src/modules/ 下（auth/rbac/vehicle/fault/task/
   record/diagnosis/kb/audit/notify/report/handover/upload/backup/system）
   ========================================================= */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createDb, migrate, seedIfEmpty } = require('./db');
const jwt = require('./lib/jwt');
const pwd = require('./lib/password');
const { CAPS, CAP_LABEL, can } = require('./lib/caps');
const { sendJson, readJson, applyCors, makeRouter } = require('./lib/http');

const DEFAULT_PWD = 'Mro@2026';

function now() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}
function newId(prefix) {
  return prefix + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function todayPrefix() {
  const d = new Date();
  return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0');
}

function publicUser(u) {
  return u ? {
    id: u.id, account: u.account, name: u.name, role: u.role,
    team: u.team, line: u.line, phone: u.phone, status: u.status,
    mustChange: !!u.must_change, lastLogin: u.last_login
  } : null;
}
function mapVehicle(v) {
  return {
    id: v.id, code: v.code, type: v.type, line: v.line, depot: v.depot,
    mileage: v.mileage, status: v.status, commissionedAt: v.commissioned_at,
    coachCount: v.coach_count, remark: v.remark, lastServiceAt: v.last_service_at,
    nextServiceDue: v.next_service_due, createdAt: v.created_at, updatedAt: v.updated_at
  };
}
function mapFault(f) {
  return {
    id: f.id, code: f.code, vehicleId: f.vehicle_id, vehicleCode: f.vehicle_code || undefined,
    system: f.system, symptom: f.symptom, description: f.description,
    occurredAt: f.occurred_at, severity: f.severity, status: f.status, source: f.source,
    diagnosisId: f.diagnosis_id, handling: f.handling,
    feedback: f.feedback ? JSON.parse(f.feedback) : null,
    closedAt: f.closed_at, createdAt: f.created_at, updatedAt: f.updated_at
  };
}
function mapTask(t) {
  return {
    id: t.id, code: t.code, vehicleId: t.vehicle_id, vehicleCode: t.vehicle_code || undefined,
    title: t.title, type: t.type, priority: t.priority, status: t.status, assignee: t.assignee,
    plannedStart: t.planned_start, plannedEnd: t.planned_end, completedAt: t.completed_at,
    checklist: t.checklist ? JSON.parse(t.checklist) : [],
    conclusion: t.conclusion, report: t.report, relatedFaultCode: t.related_fault_code,
    createdAt: t.created_at, updatedAt: t.updated_at
  };
}
function mapKb(k) {
  return {
    id: k.id, code: k.code, system: k.system, name: k.name, symptom: k.symptom,
    causes: k.causes ? JSON.parse(k.causes) : [],
    checks: k.checks ? JSON.parse(k.checks) : [],
    handling: k.handling, scope: k.scope,
    refs: k.refs ? JSON.parse(k.refs) : [],
    tags: k.tags ? JSON.parse(k.tags) : [],
    kbStatus: k.kb_status, author: k.author, reviewedBy: k.reviewed_by,
    submittedAt: k.submitted_at, publishedAt: k.published_at,
    offReason: k.off_reason, version: k.version
  };
}

const MODULES = [
  'system', 'auth', 'rbac', 'vehicle', 'fault', 'task', 'record',
  'diagnosis', 'kb', 'audit', 'notify', 'report', 'handover', 'upload', 'backup', 'sync'
];

async function createApp(options) {
  const opts = options || {};
  const db = await createDb({ dbPath: opts.dbPath, url: opts.url });
  await migrate(db);
  const seedResult = await seedIfEmpty(db, opts.defaultPassword || DEFAULT_PWD);

  const secret = opts.jwtSecret || process.env.JWT_SECRET || 'dev-secret-change-me';
  const corsOrigin = opts.corsOrigin || process.env.CORS_ORIGIN || '*';
  const startedAt = Date.now();
  const router = makeRouter();

  async function writeAudit(ctx, fields) {
    const u = ctx && ctx.user;
    await db.run(
      `INSERT INTO audit (id, at, actor, role, action, target, target_id, before_val, after_val, result, ip, ua)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        newId('A'), now(),
        fields.actor || (u ? u.name : '匿名'),
        fields.role || (u ? u.role : ''),
        fields.action, fields.target || '', fields.targetId || '',
        fields.before == null ? '' : String(fields.before),
        fields.after == null ? '' : String(fields.after),
        fields.result || '成功',
        (ctx && ctx.ip) || '',
        (ctx && ctx.ua) || ''
      ]
    );
  }

  async function authenticate(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return { error: { status: 401, body: { error: '未登录或登录已失效（401）' } } };
    let payload;
    try { payload = jwt.verify(token, secret); }
    catch (e) { return { error: { status: 401, body: { error: '登录凭证无效或已过期（401）' } } }; }
    const user = await db.get('SELECT * FROM users WHERE id = ?', [payload.sub]);
    if (!user) return { error: { status: 401, body: { error: '账号不存在（401）' } } };
    if (user.status !== '启用') return { error: { status: 403, body: { error: '账号已停用，请联系管理员' } } };
    return { user };
  }

  const api = {
    db, secret, startedAt, sendJson, readJson, jwt, pwd,
    CAPS, CAP_LABEL, can, now, newId, todayPrefix, writeAudit, authenticate,
    publicUser, mapVehicle, mapFault, mapTask, mapKb,
    route(method, pattern, cap, handler, isPublic) {
      router.add(method, pattern, { cap, handler, isPublic });
    },
    audit: writeAudit,
    config: {
      uploadDir: process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads'),
      backupDir: process.env.BACKUP_DIR || path.join(__dirname, '..', 'data', 'backup')
    }
  };

  for (const name of MODULES) {
    require('./modules/' + name + '/index.js')(api);
  }

  const server = http.createServer(async (req, res) => {
    applyCors(req, res, corsOrigin);
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const parsed = new URL(req.url, 'http://localhost');
    const pathname = parsed.pathname;

    // 附件静态读取（容器部署由 nginx 直接提供，此处供独立运行）
    if (method === 'GET' && pathname.startsWith('/uploads/')) {
      const name = path.basename(pathname.slice('/uploads/'.length));
      const file = path.join(api.config.uploadDir, name);
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: '附件不存在' });
      const ext = path.extname(name).toLowerCase();
      const mime = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=3600' });
      return res.end(fs.readFileSync(file));
    }

    if (/^\/api\/audit/.test(pathname) && ['PUT', 'PATCH', 'DELETE'].indexOf(method) > -1) {
      return sendJson(res, 405, { error: '审计日志只追加，不支持修改或删除' });
    }

    const matched = router.match(method, pathname);
    if (!matched) return sendJson(res, 404, { error: '接口不存在：' + method + ' ' + pathname });

    const meta = matched.handler;
    const query = {};
    parsed.searchParams.forEach((v, k) => { query[k] = v; });
    const ctx = {
      req, res, params: matched.params, query, body: null, user: null,
      db, api,
      ip: (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').replace('::ffff:', ''),
      ua: req.headers['user-agent'] || ''
    };
    ctx.audit = (fields) => writeAudit(ctx, fields);

    try {
      if (!meta.isPublic) {
        const auth = await authenticate(req);
        if (auth.error) return sendJson(res, auth.error.status, auth.error.body);
        ctx.user = auth.user;
        if (meta.cap && !can(ctx.user.role, meta.cap)) {
          await writeAudit(ctx, {
            action: '越权拦截', target: 'api', targetId: 'cap:' + meta.cap,
            result: '403 拒绝', after: '无权访问「' + (CAP_LABEL[meta.cap] || meta.cap) + '」'
          });
          return sendJson(res, 403, { error: '无权访问该功能，如需开通请联系主管（403）', cap: meta.cap });
        }
      }
      // 上传接口自行读取 multipart 原始字节，避免被 JSON 解析消费
      if (['POST', 'PUT', 'PATCH'].indexOf(method) > -1 && pathname !== '/api/uploads') {
        try { ctx.body = await readJson(req); }
        catch (e) { return sendJson(res, 400, { error: e.message }); }
      }
      await meta.handler(ctx);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, { error: '服务器内部错误', detail: err && err.message ? err.message : String(err) });
      }
    }
  });

  return {
    db, server, seedResult, api,
    listen(port) {
      return new Promise((resolve) => {
        server.listen(port == null ? 3000 : port, '127.0.0.1', () => {
          resolve({ port: server.address().port });
        });
      });
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    }
  };
}

module.exports = { createApp, DEFAULT_PWD };
