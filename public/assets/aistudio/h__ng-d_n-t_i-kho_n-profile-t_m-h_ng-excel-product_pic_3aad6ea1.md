# Hướng dẫn tích hợp Tài khoản, Đăng nhập, Profile & Tìm hàng

Tài liệu này gộp đầy đủ hướng dẫn triển khai cho **Quét Đơn** (Express + SQLite lưu tại `src/db/quetdon.sqlite` và Web PWA React + TypeScript), gồm:

1. Tạo tài khoản seed & đăng nhập theo chuẩn `dustyman.<ten>` / `<Ten>1234@`.
2. Quản lý Profile: cập nhật tên hiển thị, avatar, đổi mật khẩu.
3. Tìm mặt hàng từ `excel_file_data.xlsx` (670 dòng) và thư mục ảnh tĩnh `product_pic/`.

---

## 1. Cấu trúc thư mục đề xuất

```text
quet-don-app/
├── excel_file_data.xlsx
├── product_pic/                  # Ảnh sản phẩm (VD: s233_reu.png)
├── storage/
│   └── avatars/                  # Avatar người dùng (ngoài src/, thêm vào .gitignore)
├── src/
│   ├── db/
│   │   ├── sqlite.ts             # Kết nối SQLite + schema users, sessions, products
│   │   └── quetdon.sqlite        # File CSDL (thêm vào .gitignore)
│   ├── middleware/
│   │   └── requireAuth.ts        # Xác thực session cookie HttpOnly
│   ├── routes/
│   │   ├── auth.ts               # /api/auth/login, /logout, /me
│   │   ├── profile.ts            # /api/profile, /avatar, /password
│   │   └── products.ts           # /api/products, /api/products/filters
│   ├── scripts/
│   │   ├── seedUsers.ts          # Seed 8 tài khoản kho Dustyman
│   │   └── importProducts.ts     # Nạp excel_file_data.xlsx vào SQLite
│   └── server.ts                 # Mount routes & static files
└── package.json
```

---

## 2. Danh sách tài khoản khởi tạo (8 nhân sự)

Quy tắc chuẩn hóa username: `dustyman.<slug_ten>` (chữ thường, không dấu, khoảng trắng đổi thành `_`). Mật khẩu khởi tạo dùng `<Ten>1234@` (viết hoa chữ cái đầu) và yêu cầu đổi ở lần đăng nhập đầu tiên.

| Tên hiển thị | Username đăng nhập | Mật khẩu khởi tạo |
| :--- | :--- | :--- |
| Danh | `dustyman.danh` | `Danh1234@` |
| Nhựt | `dustyman.nhut` | `Nhut1234@` |
| Hu Tiếu Mì Bò | `dustyman.hu_tieu_mi_bo` | `Hutieumibo1234@` |
| Tùng | `dustyman.tung` | `Tung1234@` |
| Chung | `dustyman.chung` | `Chung1234@` |
| Lam | `dustyman.lam` | `Lam1234@` |
| Quang | `dustyman.quang` | `Quang1234@` |
| Hiếu | `dustyman.hieu` | `Hieu1234@` |

---

## 3. Cài đặt gói cần thiết

```bash
npm install express cors cookie-parser multer xlsx better-sqlite3
npm install -D typescript tsx @types/express @types/cors @types/cookie-parser @types/multer @types/better-sqlite3
```

---

## 4. Schema SQLite (`src/db/sqlite.ts`)

```ts
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const dbPath = path.join(process.cwd(), "src", "db", "quetdon.sqlite");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const sqlite = new Database(dbPath);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    display_name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_path TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'packer',
    must_change_password INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_code TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    size TEXT NOT NULL DEFAULT '',
    seller_sku TEXT NOT NULL DEFAULT '',
    opening_stock INTEGER NOT NULL DEFAULT 0,
    location TEXT NOT NULL DEFAULT '',
    image_file TEXT NOT NULL DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_products_code ON products(product_code);
  CREATE INDEX IF NOT EXISTS idx_products_sku ON products(seller_sku);
  CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
`);
```

---

## 5. Script Seed 8 tài khoản (`src/scripts/seedUsers.ts`)

```ts
import crypto from "node:crypto";
import { sqlite } from "../db/sqlite.js";

const RAW_USERS = [
  "Danh",
  "Nhựt",
  "Hu Tiếu Mì Bò",
  "Tùng",
  "Chung",
  "Lam",
  "Quang",
  "Hiếu",
];

function removeDiacritics(str: string) {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

export function toUsername(name: string) {
  const slug = removeDiacritics(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `dustyman.${slug}`;
}

export function toDefaultPassword(name: string) {
  const clean = removeDiacritics(name).replace(/[^a-zA-Z0-9]+/g, "");
  const cap = clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
  return `${cap}1234@`;
}

export function hashPassword(password: string) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string) {
  const [salt, keyHex] = stored.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

const insert = sqlite.prepare(`
  INSERT OR IGNORE INTO users (
    display_name, username, password_hash, avatar_path, role, must_change_password, updated_at
  ) VALUES (?, ?, ?, '', 'packer', 1, ?)
`);

const now = Date.now();
sqlite.transaction(() => {
  for (const name of RAW_USERS) {
    insert.run(name, toUsername(name), hashPassword(toDefaultPassword(name)), now);
  }
})();

console.log("Seed hoàn tất 8 tài khoản kho Dustyman.");
```

Chạy seed:

```bash
npx tsx src/scripts/seedUsers.ts
```

---

## 6. Auth Middleware & Routes (`src/middleware/requireAuth.ts`, `src/routes/auth.ts`, `src/routes/profile.ts`)

### 6.1. `src/middleware/requireAuth.ts`

```ts
import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { sqlite } from "../db/sqlite.js";

export interface AuthUser {
  id: number;
  display_name: string;
  username: string;
  avatar_path: string;
  role: string;
  must_change_password: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const rawToken = req.cookies?.qd_session as string | undefined;
  if (!rawToken) return res.status(401).json({ error: "Chưa đăng nhập" });

  const tokenHash = hashToken(rawToken);
  const now = Date.now();

  const session = sqlite
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?")
    .get(tokenHash) as { user_id: number; expires_at: number } | undefined;

  if (!session || session.expires_at <= now) {
    sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return res.status(401).json({ error: "Phiên đăng nhập đã hết hạn" });
  }

  const user = sqlite
    .prepare(
      "SELECT id, display_name, username, avatar_path, role, must_change_password FROM users WHERE id = ?"
    )
    .get(session.user_id) as AuthUser | undefined;

  if (!user) return res.status(401).json({ error: "Tài khoản không tồn tại" });

  req.user = user;
  next();
}
```

### 6.2. `src/routes/auth.ts`

```ts
import crypto from "node:crypto";
import { Router } from "express";
import { sqlite } from "../db/sqlite.js";
import { verifyPassword } from "../scripts/seedUsers.js";
import { hashToken, requireAuth } from "../middleware/requireAuth.js";

export const authRouter = Router();
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 ngày

authRouter.post("/login", (req, res) => {
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");

  const user = sqlite
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username) as any;

  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: "Sai tên đăng nhập hoặc mật khẩu" });
  }

  const rawToken = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  sqlite
    .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run(hashToken(rawToken), user.id, now + SESSION_TTL_MS, now);

  res.cookie("qd_session", rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: true, // Chạy trên LAN HTTPS mkcert
    maxAge: SESSION_TTL_MS,
  });

  res.json({
    id: user.id,
    displayName: user.display_name,
    username: user.username,
    avatarUrl: user.avatar_path ? `/avatars/${user.avatar_path}` : null,
    role: user.role,
    mustChangePassword: Boolean(user.must_change_password),
  });
});

authRouter.post("/logout", (req, res) => {
  const rawToken = req.cookies?.qd_session as string | undefined;
  if (rawToken) {
    sqlite.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(rawToken));
  }
  res.clearCookie("qd_session");
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, (req, res) => {
  const u = req.user!;
  res.json({
    id: u.id,
    displayName: u.display_name,
    username: u.username,
    avatarUrl: u.avatar_path ? `/avatars/${u.avatar_path}` : null,
    role: u.role,
    mustChangePassword: Boolean(u.must_change_password),
  });
});
```

### 6.3. `src/routes/profile.ts`

```ts
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { Router } from "express";
import { sqlite } from "../db/sqlite.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { hashPassword, verifyPassword } from "../scripts/seedUsers.js";

export const profileRouter = Router();
profileRouter.use(requireAuth);

const avatarDir = path.join(process.cwd(), "storage", "avatars");
fs.mkdirSync(avatarDir, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, avatarDir),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || ".png";
      cb(null, `user_${req.user!.id}_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ["image/png", "image/jpeg", "image/webp"].includes(file.mimetype);
    cb(ok ? null : new Error("Chỉ hỗ trợ ảnh PNG, JPG, WEBP"), ok);
  },
});

profileRouter.patch("/", (req, res) => {
  const displayName = String(req.body?.displayName ?? "").trim();
  if (!displayName) return res.status(400).json({ error: "Tên hiển thị không được trống" });

  sqlite
    .prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?")
    .run(displayName, Date.now(), req.user!.id);

  res.json({ ok: true, displayName });
});

profileRouter.post("/avatar", upload.single("avatar"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Thiếu file avatar" });

  const oldFile = req.user!.avatar_path;
  if (oldFile) {
    fs.unlink(path.join(avatarDir, oldFile), () => {});
  }

  sqlite
    .prepare("UPDATE users SET avatar_path = ?, updated_at = ? WHERE id = ?")
    .run(req.file.filename, Date.now(), req.user!.id);

  res.json({ avatarUrl: `/avatars/${req.file.filename}` });
});

profileRouter.post("/password", (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? "");
  const newPassword = String(req.body?.newPassword ?? "");

  if (newPassword.length < 6) {
    return res.status(400).json({ error: "Mật khẩu mới tối thiểu 6 ký tự" });
  }

  const row = sqlite
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .get(req.user!.id) as { password_hash: string };

  if (!verifyPassword(currentPassword, row.password_hash)) {
    return res.status(400).json({ error: "Mật khẩu hiện tại không đúng" });
  }

  sqlite
    .prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?")
    .run(hashPassword(newPassword), Date.now(), req.user!.id);

  res.json({ ok: true });
});
```

---

## 7. Nạp Excel & API Tìm hàng (`src/scripts/importProducts.ts`, `src/routes/products.ts`)

### 7.1. `src/scripts/importProducts.ts`

```ts
import path from "node:path";
import XLSX from "xlsx";
import { sqlite } from "../db/sqlite.js";

const excelPath = path.join(process.cwd(), "excel_file_data.xlsx");
const workbook = XLSX.readFile(excelPath);
const sheet = workbook.Sheets[workbook.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });

const clean = (v: unknown) => String(v ?? "").replace(/\u00a0/g, " ").trim();

const insert = sqlite.prepare(`
  INSERT INTO products (
    product_code, name, category, color, size, seller_sku, opening_stock, location, image_file
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

sqlite.transaction((items: Record<string, unknown>[]) => {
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
})(rows);

console.log(`Đã nạp ${rows.length} dòng sản phẩm vào SQLite.`);
```

### 7.2. `src/routes/products.ts`

```ts
import { Router } from "express";
import { sqlite } from "../db/sqlite.js";
import { requireAuth } from "../middleware/requireAuth.js";

export const productsRouter = Router();
productsRouter.use(requireAuth);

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

  const rows = sqlite
    .prepare(
      `SELECT id, product_code, name, category, color, size, seller_sku, opening_stock, location, image_file
       FROM products
       ${where.length ? "WHERE " + where.join(" AND ") : ""}
       ORDER BY product_code ASC, color ASC, size ASC
       LIMIT 100`
    )
    .all(...params) as Array<Record<string, any>>;

  res.json({
    items: rows.map((item) => ({
      ...item,
      imageUrl: item.image_file
        ? `/product_pic/${encodeURIComponent(item.image_file)}`
        : null,
    })),
  });
});

productsRouter.get("/filters", (_req, res) => {
  const categories = sqlite.prepare("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category").all().map((r: any) => r.category);
  const colors = sqlite.prepare("SELECT DISTINCT color FROM products WHERE color != '' ORDER BY color").all().map((r: any) => r.color);
  const sizes = sqlite.prepare("SELECT DISTINCT size FROM products WHERE size != '' ORDER BY size").all().map((r: any) => r.size);
  res.json({ categories, colors, sizes });
});
```

---

## 8. Kết nối Express (`src/server.ts`)

```ts
import path from "node:path";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { authRouter } from "./routes/auth.js";
import { profileRouter } from "./routes/profile.js";
import { productsRouter } from "./routes/products.js";

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());
app.use(express.json());

app.use("/product_pic", express.static(path.join(process.cwd(), "product_pic"), { maxAge: "7d" }));
app.use("/avatars", express.static(path.join(process.cwd(), "storage", "avatars"), { maxAge: "1d" }));

app.use("/api/auth", authRouter);
app.use("/api/profile", profileRouter);
app.use("/api/products", productsRouter);

app.listen(3000, "0.0.0.0", () => {
  console.log("Quét Đơn API đang chạy tại cổng 3000 (phía sau Caddy/mkcert HTTPS)");
});
```

---

## 9. Checklist vận hành (LAN Wi-Fi 08:30 – 21:30)

1. Chạy `npx tsx src/scripts/seedUsers.ts` và `npx tsx src/scripts/importProducts.ts`.
2. Thêm vào `.gitignore`: `src/db/*.sqlite*`, `storage/avatars/`.
3. Đăng nhập bằng `dustyman.<ten>` / `<Ten>1234@`, đổi mật khẩu ngay trong **Profile** và kiểm tra tab **Đóng gói** tự nhận `displayName`.