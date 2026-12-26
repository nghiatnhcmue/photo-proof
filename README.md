# LumiProof — Web Xem & Chọn Ảnh Từ Google Drive (Cloudflare Workers + D1)

Ứng dụng web giúp **nhiếp ảnh gia (Photo)** dán link thư mục Google Drive để tạo album đẹp như tạp chí gửi khách hàng. Khách có thể **xem ảnh, thả tim, ghi chú yêu cầu chỉnh sửa từng tấm, gửi danh sách chọn, tải từng ảnh gốc hoặc tải trọn bộ ZIP**. Phía Photo biết ngay khách tim ảnh nào để sửa, **copy tên file chuẩn lọc Lightroom / Camera Raw / Windows Explorer**, xuất file **CSV/TXT**, quản lý mã PIN, giới hạn số ảnh tim và khóa chọn ảnh.

## Tính năng nổi bật

- **Import trực tiếp từ link Google Drive:** hỗ trợ hàng nghìn ảnh, tự phân trang, quét cả thư mục con (lọc theo từng folder như *Lễ Gia Tiên*, *Ngoại Cảnh*, *Tiệc Tối*), nút **Đồng bộ lại Drive** giữ nguyên toàn bộ tim & ghi chú của khách.
- **Trải nghiệm khách hàng cao cấp (`/g/:slug`):**
  - Ảnh bìa full-bleed sang trọng, chế độ nền **Sáng / Darkroom Tối**.
  - Lưới Masonry giữ đúng tỉ lệ ảnh dọc/ngang, không cắt ảnh.
  - Lightbox phóng to, vuốt cảm ứng, phím tắt (`←`, `→`, `H` thả tim, `Esc`).
  - Ghi chú chỉnh sửa riêng từng ảnh kèm chip chọn nhanh (*Làm mịn da*, *Bóp dáng nhẹ*, *Chỉnh sáng hơn*, *Xóa vật thừa*, *Màu trong trẻo*).
  - Tải ảnh gốc lẻ hoặc đóng gói **ZIP ngay trên trình duyệt** (chế độ Store siêu nhanh, có thanh tiến trình & nút hủy).
- **Trang quản lý Nhiếp Ảnh Gia (`/admin`):**
  - Quản lý nhiều album, theo dõi số ảnh tim / ghi chú / trạng thái gửi chọn.
  - Mã PIN bảo vệ album riêng tư, bật/tắt quyền tải ảnh, giới hạn số ảnh tim theo gói chụp, khóa chọn ảnh.
  - Copy tên file có đuôi (`LMR_0104.JPG, ...`), tên file không đuôi lọc RAW, cú pháp tìm kiếm Windows Explorer (`"LMR_0104" OR "LMR_0112"`), xuất **CSV (UTF-8 cho Excel)** và **TXT checklist**.
  - Nút **Tạo Album Mẫu (Demo)** để dùng thử đầy đủ tính năng ngay cả khi chưa cài Google API Key.

---

## 1. Chạy thử trên máy (Local)

Yêu cầu: **Node.js 20+**

```powershell
cd "d:\VỌC\photo-proof"
npm install
npm run cf-typegen
npm run db:migrate:local
npm run dev
```

Mở trình duyệt:
- Trang chủ: `http://localhost:5173`
- Trang Nhiếp ảnh gia: `http://localhost:5173/admin` (mật khẩu mặc định local: `admin123`)

---

## 2. Lấy Google Drive API Key miễn phí (2 phút)

1. Truy cập [Google Cloud Console](https://console.cloud.google.com/) và đăng nhập Gmail.
2. Tạo một Project mới (ví dụ `LumiProof`).
3. Vào **APIs & Services → Library** → tìm **Google Drive API** → bấm **Enable**.
4. Vào **APIs & Services → Credentials** → **Create Credentials → API key**.
5. Copy key bắt đầu bằng `AIza...` rồi dán vào mục **Cài đặt** trong trang `/admin` (hoặc cấu hình bằng Wrangler Secret ở bước Deploy).
6. *(Khuyến nghị bảo mật)* Vào **Edit API key → API restrictions** và chỉ chọn **Google Drive API**.

> **Lưu ý trên Google Drive:** Thư mục ảnh cần gửi khách phải bật **Chia sẻ → Quyền truy cập chung: Bất kỳ ai có đường liên kết (Người xem)**.

---

## 3. Deploy lên Cloudflare Workers + D1 (miễn phí, gửi link dùng thật)

```powershell
# 1. Đăng nhập Cloudflare
npx wrangler login

# 2. Tạo database D1 trên Cloudflare
npx wrangler d1 create photo-proof-db
```

Copy giá trị `database_id` mà Wrangler trả về, dán thay cho `00000000-0000-0000-0000-000000000000` trong file `wrangler.jsonc`.

```powershell
# 3. Tạo bảng dữ liệu trên Cloudflare D1
npm run db:migrate:remote

# 4. Cài đặt mật khẩu quản trị & secret (khuyến nghị)
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GOOGLE_API_KEY

# 5. Build và deploy
npm run deploy
```

Sau khi deploy xong, Cloudflare sẽ cấp đường dẫn dạng `https://photo-proof.<ten-ban>.workers.dev`. Bạn có thể vào `/admin` để import link Google Drive và gửi link `/g/<ten-album>` cho khách ngay!
