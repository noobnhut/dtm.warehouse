# Hướng dẫn tích hợp tính năng Tìm hàng (Excel + `product_pic/`)

Tài liệu này hướng dẫn bổ sung phân hệ **Tìm hàng** vào dự án **Quét Đơn** (Express + SQLite lưu tại `src/db/quetdon.sqlite` và Web PWA React + TypeScript), sử dụng dữ liệu từ `excel_file_data.xlsx` (670 dòng, 9 cột) và thư mục ảnh tĩnh `product_pic/`.

---

## 1. Cấu trúc thư mục cần có

```text
quet-don-app/
├── excel_file_data.xlsx
├── product_pic/                  # Thư mục ảnh sản phẩm (VD: s233_reu.png)
├── src/
│   ├── db/
│   │   ├── sqlite.ts             # Kết nối SQLite + bảng products
│   │   └── quetdon.sqlite        # File CSDL (thêm vào .gitignore)
│   ├── routes/
│   │   └── products.ts           # API tìm kiếm & bộ lọc mặt hàng
│   ├── scripts/
│   │   └── importProducts.ts     # Script nạp dữ liệu từ Excel vào SQLite
│   └── server.ts                 # Mount /product_pic và /api/products
└── package.json
```

---

## 2. Schema bảng `products` trong SQLite

Bổ sung đoạn sau vào `src/db/sqlite.ts` (sau khi khởi tạo `sqlite`):

```sql
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL,              -- Mã sản phẩm (VD: S233)
  name TEXT NOT NULL,                      -- Tên sản phẩm
  category TEXT NOT NULL DEFAULT '',         -- Loại sản phẩm
  color TEXT NOT NULL DEFAULT '',            -- Màu
  size TEXT NOT NULL DEFAULT '',             -- Size
  seller_sku TEXT NOT NULL DEFAULT '',       -- Seller SKU (mã trên sàn)
  opening_stock INTEGER NOT NULL DEFAULT 0,-- Tồn đầu
  location TEXT NOT NULL DEFAULT '',         -- Vị trí kệ (VD: L2-K3-O4; L2-K3-O1)
  image_file TEXT NOT NULL DEFAULT ''        -- Tên file ảnh trong product_pic/
);

CREATE INDEX IF NOT EXISTS idx_products_code ON products(product_code);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(seller_sku);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
```

---

## 3. Script nạp `excel_file_data.xlsx` vào SQLite

1. Cài thư viện đọc Excel:

   ```bash
   npm install xlsx
   ```
2. Tạo file `src/scripts/importProducts.ts`:

   ```ts
   import path from "node:path";
   import XLSX from "xlsx";
   import { sqlite } from "../db/sqlite.js";
   
   const excelPath = path.join(process.cwd(), "excel_file_data.xlsx");
   const workbook = XLSX.readFile(excelPath);
   const sheet = workbook.Sheets[workbook.SheetNames[0]];
   const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
   
   // Chuẩn hóa khoảng trắng & ký tự NBSP (\u00a0) có trong file Excel gốc
   const clean = (v: unknown) => String(v ?? "").replace(/\u00a0/g, " ").trim();
   
   const insert = sqlite.prepare(`
     INSERT INTO products (
       product_code, name, category, color, size, seller_sku, opening_stock, location, image_file
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
   `);
   
   const syncTx = sqlite.transaction((items: Record<string, unknown>[]) => {
     sqlite.exec("DELETE FROM products");
     for (const r of items) {
       insert.run(
         clean(r["Mã sản phẩm"]),
         clean(r["Tên sản phẩm"]),
         clean(r["Loại sản phẩm"]),
         clean(r["Màu"]),
         clean(r["Size"]),
         clean(r["Seller SKU (mã trên sàn)"]),
         Number(r["Tồn đầu"]) || 0,
         clean(r["Vị trí"]),
         clean(r["Tên file ảnh"])
       );
     }
   });
   
   syncTx(rows);
   console.log(`Đã nạp ${rows.length} dòng sản phẩm vào SQLite.`);
   ```
3. Chạy nạp dữ liệu (chạy lại mỗi khi cập nhật file Excel):

   ```bash
   npx tsx src/scripts/importProducts.ts
   ```

---

## 4. API tìm kiếm & phục vụ ảnh tĩnh trên Express

### 4.1. Mount thư mục ảnh & route trong `src/server.ts`

```ts
import express from "express";
import cors from "cors";
import path from "node:path";
import { productsRouter } from "./routes/products.js";

const app = express();
app.use(cors());
app.use(express.json());

// Phục vụ ảnh sản phẩm trong LAN qua HTTPS (Caddy/mkcert đứng trước)
app.use(
  "/product_pic",
  express.static(path.join(process.cwd(), "product_pic"), {
    maxAge: "7d",
  })
);

app.use("/api/products", productsRouter);
```

### 4.2. Route tìm kiếm `src/routes/products.ts`

```ts
import { Router } from "express";
import { sqlite } from "../db/sqlite.js";

export const productsRouter = Router();

// GET /api/products?q=S233&category=Sơ mi&color=Rêu&size=M
productsRouter.get("/", (req, res) => {
  const q = String(req.query.q ?? "").trim();
  const category = String(req.query.category ?? "").trim();
  const color = String(req.query.color ?? "").trim();
  const size = String(req.query.size ?? "").trim();

  const where: string[] = [];
  const params: unknown[] = [];

  if (q) {
    const like = `%${q}%`;
    where.push("(product_code LIKE ? OR name LIKE ? OR seller_sku LIKE ? OR location LIKE ?)");
    params.push(like, like, like, like);
  }
  if (category) {
    where.push("category = ?");
    params.push(category);
  }
  if (color) {
    where.push("color = ?");
    params.push(color);
  }
  if (size) {
    where.push("size = ?");
    params.push(size);
  }

  const sql = `
    SELECT id, product_code, name, category, color, size, seller_sku, opening_stock, location, image_file
    FROM products
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY product_code ASC, color ASC, size ASC
    LIMIT 100
  `;

  const rows = sqlite.prepare(sql).all(...params) as Array<{
    id: number;
    product_code: string;
    name: string;
    category: string;
    color: string;
    size: string;
    seller_sku: string;
    opening_stock: number;
    location: string;
    image_file: string;
  }>;

  res.json({
    items: rows.map((item) => ({
      ...item,
      imageUrl: item.image_file
        ? `/product_pic/${encodeURIComponent(item.image_file)}`
        : null,
    })),
  });
});

// GET /api/products/filters -> Trả về danh sách chip lọc nhanh
productsRouter.get("/filters", (_req, res) => {
  const categories = sqlite
    .prepare("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category")
    .all()
    .map((r: any) => r.category);

  const colors = sqlite
    .prepare("SELECT DISTINCT color FROM products WHERE color != '' ORDER BY color")
    .all()
    .map((r: any) => r.color);

  const sizes = sqlite
    .prepare("SELECT DISTINCT size FROM products WHERE size != '' ORDER BY size")
    .all()
    .map((r: any) => r.size);

  res.json({ categories, colors, sizes });
});
```

---

## 5. Gợi ý giao diện Web PWA (Tab / Màn hình "Tìm hàng")

* **Ô tìm kiếm:** Hỗ trợ gõ `Mã sản phẩm`, `Seller SKU`, `Tên sản phẩm` hoặc `Vị trí` kệ; có thể gắn thêm nút quét barcode để điền nhanh.
* **Bộ lọc chip:** `Loại sản phẩm`, `Màu`, `Size` lấy từ `/api/products/filters`.
* **Thẻ kết quả:**
  * Hiển thị ảnh từ `imageUrl` (`loading="lazy"`, có fallback icon khi thiếu file ảnh trong `product_pic/`).
  * Tách `location` theo dấu `;` thành các badge vị trí (ví dụ `L2-K3-O4`, `L2-K3-O1`) để nhân viên kho dễ nhìn.
  * Hiển thị `Tồn đầu` và `Seller SKU` để đối chiếu nhanh.

---

## 6. Checklist kiểm tra trước ca (08:30 – 21:30)

1. Đã chạy `npx tsx src/scripts/importProducts.ts` và xác nhận số dòng khớp `excel_file_data.xlsx`.
2. Mở thử `https://<IP-LAN>/product_pic/<ten-file-anh>` trên điện thoại (Chrome/Safari) qua Wi-Fi kho.
3. Kiểm tra tên file trong cột `Tên file ảnh` khớp chữ hoa/thường trên Linux/macOS (nếu host không phải Windows).