/* 极小 HTTP 工具：JSON 收发、CORS、路由匹配 */
'use strict';

function sendJson(res, status, payload, headers) {
  const body = JSON.stringify(payload === undefined ? null : payload);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  }, headers || {}));
  res.end(body);
}

function readJson(req, limitBytes) {
  const limit = limitBytes || 1024 * 1024;
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体超过 1MB'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve(null);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

function applyCors(req, res, origin) {
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Vary', 'Origin');
}

function makeRouter() {
  const routes = [];
  return {
    add(method, pattern, handler) {
      const keys = [];
      const regex = new RegExp('^' + pattern.replace(/\/:([A-Za-z0-9_]+)/g, (_, k) => {
        keys.push(k);
        return '/([^/]+)';
      }) + '$');
      routes.push({ method, regex, keys, handler });
    },
    match(method, path) {
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = path.match(r.regex);
        if (!m) continue;
        const params = {};
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        return { handler: r.handler, params };
      }
      return null;
    }
  };
}

module.exports = { sendJson, readJson, applyCors, makeRouter };
