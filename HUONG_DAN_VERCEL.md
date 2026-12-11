# Sửa lỗi 500 FUNCTION_INVOCATION_FAILED trên Vercel

## Nguyên nhân thường gặp

1. **Vercel đang cố chạy `server.js`** như server dài hạn → fail trên serverless.
2. **Chưa set biến môi trường** `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.
3. Deploy thiếu file `api/` hoặc `netlify/functions/`.

## Cách deploy đúng (làm lần lượt)

### A. Environment Variables (bắt buộc)

Vercel Dashboard → Project → **Settings → Environment Variables**:

| Name | Value |
|------|--------|
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJ...` (service_role, không dùng anon key) |

Chọn Environment: **Production**, **Preview**, **Development** (tick cả 3).

### B. Project Settings

Settings → **General**:
- Framework Preset: **Other** (hoặc để trống / null)
- Build Command: **để trống**
- Output Directory: **để trống**
- Install Command: `npm install` (mặc định)

### C. Upload / Redeploy

1. Xóa deployment cũ hoặc tạo project mới.
2. Upload đúng thư mục có:
   - `index.html`, `admin.html`
   - `api/index.js`
   - `netlify/functions/api.js`
   - `package.json`, `vercel.json`
   - `assets/`
3. Sau khi set env → **Deployments → … → Redeploy** (bật “Use existing Build Cache” tắt nếu cần build lại).

### D. Kiểm tra

- Mở `https://xxx.vercel.app/` → phải ra trang chủ (không còn 500).
- Mở `https://xxx.vercel.app/api/public` → JSON settings (nếu env đúng).
- Mở `https://xxx.vercel.app/admin` → trang admin.

Nếu `/api/public` báo chưa cấu hình Supabase → env chưa gắn hoặc chưa Redeploy sau khi thêm env.

## Local vẫn dùng server.js

```bash
npm start
```

Chạy Node local **không liên quan** cách Vercel chạy. Trên Vercel chỉ dùng `/api` serverless + file HTML tĩnh.
