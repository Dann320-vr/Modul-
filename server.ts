import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { attachCabDeckRemoteBridge } from './electron/wsServer.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function isAuthorizedHostUiRequest(req: express.Request): boolean {
  const remoteAddr = req.socket.remoteAddress || '';
  const isLoopback =
    remoteAddr === '127.0.0.1' ||
    remoteAddr === '::1' ||
    remoteAddr === '::ffff:127.0.0.1';
  const fetchSite = String(req.headers['sec-fetch-site'] || '');
  return isLoopback || fetchSite === 'same-origin';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);

  const server = http.createServer(app);
  const bridge = attachCabDeckRemoteBridge(server, {
    wsPath: '/ws/remote',
    port: PORT,
  });

  app.get('/api/remote/host-info', (req, res) => {
    if (!isAuthorizedHostUiRequest(req)) {
      res.status(403).json({ ok: false, error: 'Host info is only available from the PC UI' });
      return;
    }
    res.json({ ok: true, ...bridge.getInfo(PORT) });
  });

  app.post('/api/remote/regenerate-pin', (req, res) => {
    if (!isAuthorizedHostUiRequest(req)) {
      res.status(403).json({ ok: false, error: 'Forbidden' });
      return;
    }
    res.json({ ok: true, pin: bridge.regeneratePin() });
  });

  app.use((req, res, next) => {
    if (req.path.startsWith('/api/remote/') && bridge.handleHttpRequest(req, res)) {
      return;
    }
    next();
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`CabDeck server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
