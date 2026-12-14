/* notify — 企业微信应用消息 + 机器人 Webhook，失败降级站内消息 */
'use strict';

module.exports = function register(api) {
  const { db, sendJson, now, newId } = api;
  const cfg = {
    corpId: process.env.WECOM_CORPID || '',
    secret: process.env.WECOM_SECRET || '',
    agentId: process.env.WECOM_AGENTID || '',
    webhook: process.env.WECOM_WEBHOOK || '',
    timeoutMs: Number(process.env.WECOM_TIMEOUT_MS) || 5000
  };

  async function inApp(userId, level, title, body) {
    const id = newId('N');
    await db.run('INSERT INTO messages (id, at, user_id, kind, level, title, body, is_read) VALUES (?,?,?,?,?,?,?,0)',
      [id, now(), userId || '', '降级站内消息', level || 'info', title, body]);
    return id;
  }

  async function fetchWithTimeout(url, options) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
    try { return await fetch(url, Object.assign({ signal: ctl.signal }, options)); }
    finally { clearTimeout(timer); }
  }

  async function send(content, mentioned, actor) {
    const results = [];
    let token = '';
    if (cfg.corpId && cfg.secret) {
      try {
        const r = await fetchWithTimeout(
          'https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=' + encodeURIComponent(cfg.corpId) + '&corpsecret=' + encodeURIComponent(cfg.secret)
        );
        const j = await r.json();
        if (j.errcode !== 0) throw new Error('获取 token 失败：' + j.errcode + ' ' + (j.errmsg || ''));
        token = j.access_token;
        const sendRes = await fetchWithTimeout('https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=' + encodeURIComponent(token), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ touser: mentioned || '@all', msgtype: 'text', agentid: Number(cfg.agentId) || 0, text: { content } })
        });
        const sj = await sendRes.json();
        if (sj.errcode !== 0) throw new Error('应用消息发送失败：' + sj.errcode + ' ' + (sj.errmsg || ''));
        results.push({ channel: '企微应用消息', ok: true });
      } catch (e) {
        results.push({ channel: '企微应用消息', ok: false, error: e.message });
      }
    } else {
      results.push({ channel: '企微应用消息', ok: false, error: '未配置 WECOM_CORPID / WECOM_SECRET' });
    }

    if (cfg.webhook) {
      try {
        const r = await fetchWithTimeout(cfg.webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msgtype: 'text', text: { content } })
        });
        const j = await r.json();
        if (j.errcode !== 0) throw new Error('Webhook 发送失败：' + j.errcode + ' ' + (j.errmsg || ''));
        results.push({ channel: '机器人 Webhook', ok: true });
      } catch (e) {
        results.push({ channel: '机器人 Webhook', ok: false, error: e.message });
      }
    } else {
      results.push({ channel: '机器人 Webhook', ok: false, error: '未配置 WECOM_WEBHOOK' });
    }

    const allFailed = results.every((r) => !r.ok);
    if (allFailed) {
      const messageId = await inApp('', 'high', '通知发送失败（已降级站内消息）', content);
      results.push({ channel: '站内消息', ok: true, messageId, degraded: true });
    }
    await db.run('INSERT INTO messages (id, at, user_id, kind, level, title, body, is_read) VALUES (?,?,?,?,?,?,?,1)',
      [newId('N'), now(), '', '通知发送记录', allFailed ? 'warn' : 'info', '通知发送', JSON.stringify(results)]);
    await ctxAudit(api, actor, results, allFailed);
    return { results, degraded: allFailed };
  }

  async function ctxAudit(apiRef, actor, results, degraded) {
    try {
      await apiRef.audit({ actor: actor || '系统', action: '发送通知', target: 'notify', targetId: '-',
        result: degraded ? '降级' : '成功', after: results.map((r) => r.channel + (r.ok ? '成功' : '失败')).join(' / ') });
    } catch (_) { /* 审计失败不阻断通知 */ }
  }

  api.notify = { send, inApp };

  api.route('POST', '/api/notify/test', 'settings:ai', async (ctx) => {
    const out = await send('【v3.0 测试消息】通知链路自检', '', ctx.user.name);
    sendJson(ctx.res, out.degraded ? 200 : 200, out);
  });

  api.route('GET', '/api/notify/messages', 'home:view', async (ctx) => {
    const rows = await db.all('SELECT * FROM messages ORDER BY at DESC LIMIT 200');
    sendJson(ctx.res, 200, { total: rows.length, rows });
  });

  api.route('PATCH', '/api/notify/messages/:id/read', 'home:view', async (ctx) => {
    await db.run('UPDATE messages SET is_read = 1 WHERE id = ?', [ctx.params.id]);
    sendJson(ctx.res, 200, { ok: true });
  });
};
