/**
 * Vercel: mọi request /api/* đi vào function này (xem rewrites trong vercel.json)
 * Env bắt buộc: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */
'use strict';

module.exports = async (req, res) => {
  try {
    let handler;
    try {
      handler = require('../netlify/functions/api.js').handler;
    } catch (e) {
      console.error('[api] load handler failed:', e);
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        error: 'API không khởi động: ' + e.message,
        hint: 'Thiếu netlify/functions/api.js hoặc @supabase/supabase-js'
      }));
      return;
    }

    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({
        error: 'Chưa cấu hình Supabase trên Vercel',
        hint: 'Settings → Environment Variables → SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY → Redeploy'
      }));
      return;
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);

    // vercel.json chuyển mọi /api/<đường dẫn> về đây kèm ?__path=<đường dẫn>
    const url = new URL(req.url || '/api', 'http://x');
    const qs = {};
    url.searchParams.forEach((v, k) => { qs[k] = v; });
    const sub = qs.__path;
    delete qs.__path;
    const pathname = sub !== undefined ? '/api/' + sub : url.pathname;

    const r = await handler({
      httpMethod: req.method,
      path: pathname,
      headers: req.headers || {},
      queryStringParameters: qs,
      body: raw.length ? raw.toString('utf8') : '',
      isBase64Encoded: false
    });

    res.statusCode = r.statusCode || 200;
    for (const [k, v] of Object.entries(r.headers || {})) {
      if (v != null) res.setHeader(k, v);
    }
    res.end(r.body || '');
  } catch (e) {
    console.error('[api]', e);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Lỗi máy chủ: ' + (e && e.message ? e.message : String(e)) }));
  }
};
