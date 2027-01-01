import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Security headers (do NOT set X-Frame-Options or frame-ancestors 'none' because preview runs in an iframe)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    const proto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    if (req.secure || proto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    next();
  });

  // Minimal health check endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, provider: 'supabase' });
  });

  // Block sensitive dotfiles over HTTP
  app.use((req, res, next) => {
    let rawPath = req.path;
    try {
      rawPath = decodeURIComponent(req.path);
    } catch {
      res.status(400).end();
      return;
    }
    const p = rawPath.toLowerCase().replace(/\/+/g, '/');
    if (p.includes('/.env')) {
      res.status(404).end();
      return;
    }
    next();
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        allowedHosts: ['.localhost', '.local', '.ngrok-free.app', '.ngrok.io', '.trycloudflare.com'],
        middlewareMode: true,
        hmr: false,
        ws: false,
        fs: {
          deny: ['.env', '.env.*', '*.{crt,pem}'],
        },
      },
      appType: 'spa',
    });
    // Vite 8 injects /@vite/client and unconditionally calls transport.connect()
    // even when hmr/ws are disabled, causing a failing wss://...:24678 WebSocket error.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in server.ts */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.send(patched);
      } catch (err) {
        return next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          return next();
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Quét Đơn (Supabase SPA) đang chạy tại http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Lỗi khởi động server:', err);
  process.exit(1);
});
