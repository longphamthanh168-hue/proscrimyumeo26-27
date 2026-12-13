/**
 * PRO SCRIM YUMEO - Netlify Function (API layer)
 * Thay thế server.js khi deploy trên Netlify.
 * Dùng Supabase (Postgres) làm database thật.
 *
 * Biến môi trường bắt buộc trên Netlify:
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */
'use strict';

const { createClient } = require('@supabase/supabase-js');
const crypto = require('crypto');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY');
}

const sb = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_KEY || 'missing', {
  auth: { persistSession: false, autoRefreshToken: false }
});

const COLS = ['teams', 'packages', 'rentals', 'admins', 'logs', 'settings', 'syncq', 'schedule', 'gallery', 'highlights'];
const ADMIN0 = 'a6fd551abda7af762ab622470c80cb593c0b2bcbe6635d84643079f40c983db3';
const SLOT0 = ['10:00', '13:00', '15:00', '18:00', '20:00', '22:00', '23:50', '01:40', '03:30'];
const MIN_P = 4, MAX_P = 6;
const SES_MS = 7 * 24 * 3600e3;
const LIMIT = { gallery: 60, highlights: 60 };

const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const hashPw = p => crypto.createHash('sha256').update('tbm:' + p).digest('hex');
const newKey = () => crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || uid();

/* ---------- Giờ Việt Nam ---------- */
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

/* ---------- Helpers ---------- */
function json(status, body, extraHeaders = {}) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Credentials': 'true',
      ...extraHeaders
    },
    body: JSON.stringify(body === undefined ? null : body)
  };
}
function err(status, message, field) {
  return json(status, { error: message, field });
}

function parseCookies(header) {
  const o = {};
  (header || '').split(';').forEach(c => {
    const i = c.indexOf('=');
    if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return o;
}

function getIp(event) {
  return (event.headers['x-nf-client-connection-ip']
    || event.headers['x-forwarded-for']
    || event.headers['client-ip']
    || '').split(',')[0].trim() || '0.0.0.0';
}

/* ---------- Rate limit đơn giản (in-memory per instance, đủ dùng) ---------- */
const hits = new Map();
function limited(key, max, ms) {
  const n = Date.now();
  const L = (hits.get(key) || []).filter(x => n - x < ms);
  L.push(n);
  hits.set(key, L);
  return L.length > max;
}

/* ---------- Data access ---------- */
async function getSettings() {
  const { data, error } = await sb.from('settings').select('data').eq('id', 'main').maybeSingle();
  if (error) throw error;
  return data?.data || {};
}

async function saveSettings(obj) {
  const { error } = await sb.from('settings').upsert({ id: 'main', data: obj, updated_at: new Date().toISOString() });
  if (error) throw error;
}

async function getSlots() {
  const s = await getSettings();
  const slots = Array.isArray(s.slots) && s.slots.length ? s.slots : SLOT0.map(t => ({ t }));
  return slots.map(x => ({ t: x.t, max: 15, boards: Math.min(10,Math.max(4,parseInt(x.boards)||4)) })).sort((a, b) => slOrd(a.t) - slOrd(b.t));
}

async function slotTeams(slot, date) {
  const { data, error } = await sb.from('teams')
    .select('*')
    .eq('slot', slot)
    .eq('date', date)
    .neq('status', 'REJECTED')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function logIt(u, m) {
  const id = uid();
  const now = Date.now();
  await sb.from('logs').insert({ id, u, m, t: now, created_at: now });
  // Giữ tối đa ~3000 bản ghi
  const { count } = await sb.from('logs').select('*', { count: 'exact', head: true });
  if (count && count > 3200) {
    const { data: old } = await sb.from('logs').select('id').order('created_at', { ascending: true }).limit(count - 3000);
    if (old?.length) {
      await sb.from('logs').delete().in('id', old.map(x => x.id));
    }
  }
}

async function who(event) {
  const cookies = parseCookies(event.headers.cookie || event.headers.Cookie);
  const token = cookies.ys;
  if (!token) return null;
  const { data: sess } = await sb.from('sessions').select('admin_id, exp').eq('token', token).maybeSingle();
  if (!sess || sess.exp < Date.now()) {
    if (sess) await sb.from('sessions').delete().eq('token', token);
    return null;
  }
  const { data: admin } = await sb.from('admins').select('id, username, role, pass').eq('id', sess.admin_id).maybeSingle();
  if (!admin) return null;
  return { ...admin, token };
}

function strip(col, o) {
  if (!o) return o;
  if (col === 'admins') {
    const { pass, ...r } = o;
    return r;
  }
  return o;
}

function rowToObj(col, row) {
  if (!row) return null;
  if (col === 'settings') return { id: row.id, ...row.data };
  if (col === 'admins') return { id: row.id, username: row.username, role: row.role, createdAt: row.created_at, ...(row.data || {}) };
  if (col === 'teams') {
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      logo: row.logo,
      members: row.members || [],
      slot: row.slot,
      date: row.date,
      status: row.status,
      ver: row.ver,
      sync: row.sync,
      onBot: row.on_bot,
      ip: row.ip,
      createdAt: row.created_at,
      ...(row.data || {})
    };
  }
  if (col === 'gallery') return { id: row.id, img: row.img, cap: row.cap || '', createdAt: row.created_at, ...(row.data || {}) };
  if (col === 'highlights') return { id: row.id, title: row.title || '', url: row.url, createdAt: row.created_at, ...(row.data || {}) };
  if (col === 'logs') return { id: row.id, u: row.u, m: row.m, t: row.t, createdAt: row.created_at };
  // packages, rentals, schedule, syncq
  return { id: row.id, createdAt: row.created_at, ...(row.data || {}) };
}

async function listCol(col) {
  if (col === 'settings') {
    const s = await getSettings();
    return [{ id: 'main', ...s }];
  }
  let q = sb.from(col).select('*');
  if (col === 'logs') q = q.order('created_at', { ascending: false }).limit(500);
  else if (col === 'teams') q = q.order('created_at', { ascending: false });
  else q = q.order('created_at', { ascending: true });
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(r => rowToObj(col, r));
}

async function getOne(col, id) {
  if (col === 'settings' && id === 'main') {
    const s = await getSettings();
    return { id: 'main', ...s };
  }
  const { data, error } = await sb.from(col).select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return rowToObj(col, data);
}

/* ---------- Public helpers ---------- */
async function pubSettings() {
  const s = await getSettings();
  return {
    id: 'main',
    siteName: s.siteName || 'PRO SCRIM YUMEO',
    logo: s.logo || '',
    warn: s.warn || 7,
    slots: await getSlots(),
    regOpen: s.regOpen !== false,
    join: s.join || {},
    music: s.music || {}
  };
}

async function publicData() {
  const d = cyc();
  const { data: teams } = await sb.from('teams')
    .select('slot, date, name, logo, status, created_at')
    .eq('date', d)
    .neq('status', 'REJECTED');
  return {
    ...(await pubSettings()),
    today: d,
    teams: (teams || []).map(t => ({
      slot: t.slot,
      date: t.date,
      name: t.name,
      logo: t.logo || '',
      status: t.status,
      createdAt: t.created_at
    }))
  };
}

async function regInfo() {
  const d = cyc();
  const slots = await getSlots();
  const result = [];
  for (const s of slots) {
    const n = (await slotTeams(s.t, d)).length;
    result.push({ ...s, n, past: slotPast(s.t) });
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

  const logo = String(b.logo || '');
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(logo) || logo.length > 450000)
    return { code: 400, error: 'Logo không hợp lệ hoặc quá lớn', field: 'logo' };

  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) return { code: 400, error: 'Tên Team cần 2–40 ký tự', field: 'name' };

  const code = String(b.code || '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9._-]{2,16}$/.test(code)) return { code: 400, error: 'Code Name 2–16 ký tự: chữ, số, . _ -', field: 'code' };
  if (same.some(x => String(x.code).toLowerCase() === code.toLowerCase()))
    return { code: 400, error: 'Code Name này đã có trong khung ' + slot, field: 'code' };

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
  if (new Set(mem.map(m => m.uid)).size < mem.length) return { code: 400, error: 'Có ID game bị nhập 2 lần', field: 'members' };

  const own = new Set(mem.map(m => m.uid));
  for (const t of same) {
    const hit = (t.members || []).find(m => own.has(m.uid));
    if (hit) return { code: 400, error: 'ID ' + hit.uid + ' đã có trong Team khác ở khung ' + slot, field: 'members' };
  }

  const t = {
    id: uid(),
    name,
    code,
    logo,
    members: mem,
    slot,
    date: d,
    status: 'PENDING',
    ver: 1,
    sync: 'NONE',
    on_bot: false,
    ip,
    created_at: Date.now()
  };
  const { error } = await sb.from('teams').insert(t);
  if (error) throw error;
  await logIt('Khách', 'Đăng ký Team ' + code + ' (khung ' + slot + ')');
  const pos = same.length + 1;
  return { code: 200, ok: true, slot, date: d, pos, board: Math.ceil(pos / S.max) };
}

/* ---------- Admin CRUD ---------- */
async function adminApi(event, parts, me, method, body) {
  const [c, id] = parts;
  const ro = me.role === 'viewer';
  const sa = me.role === 'superadmin';

  // dump / restore / clear
  if (parts[0] === 'dump' && method === 'GET') {
    const o = {};
    for (const k of COLS) {
      o[k] = await listCol(k);
      if (k === 'admins') o[k] = o[k].map(a => strip('admins', a));
    }
    return json(200, o);
  }
  if (parts[0] === 'restore' && method === 'POST') {
    if (!sa) return err(403, 'Chỉ Super Admin được khôi phục dữ liệu');
    // body đã là object chứa liệu đầy đủ
    for (const k of COLS) {
      if (!Array.isArray(body[k])) continue;
      // Xóa hết rồi insert lại (đơn giản, an toàn cho dữ liệu nhỏ)
      await sb.from(k).delete().neq('id', '___never___');
      if (k === 'settings' && body[k][0]) {
        await saveSettings(body[k][0]);
        continue;
      }
      if (k === 'admins') {
        for (const a of body[k]) {
          await sb.from('admins').upsert({
            id: a.id,
            username: a.username,
            pass: a.pass || ADMIN0,
            role: a.role || 'admin',
            created_at: a.createdAt || Date.now(),
            data: {}
          });
        }
        continue;
      }
      // các bảng khác
      const rows = body[k].map(item => {
        if (k === 'teams') {
          return {
            id: item.id,
            name: item.name,
            code: item.code,
            logo: item.logo,
            members: item.members || [],
            slot: item.slot,
            date: item.date,
            status: item.status || 'PENDING',
            ver: item.ver || 1,
            sync: item.sync || 'NONE',
            on_bot: !!item.onBot,
            ip: item.ip,
            created_at: item.createdAt || Date.now()
          };
        }
        if (k === 'gallery') return { id: item.id, img: item.img, cap: item.cap || '', created_at: item.createdAt || Date.now() };
        if (k === 'highlights') return { id: item.id, title: item.title || '', url: item.url, created_at: item.createdAt || Date.now() };
        if (k === 'logs') return { id: item.id, u: item.u, m: item.m, t: item.t, created_at: item.createdAt || Date.now() };
        return { id: item.id, data: item, created_at: item.createdAt || Date.now() };
      });
      if (rows.length) {
        // insert theo batch nhỏ
        for (let i = 0; i < rows.length; i += 50) {
          await sb.from(k).insert(rows.slice(i, i + 50));
        }
      }
    }
    await logIt(me.username, 'Khôi phục dữ liệu');
    return json(200, { ok: true });
  }
  if (parts[0] === 'clear' && method === 'POST') {
    if (!sa) return err(403, 'Chỉ Super Admin được xoá dữ liệu');
    const keep = Array.isArray(body.keep) ? body.keep : [];
    for (const k of COLS) {
      if (keep.includes(k)) continue;
      await sb.from(k).delete().neq('id', '___never___');
    }
    // đảm bảo admin + settings còn
    const { count: ac } = await sb.from('admins').select('*', { count: 'exact', head: true });
    if (!ac) {
      await sb.from('admins').insert({
        id: 'a1', username: 'adminyumeo', pass: ADMIN0, role: 'superadmin', created_at: Date.now()
      });
    }
    const s = await getSettings();
    if (!s.siteName) await saveSettings({ siteName: 'PRO SCRIM YUMEO', warn: 7, botUrl: '', botToken: '', regKey: newKey(), regOpen: true });
    return json(200, { ok: true });
  }

  // Generic CRUD
  const col = parts[0] === 'db' ? parts[1] : c;
  const rid = parts[0] === 'db' ? parts[2] : id;
  if (!COLS.includes(col)) return err(404, 'Không có bộ dữ liệu này');

  if (method === 'GET') {
    if (rid) return json(200, strip(col, await getOne(col, rid)));
    return json(200, (await listCol(col)).map(x => strip(col, x)));
  }

  if (ro && !(col === 'logs' && method === 'POST')) return err(403, 'Tài khoản chỉ có quyền xem');

  if (col === 'admins') {
    const own = rid === me.id;
    if (!sa && !(method === 'PUT' && own)) return err(403, 'Chỉ Super Admin được quản lý tài khoản');
  }

  if (method === 'POST' && !rid) {
    const o = body;
    const idn = uid();
    const now = Date.now();

    if (col === 'admins') {
      if (!o.pass) return err(400, 'Thiếu mật khẩu');
      const pass = hashPw(String(o.pass));
      const { error } = await sb.from('admins').insert({
        id: idn, username: o.username, pass, role: o.role || 'admin', created_at: now
      });
      if (error) return err(400, error.message || 'Không tạo được tài khoản');
      return json(200, strip('admins', { id: idn, username: o.username, role: o.role || 'admin', createdAt: now }));
    }

    if (LIMIT[col]) {
      const { count } = await sb.from(col).select('*', { count: 'exact', head: true });
      if (count >= LIMIT[col]) return err(400, 'Tối đa ' + LIMIT[col] + ' ảnh, hãy xoá bớt');
    }
    if (col === 'gallery' && !/^data:image\/(jpeg|png|webp);base64,/.test(String(o.img || '')))
      return err(400, 'Ảnh không hợp lệ');

    if (col === 'teams') {
      const row = {
        id: idn,
        name: o.name,
        code: o.code,
        logo: o.logo,
        members: o.members || [],
        slot: o.slot,
        date: o.date,
        status: o.status || 'PENDING',
        ver: o.ver || 1,
        sync: o.sync || 'NONE',
        on_bot: !!o.onBot,
        ip: o.ip,
        created_at: now
      };
      const { error } = await sb.from('teams').insert(row);
      if (error) throw error;
      return json(200, rowToObj('teams', row));
    }

    if (col === 'gallery') {
      const row = { id: idn, img: o.img, cap: o.cap || '', created_at: now };
      await sb.from('gallery').insert(row);
      return json(200, rowToObj('gallery', row));
    }
    if (col === 'highlights') {
      const row = { id: idn, title: o.title || '', url: o.url, created_at: now };
      await sb.from('highlights').insert(row);
      return json(200, rowToObj('highlights', row));
    }
    if (col === 'logs') {
      const row = { id: idn, u: o.u, m: o.m, t: o.t || now, created_at: now };
      await sb.from('logs').insert(row);
      return json(200, rowToObj('logs', row));
    }
    if (col === 'settings') {
      await saveSettings({ ...o, id: undefined });
      return json(200, { id: 'main', ...o });
    }
    // generic
    const row = { id: idn, data: o, created_at: now };
    await sb.from(col).insert(row);
    return json(200, { id: idn, createdAt: now, ...o });
  }

  if (method === 'PUT' && rid) {
    let o = body;
    if (col === 'admins' && !sa) o = { pass: o.pass };
    delete o.id;

    if (col === 'settings') {
      const cur = await getSettings();
      const next = { ...cur, ...o };
      await saveSettings(next);
      return json(200, { id: 'main', ...next });
    }
    if (col === 'admins') {
      const upd = {};
      if (o.username) upd.username = o.username;
      if (o.role) upd.role = o.role;
      if (o.pass) upd.pass = hashPw(String(o.pass));
      const { error } = await sb.from('admins').update(upd).eq('id', rid);
      if (error) throw error;
      const a = await getOne('admins', rid);
      return json(200, strip('admins', a));
    }
    if (col === 'teams') {
      const upd = {};
      ['name', 'code', 'logo', 'members', 'slot', 'date', 'status', 'ver', 'sync'].forEach(k => {
        if (o[k] !== undefined) upd[k] = o[k];
      });
      if (o.onBot !== undefined) upd.on_bot = !!o.onBot;
      const { error } = await sb.from('teams').update(upd).eq('id', rid);
      if (error) throw error;
      return json(200, await getOne('teams', rid));
    }
    if (col === 'gallery') {
      const upd = {};
      if (o.img !== undefined) upd.img = o.img;
      if (o.cap !== undefined) upd.cap = o.cap;
      await sb.from('gallery').update(upd).eq('id', rid);
      return json(200, await getOne('gallery', rid));
    }
    if (col === 'highlights') {
      const upd = {};
      if (o.title !== undefined) upd.title = o.title;
      if (o.url !== undefined) upd.url = o.url;
      await sb.from('highlights').update(upd).eq('id', rid);
      return json(200, await getOne('highlights', rid));
    }
    // generic
    const cur = await getOne(col, rid);
    if (!cur) {
      // create if settings-like
      await sb.from(col).insert({ id: rid, data: o, created_at: Date.now() });
      return json(200, { id: rid, ...o });
    }
    await sb.from(col).update({ data: { ...cur, ...o, id: undefined } }).eq('id', rid);
    return json(200, { id: rid, ...cur, ...o });
  }

  if (method === 'DELETE' && rid) {
    if (col === 'admins' && rid === me.id) return err(400, 'Không thể xoá chính mình');
    await sb.from(col).delete().eq('id', rid);
    return json(200, { ok: true });
  }

  return err(405, 'Không hỗ trợ');
}

/* ---------- Main handler ---------- */
exports.handler = async (event) => {
  // CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Credentials': 'true'
      },
      body: ''
    };
  }

  try {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      return err(500, 'Server chưa cấu hình SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
    }

    const method = event.httpMethod;
    const path = (event.path || '').replace(/^\/\.netlify\/functions\/api/, '').replace(/^\/api/, '') || '/';
    const parts = path.split('/').filter(Boolean);
    const ip = getIp(event);

    let body = {};
    if (method !== 'GET' && method !== 'HEAD' && event.body) {
      try {
        body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body);
      } catch (e) {
        return err(400, 'Dữ liệu không hợp lệ');
      }
    }

    // Public endpoints
    if (parts[0] === 'public' && method === 'GET') {
      return json(200, await publicData());
    }
    if (parts[0] === 'highlights' && method === 'GET' && !parts[1]) {
      const list = await listCol('highlights');
      return json(200, list.map(g => ({ id: g.id, title: g.title || '', url: g.url, createdAt: g.createdAt })));
    }
    if (parts[0] === 'gallery' && method === 'GET' && !parts[1]) {
      const list = await listCol('gallery');
      return json(200, list.map(g => ({ id: g.id, img: g.img, cap: g.cap || '' })));
    }

    // Đăng ký
    if (parts[0] === 'reg' && parts[1]) {
      const settings = await getSettings();
      if (parts[1] !== settings.regKey) return err(404, 'Link đăng ký không hợp lệ hoặc đã đổi');
      if (method === 'GET') return json(200, await regInfo());
      if (method === 'POST') {
        if (limited('reg:' + ip, 8, 600e3)) return err(429, 'Bạn gửi quá nhiều lần, thử lại sau ít phút');
        const r = await register(body, ip);
        return json(r.code, r.code === 200 ? r : { error: r.error, field: r.field });
      }
    }

    // Login
    if (parts[0] === 'login' && method === 'POST') {
      if (limited('login:' + ip, 10, 600e3)) return err(429, 'Đăng nhập sai quá nhiều lần, thử lại sau 10 phút');
      const u = String(body.u || '');
      const p = String(body.p || '');
      const { data: a } = await sb.from('admins').select('*').eq('username', u).maybeSingle();
      if (!a || a.pass !== hashPw(p)) return err(401, 'Sai tài khoản hoặc mật khẩu');
      const token = crypto.randomBytes(24).toString('hex');
      const exp = Date.now() + SES_MS;
      await sb.from('sessions').insert({ token, admin_id: a.id, exp });
      // Xóa session hết hạn
      await sb.from('sessions').delete().lt('exp', Date.now());
      const secure = true; // Netlify luôn HTTPS
      return json(200, { ok: true, user: { id: a.id, username: a.username, role: a.role } }, {
        'Set-Cookie': `ys=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SES_MS / 1000}; Secure`
      });
    }

    if (parts[0] === 'logout') {
      const cookies = parseCookies(event.headers.cookie || '');
      if (cookies.ys) await sb.from('sessions').delete().eq('token', cookies.ys);
      return json(200, { ok: true }, { 'Set-Cookie': 'ys=; Path=/; Max-Age=0' });
    }

    // Auth required
    const me = await who(event);
    if (!me) {
      if (method === 'GET' && parts[0] === 'db' && parts[1] === 'settings' && parts[2] === 'main') {
        return json(200, await pubSettings());
      }
      return err(401, 'Chưa đăng nhập');
    }

    if (parts[0] === 'me') {
      return json(200, { id: me.id, username: me.username, role: me.role });
    }

    // Nhạc: cấp link để trình duyệt admin tải thẳng file lên Supabase Storage (không bị giới hạn 4,5MB của Vercel)
    if (parts[0] === 'upload-music-url' && method === 'POST') {
      if (me.role === 'viewer') return err(403, 'Tài khoản chỉ có quyền xem');
      const ext = (/\.(mp3|m4a|ogg|wav|aac|opus|flac)$/i.exec(String(body.name || '')) || [])[1];
      if (!ext) return err(400, 'Chỉ nhận file nhạc (.mp3, .m4a, .ogg, .wav)');
      const made = await sb.storage.createBucket('music', { public: true });
      if (made.error && !/exist/i.test(made.error.message)) return err(500, 'Không tạo được kho nhạc: ' + made.error.message);
      const file = uid() + '.' + ext.toLowerCase();
      const { data, error } = await sb.storage.from('music').createSignedUploadUrl(file);
      if (error) return err(500, 'Không tạo được link tải lên: ' + error.message);
      return json(200, { uploadUrl: data.signedUrl, path: sb.storage.from('music').getPublicUrl(file).data.publicUrl });
    }

    // Music upload (trên Netlify Function bị giới hạn size + không lưu file lâu dài được dễ dàng)
    // Trả lỗi thân thiện, khuyến khích dùng link ngoài hoặc Supabase Storage sau này
    if (parts[0] === 'upload-music' || parts[0] === 'upload-music-part') {
      return err(501, 'Tính năng tải nhạc lên máy chủ hiện chỉ hỗ trợ đầy đủ khi chạy trên VPS. Trên Netlify hãy dùng link YouTube/TikTok hoặc upload lên dịch vụ lưu trữ rồi dán link.');
    }

    if (parts[0] === 'resolve' && method === 'GET') {
      // Giữ nguyên logic resolve TikTok ngắn
      let cur = event.queryStringParameters?.u || '';
      const okHost = h => /(^|\.)tiktok\.com$/i.test(h);
      try {
        for (let k = 0; k < 6; k++) {
          const x = new URL(cur);
          if (!/^https?:$/.test(x.protocol) || !okHost(x.hostname)) return json(200, { url: cur, resolved: false });
          if (/\/video\/\d+/.test(x.pathname)) return json(200, { url: x.origin + x.pathname, resolved: true });
          const r = await fetch(x.href, {
            redirect: 'manual',
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
            signal: AbortSignal.timeout(8000)
          });
          const loc = r.headers.get('location');
          if (!loc) break;
          cur = new URL(loc, x.href).href;
        }
      } catch (e) { /* ignore */ }
      return json(200, { url: event.queryStringParameters?.u || '', resolved: false });
    }

    // Admin API
    return await adminApi(event, parts, me, method, body);

  } catch (e) {
    console.error(e);
    return err(500, e.message || 'Lỗi máy chủ');
  }
};
