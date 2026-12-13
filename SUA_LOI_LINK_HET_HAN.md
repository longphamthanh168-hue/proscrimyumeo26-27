Link đăng ký báo "không hợp lệ/hết hạn" vì web cần database dùng chung (Supabase).
Bước làm: 1) upload ĐỦ thư mục api/, netlify/, assets/, sql/ + file lên GitHub;
2) Vercel: thêm SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, Redeploy; 3) Supabase: chạy sql/schema.sql;
4) kiểm tra https://<tên-miền>/api/public ra JSON; 5) vào Admin copy lại link đăng ký mới.
