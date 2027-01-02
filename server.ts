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
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    if (isProd) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: https:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
      );
    }
    const proto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    if (req.secure || proto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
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
    if (
      p.includes('/.env') ||
      p.includes('/.git') ||
      p.includes('/.aistudio') ||
      p.includes('/.ai-studio') ||
      p.includes('/.vercel')
    ) {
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
      app.use(
        express.static(distDir, {
          dotfiles: 'deny',
          maxAge: '1y',
          immutable: true,
          setHeaders: (res, filePath) => {
            if (
              filePath.endsWith('.html') ||
              filePath.endsWith('sw.js') ||
              filePath.endsWith('registerSW.js') ||
              filePath.endsWith('manifest.webmanifest')
            ) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        })
      );
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          return next();
        }
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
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
