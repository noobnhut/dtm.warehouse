# Hướng dẫn chuyển sang Supabase cho **Quét Đơn**

Dự án đã được tái cấu trúc theo lớp API trung tâm (`/src/config/apiConfig.ts`, `/src/config/supabase.ts`, `/src/services/supabaseAdapter.ts`). Khi bạn cấu hình `VITE_SUPABASE_URL` và `VITE_SUPABASE_ANON_KEY`, toàn bộ ứng dụng sẽ chạy trực tiếp trên **Supabase** (Auth + PostgreSQL + Storage) mà không cần Express hay SQLite.

## Bước 1: Tạo bảng, RLS & Storage trên Supabase
1. Mở **Supabase Dashboard** → **SQL Editor** → **New Query**.
2. Dán toàn bộ nội dung file `/supabase/schema.sql` và nhấn **Run**.
3. File này sẽ tự động tạo:
   - Các bảng: `profiles`, `packing_records`, `scan_records`, `products`, `audit_logs`.
   - Ràng buộc chống trùng mã đơn đang hoạt động và chỉ mục tìm kiếm nhanh.
   - Quyền bảo mật Row Level Security (RLS) tách riêng `quản lý` và `nhân viên`.
   - 3 Storage bucket: `return-clips` (riêng tư), `avatars` (nội bộ), `product-images` (công khai đọc, quản lý ghi).

## Bước 2: Tạo tài khoản quản lý đầu tiên
1. Vào **Authentication** → **Users** → **Add user** → **Create new user**.
2. Nhập email dạng `<tên_đăng_nhập>@quetdon.local` (ví dụ: `dustyman.danh@quetdon.local`) và mật khẩu.
3. Chạy lệnh SQL sau trong SQL Editor để nâng tài khoản lên quyền quản lý:
   ```sql
   update public.profiles
   set role = 'quản lý', display_name = 'Anh Danh', must_change_password = false
   where username = 'dustyman.danh';
   ```

## Bước 3: Cấu hình biến môi trường
Sao chép hoặc cập nhật `.env` (hoặc mục Secrets/Environment Variables trên nền tảng deploy):
```env
VITE_API_PROVIDER="supabase"
VITE_SUPABASE_URL="https://<project-ref>.supabase.co"
VITE_SUPABASE_ANON_KEY="<anon-public-key>"
VITE_SUPABASE_EMAIL_DOMAIN="quetdon.local"
```
> **Lưu ý bảo mật:** Không bao giờ đặt `SUPABASE_SERVICE_ROLE_KEY` vào biến `VITE_*` hoặc mã nguồn giao diện.

## Bước 4 (Tùy chọn): Deploy Edge Function quản lý tài khoản
Để quản lý có thể **tạo tài khoản mới** và **đặt lại mật khẩu** trực tiếp trên giao diện:
```bash
supabase functions deploy admin-users
supabase secrets set APP_EMAIL_DOMAIN=quetdon.local
```

## Bước 5: Chạy build tĩnh (SPA)
Khi đã kết nối Supabase hoàn tất, bạn chỉ cần build thư mục `dist/` (`npm run build`) và deploy lên bất kỳ nền tảng tĩnh nào (Vercel, Netlify, Cloudflare Pages, v.v.).
