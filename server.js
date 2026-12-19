/**
 * PRO SCRIM YUMEO - Máy chủ Node.js hoàn chỉnh
 * ============================================================
 * Chạy:  node server.js
 * Cổng:  PORT=3000 (mặc định) hoặc set PORT=80
 *
 * DATABASE:
 *   - Nếu có SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY → dùng Supabase (Postgres thật)
 *   - Nếu không → dùng data/db.json (giống bản cũ, phù hợp local/demo)
 *
 * Cài dependency (chỉ khi dùng Supabase):
 *   npm install @supabase/supabase-js
 *
 * Biến môi trường (.env hoặc export):
 *   SUPABASE_URL=https://xxxxx.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=eyJ...
 *   PORT=3000
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- Config ----------
const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const DBF = path.join(DATA, 'db.json');
const BK = path.join(DATA, 'backups');

const COLS = ['teams', 'packages', 'rentals', 'admins', 'logs', 'settings', 'syncq', 'schedule', 'gallery', 'highlights'];
const ADMIN0 = 'a6fd551abda7af762ab622470c80cb593c0b2bcbe6635d84643079f40c983db3';
const SLOT0 = ['10:00', '13:00', '15:00', '18:00', '20:00', '22:00', '23:50', '01:40', '03:30'];
const MIN_P = 4, MAX_P = 6;
const SES_MS = 7 * 24 * 3600e3;
const LIMIT = { gallery: 60, highlights: 60 };

const USE_SUPABASE = !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

let sb = null;
if (USE_SUPABASE) {
  try {
    const { createClient } = require('@supabase/supabase-js');
    sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    console.log('\x1b[38;2;244;114;182m[DB]\x1b[0m Supabase (Postgres) · sẵn sàng');
  } catch (e) {
    console.error('[DB] Thiếu package @supabase/supabase-js. Chạy: npm install @supabase/supabase-js');
    process.exit(1);
  }
} else {
  console.log('\x1b[38;2;244;114;182m[DB]\x1b[0m File JSON (data/db.json) · set SUPABASE_URL để dùng Postgres');
}

// ---------- Utils ----------
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const newKey = () => crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || uid();
const hashPw = p => crypto.createHash('sha256').update('tbm:' + p).digest('hex');

const VN = () => new Date(Date.now() + 7 * 3600e3);
const isoU = d => d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
function cycDate() {
  const d = VN();
  if (d.getUTCHours() < 6) d.setUTCDate(d.getUTCDate() - 1);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}
const cyc = () => isoU(cycDate());
const slOrd = t => {
  const [h, m] = String(t).split(':').map(Number);
  return (h < 6 ? h + 24 : h) * 60 + m;
};
function slotPast(t) {
  const b = cycDate(), [h, m] = t.split(':').map(Number);
  return VN().getTime() >= Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate() + (h < 6 ? 1 : 0), h, m);
}

const UPL = new Map();
const sessions = new Map(); // chỉ dùng khi JSON mode
const hits = new Map();

function limited(key, max, ms) {
  const n = Date.now();
  const L = (hits.get(key) || []).filter(x => n - x < ms);
  L.push(n);
  hits.set(key, L);
  return L.length > max;
}
setInterval(() => {
  const n = Date.now();
  for (const [k, v] of hits) if (!v.some(x => n - x < 3600e3)) hits.delete(k);
  for (const [k, s] of sessions) if (s.exp < n) sessions.delete(k);
}, 600e3).unref();

// ---------- HTTP helpers ----------
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN'
};
function send(res, code, body, type, extra) {
  res.writeHead(code, {
    'Content-Type': type || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SEC,
    ...(extra || {})
  });
  res.end(body);
}
const json = (res, code, o, extra) => send(res, code, JSON.stringify(o === undefined ? null : o), null, extra);
const err = (res, code, m, field) => json(res, code, { error: m, field });

function body(req, limit) {
  return new Promise((ok, no) => {
    let n = 0;
    const ch = [];
    req.on('data', c => {
      n += c.length;
      if (n > limit) {
        no(Object.assign(new Error('Dữ liệu gửi lên quá lớn'), { code: 413 }));
        req.destroy();
      } else ch.push(c);
    });
    req.on('end', () => {
      try {
        ok(ch.length ? JSON.parse(Buffer.concat(ch).toString('utf8')) : {});
      } catch (e) {
        no(Object.assign(new Error('Dữ liệu không hợp lệ'), { code: 400 }));
      }
    });
    req.on('error', no);
  });
}

function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach(c => {
    const i = c.indexOf('=');
    if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return o;
}

const ipOf = req => String(
  req.headers['cf-connecting-ip'] ||
  (req.headers['x-forwarded-for'] || '').split(',')[0] ||
  req.socket.remoteAddress || ''
).trim();

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.mp4': 'video/mp4', '.webm': 'video/webm'
};

function page(res, file) {
  fs.readFile(path.join(ROOT, file), 'utf8', (e, h) => {
    if (e) return send(res, 500, 'Thiếu file ' + file, 'text/plain; charset=utf-8');
    // Luôn bật chế độ API
    send(res, 200, h.replace('<head>', '<head><script>window.YM_API=1</script>'), 'text/html; charset=utf-8');
  });
}

function asset(res, rel) {
  const f = path.normalize(path.join(ROOT, 'assets', rel));
  if (!f.startsWith(path.join(ROOT, 'assets'))) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(f, (e, buf) => {
    if (e) return send(res, 404, 'Not found', 'text/plain');
    const ext = path.extname(f).toLowerCase();
    send(res, 200, buf, MIME[ext] || 'application/octet-stream', { 'Cache-Control': 'public, max-age=86400' });
  });
}

// ============================================================
//  DATA LAYER – JSON mode
// ============================================================
let db = null;
let lastBk = '';

function seed() {
  return {
    teams: [], packages: [], rentals: [], logs: [], syncq: [], schedule: [],
    admins: [{ id: 'a1', username: 'adminyumeo', pass: ADMIN0, role: 'superadmin', createdAt: Date.now() }],
    settings: [{ id: 'main', siteName: 'PRO SCRIM YUMEO', warn: 7, botUrl: '', botToken: '', regKey: newKey(), regOpen: true }]
  };
}

function loadJson() {
  fs.mkdirSync(BK, { recursive: true });
  try {
    db = JSON.parse(fs.readFileSync(DBF, 'utf8'));
  } catch (e) {
    if (fs.existsSync(DBF)) {
      console.error('db.json bị lỗi, đã đổi tên và tạo dữ liệu mới');
      fs.renameSync(DBF, DBF.replace('.json', '.broken-' + Date.now() + '.json'));
    }
    db = seed();
    saveJson();
  }
  for (const c of COLS) if (!Array.isArray(db[c])) db[c] = [];
  if (!db.admins.length) db.admins = seed().admins;
  if (!db.settings.length) db.settings = seed().settings;
}

function saveJson() {
  const tmp = DBF + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DBF);
  const d = cyc();
  if (d !== lastBk) {
    lastBk = d;
    try {
      fs.copyFileSync(DBF, path.join(BK, 'db-' + d + '.json'));
      const L = fs.readdirSync(BK).filter(f => /^db-.*\.json$/.test(f)).sort();
      L.slice(0, Math.max(0, L.length - 14)).forEach(f => fs.unlinkSync(path.join(BK, f)));
    } catch (e) {}
  }
}

// ============================================================
//  DATA LAYER – Supabase mode
// ============================================================
async function sbGetSettings() {
  const { data, error } = await sb.from('settings').select('data').eq('id', 'main').maybeSingle();
  if (error) throw error;
  return data?.data || {};
}

async function sbSaveSettings(obj) {
  const { error } = await sb.from('settings').upsert({
    id: 'main',
    data: obj,
    updated_at: new Date().toISOString()
  });
  if (error) throw error;
}

async function sbList(col) {
  if (col === 'settings') {
    const s = await sbGetSettings();
    return [{ id: 'main', ...s }];
  }
  let q = sb.from(col).select('*');
  if (col === 'logs') q = q.order('created_at', { ascending: false }).limit(500);
  else if (col === 'teams') q = q.order('created_at', { ascending: false });
  else q = q.order('created_at', { ascending: true });
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(r => sbRowToObj(col, r));
}

async function sbGet(col, id) {
  if (col === 'settings' && id === 'main') {
    const s = await sbGetSettings();
    return { id: 'main', ...s };
  }
  const { data, error } = await sb.from(col).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return sbRowToObj(col, data);
}

function sbRowToObj(col, row) {
  if (!row) return null;
  if (col === 'settings') return { id: row.id, ...row.data };
  if (col === 'admins') return {
    id: row.id, username: row.username, role: row.role,
    pass: row.pass, createdAt: row.created_at, ...(row.data || {})
  };
  if (col === 'teams') return {
    id: row.id, name: row.name, code: row.code, logo: row.logo,
    members: row.members || [], slot: row.slot, date: row.date,
    status: row.status, ver: row.ver, sync: row.sync,
    onBot: row.on_bot, ip: row.ip, createdAt: row.created_at,
    ...(row.data || {})
  };
  if (col === 'gallery') return {
    id: row.id, img: row.img, cap: row.cap || '', createdAt: row.created_at, ...(row.data || {})
  };
  if (col === 'highlights') return {
    id: row.id, title: row.title || '', url: row.url, createdAt: row.created_at, ...(row.data || {})
  };
  if (col === 'logs') return {
    id: row.id, u: row.u, m: row.m, t: row.t, createdAt: row.created_at
  };
  return { id: row.id, createdAt: row.created_at, ...(row.data || {}) };
}

async function sbSlotTeams(slot, date) {
  const { data, error } = await sb.from('teams')
    .select('*')
    .eq('slot', slot)
    .eq('date', date)
    .neq('status', 'REJECTED')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data || []).map(r => sbRowToObj('teams', r));
}

async function sbLog(u, m) {
  const id = uid();
  const now = Date.now();
  await sb.from('logs').insert({ id, u, m, t: now, created_at: now });
  const { count } = await sb.from('logs').select('*', { count: 'exact', head: true });
  if (count && count > 3200) {
    const { data: old } = await sb.from('logs').select('id').order('created_at', { ascending: true }).limit(count - 3000);
    if (old?.length) await sb.from('logs').delete().in('id', old.map(x => x.id));
  }
}

// ============================================================
//  Unified data access
// ============================================================
async function getSettings() {
  if (USE_SUPABASE) return sbGetSettings();
  return db.settings.find(s => s.id === 'main') || {};
}

async function saveSettings(obj) {
  if (USE_SUPABASE) return sbSaveSettings(obj);
  const i = db.settings.findIndex(s => s.id === 'main');
  if (i >= 0) db.settings[i] = { id: 'main', ...obj };
  else db.settings.push({ id: 'main', ...obj });
  saveJson();
}

function slotNames(x) {
  let n = Array.isArray(x && x.names) ? x.names.map(s => String(s == null ? '' : s).trim().slice(0, 20)).filter(Boolean) : [];
  n = n.filter((v, i) => n.findIndex(w => w.toLowerCase() === v.toLowerCase()) === i).slice(0, 10);
  if (!n.length) {
    const c = Math.min(10, Math.max(1, parseInt(x && x.boards) || 4));
    n = Array.from({ length: c }, (_, k) => 'Bảng ' + 'ABCDEFGHIJ'[k]);
  }
  return n;
}
const teamBoard = t => String((t && (t.board || (t.data && t.data.board))) || '');
// Gán bảng cho từng team trong 1 khung giờ: team đã chọn bảng thì giữ nguyên, team cũ (chưa có bảng) tự xếp vào bảng còn chỗ
function assignBoards(list, S) {
  const cnt = S.names.map(() => 0), res = list.map(() => -1);
  list.forEach((t, i) => {
    const b = teamBoard(t).toLowerCase();
    const k = b ? S.names.findIndex(n => n.toLowerCase() === b) : -1;
    if (k >= 0) { res[i] = k; cnt[k]++; }
  });
  list.forEach((t, i) => {
    if (res[i] < 0) {
      let k = cnt.findIndex(c => c < S.max);
      if (k < 0) k = cnt.length - 1;
      res[i] = k; cnt[k]++;
    }
  });
  return { res, cnt };
}

async function getSlots() {
  const s = await getSettings();
  const slots = Array.isArray(s.slots) && s.slots.length
    ? s.slots
    : SLOT0.map(t => ({ t }));
  return slots.map(x => { const names = slotNames(x); return { t: x.t, max: 15, boards: names.length, names }; }).sort((a, b) => slOrd(a.t) - slOrd(b.t));
}

async function slotTeams(t, date) {
  if (USE_SUPABASE) return sbSlotTeams(t, date);
  return db.teams
    .filter(x => x.slot === t && x.date === date && x.status !== 'REJECTED')
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

async function logIt(u, m) {
  if (USE_SUPABASE) return sbLog(u, m);
  db.logs.push({ id: uid(), createdAt: Date.now(), t: Date.now(), u, m });
  if (db.logs.length > 3000) db.logs = db.logs.slice(-3000);
  saveJson();
}

async function listCol(col) {
  if (USE_SUPABASE) return sbList(col);
  return (db[col] || []).map(x => ({ ...x }));
}

async function getOne(col, id) {
  if (USE_SUPABASE) return sbGet(col, id);
  return (db[col] || []).find(x => x.id === id) || null;
}

function strip(col, o) {
  if (!o) return o;
  if (col === 'admins') {
    const { pass, ...r } = o;
    return r;
  }
  return o;
}

// ============================================================
//  Auth
// ============================================================
async function who(req) {
  const t = cookies(req).ys;
  if (!t) return null;

  if (USE_SUPABASE) {
    const { data: sess } = await sb.from('sessions').select('admin_id, exp').eq('token', t).maybeSingle();
    if (!sess || sess.exp < Date.now()) {
      if (sess) await sb.from('sessions').delete().eq('token', t);
      return null;
    }
    const { data: admin } = await sb.from('admins').select('id, username, role, pass').eq('id', sess.admin_id).maybeSingle();
    return admin ? { ...admin, token: t } : null;
  }

  const s = sessions.get(t);
  if (!s || s.exp < Date.now()) {
    if (s) sessions.delete(t);
    return null;
  }
  const a = db.admins.find(x => x.id === s.id);
  return a ? { ...a, token: t } : null;
}

async function createSession(adminId) {
  const token = crypto.randomBytes(24).toString('hex');
  const exp = Date.now() + SES_MS;
  if (USE_SUPABASE) {
    await sb.from('sessions').insert({ token, admin_id: adminId, exp });
    await sb.from('sessions').delete().lt('exp', Date.now());
  } else {
    sessions.set(token, { id: adminId, exp });
  }
  return token;
}

async function destroySession(token) {
  if (USE_SUPABASE) {
    await sb.from('sessions').delete().eq('token', token);
  } else {
    sessions.delete(token);
  }
}


// ============================================================
//  Email + thông báo thuê BOT (Gmail / webhook box)
// ============================================================
function mailConfigured() {
  return !!(
    process.env.RESEND_API_KEY ||
    process.env.BREVO_API_KEY ||
    (process.env.SMTP_USER && process.env.SMTP_PASS)
  );
}

async function sendMail({ to, subject, html, text }) {
  if (!to || !subject) return { ok: false, error: 'Thiếu email hoặc tiêu đề' };
  const from = process.env.EMAIL_FROM || process.env.SMTP_USER || 'noreply@proscrimyumeo.local';

  // 1) Resend
  if (process.env.RESEND_API_KEY) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from, to: [to], subject, html, text })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: d.message || ('Resend HTTP ' + r.status) };
    return { ok: true, id: d.id, provider: 'resend' };
  }

  // 2) Brevo (Sendinblue)
  if (process.env.BREVO_API_KEY) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        accept: 'application/json'
      },
      body: JSON.stringify({
        sender: { email: from.includes('<') ? from.replace(/.*<([^>]+)>.*/, '$1') : from, name: 'PRO SCRIM YUMEO' },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: d.message || JSON.stringify(d) || ('Brevo HTTP ' + r.status) };
    return { ok: true, id: d.messageId, provider: 'brevo' };
  }

  // 3) Gmail SMTP qua nodemailer (optional dependency)
  if (process.env.SMTP_USER && process.env.SMTP_PASS) {
    let nodemailer;
    try { nodemailer = require('nodemailer'); } catch (e) {
      return { ok: false, error: 'Cần cài nodemailer (npm i nodemailer) hoặc dùng RESEND_API_KEY / BREVO_API_KEY' };
    }
    const host = process.env.SMTP_HOST || 'smtp.gmail.com';
    const port = Number(process.env.SMTP_PORT || 465);
    const transporter = nodemailer.createTransport({
      host, port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    const info = await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.SMTP_USER,
      to, subject, html, text
    });
    return { ok: true, id: info.messageId, provider: 'smtp' };
  }

  return { ok: false, error: 'Chưa cấu hình email (RESEND_API_KEY / BREVO_API_KEY / SMTP_USER+SMTP_PASS)' };
}

function rentalMailBody(r, kind, pkgName) {
  const st = { created: 'đã được kích hoạt', renewed: 'đã được gia hạn', expiring: 'sắp hết hạn' }[kind] || 'có cập nhật';
  const title = kind === 'expiring'
    ? 'Nhắc: gói thuê BOT sắp hết hạn'
    : (kind === 'renewed' ? 'Gói thuê BOT đã gia hạn' : 'Xác nhận thuê BOT thành công');
  const end = r.end || '';
  const start = r.start || '';
  const daysLeft = end ? Math.ceil((new Date(end + 'T23:59:59+07:00') - Date.now()) / 86400000) : null;
  const text = [
    'Xin chào ' + (r.customer || 'bạn') + ',',
    '',
    'Gói thuê BOT của bạn ' + st + '.',
    'Loại: ' + (r.type || '-') + (pkgName ? ' · Gói: ' + pkgName : ''),
    'Bắt đầu: ' + start,
    'Kết thúc: ' + end + (daysLeft != null ? ' (còn ~' + daysLeft + ' ngày)' : ''),
    r.price ? ('Giá: ' + Number(r.price).toLocaleString('vi-VN') + 'đ') : '',
    r.link ? ('Link box: ' + r.link) : '',
    r.note ? ('Ghi chú: ' + r.note) : '',
    '',
    '— PRO SCRIM YUMEO'
  ].filter(Boolean).join('\n');
  const html = '<div style="font-family:system-ui,sans-serif;line-height:1.55;color:#222">'
    + '<h2 style="color:#c0266b">' + title + '</h2>'
    + '<p>Xin chào <b>' + String(r.customer || 'bạn').replace(/</g, '') + '</b>,</p>'
    + '<p>Gói thuê BOT của bạn <b>' + st + '</b>.</p>'
    + '<table style="border-collapse:collapse;font-size:14px">'
    + '<tr><td style="padding:6px 12px 6px 0;color:#666">Loại</td><td><b>' + (r.type || '-') + '</b>' + (pkgName ? ' · ' + pkgName : '') + '</td></tr>'
    + '<tr><td style="padding:6px 12px 6px 0;color:#666">Bắt đầu</td><td>' + start + '</td></tr>'
    + '<tr><td style="padding:6px 12px 6px 0;color:#666">Kết thúc</td><td><b>' + end + '</b>' + (daysLeft != null ? ' (còn ~' + daysLeft + ' ngày)' : '') + '</td></tr>'
    + (r.price ? '<tr><td style="padding:6px 12px 6px 0;color:#666">Giá</td><td>' + Number(r.price).toLocaleString('vi-VN') + 'đ</td></tr>' : '')
    + (r.link ? '<tr><td style="padding:6px 12px 6px 0;color:#666">Box</td><td><a href="' + String(r.link).replace(/"/g, '') + '">Mở box Zalo</a></td></tr>' : '')
    + '</table>'
    + (kind === 'expiring' ? '<p style="margin-top:16px;padding:12px;background:#fff7ed;border-radius:8px">Vui lòng gia hạn trước ngày hết hạn để bot không bị gián đoạn.</p>' : '')
    + '<p style="margin-top:24px;color:#888;font-size:12px">— PRO SCRIM YUMEO</p></div>';
  return { subject: '[YUMEO] ' + title + (r.customer ? ' · ' + r.customer : ''), html, text };
}

async function notifyBox(r, kind, message) {
  const settings = await getSettings();
  const hook = (settings.notifyHook || process.env.NOTIFY_WEBHOOK || '').replace(/\/+$/, '');
  const bot = (settings.botUrl || '').replace(/\/+$/, '');
  const url = hook || (bot ? bot + '/notify' : '');
  if (!url) return { ok: false, skipped: true, error: 'Chưa cấu hình webhook box (notifyHook / NOTIFY_WEBHOOK)' };
  const token = settings.botToken || process.env.BOT_TOKEN || '';
  try {
    const r2 = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Api-Key': token, Authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify({
        action: 'rental_notify',
        kind,
        message,
        rental: {
          id: r.id, customer: r.customer, gmail: r.gmail, type: r.type,
          start: r.start, end: r.end, link: r.link, threadId: r.threadId, price: r.price
        }
      }),
      signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined
    });
    if (!r2.ok) return { ok: false, error: 'Webhook HTTP ' + r2.status };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

async function notifyRental(r, kind, opts) {
  opts = opts || {};
  const packages = await listCol('packages');
  const pkgName = ((packages || []).find(p => p.id === r.packageId) || {}).name || '';
  const mail = rentalMailBody(r, kind, pkgName);
  const out = { email: null, box: null };

  if (opts.email !== false && r.gmail) {
    out.email = await sendMail({ to: String(r.gmail).trim(), subject: mail.subject, html: mail.html, text: mail.text });
  } else if (opts.email !== false && !r.gmail) {
    out.email = { ok: false, error: 'Hợp đồng chưa có Gmail' };
  }

  if (opts.box !== false) {
    out.box = await notifyBox(r, kind, mail.text);
  }
  return out;
}

async function runExpireReminders() {
  const settings = await getSettings();
  const warn = Number(settings.warn) || 7;
  const today = (() => {
    const n = new Date(Date.now() + (420 + new Date().getTimezoneOffset()) * 60000);
    return n.toISOString().slice(0, 10);
  })();
  const limit = (() => {
    const x = new Date(today + 'T00:00:00');
    x.setDate(x.getDate() + warn);
    return x.toISOString().slice(0, 10);
  })();
  const rentals = await listCol('rentals');
  const due = (rentals || []).filter(r => {
    if (!r.end || r.end < today || r.end > limit) return false;
    // đã nhắc cho cùng mốc end thì bỏ qua
    if (r.notifyExpireEnd === r.end && r.notifyExpireAt) return false;
    return true;
  });
  const results = [];
  for (const r of due) {
    const n = await notifyRental(r, 'expiring', { email: true, box: true });
    const ok = (n.email && n.email.ok) || (n.box && n.box.ok);
    if (ok) {
      // mark notified
      try {
        if (USE_SUPABASE) {
          const cur = await getOne('rentals', r.id) || r;
          const next = { ...cur, notifyExpireAt: Date.now(), notifyExpireEnd: r.end };
          delete next.id;
          await sb.from('rentals').update({ data: next }).eq('id', r.id);
        }
        // JSON mode
        if (!USE_SUPABASE && db.rentals) {
          const i = db.rentals.findIndex(x => x.id === r.id);
          if (i >= 0) {
            db.rentals[i] = { ...db.rentals[i], notifyExpireAt: Date.now(), notifyExpireEnd: r.end };
            saveJson();
          }
        }
      } catch (e) {}
    }
    results.push({ id: r.id, customer: r.customer, end: r.end, ...n });
  }
  return { ok: true, warn, today, count: results.length, results };
}


// ============================================================
//  Business logic
// ============================================================
function slimLogo(logo) {
  if (!logo || typeof logo !== 'string') return '';
  // Public boards only need tiny thumbs; huge base64 kills mobile load
  if (logo.length <= 12000) return logo;
  return '';
}

async function pubSettings() {
  const s = await getSettings();
  return {
    id: 'main',
    siteName: s.siteName || 'PRO SCRIM YUMEO',
    logo: slimLogo(s.logo) || '',
    warn: s.warn || 7,
    slots: await getSlots(),
    regOpen: s.regOpen !== false,
    join: s.join || {},
    music: s.music || {}
  };
}

async function publicData() {
  const d = cyc();
  let teams;
  if (USE_SUPABASE) {
    const { data } = await sb.from('teams')
      .select('slot, date, name, logo, status, created_at, data')
      .eq('date', d)
      .neq('status', 'REJECTED');
    teams = (data || []).map(t => ({
      slot: t.slot, date: t.date, name: t.name,
      logo: slimLogo(t.logo), status: t.status, createdAt: t.created_at,
      board: (t.data && t.data.board) || ''
    }));
  } else {
    teams = db.teams
      .filter(t => t.date === d && t.slot && t.status !== 'REJECTED')
      .map(t => ({
        slot: t.slot, date: t.date, name: t.name,
        logo: slimLogo(t.logo), status: t.status, createdAt: t.createdAt,
        board: t.board || ''
      }));
  }
  return { ...(await pubSettings()), today: d, teams };
}

async function regInfo() {
  const d = cyc();
  const slots = await getSlots();
  const result = [];
  for (const s of slots) {
    const T = await slotTeams(s.t, d);
    result.push({ ...s, n: T.length, bc: assignBoards(T, s).cnt, past: slotPast(s.t) });
  }
  const settings = await getSettings();
  return { ok: true, open: settings.regOpen !== false, today: d, slots: result };
}

async function register(b, ip) {
  const settings = await getSettings();
  if (settings.regOpen === false) return { code: 400, error: 'Đăng ký đang tạm đóng', field: 'slot' };

  const slot = String(b.slot || '').trim();
  const slots = await getSlots();
  const S = slots.find(x => x.t === slot);
  if (!S) return { code: 400, error: 'Khung giờ không hợp lệ', field: 'slot' };
  if (slotPast(slot)) return { code: 400, error: 'Khung ' + slot + ' đã qua giờ, vui lòng chọn khung khác', field: 'slot' };

  const d = cyc();
  const same = await slotTeams(slot, d);
  if (same.length >= S.max * S.boards) return { code: 400, error: 'Khung ' + slot + ' đã đủ đội', field: 'slot' };

  // Chọn bảng (tên bảng do Admin đặt trong Khung giờ)
  const { cnt } = assignBoards(same, S);
  const bn = String(b.board || '').trim();
  let bi = S.names.findIndex(n => n.toLowerCase() === bn.toLowerCase());
  if (bi < 0 && S.names.length === 1 && !bn) bi = 0;
  if (bi < 0) return { code: 400, error: 'Vui lòng chọn bảng', field: 'board' };
  if (cnt[bi] >= S.max) return { code: 400, error: S.names[bi] + ' đã đủ ' + S.max + ' đội, vui lòng chọn bảng khác', field: 'board' };

  const logo = String(b.logo || '');
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 100000)
    return { code: 400, error: 'Logo không hợp lệ hoặc quá lớn', field: 'logo' };

  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) return { code: 400, error: 'Tên Team cần 2–40 ký tự', field: 'name' };

  const code = String(b.code || '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9._-]{2,16}$/.test(code)) return { code: 400, error: 'Code Name 2–16 ký tự: chữ, số, . _ -', field: 'code' };
  if (same.some(x => String(x.code).toLowerCase() === code.toLowerCase()))
    return { code: 400, error: 'Code Name này đã có trong khung ' + slot, field: 'code' };

  const captainZalo = String(b.captainZalo || '').trim().replace(/\s+/g, ' ');
  if (captainZalo.length < 2 || captainZalo.length > 40)
    return { code: 400, error: 'Tên Zalo đội trưởng cần 2–40 ký tự', field: 'captainZalo' };
  const captainId = String(b.captainId || '').trim().replace(/\s+/g, '');
  if (captainId.length < 3 || captainId.length > 20)
    return { code: 400, error: 'ID đội trưởng cần 3–20 ký tự', field: 'captainId' };

  const M = Array.isArray(b.members) ? b.members : [];
  if (M.length < MIN_P || M.length > MAX_P) return { code: 400, error: 'Đội hình cần ' + MIN_P + '–' + MAX_P + ' người', field: 'members' };

  const mem = [];
  for (let i = 0; i < M.length; i++) {
    const nm = String(M[i] && M[i].name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    const id = String(M[i] && M[i].uid || '').trim();
    if (!nm) return { code: 400, error: 'Thành viên ' + (i + 1) + ': chưa nhập tên in-game', field: 'members' };
    if (!/^\d{5,15}$/.test(id)) return { code: 400, error: 'Thành viên ' + (i + 1) + ': ID game phải là 5–15 chữ số', field: 'members' };
    mem.push({ name: nm, uid: id });
  }
  if (new Set(mem.map(m => m.uid)).size < mem.length)
    return { code: 400, error: 'Có ID game bị nhập 2 lần', field: 'members' };

  const own = new Set(mem.map(m => m.uid));
  for (const t of same) {
    const hit = (t.members || []).find(m => own.has(m.uid));
    if (hit) return { code: 400, error: 'ID ' + hit.uid + ' đã có trong Team khác ở khung ' + slot, field: 'members' };
  }

  const t = {
    id: uid(),
    createdAt: Date.now(),
    name, code, logo, members: mem,
    captainZalo, captainId, board: S.names[bi],
    slot, date: d,
    status: 'PENDING', ver: 1, sync: 'NONE', onBot: false, ip
  };

  if (USE_SUPABASE) {
    const { error } = await sb.from('teams').insert({
      id: t.id, name: t.name, code: t.code, logo: t.logo,
      members: t.members, slot: t.slot, date: t.date,
      status: t.status, ver: t.ver, sync: t.sync,
      on_bot: t.onBot, ip: t.ip, created_at: t.createdAt,
      data: { captainZalo: t.captainZalo, captainId: t.captainId, board: t.board }
    });
    if (error) throw error;
  } else {
    db.teams.push(t);
    saveJson();
  }

  await logIt('Khách', 'Đăng ký Team ' + code + ' (khung ' + slot + ')');
  const pos = cnt[bi] + 1;
  return { code: 200, ok: true, slot, date: d, pos, board: bi + 1, boardName: S.names[bi] };
}

// ============================================================
//  Admin API
// ============================================================
async function adminApi(req, res, parts, me) {
  const m = req.method;
  const [c, id] = parts;
  const ro = me.role === 'viewer';
  const sa = me.role === 'superadmin';

  // dump
  if (parts[0] === 'dump' && m === 'GET') {
    const o = {};
    for (const k of COLS) {
      o[k] = await listCol(k);
      if (k === 'admins') o[k] = o[k].map(a => strip('admins', a));
    }
    return json(res, 200, o);
  }

  // restore
  if (parts[0] === 'restore' && m === 'POST') {
    if (!sa) return err(res, 403, 'Chỉ Super Admin được khôi phục dữ liệu');
    const o = await body(req, 40e6);

    if (USE_SUPABASE) {
      for (const k of COLS) {
        if (!Array.isArray(o[k])) continue;
        await sb.from(k).delete().neq('id', '___never___');
        if (k === 'settings' && o[k][0]) {
          await sbSaveSettings(o[k][0]);
          continue;
        }
        if (k === 'admins') {
          for (const a of o[k]) {
            await sb.from('admins').upsert({
              id: a.id,
              username: a.username,
              pass: a.pass || ADMIN0,
              role: a.role || 'admin',
              created_at: a.createdAt || Date.now()
            });
          }
          continue;
        }
        const rows = o[k].map(item => {
          if (k === 'teams') return {
            id: item.id, name: item.name, code: item.code, logo: item.logo,
            members: item.members || [], slot: item.slot, date: item.date,
            status: item.status || 'PENDING', ver: item.ver || 1,
            sync: item.sync || 'NONE', on_bot: !!item.onBot, ip: item.ip,
            created_at: item.createdAt || Date.now()
          };
          if (k === 'gallery') return { id: item.id, img: item.img, cap: item.cap || '', created_at: item.createdAt || Date.now() };
          if (k === 'highlights') return { id: item.id, title: item.title || '', url: item.url, created_at: item.createdAt || Date.now() };
          if (k === 'logs') return { id: item.id, u: item.u, m: item.m, t: item.t, created_at: item.createdAt || Date.now() };
          return { id: item.id, data: item, created_at: item.createdAt || Date.now() };
        });
        for (let i = 0; i < rows.length; i += 50) {
          await sb.from(k).insert(rows.slice(i, i + 50));
        }
      }
    } else {
      const keepAdm = db.admins;
      for (const k of COLS) db[k] = Array.isArray(o[k]) ? o[k] : [];
      db.admins = db.admins.length
        ? db.admins.map(a => a.pass ? a : { ...a, pass: (keepAdm.find(x => x.id === a.id) || {}).pass || ADMIN0 })
        : keepAdm;
      if (!db.settings.length) db.settings = seed().settings;
      saveJson();
    }
    await logIt(me.username, 'Khôi phục dữ liệu');
    return json(res, 200, { ok: true });
  }

  // clear
  if (parts[0] === 'clear' && m === 'POST') {
    if (!sa) return err(res, 403, 'Chỉ Super Admin được xoá dữ liệu');
    const o = await body(req, 1e5);
    const keep = Array.isArray(o.keep) ? o.keep : [];

    if (USE_SUPABASE) {
      for (const k of COLS) {
        if (keep.includes(k)) continue;
        await sb.from(k).delete().neq('id', '___never___');
      }
      const { count } = await sb.from('admins').select('*', { count: 'exact', head: true });
      if (!count) {
        await sb.from('admins').insert({
          id: 'a1', username: 'adminyumeo', pass: ADMIN0, role: 'superadmin', created_at: Date.now()
        });
      }
      const s = await sbGetSettings();
      if (!s.siteName) await sbSaveSettings({ siteName: 'PRO SCRIM YUMEO', warn: 7, botUrl: '', botToken: '', regKey: newKey(), regOpen: true });
    } else {
      for (const k of COLS) if (!keep.includes(k)) db[k] = [];
      if (!db.admins.length) db.admins = seed().admins;
      if (!db.settings.length) db.settings = seed().settings;
      saveJson();
    }
    return json(res, 200, { ok: true });
  }

  // Generic CRUD
  const col = parts[0] === 'db' ? parts[1] : c;
  const rid = parts[0] === 'db' ? parts[2] : id;
  if (!COLS.includes(col)) return err(res, 404, 'Không có bộ dữ liệu này');

  if (m === 'GET') {
    if (rid) return json(res, 200, strip(col, await getOne(col, rid)));
    return json(res, 200, (await listCol(col)).map(x => strip(col, x)));
  }

  if (ro && !(col === 'logs' && m === 'POST')) return err(res, 403, 'Tài khoản chỉ có quyền xem');

  if (col === 'admins') {
    const own = rid === me.id;
    if (!sa && !(m === 'PUT' && own)) return err(res, 403, 'Chỉ Super Admin được quản lý tài khoản');
  }

  // POST create
  if (m === 'POST' && !rid) {
    const o = await body(req, 3e6);
    const idn = uid();
    const now = Date.now();

    if (col === 'admins') {
      if (!o.pass) return err(res, 400, 'Thiếu mật khẩu');
      const pass = hashPw(String(o.pass));
      if (USE_SUPABASE) {
        const { error } = await sb.from('admins').insert({
          id: idn, username: o.username, pass, role: o.role || 'admin', created_at: now
        });
        if (error) return err(res, 400, error.message || 'Không tạo được tài khoản');
      } else {
        db.admins.push({ id: idn, username: o.username, pass, role: o.role || 'admin', createdAt: now });
        saveJson();
      }
      return json(res, 200, strip('admins', { id: idn, username: o.username, role: o.role || 'admin', createdAt: now }));
    }

    if (LIMIT[col]) {
      const list = await listCol(col);
      if (list.length >= LIMIT[col]) return err(res, 400, 'Tối đa ' + LIMIT[col] + ' ảnh, hãy xoá bớt');
    }
    if (col === 'gallery' && !/^data:image\/(jpeg|png|webp);base64,/.test(String(o.img || '')))
      return err(res, 400, 'Ảnh không hợp lệ');

    if (USE_SUPABASE) {
      if (col === 'teams') {
        const row = {
          id: idn, name: o.name, code: o.code, logo: o.logo,
          members: o.members || [], slot: o.slot, date: o.date,
          status: o.status || 'PENDING', ver: o.ver || 1,
          sync: o.sync || 'NONE', on_bot: !!o.onBot, ip: o.ip, created_at: now,
          data: { captainZalo: o.captainZalo || '', captainId: o.captainId || '', board: String(o.board || '') }
        };
        await sb.from('teams').insert(row);
        return json(res, 200, sbRowToObj('teams', row));
      }
      if (col === 'gallery') {
        const row = { id: idn, img: o.img, cap: o.cap || '', created_at: now };
        await sb.from('gallery').insert(row);
        return json(res, 200, sbRowToObj('gallery', row));
      }
      if (col === 'highlights') {
        const row = { id: idn, title: o.title || '', url: o.url, created_at: now };
        await sb.from('highlights').insert(row);
        return json(res, 200, sbRowToObj('highlights', row));
      }
      if (col === 'logs') {
        const row = { id: idn, u: o.u, m: o.m, t: o.t || now, created_at: now };
        await sb.from('logs').insert(row);
        return json(res, 200, sbRowToObj('logs', row));
      }
      if (col === 'settings') {
        await sbSaveSettings({ ...o });
        return json(res, 200, { id: 'main', ...o });
      }
      await sb.from(col).insert({ id: idn, data: o, created_at: now });
      return json(res, 200, { id: idn, createdAt: now, ...o });
    }

    // JSON mode
    const n = { id: idn, createdAt: now, ...o };
    if (col === 'admins' && !n.pass) return err(res, 400, 'Thiếu mật khẩu');
    db[col].push(n);
    if (col === 'logs' && db.logs.length > 3000) db.logs = db.logs.slice(-3000);
    saveJson();
    return json(res, 200, strip(col, n));
  }

  // PUT update
  if (m === 'PUT' && rid) {
    let o = await body(req, 3e6);
    if (col === 'admins' && !sa) o = { pass: o.pass };
    delete o.id;

    if (USE_SUPABASE) {
      if (col === 'settings') {
        const cur = await sbGetSettings();
        const next = { ...cur, ...o };
        await sbSaveSettings(next);
        return json(res, 200, { id: 'main', ...next });
      }
      if (col === 'admins') {
        const upd = {};
        if (o.username) upd.username = o.username;
        if (o.role) upd.role = o.role;
        if (o.pass) upd.pass = hashPw(String(o.pass));
        await sb.from('admins').update(upd).eq('id', rid);
        return json(res, 200, strip('admins', await getOne('admins', rid)));
      }
      if (col === 'teams') {
        const upd = {};
        ['name', 'code', 'logo', 'members', 'slot', 'date', 'status', 'ver', 'sync'].forEach(k => {
          if (o[k] !== undefined) upd[k] = o[k];
        });
        if (o.onBot !== undefined) upd.on_bot = !!o.onBot;
        if (o.captainZalo !== undefined || o.captainId !== undefined || o.board !== undefined) {
        const cur = await getOne('teams', rid) || {};
        upd.data = {
          ...(cur.captainZalo || cur.captainId ? { captainZalo: cur.captainZalo, captainId: cur.captainId } : {}),
          ...(cur.board ? { board: cur.board } : {}),
          ...(o.captainZalo !== undefined ? { captainZalo: o.captainZalo } : {}),
          ...(o.captainId !== undefined ? { captainId: o.captainId } : {}),
          ...(o.board !== undefined ? { board: String(o.board || '') } : {})
        };
      }
        await sb.from('teams').update(upd).eq('id', rid);
        return json(res, 200, await getOne('teams', rid));
      }
      if (col === 'gallery') {
        const upd = {};
        if (o.img !== undefined) upd.img = o.img;
        if (o.cap !== undefined) upd.cap = o.cap;
        await sb.from('gallery').update(upd).eq('id', rid);
        return json(res, 200, await getOne('gallery', rid));
      }
      if (col === 'highlights') {
        const upd = {};
        if (o.title !== undefined) upd.title = o.title;
        if (o.url !== undefined) upd.url = o.url;
        await sb.from('highlights').update(upd).eq('id', rid);
        return json(res, 200, await getOne('highlights', rid));
      }
      const cur = await getOne(col, rid);
      if (!cur) {
        await sb.from(col).insert({ id: rid, data: o, created_at: Date.now() });
        return json(res, 200, { id: rid, ...o });
      }
      await sb.from(col).update({ data: { ...cur, ...o, id: undefined } }).eq('id', rid);
      return json(res, 200, { id: rid, ...cur, ...o });
    }

    // JSON mode
    const L = db[col];
    const i = L.findIndex(x => x.id === rid);
    if (i < 0) {
      if (col === 'settings') {
        L.push({ id: rid, ...o });
        saveJson();
        return json(res, 200, L[L.length - 1]);
      }
      return json(res, 200, null);
    }
    L[i] = { ...L[i], ...o };
    saveJson();
    return json(res, 200, strip(col, L[i]));
  }

  // DELETE
  if (m === 'DELETE' && rid) {
    if (col === 'admins' && rid === me.id) return err(res, 400, 'Không thể xoá chính mình');
    if (USE_SUPABASE) {
      await sb.from(col).delete().eq('id', rid);
    } else {
      db[col] = db[col].filter(x => x.id !== rid);
      saveJson();
    }
    return json(res, 200, { ok: true });
  }

  return err(res, 405, 'Không hỗ trợ');
}

// ============================================================
//  Router
// ============================================================
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    const m = req.method;

    if (p.startsWith('/api/')) {
      const parts = p.slice(5).split('/').filter(Boolean);
      const ip = ipOf(req);

      if (m !== 'GET' && req.headers['content-type'] && !/application\/json/.test(req.headers['content-type']))
        return err(res, 415, 'Sai định dạng');

      // Public
      // Notify rental (admin)
      if (parts[0] === 'notify' && parts[1] === 'rental' && m === 'POST') {
        const me = await who(req);
        if (!me) return err(res, 401, 'Chưa đăng nhập');
        const payload = await body(req).catch(() => ({}));
        const id = payload.id;
        const kind = payload.kind || 'created';
        let r = id ? await getOne('rentals', id) : payload.rental;
        if (!r) return err(res, 404, 'Không tìm thấy hợp đồng');
        const n = await notifyRental(r, kind, { email: payload.email !== false, box: payload.box !== false });
        await logIt(me.username || 'Admin', 'Thông báo thuê BOT (' + kind + ') · ' + (r.customer || id));
        return json(res, 200, n);
      }
      // Cron nhắc hết hạn
      if (parts[0] === 'notify' && parts[1] === 'rental-reminders' && (m === 'POST' || m === 'GET')) {
        const secret = process.env.CRON_SECRET || '';
        const me = await who(req);
        const hdr = (req.headers['x-cron-secret'] || '');
        if (!me && (!secret || hdr !== secret)) return err(res, 401, 'Unauthorized');
        const out = await runExpireReminders();
        return json(res, 200, out);
      }

      if (parts[0] === 'public' && m === 'GET') return json(res, 200, await publicData(), { 'Cache-Control': 'public, max-age=20, stale-while-revalidate=40' });
      if (parts[0] === 'highlights' && m === 'GET' && !parts[1]) {
        const list = await listCol('highlights');
        return json(res, 200, list.map(g => ({ id: g.id, title: g.title || '', url: g.url, createdAt: g.createdAt })));
      }
      if (parts[0] === 'gallery' && m === 'GET' && !parts[1]) {
        const list = await listCol('gallery');
        return json(res, 200, list.map(g => ({ id: g.id, img: g.img, cap: g.cap || '' })));
      }

      // Register
      if (parts[0] === 'reg' && parts[1]) {
        const settings = await getSettings();
        if (parts[1] !== settings.regKey) return err(res, 404, 'Link đăng ký không hợp lệ hoặc đã đổi');
        if (m === 'GET') return json(res, 200, await regInfo());
        if (m === 'POST') {
          if (limited('reg:' + ip, 8, 600e3)) return err(res, 429, 'Bạn gửi quá nhiều lần, thử lại sau ít phút');
          const r = await register(await body(req, 700e3), ip);
          return json(res, r.code, r.code === 200 ? r : { error: r.error, field: r.field });
        }
      }

      // Login
      if (parts[0] === 'login' && m === 'POST') {
        if (limited('login:' + ip, 10, 600e3)) return err(res, 429, 'Đăng nhập sai quá nhiều lần, thử lại sau 10 phút');
        const o = await body(req, 1e4);
        let a = null;
        if (USE_SUPABASE) {
          const { data } = await sb.from('admins').select('*').eq('username', String(o.u || '')).maybeSingle();
          if (data && data.pass === hashPw(String(o.p || ''))) a = data;
        } else {
          a = db.admins.find(x => x.username === String(o.u || '') && x.pass === hashPw(String(o.p || '')));
        }
        if (!a) return err(res, 401, 'Sai tài khoản hoặc mật khẩu');
        const token = await createSession(a.id);
        const secure = req.socket.encrypted || /https/i.test(req.headers['x-forwarded-proto'] || '') || /https/i.test(req.headers['cf-visitor'] || '');
        return json(res, 200, { ok: true, user: { id: a.id, username: a.username, role: a.role } }, {
          'Set-Cookie': `ys=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SES_MS / 1000}${secure ? '; Secure' : ''}`
        });
      }

      if (parts[0] === 'logout') {
        const t = cookies(req).ys;
        if (t) await destroySession(t);
        return json(res, 200, { ok: true }, { 'Set-Cookie': 'ys=; Path=/; Max-Age=0' });
      }

      const me = await who(req);
      if (!me) {
        if (m === 'GET' && parts[0] === 'db' && parts[1] === 'settings' && parts[2] === 'main')
          return json(res, 200, await pubSettings());
        return err(res, 401, 'Chưa đăng nhập');
      }

      if (parts[0] === 'me') return json(res, 200, { id: me.id, username: me.username, role: me.role });

      // Upload music (chỉ hoạt động tốt trên VPS / Node)
      if (parts[0] === 'upload-music' && m === 'POST') {
        if (me.role === 'viewer') return err(res, 403, 'Tài khoản chỉ có quyền xem');
        const o = await body(req, 18e6);
        let nm = String(o.name || 'bai-hat.mp3').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
        if (!/\.(mp3|m4a|ogg|wav)$/.test(nm)) return err(res, 400, 'Chỉ nhận file .mp3, .m4a, .ogg, .wav');
        const buf = Buffer.from(String(o.data || ''), 'base64');
        if (buf.length < 1000) return err(res, 400, 'File rỗng hoặc lỗi');
        if (buf.length > 12e6) return err(res, 413, 'File quá lớn (tối đa khoảng 12 MB)');
        const dir = path.join(ROOT, 'assets', 'music');
        fs.mkdirSync(dir, { recursive: true });
        let fn = nm, k = 1;
        while (fs.existsSync(path.join(dir, fn))) fn = nm.replace(/(\.[a-z0-9]+)$/, '-' + (++k) + '$1');
        fs.writeFileSync(path.join(dir, fn), buf);
        return json(res, 200, { path: 'assets/music/' + fn, size: buf.length });
      }

      if (parts[0] === 'upload-music-part' && m === 'POST') {
        if (me.role === 'viewer') return err(res, 403, 'Tài khoản chỉ có quyền xem');
        const o = await body(req, 2e6);
        const id = String(o.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
        const i = +o.i, n = +o.n;
        if (!id || !(n >= 1 && n <= 20000) || !(i >= 0 && i < n)) return err(res, 400, 'Dữ liệu tải lên không hợp lệ');
        const dir = path.join(ROOT, 'assets', 'music');
        fs.mkdirSync(dir, { recursive: true });
        const now = Date.now();
        for (const [k, v] of UPL) if (now - v.t > 30 * 60e3) { UPL.delete(k); fs.unlink(v.tmp, () => {}); }
        let u = UPL.get(id);
        if (!u) {
          if (i !== 0) return err(res, 400, 'Thiếu phần đầu của file');
          u = { t: now, tmp: path.join(dir, '.upload-' + id + '.part'), next: 0, size: 0 };
          fs.writeFileSync(u.tmp, '');
          UPL.set(id, u);
        }
        if (i !== u.next) {
          UPL.delete(id);
          fs.unlink(u.tmp, () => {});
          return err(res, 400, 'Phần file không đúng thứ tự, hãy tải lại');
        }
        const ch = Buffer.from(String(o.data || ''), 'base64');
        fs.appendFileSync(u.tmp, ch);
        u.next++;
        u.size += ch.length;
        u.t = now;
        if (i < n - 1) return json(res, 200, { ok: true, part: i });
        UPL.delete(id);
        let nm = String(o.name || 'bai-hat.mp3').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
        if (!/\.(mp3|m4a|ogg|wav)$/.test(nm)) { fs.unlink(u.tmp, () => {}); return err(res, 400, 'Chỉ nhận file .mp3, .m4a, .ogg, .wav'); }
        if (u.size < 1000) { fs.unlink(u.tmp, () => {}); return err(res, 400, 'File rỗng hoặc lỗi'); }
        let fn = nm, k = 1;
        while (fs.existsSync(path.join(dir, fn))) fn = nm.replace(/(\.[a-z0-9]+)$/, '-' + (++k) + '$1');
        fs.renameSync(u.tmp, path.join(dir, fn));
        return json(res, 200, { path: 'assets/music/' + fn, size: u.size });
      }

      if (parts[0] === 'resolve' && m === 'GET') {
        let cur = u.searchParams.get('u') || '';
        const okHost = h => /(^|\.)tiktok\.com$/i.test(h);
        try {
          for (let k = 0; k < 6; k++) {
            const x = new URL(cur);
            if (!/^https?:$/.test(x.protocol) || !okHost(x.hostname)) return json(res, 200, { url: cur, resolved: false });
            if (/\/video\/\d+/.test(x.pathname)) return json(res, 200, { url: x.origin + x.pathname, resolved: true });
            const r = await fetch(x.href, {
              redirect: 'manual',
              headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
              signal: AbortSignal.timeout(8000)
            });
            const loc = r.headers.get('location');
            if (!loc) break;
            cur = new URL(loc, x.href).href;
          }
        } catch (e) {}
        return json(res, 200, { url: u.searchParams.get('u') || '', resolved: false });
      }

      return await adminApi(req, res, parts, me);
    }

    // Static pages
    if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
    if (p === '/' || p === '/index.html' || /^\/dang-ky\/[\w-]+\/?$/.test(p)) return page(res, 'index.html');
    if (p === '/admin' || p === '/admin/' || p === '/admin.html') return page(res, 'admin.html');
    if (p.startsWith('/assets/')) return asset(res, p.slice(8));
    if (p === '/favicon.ico') return asset(res, 'favicon.png');
    return send(res, 404, '<!doctype html><meta charset="utf-8"><title>Không tìm thấy</title><p style="font:16px sans-serif;text-align:center;margin-top:20vh">Không tìm thấy trang. <a href="/">Về trang chủ</a></p>', 'text/html; charset=utf-8');
  } catch (e) {
    if (!res.headersSent) err(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, e.code ? e.message : 'Lỗi máy chủ');
    if (!e.code) console.error(e);
  }
});

// ---------- Start ----------
(async () => {
  if (!USE_SUPABASE) loadJson();

  // Đảm bảo có admin + settings khi dùng Supabase lần đầu
  if (USE_SUPABASE) {
    try {
      const { count } = await sb.from('admins').select('*', { count: 'exact', head: true });
      if (!count) {
        await sb.from('admins').insert({
          id: 'a1', username: 'adminyumeo', pass: ADMIN0, role: 'superadmin', created_at: Date.now()
        });
        console.log('\x1b[38;2;74;222;128m[DB]\x1b[0m Admin mặc định: adminyumeo');
      }
      const s = await sbGetSettings();
      if (!s.siteName) {
        await sbSaveSettings({
          siteName: 'PRO SCRIM YUMEO', warn: 7, botUrl: '', botToken: '',
          regKey: newKey(), regOpen: true
        });
        console.log('\x1b[38;2;74;222;128m[DB]\x1b[0m Settings mặc định đã tạo');
      }
    } catch (e) {
      console.error('[DB] Lỗi khởi tạo Supabase:', e.message);
      console.error('→ Hãy chạy file sql/schema.sql trong Supabase SQL Editor trước.');
    }
  }

  server.listen(PORT, async () => {
    const s = await getSettings();
    const reg = s.regKey || '...';
    // ANSI: hồng pastel cho terminal hiện đại (Windows Terminal / VS Code)
    const P = {
      r: '\x1b[0m',
      bold: '\x1b[1m',
      dim: '\x1b[2m',
      pink: '\x1b[38;2;244;114;182m',
      pink2: '\x1b[38;2;249;168;212m',
      rose: '\x1b[38;2;251;207;232m',
      white: '\x1b[38;2;255;245;250m',
      mute: '\x1b[38;2;180;140;165m',
      ok: '\x1b[38;2;74;222;128m',
      line: '\x1b[38;2;243;184;214m'
    };
    const L = P.line + '  ─────────────────────────────────────────────────' + P.r;
    const logo = [
      '',
      P.pink2 + '              .·:·.·:·  ✦  ·:·.·:·.' + P.r,
      P.pink + P.bold + '           ✦  PRO  SCRIM  YUMEO  ✦' + P.r,
      P.rose + '              ♡  soft pink edition  ♡' + P.r,
      P.pink2 + '              ·:·.·:·  ✦  ·:·.·:·.' + P.r,
      ''
    ].join('\n');
    const row = (k, v, c) => '  ' + P.mute + k.padEnd(10) + P.r + (c || P.white) + v + P.r;
    console.log(logo);
    console.log(L);
    console.log(row('Status', 'ONLINE  ●', P.ok + P.bold));
    console.log(row('Runtime', 'Node.js'));
    console.log(row('Database', USE_SUPABASE ? 'Supabase (Postgres)' : 'data/db.json'));
    console.log(L);
    console.log(row('Website', 'http://localhost:' + PORT + '/', P.pink + P.bold));
    console.log(row('Admin', 'http://localhost:' + PORT + '/admin', P.pink2));
    console.log(row('Link ĐK', 'http://localhost:' + PORT + '/dang-ky/' + reg, P.rose));
    console.log(L);
    console.log(P.dim + P.mute + '  Tip: mở Website trên trình duyệt · Ctrl+C để dừng' + P.r);
    console.log('');
  });
})();
