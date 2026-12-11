# Chạy website trên mọi host free (không chỉ Netlify / VPS)

Website này gồm 2 phần:
1. **Frontend tĩnh** (`index.html`, `admin.html`, `assets/`) — chạy được trên hầu hết host free.
2. **Backend API + database** — dùng **Supabase** (free) để lưu team, highlight, nhạc mặc định, settings.

Nhờ vậy bạn có thể deploy frontend lên bất kỳ dịch vụ free nào, miễn là trỏ domain về đó.

## Host free phổ biến (frontend)

| Host | Ghi chú |
|------|---------|
| Cloudflare Pages | Rất ổn, custom domain free |
| Vercel | Đã có `vercel.json` trong project |
| Netlify | Đã có `netlify.toml` + function API |
| GitHub Pages | Chỉ frontend tĩnh; API qua Supabase |
| Render / Railway (free tier) | Có thể chạy luôn `server.js` nếu muốn |

## Cách dùng chung (khuyến nghị)

1. Tạo project **Supabase** free → chạy file `sql/schema.sql` trong SQL Editor.
2. Lấy `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.
3. Deploy frontend:
   - **Netlify / Vercel**: set biến môi trường `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (function API đã có sẵn).
   - **Cloudflare Pages / GitHub Pages**: upload `index.html`, `admin.html`, `assets/`. Khi đó cần giữ API (Netlify/Vercel function hoặc `server.js`) hoặc gọi thẳng Supabase.
4. Gắn domain free/custom vào host đó.

## Nhạc nền & Video highlight

### Nhạc mặc định (Admin)
- Vào **Admin → Nhạc nền**.
- Chỉ admin thêm được nhạc chung cho cả website.
- Mỗi bài **dưới 1 tiếng**.
- Khách vào web sẽ nghe nhạc mặc định này.

### Nhạc riêng của khách
- Góc phát nhạc → ≡ → "Thêm file nhạc từ máy" hoặc dán link.
- Chỉ lưu trên trình duyệt của họ (IndexedDB), **không** ảnh hưởng người khác.
- Ai không thích nhạc mặc định có thể tự đổi cho riêng mình.

### Video highlight phát trực tiếp
- Admin → Video Highlight.
- Cách 1: **Tải file video từ máy** (.mp4/.webm, khuyến nghị dưới 6MB) → phát thẳng trên web, không cần YouTube.
- Cách 2: Dán link YouTube / TikTok / Google Drive (công khai) / link .mp4 trực tiếp.
- File lớn: upload lên Google Drive (share anyone with link) hoặc Streamable, rồi dán link.

### Lưu ý dung lượng free
- Host free + serverless **không** lưu file mp3/mp4 lớn lâu dài dễ dàng.
- VPS (`server.js`): upload nhạc lên thư mục `assets/music` đầy đủ nhất.
- Host tĩnh: dùng link công khai hoặc file nhỏ (data URL dưới ~6MB cho video).

## Tóm tắt đúng yêu cầu

| Yêu cầu | Trạng thái |
|---------|------------|
| Chạy trên nhiều miền/host free | Frontend tĩnh + Supabase |
| Highlight phát tại chỗ, không bắt mở YT | Có (file mp4/webm hoặc embed) |
| Upload video đã lưu để phát | Có nút "Tải file video từ máy" trong Admin |
| Chỉ admin thêm nhạc chung | Có |
| Nhạc dưới 1 tiếng | Có kiểm tra khi admin tải lên |
| Admin đặt nhạc mặc định | Admin → Nhạc nền |
| Khách đổi nhạc riêng | Có (chỉ trên máy họ) |
