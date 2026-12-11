# PRO SCRIM YUMEO — Tích hợp Database thật (Supabase) + Netlify

## Tổng quan thay đổi

- **Database thật**: Supabase (PostgreSQL). Dữ liệu lưu lâu dài, đồng bộ mọi thiết bị.
- **Không còn LocalStorage** làm DB chính.
- **Giao diện & chức năng**: Giữ nguyên 100%.
- **Triển khai**: Netlify (static + Functions) hoặc VPS (server.js cũ vẫn chạy được).
- **Bảo mật**: Service Role Key chỉ nằm ở Netlify Environment Variables / VPS, không lộ ra client.

---

## Bước 1 — Tạo project Supabase

1. Vào https://supabase.com → **New project**
2. Đặt tên (ví dụ `proscrim-yumeo`), chọn region gần Việt Nam (Singapore), đặt mật khẩu database mạnh.
3. Chờ project sẵn sàng (~1–2 phút).

### Lấy thông tin kết nối

Vào **Project Settings → API**:

- **Project URL** → copy (dạng `https://xxxxx.supabase.co`)
- **service_role** key (bên dưới `anon` key) → copy (rất quan trọng, **KHÔNG** public)

### Chạy schema

1. Vào **SQL Editor** → New query
2. Copy toàn bộ nội dung file `sql/schema.sql` trong source này → Paste → **Run**
3. Kiểm tra bảng đã tạo: `settings`, `admins`, `teams`, `gallery`, `highlights`, `logs`, `sessions`, ...

Admin mặc định:
- Username: `adminyumeo`
- Mật khẩu: giống bản cũ của bạn (đổi ngay sau khi đăng nhập lần đầu)

---

## Bước 2 — Deploy lên Netlify

### Cách A: Kéo thả (nhanh)

1. Zip toàn bộ thư mục `PROSCRIMYUMEO_SUPABASE` (không cần zip thư mục cha).
2. Vào Netlify → **Sites → Add new site → Deploy manually** → kéo file zip lên.
3. Sau khi deploy xong, vào **Site configuration → Environment variables** thêm:

| Key                         | Value                          |
|-----------------------------|--------------------------------|
| `SUPABASE_URL`              | Project URL của Supabase       |
| `SUPABASE_SERVICE_ROLE_KEY` | service_role key               |

4. **Trigger deploy** lại (Deploys → Trigger deploy) để Functions nhận env mới.

### Cách B: Git (khuyên dùng lâu dài)

1. Đẩy source lên GitHub/GitLab.
2. Netlify → New site from Git → chọn repo.
3. Build settings để trống (hoặc Build command: trống, Publish directory: `.`)
4. Thêm 2 biến môi trường như trên.
5. Deploy.

### Kiểm tra

- Website: `https://your-site.netlify.app/`
- Admin: `https://your-site.netlify.app/admin`
- Link đăng ký: lấy trong Admin → Khung giờ & Link ĐK

---

## Bước 3 — Cấu hình tên miền `.site`

1. Netlify → Domain management → Add domain → nhập tên miền `.site` của bạn.
2. Làm theo hướng dẫn DNS (thường là CNAME hoặc A/AAAA record).
3. Bật HTTPS (Netlify tự cấp Let's Encrypt).

Sau khi trỏ xong, mọi thứ vẫn hoạt động bình thường vì `/api/*` đã được redirect sang Function.

---

## Bước 4 — Kiểm tra CRUD

1. Đăng nhập Admin bằng `adminyumeo`.
2. **Đổi mật khẩu** ngay.
3. Thử:
   - Thêm / sửa / xóa khung giờ
   - Tạo link đăng ký mới
   - Đăng ký 1 Team thử (dùng link ẩn)
   - Duyệt / từ chối Team
   - Thêm ảnh Gallery
   - Thêm Highlights
   - Sao lưu / Khôi phục dữ liệu (Super Admin)
4. Mở website trên điện thoại / trình duyệt khác → dữ liệu phải hiện đúng (không bị mất).

---

## Chạy trên VPS (tùy chọn)

File `server.js` gốc vẫn hoạt động với `data/db.json` như trước.

Nếu muốn VPS cũng dùng Supabase:

1. Cài Node.js 18+
2. Trong thư mục project:
   ```bash
   npm init -y
   npm install @supabase/supabase-js
   ```
3. Tạo file `.env` hoặc set biến môi trường:
   ```
   SUPABASE_URL=https://xxxxx.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=eyJ...
   PORT=3000
   ```
4. (Phiên bản hiện tại của `server.js` vẫn dùng file JSON. Nếu cần chuyển hoàn toàn sang Supabase trên VPS, có thể thay logic load/save bằng client Supabase tương tự Function. Hiện tại Netlify là mục tiêu chính.)

---

## Bảo mật quan trọng

- **KHÔNG** commit file `.env` hay service_role key lên Git.
- **KHÔNG** đưa service_role key vào HTML / JS client.
- Chỉ dùng `service_role` trong Netlify Functions / backend.
- RLS đã bật trên tất cả bảng → client anon key gần như không đọc/ghi được gì.
- Session admin lưu trong bảng `sessions` + cookie HttpOnly.

---

## Giới hạn trên Netlify

| Tính năng              | Trạng thái trên Netlify                          |
|------------------------|--------------------------------------------------|
| Teams, Settings, Gallery, Highlights, Logs, Admins | Hoạt động đầy đủ với Supabase |
| Đăng ký Team           | Hoạt động đầy đủ                                 |
| Upload nhạc (file mp3) | Bị giới hạn (Function có timeout + size). Nên dùng link YouTube/TikTok hoặc upload lên dịch vụ khác rồi dán link |
| Sao lưu / Khôi phục    | Hoạt động (Super Admin)                          |

---

## Cấu trúc thư mục sau khi nâng cấp

```
PROSCRIMYUMEO_SUPABASE/
├── index.html              # Website công khai (đã force YM_API=1)
├── admin.html              # Trang quản trị
├── server.js               # Bản gốc cho VPS (JSON file)
├── netlify.toml            # Cấu hình Netlify + redirect /api
├── netlify/functions/
│   ├── api.js              # API layer dùng Supabase
│   └── package.json
├── sql/
│   └── schema.sql          # Schema + seed data
├── assets/
├── HUONG_DAN_SUPABASE.md   # File này
└── ...
```

---

## Hỗ trợ thêm

Nếu cần:
- Thêm bảng / cột mới
- Chuyển music upload sang Supabase Storage
- Đồng bộ BOT với endpoint thật

Hãy cung cấp thêm yêu cầu cụ thể.
