# Đồng bộ Team → BOT tính điểm

## Trạng thái hiện tại (trung thực)
**Chưa có source code BOT trong gói được gửi**, nên chưa biết BOT lấy Team từ đâu / database nào / bảng xếp hạng đọc dữ liệu ra sao.
Vì vậy phía website đã xây sẵn phần GỬI; phần NHẬN phải do BOT bổ sung. **Chưa có kết nối thực tế nào với BOT của bạn.**
(Phần gửi đã được kiểm tra với một BOT giả lập cục bộ, không phải BOT thật.)

## Website gửi gì
`POST {botUrl}/teams/sync` · Header: `X-Api-Key`, `Idempotency-Key`, `Content-Type: application/json`

| action | Body |
|---|---|
| `ping` | `{action, idempotencyKey}` (kiểm tra kết nối) |
| `upsert` | `{action, idempotencyKey, version, previousCode?, team:{code, name, logo, slot, date, members}}` — `logo` là data URL PNG (≤256px); `slot` khung giờ "HH:MM", `date` ngày thi đấu "YYYY-MM-DD" (giờ VN); `members` = `[{name, uid}]` (4–6 người) |
| `delete` | `{action, idempotencyKey, code}` |

- Chỉ Team **đã duyệt** được `upsert`. Từ chối/hủy duyệt/xóa → `delete`.
- `code` (Code Name) là khóa duy nhất, không phân biệt hoa thường. Đổi Code Name → gửi kèm `previousCode` để BOT đổi tên bản ghi cũ.
- Chống trùng: `idempotencyKey = <teamId>:<version>`; chỉ gửi lại khi version đổi hoặc Admin bấm "Đồng bộ lại".
- BOT trả HTTP 2xx = thành công; khác 2xx/timeout 10s = thất bại (hiện ở Admin, có nút Thử lại; Team xóa mà BOT chưa nhận được đưa vào hàng đợi).

## BOT cần làm
1. Mở endpoint trên (hoặc đọc/ghi trực tiếp DB BOT qua một lớp API an toàn), xác thực bằng API Key.
2. `upsert` theo `code` vào ĐÚNG nguồn dữ liệu bảng xếp hạng đang dùng (lưu `name`, `logo`, `code`, `members`). `members[].uid` là ID game, dùng để nhận đúng đội khi tính điểm. Không đổi cách tính điểm.
3. `delete` phải dọn bản ghi Team/logo tương ứng để bảng xếp hạng không còn dữ liệu cũ.
4. Bật CORS nếu gọi trực tiếp từ trình duyệt (bản demo). Trên VPS nên gọi từ backend.

## Thông tin cần bổ sung từ bạn
- Source BOT (hoặc mô tả): ngôn ngữ, nơi lưu Team (file JSON / SQLite / MySQL / ...), cấu trúc bảng/trường, cách bảng xếp hạng lấy logo (đường dẫn file hay base64).
- Địa chỉ API BOT và API Key.

## Ghi chú bản chạy máy chủ (server.js)
Admin vẫn gọi BOT từ trình duyệt của người quản trị (nút Duyệt / Đồng bộ lại). Nếu BOT chặn CORS, bật CORS cho tên miền website hoặc nhờ mình chuyển phần gọi BOT sang server.js.
