import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { REPO_ROOT } from './config/env.js';
import { createRoomsRouter } from './routes/rooms.js';
import { attachRealtimeServer } from './realtime/hocuspocus.js';

function createHelmetMiddleware(config, { enableCsp }) {
  if (!enableCsp) {
    return helmet({
      referrerPolicy: { policy: 'no-referrer' },
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    });
  }

  return helmet({
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.publicBaseUrl?.startsWith('https:') ? [] : null,
      },
    },
  });
}

function attachApiMiddleware(app, config, { useVite }) {
  if (config.trustProxy) {
    app.set('trust proxy', config.trustProxy);
  }

  app.disable('x-powered-by');
  app.use(createHelmetMiddleware(config, { enableCsp: !useVite }));

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (config.allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
    })
  );

  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({
      status: dbReady ? 'ok' : 'degraded',
      database: dbReady ? 'connected' : 'disconnected',
    });
  });

  app.use(
    '/api/rooms',
    createRoomsRouter({
      publicBaseUrl: config.publicBaseUrl,
      createRoomRateLimit: config.createRoomRateLimit,
      maxRoomBytes: config.maxRoomBytes,
      roomTtlSeconds: config.roomTtlSeconds,
    })
  );

  // Explicit 404 for unknown API paths (including retired legacy /api/auth and /api/documents).
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Plain HTTP requests to the WebSocket endpoint should clearly indicate upgrade required.
  app.all('/ws', (_req, res) => {
    res.status(426).json({ error: 'WebSocket upgrade required.' });
  });
}

function attachErrorHandler(app, config) {
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    if (config.nodeEnv !== 'test') {
      console.error('[server error]', err?.message || err);
    }
    return res.status(500).json({ error: 'Internal server error.' });
  });
}

function attachProductionStatic(app, distDir) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error(
      `Client build not found at "${indexHtmlPath}". Run "npm run build" before "npm start".`
    );
  }

  app.use(express.static(distDir, { index: false }));

  // Return 404 for missing built assets instead of serving index.html.
  app.use('/assets', (_req, res) => {
    res.status(404).json({ error: 'Asset not found.' });
  });

  // Express 5 SPA fallback for client routes such as / and /room/:roomId.
  app.get('/{*splat}', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(indexHtmlPath);
  });
}

export function createApp(config, { serveStatic = config.isProduction } = {}) {
  const app = express();
  attachApiMiddleware(app, config, { useVite: false });

  if (serveStatic) {
    attachProductionStatic(app, config.distDir);
  } else {
    app.use((_req, res) => {
      res.status(404).json({ error: 'Not found.' });
    });
  }

  attachErrorHandler(app, config);
  return app;
}

/**
 * Creates the single-port HTTP + WebSocket server:
 * - 'dev': embeds Vite middleware + HMR on the same Express server and port.
 * - 'production': serves the built client bundle from distDir with SPA fallback.
 * - 'api-only': serves only /api and /ws (useful for isolated API tests).
 */
export async function createRealtimeHttpServer(config, options = {}) {
  const mode = options.mode || (config.isProduction ? 'production' : 'dev');
  const useVite = mode === 'dev';

  const app = express();
  const httpServer = http.createServer(app);
  const realtime = attachRealtimeServer(httpServer, config, {
    rejectOtherPaths: !useVite,
  });

  attachApiMiddleware(app, config, { useVite });

  let vite = null;
  if (useVite) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      configFile: path.join(REPO_ROOT, 'vite.config.js'),
      appType: 'spa',
      server: {
        middlewareMode: true,
        hmr: {
          server: httpServer,
          path: '/__vite_hmr',
        },
      },
    });
    app.use(vite.middlewares);
  } else if (mode === 'production') {
    attachProductionStatic(app, config.distDir);
  } else {
    app.use((_req, res) => {
      res.status(404).json({ error: 'Not found.' });
    });
  }

  attachErrorHandler(app, config);

  async function close() {
    await realtime.close();
    if (vite) {
      await vite.close();
    }
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
  }

  return { app, httpServer, realtime, vite, mode, close };
}
