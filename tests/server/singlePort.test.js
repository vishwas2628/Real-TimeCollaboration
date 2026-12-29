import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { connectDB, disconnectDB } from '../../src/server/config/db.js';
import { loadConfig } from '../../src/server/config/env.js';
import { createRealtimeHttpServer } from '../../src/server/app.js';
import { generateRoomId } from '../../src/server/lib/roomId.js';

const BASE_MONGO_URI = process.env.TEST_MONGO_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
const TEST_DB_NAME = `collab_rooms_singleport_${crypto.randomBytes(6).toString('hex')}`;

function createConfig(overrides = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    MONGO_URI: BASE_MONGO_URI,
    MONGO_DB_NAME: TEST_DB_NAME,
    HOCUSPOCUS_DEBOUNCE_MS: '50',
    HOCUSPOCUS_MAX_DEBOUNCE_MS: '150',
    CREATE_ROOM_RATE_LIMIT: '0',
    ...overrides,
  });
}

function waitFor(conditionFn, { timeoutMs = 4000, intervalMs = 20, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      try {
        if (conditionFn()) return resolve();
      } catch (err) {
        return reject(err);
      }
      if (Date.now() > deadline) {
        return reject(new Error(`Timed out waiting for ${label}`));
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}

async function verifyRealtimeRoundTrip(baseUrl, wsUrl) {
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Single Port Room' }),
  });
  assert.equal(createRes.status, 201);
  const { roomId } = await createRes.json();

  const doc = new Y.Doc();
  let synced = false;
  const provider = new HocuspocusProvider({
    url: wsUrl,
    name: roomId,
    document: doc,
    token: () => roomId,
    onSynced: ({ state }) => {
      synced = Boolean(state);
    },
  });

  try {
    await waitFor(() => synced, { label: 'single-port Hocuspocus sync' });
    assert.equal(doc.getText('title').toString(), 'Single Port Room');
    doc.getText('content').insert(0, 'Hello from single port!');
  } finally {
    provider.destroy();
    doc.destroy();
  }

  return roomId;
}

let dbConnection;

test.before(async () => {
  dbConnection = await connectDB(BASE_MONGO_URI, TEST_DB_NAME);
});

test.after(async () => {
  if (dbConnection) {
    await dbConnection.dropDatabase();
  }
  await disconnectDB();
});

test('Development single-port mode serves Vite UI, SPA routes, /api, and /ws together', async () => {
  const config = createConfig({ NODE_ENV: 'development' });
  const server = await createRealtimeHttpServer(config, { mode: 'dev' });
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  try {
    // React index served via Vite middleware with HMR client injected
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get('content-type') || '', /text\/html/);
    assert.equal(homeRes.headers.get('referrer-policy'), 'no-referrer');
    const homeHtml = await homeRes.text();
    assert.match(homeHtml, /<div id="root"><\/div>/);
    assert.match(homeHtml, /@vite\/client/);

    // Client-side SPA route fallback works for room URLs
    const roomId = generateRoomId();
    const spaRes = await fetch(`${baseUrl}/room/${roomId}`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get('content-type') || '', /text\/html/);

    // Public favicon asset served cleanly
    const iconRes = await fetch(`${baseUrl}/favicon.svg`);
    assert.equal(iconRes.status, 200);
    assert.match(iconRes.headers.get('content-type') || '', /image\/svg\+xml/);

    // API stays JSON and never falls through to Vite HTML
    const apiMissRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(apiMissRes.status, 404);
    assert.match(apiMissRes.headers.get('content-type') || '', /application\/json/);

    // Plain HTTP hit on /ws reports upgrade required
    const wsHttpRes = await fetch(`${baseUrl}/ws`);
    assert.equal(wsHttpRes.status, 426);

    // Realtime /ws sync works on the exact same port as Vite & Express
    await verifyRealtimeRoundTrip(baseUrl, wsUrl);

    // Vite HMR WebSocket path is not blocked with 404 by our /ws upgrade listener
    const hmrStatus = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/__vite_hmr`, 'vite-hmr');
      ws.on('unexpected-response', (_req, res) => {
        ws.close();
        resolve(res.statusCode);
      });
      ws.on('open', () => {
        ws.close();
        resolve(101);
      });
      ws.on('error', reject);
    });
    assert.equal(hmrStatus, 101);
  } finally {
    await server.close();
  }
});

test('Production single-port mode serves built bundle, SPA fallback, CSP, and /ws; rejects missing build', async () => {
  // Missing build throws a helpful error
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-missing-dist-'));
  try {
    await assert.rejects(
      () => createRealtimeHttpServer(createConfig({ NODE_ENV: 'production', STATIC_DIR: emptyDir }), { mode: 'production' }),
      /Client build not found/
    );
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }

  // Test real built dist/ output created by `npm run build`
  const config = createConfig({ NODE_ENV: 'production' });
  const server = await createRealtimeHttpServer(config, { mode: 'production' });
  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  try {
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.headers.get('content-type') || '', /text\/html/);
    assert.match(homeRes.headers.get('cache-control') || '', /no-store/);
    assert.equal(homeRes.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(homeRes.headers.get('content-security-policy'), 'CSP header must be set in production');
    const html = await homeRes.text();
    assert.match(html, /<div id="root"><\/div>/);

    // SPA route fallback for /room/:roomId
    const spaRes = await fetch(`${baseUrl}/room/${generateRoomId()}`);
    assert.equal(spaRes.status, 200);
    assert.match(spaRes.headers.get('content-type') || '', /text\/html/);
    assert.match(spaRes.headers.get('cache-control') || '', /no-store/);

    // Built asset referenced by index.html loads properly
    const assetMatch = html.match(/\/assets\/[^"']+\.js/);
    assert.ok(assetMatch, 'built JS asset reference must exist in dist/index.html');
    const assetRes = await fetch(`${baseUrl}${assetMatch[0]}`);
    assert.equal(assetRes.status, 200);
    assert.match(assetRes.headers.get('content-type') || '', /javascript/);

    // Missing asset returns 404 JSON instead of index.html
    const missingAssetRes = await fetch(`${baseUrl}/assets/missing-bundle.js`);
    assert.equal(missingAssetRes.status, 404);
    assert.match(missingAssetRes.headers.get('content-type') || '', /application\/json/);

    // API still enforces security rules
    const listRes = await fetch(`${baseUrl}/api/rooms`);
    assert.equal(listRes.status, 404);
    const authRes = await fetch(`${baseUrl}/api/auth/login`);
    assert.equal(authRes.status, 404);

    // Unknown WebSocket path is rejected with 404 in production
    const badWsStatus = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/__vite_hmr`);
      ws.on('unexpected-response', (_req, res) => {
        ws.close();
        resolve(res.statusCode);
      });
      ws.on('open', () => {
        ws.close();
        resolve(101);
      });
      ws.on('error', reject);
    });
    assert.equal(badWsStatus, 404);

    // Realtime /ws sync works on the exact same port in production
    await verifyRealtimeRoundTrip(baseUrl, wsUrl);
  } finally {
    await server.close();
  }
});
