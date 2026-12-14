/* upload — 报修照片上传：白名单 + 单文件 ≤5MB + 本地卷落盘 */
'use strict';

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp'
};

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('附件超过 5MB'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buf, boundary) {
  const delim = Buffer.from('--' + boundary);
  const parts = [];
  let cursor = buf.indexOf(delim);
  while (cursor !== -1) {
    const start = cursor + delim.length;
    const next = buf.indexOf(delim, start);
    if (next === -1) break;
    const chunk = buf.subarray(start + 2, next - 2); // 跳过 \r\n 前后
    const headerEnd = chunk.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd > -1) {
      const header = chunk.subarray(0, headerEnd).toString('utf8');
      const body = chunk.subarray(headerEnd + 4);
      const nameM = header.match(/name="([^"]+)"/);
      const fileM = header.match(/filename="([^"]+)"/);
      const mimeM = header.match(/Content-Type:\s*([^\r\n]+)/i);
      if (nameM) parts.push({ name: nameM[1], filename: fileM ? fileM[1] : '', mime: mimeM ? mimeM[1].trim() : '', body });
    }
    cursor = next;
  }
  return parts;
}

module.exports = function register(api) {
  const { db, sendJson, now, newId } = api;
  const dir = process.env.UPLOAD_DIR || api.config.uploadDir;
  fs.mkdirSync(dir, { recursive: true });

  api.route('POST', '/api/uploads', 'fault:report', async (ctx) => {
    const ct = String(ctx.req.headers['content-type'] || '');
    const m = ct.match(/boundary=(?:"([^"]+)"|([^;]+))/);
    if (!m || !/multipart\/form-data/i.test(ct)) return sendJson(ctx.res, 415, { error: '仅支持 multipart/form-data 上传' });
    const boundary = m[1] || m[2];
    let buf;
    try { buf = await readRaw(ctx.req, MAX_BYTES + 1024 * 64); }
    catch (e) { return sendJson(ctx.res, e.status || 400, { error: e.message }); }
    const parts = parseMultipart(buf, boundary);
    const file = parts.find((p) => p.filename);
    if (!file) return sendJson(ctx.res, 400, { error: '未找到上传文件' });
    if (!ALLOWED[file.mime]) return sendJson(ctx.res, 415, { error: '文件类型不在白名单（jpg/png/gif/webp）' });
    if (file.body.length > MAX_BYTES) return sendJson(ctx.res, 413, { error: '单文件不得超过 5MB' });
    if (file.body.length === 0) return sendJson(ctx.res, 400, { error: '文件为空' });

    const id = newId('U');
    const safeName = path.basename(file.filename).replace(/[^A-Za-z0-9._-]/g, '_');
    const stored = id + '_' + safeName;
    const full = path.join(dir, stored);
    fs.writeFileSync(full, file.body, { mode: 0o600 });
    const ownerType = String(ctx.query.ownerType || (ctx.body && ctx.body.ownerType) || 'fault');
    const ownerId = String(ctx.query.ownerId || (ctx.body && ctx.body.ownerId) || '');
    await db.run('INSERT INTO attachments (id, at, owner_type, owner_id, name, mime, size, path, uploader) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, now(), ownerType, ownerId, safeName, file.mime, file.body.length, stored, ctx.user.name]);
    await ctx.audit({ action: '附件上传', target: ownerType, targetId: ownerId, after: safeName + ' · ' + file.body.length + ' bytes' });
    sendJson(ctx.res, 201, { data: { id, name: safeName, mime: file.mime, size: file.body.length, url: '/uploads/' + stored } });
  });

  api.route('GET', '/api/uploads', 'fault:view', async (ctx) => {
    const where = [];
    const params = [];
    if (ctx.query.ownerType) { where.push('owner_type = ?'); params.push(ctx.query.ownerType); }
    if (ctx.query.ownerId) { where.push('owner_id = ?'); params.push(ctx.query.ownerId); }
    const sql = 'SELECT * FROM attachments' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY at DESC LIMIT 200';
    const rows = await db.all(sql, params);
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });

  api.uploadDir = dir;
};
