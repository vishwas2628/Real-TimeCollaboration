import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { createRoomsRouter } from './routes/rooms.js';
import { attachRealtimeServer } from './realtime/hocuspocus.js';

export function createApp(config) {
  const app = express();

  if (config.trustProxy) {
    app.set('trust proxy', config.trustProxy);
  }

  app.disable('x-powered-by');

  app.use(
    helmet({
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginEmbedderPolicy: false,
    })
  );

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
    })
  );

  // Explicit 404 for unknown API paths (including retired legacy /api/auth and /api/documents).
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Optionally serve the built frontend in single-origin production deployments.
  const staticDir = process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : null;
  if (staticDir && fs.existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get('/{*splat}', (_req, res) => {
      res.set('Cache-Control', 'no-store');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    app.use((_req, res) => {
      res.status(404).json({ error: 'Not found.' });
    });
  }

  // Centralized JSON error handler (Express 5 forwards async rejections here).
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

  return app;
}

export function createRealtimeHttpServer(config) {
  const app = createApp(config);
  const httpServer = http.createServer(app);
  const realtime = attachRealtimeServer(httpServer, config);

  async function close() {
    await realtime.close();
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
  }

  return { app, httpServer, realtime, close };
}
