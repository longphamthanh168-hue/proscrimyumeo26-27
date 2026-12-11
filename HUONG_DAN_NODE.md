# PRO SCRIM YUMEO — Chạy toàn bộ bằng Node.js + Supabase

## Tổng quan

Website chạy **hoàn toàn bằng Node.js** (server.js).

- Database chính: **Supabase (PostgreSQL)** → dữ liệu lưu thật, đồng bộ mọi thiết bị.
- Nếu chưa cấu hình Supabase → tự động fallback về `data/db.json` (giống bản cũ).
- Giao diện + toàn bộ chức năng giữ nguyên 100%.
- Hỗ trợ cả VPS Windows/Linux và có thể reverse-proxy qua Nginx/Cloudflare.

---

## 1. Chuẩn bị Supabase (bắt buộc nếu muốn DB thật)

1. Tạo project tại https://supabase.com
2. Vào **SQL Editor** → chạy toàn bộ file `sql/schema.sql`
3. Lấy 2 giá trị ở **Project Settings → API**:
   - `Project URL` → `SUPABASE_URL`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY`

---

## 2. Cài đặt trên VPS / máy local

### Yêu cầu
- Node.js 18 trở lên (`node -v`)

### Các bước

```bash
# 1. Giải nén source
cd /path/to/PROSCRIMYUMEO_SUPABASE

# 2. Cài dependency
npm install

# 3. Tạo file .env (copy từ .env.example)
cp .env.example .env
# Sửa nội dung:
# SUPABASE_URL=https://xxxxx.supabase.co
# SUPABASE_SERVICE_ROLE_KEY=eyJ...
# PORT=3000
```

### Chạy

**Linux / macOS:**
```bash
# Cách 1: dùng biến môi trường
export SUPABASE_URL=https://xxxxx.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=eyJ...
export PORT=3000
node server.js

# Cách 2: dùng file .env (cần thêm thư viện dotenv nếu muốn, hoặc export thủ công)
node server.js
```

**Windows (start.bat đã được cập nhật ý tưởng):**
```cmd
set SUPABASE_URL=https://xxxxx.supabase.co
set SUPABASE_SERVICE_ROLE_KEY=eyJ...
set PORT=3000
node server.js
```

Hoặc bấm đúp `start.bat` sau khi sửa file đó.

Khi chạy thành công bạn sẽ thấy:
```
[DB] Đang dùng Supabase (Postgres thật)

  PRO SCRIM YUMEO đang chạy (Node.js)
  Database : Supabase (Postgres)
  Website  : http://localhost:3000/
  Admin    : http://localhost:3000/admin
  Link ĐK  : http://localhost:3000/dang-ky/xxxxx
```

---

## 3. Đăng nhập lần đầu

- Username: `adminyumeo`
- Mật khẩu: giống bản cũ của bạn
- **Đổi mật khẩu ngay** sau khi vào Admin.

---

## 4. Deploy production (VPS)

### Cách đơn giản (cổng 3000 + Cloudflare Tunnel / Nginx)

1. Chạy `node server.js` với `PORT=3000`
2. Dùng Cloudflare Tunnel hoặc Nginx reverse proxy:
   ```
   yumeo.yourdomain.site  →  http://localhost:3000
   ```

### Cách chạy cổng 80 (nếu trống)

```bash
export PORT=80
node server.js
```
(cần quyền root hoặc `setcap`)

### Chạy nền + tự khởi động lại (pm2 – khuyến nghị)

```bash
npm install -g pm2
pm2 start server.js --name yumeo
pm2 save
pm2 startup
```

---

## 5. Kiểm tra chức năng

| Chức năng              | Trạng thái |
|------------------------|------------|
| Đăng ký Team           | ✅         |
| Duyệt / từ chối Team   | ✅         |
| Gallery, Highlights    | ✅         |
| Upload nhạc (mp3)      | ✅ (ghi vào assets/music) |
| Sao lưu / Khôi phục    | ✅         |
| Đồng bộ BOT            | ✅ (như cũ)|
| Dữ liệu đồng bộ thiết bị | ✅ (Supabase) |

---

## 6. Cấu trúc quan trọng

```
server.js                 ← Máy chủ Node.js hoàn chỉnh (JSON hoặc Supabase)
package.json              ← dependency @supabase/supabase-js
sql/schema.sql            ← Schema + seed
.env.example              ← Mẫu biến môi trường
netlify/                  ← Vẫn giữ nếu sau này muốn deploy Netlify
index.html / admin.html   ← Giữ nguyên, đã force YM_API=1
```

---

## 7. Chuyển từ bản JSON cũ sang Supabase

1. Chạy bản cũ → Admin → **Sao lưu (tải JSON)**
2. Cấu hình Supabase + chạy server.js mới
3. Vào Admin → **Khôi phục từ JSON** (chỉ Super Admin)

Dữ liệu sẽ được import vào Supabase.

---

## Lưu ý bảo mật

- Không commit file `.env` lên Git.
- Service Role Key chỉ đặt ở server (biến môi trường).
- Đổi mật khẩu admin ngay sau lần đăng nhập đầu.
