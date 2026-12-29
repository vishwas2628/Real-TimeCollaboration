import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { connectDB, disconnectDB } from '../../src/server/config/db.js';
import { loadConfig } from '../../src/server/config/env.js';
import { createRealtimeHttpServer } from '../../src/server/app.js';
import { generateRoomId } from '../../src/server/lib/roomId.js';
import Room from '../../src/server/models/Room.js';

const BASE_MONGO_URI = process.env.TEST_MONGO_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
const TEST_DB_NAME = `collab_rooms_test_${crypto.randomBytes(6).toString('hex')}`;

function createConfig(overrides = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    MONGO_URI: BASE_MONGO_URI,
    MONGO_DB_NAME: TEST_DB_NAME,
    PUBLIC_BASE_URL: 'https://collab.example.test',
    CORS_ORIGINS: 'https://collab.example.test',
    HOCUSPOCUS_DEBOUNCE_MS: '50',
    HOCUSPOCUS_MAX_DEBOUNCE_MS: '150',
    CREATE_ROOM_RATE_LIMIT: '0',
    ...overrides,
  });
}

async function startTestServer(config) {
  const instance = await createRealtimeHttpServer(config, { mode: 'api-only' });
  await new Promise((resolve) => instance.httpServer.listen(0, '127.0.0.1', resolve));
  const address = instance.httpServer.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsUrl = `ws://127.0.0.1:${address.port}/ws`;
  return { ...instance, baseUrl, wsUrl };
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

function openProvider({ wsUrl, roomId, token = roomId }) {
  const doc = new Y.Doc();
  let authFailedReason = null;
  let synced = false;
  let status = 'connecting';
  const saveStatuses = [];

  const provider = new HocuspocusProvider({
    url: wsUrl,
    name: roomId,
    document: doc,
    token: () => token,
    onSynced: ({ state }) => {
      synced = Boolean(state);
    },
    onStatus: ({ status: next }) => {
      status = next;
    },
    onStateless: ({ payload }) => {
      try {
        const parsed = JSON.parse(payload);
        if (parsed?.type === 'save-status') {
          saveStatuses.push(parsed);
        }
      } catch {
        // Ignore unrelated payloads.
      }
    },
    onAuthenticationFailed: ({ reason }) => {
      authFailedReason = reason;
    },
  });

  return {
    doc,
    provider,
    saveStatuses,
    get lastSaveStatus() {
      return saveStatuses.at(-1) || null;
    },
    get authFailedReason() {
      return authFailedReason;
    },
    get synced() {
      return synced;
    },
    get status() {
      return status;
    },
    destroy() {
      provider.destroy();
      doc.destroy();
    },
  };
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

test('HTTP API: explicit room creation, no listing, no silent create, legacy routes removed', async () => {
  const config = createConfig();
  const server = await startTestServer(config);

  try {
    // Health endpoint
    const healthRes = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.database, 'connected');

    // No global room list endpoint
    const listRes = await fetch(`${server.baseUrl}/api/rooms`);
    assert.equal(listRes.status, 404);

    // Legacy auth & documents routes must be gone
    for (const legacyPath of ['/api/auth/login', '/api/auth/register', '/api/documents']) {
      const res = await fetch(`${server.baseUrl}${legacyPath}`);
      assert.equal(res.status, 404, `expected 404 for retired endpoint ${legacyPath}`);
    }

    // Invalid room ID rejected with 400
    const badRes = await fetch(`${server.baseUrl}/api/rooms/not-a-valid-id`);
    assert.equal(badRes.status, 400);

    // Unknown valid-format room ID returns 404 and does NOT create in MongoDB
    const unknownId = generateRoomId();
    const missingRes = await fetch(`${server.baseUrl}/api/rooms/${unknownId}`);
    assert.equal(missingRes.status, 404);
    assert.equal(await Room.exists({ roomId: unknownId }), null);

    // Explicit POST creates room with canonical PUBLIC_BASE_URL link and no-store header
    const createRes = await fetch(`${server.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '  Design Notes  ' }),
    });
    assert.equal(createRes.status, 201);
    assert.match(createRes.headers.get('cache-control') || '', /no-store/);
    assert.equal(createRes.headers.get('referrer-policy'), 'no-referrer');

    const created = await createRes.json();
    assert.equal(created.title, 'Design Notes');
    assert.equal(created.url, `https://collab.example.test/room/${created.roomId}`);

    // GET existing room returns metadata
    const getRes = await fetch(`${server.baseUrl}/api/rooms/${created.roomId}`);
    assert.equal(getRes.status, 200);
    assert.match(getRes.headers.get('cache-control') || '', /no-store/);
    const fetched = await getRes.json();
    assert.equal(fetched.roomId, created.roomId);
    assert.equal(fetched.title, 'Design Notes');
  } finally {
    await server.close();
  }
});

test('Realtime security: unknown/invalid room IDs, token mismatch, and unauthorized Origin are rejected', async () => {
  const config = createConfig();
  const server = await startTestServer(config);

  try {
    const unknownId = generateRoomId();
    const unknownClient = openProvider({ wsUrl: server.wsUrl, roomId: unknownId });
    await waitFor(() => unknownClient.authFailedReason !== null, { label: 'unknown room rejection' });
    assert.equal(unknownClient.authFailedReason, 'room-not-found');
    assert.equal(await Room.exists({ roomId: unknownId }), null);
    unknownClient.destroy();

    const malformedClient = openProvider({ wsUrl: server.wsUrl, roomId: 'bad-id' });
    await waitFor(() => malformedClient.authFailedReason !== null, { label: 'invalid room rejection' });
    assert.equal(malformedClient.authFailedReason, 'invalid-room-id');
    malformedClient.destroy();

    // Create a valid room and verify mismatched bearer token is rejected
    const createRes = await fetch(`${server.baseUrl}/api/rooms`, { method: 'POST' });
    const { roomId } = await createRes.json();
    const wrongTokenClient = openProvider({ wsUrl: server.wsUrl, roomId, token: generateRoomId() });
    await waitFor(() => wrongTokenClient.authFailedReason !== null, { label: 'token mismatch rejection' });
    assert.equal(wrongTokenClient.authFailedReason, 'room-token-mismatch');
    wrongTokenClient.destroy();

    // Unauthorized browser Origin on WebSocket upgrade returns 403
    const upgradeStatus = await new Promise((resolve, reject) => {
      const ws = new WebSocket(server.wsUrl, {
        headers: { Origin: 'https://evil.example.org' },
      });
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
    assert.equal(upgradeStatus, 403);
  } finally {
    await server.close();
  }
});

test('Simultaneous editors merge concurrently, reconnect catches up, and state survives backend restart', async () => {
  const config = createConfig();
  let server = await startTestServer(config);

  // Create room
  const createRes = await fetch(`${server.baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Initial' }),
  });
  assert.equal(createRes.status, 201);
  const { roomId } = await createRes.json();

  // Connect two simultaneous editors
  const clientA = openProvider({ wsUrl: server.wsUrl, roomId });
  const clientB = openProvider({ wsUrl: server.wsUrl, roomId });

  await waitFor(() => clientA.synced && clientB.synced, { label: 'initial sync for A and B' });

  // Seed shared base text from A and wait for B to receive it
  clientA.doc.getText('content').insert(0, 'Hello world!');
  await waitFor(
    () => clientB.doc.getText('content').toString() === 'Hello world!',
    { label: 'base text propagation' }
  );

  // Concurrent edits at distinct positions (would clobber under last-write-wins)
  clientA.doc.transact(() => {
    clientA.doc.getText('content').insert(0, '[A] ');
    const titleA = clientA.doc.getText('title');
    titleA.delete(0, titleA.length);
    titleA.insert(0, 'Merged Title');
  });
  clientB.doc.transact(() => {
    clientB.doc.getText('content').insert(12, ' [B]');
  });

  await waitFor(
    () =>
      clientA.doc.getText('content').toString() === '[A] Hello world! [B]' &&
      clientB.doc.getText('content').toString() === '[A] Hello world! [B]' &&
      clientB.doc.getText('title').toString() === 'Merged Title',
    { label: 'concurrent CRDT merge' }
  );

  // Reconnection test: disconnect B, edit on A, reconnect B
  clientB.provider.disconnect();
  await waitFor(() => clientB.status === 'disconnected', { label: 'client B disconnect' });

  clientA.doc.getText('content').insert(clientA.doc.getText('content').length, '\nAfter disconnect.');

  clientB.provider.connect();
  await waitFor(
    () =>
      clientB.synced &&
      clientB.doc.getText('content').toString() === '[A] Hello world! [B]\nAfter disconnect.',
    { label: 'client B catch-up after reconnect' }
  );

  // Shut down server completely (simulating backend restart / crash recovery after flush)
  clientA.destroy();
  clientB.destroy();
  await server.close();

  // Verify binary Yjs state was persisted to MongoDB and decodes cleanly
  const storedRoom = await Room.findOne({ roomId });
  assert.ok(storedRoom, 'room must exist in MongoDB');
  assert.ok(Buffer.isBuffer(storedRoom.yjsState), 'yjsState must be stored as binary Buffer');
  assert.ok(storedRoom.yjsState.byteLength > 0, 'binary yjsState must be non-empty');
  assert.equal(storedRoom.byteSize, storedRoom.yjsState.byteLength);
  assert.equal(storedRoom.title, 'Merged Title');

  const decodedDoc = new Y.Doc();
  Y.applyUpdate(decodedDoc, new Uint8Array(storedRoom.yjsState));
  assert.equal(decodedDoc.getText('content').toString(), '[A] Hello world! [B]\nAfter disconnect.');
  assert.equal(decodedDoc.getText('title').toString(), 'Merged Title');
  decodedDoc.destroy();

  // Start a brand-new server instance pointing at the same MongoDB
  server = await startTestServer(config);
  const clientC = openProvider({ wsUrl: server.wsUrl, roomId });
  try {
    await waitFor(
      () =>
        clientC.synced &&
        clientC.doc.getText('content').toString() === '[A] Hello world! [B]\nAfter disconnect.' &&
        clientC.doc.getText('title').toString() === 'Merged Title',
      { label: 'persistence after full server restart' }
    );
  } finally {
    clientC.destroy();
    await server.close();
  }
});

test('Cumulative edits exceeding MAX_ROOM_BYTES report error status, protect last saved state on restart, and recover when trimmed', async () => {
  const config = createConfig({ MAX_ROOM_BYTES: '256' });
  let server = await startTestServer(config);

  const createRes = await fetch(`${server.baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Limit Test' }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.maxRoomBytes, 256);
  const { roomId } = created;

  const clientA = openProvider({ wsUrl: server.wsUrl, roomId });
  await waitFor(
    () => clientA.synced && clientA.lastSaveStatus?.status === 'saved',
    { label: 'client A initial saved status' }
  );
  const initialSavedCount = clientA.saveStatuses.filter((s) => s.status === 'saved').length;
  const initialSavedBytes = clientA.lastSaveStatus.savedBytes;

  // Persist a valid baseline edit well under the 256-byte limit.
  const baseline = 'Saved baseline text.';
  clientA.doc.getText('content').insert(0, baseline);
  await waitFor(
    () =>
      clientA.saveStatuses.filter((s) => s.status === 'saved').length > initialSavedCount &&
      clientA.lastSaveStatus?.status === 'saved' &&
      clientA.lastSaveStatus.savedBytes > initialSavedBytes,
    { label: 'baseline persisted' }
  );

  const baselineSavedCount = clientA.saveStatuses.filter((s) => s.status === 'saved').length;

  // Apply multiple small edits (each well under 256 bytes) that cumulatively exceed MAX_ROOM_BYTES.
  const chunk = '1234567890abcdefghij'; // 20 bytes per edit
  for (let i = 0; i < 16; i += 1) {
    clientA.doc.getText('content').insert(clientA.doc.getText('content').length, chunk);
  }

  await waitFor(
    () => clientA.lastSaveStatus?.status === 'error' && clientA.lastSaveStatus?.reason === 'room-size-limit',
    { label: 'client A receives room-size-limit save error' }
  );
  assert.ok(clientA.lastSaveStatus.currentBytes > 256);
  assert.equal(clientA.lastSaveStatus.maxRoomBytes, 256);
  assert.match(clientA.lastSaveStatus.message, /NOT saved/i);
  assert.equal(
    clientA.saveStatuses.filter((s) => s.status === 'saved').length,
    baselineSavedCount,
    'server must not report saved after exceeding MAX_ROOM_BYTES'
  );

  // A second tab joining the oversized room must also immediately see the save error.
  const clientB = openProvider({ wsUrl: server.wsUrl, roomId });
  await waitFor(
    () => clientB.synced && clientB.lastSaveStatus?.status === 'error',
    { label: 'client B receives room-size-limit error on join' }
  );
  assert.equal(clientB.lastSaveStatus.reason, 'room-size-limit');

  // Shut down and restart server while oversized: MongoDB must still hold only the last saved baseline.
  clientA.destroy();
  clientB.destroy();
  await server.close();

  const storedAfterRestart = await Room.findOne({ roomId });
  assert.ok(storedAfterRestart.yjsState.byteLength <= 256);
  const checkDoc = new Y.Doc();
  Y.applyUpdate(checkDoc, new Uint8Array(storedAfterRestart.yjsState));
  assert.equal(checkDoc.getText('content').toString(), baseline);
  checkDoc.destroy();

  server = await startTestServer(config);
  const clientC = openProvider({ wsUrl: server.wsUrl, roomId });
  try {
    await waitFor(
      () => clientC.synced && clientC.lastSaveStatus?.status === 'saved',
      { label: 'client C loads last valid snapshot after restart' }
    );
    assert.equal(clientC.doc.getText('content').toString(), baseline);

    // Trigger over-limit again, then trim back down and confirm saving recovers.
    for (let i = 0; i < 16; i += 1) {
      clientC.doc.getText('content').insert(clientC.doc.getText('content').length, chunk);
    }
    await waitFor(
      () => clientC.lastSaveStatus?.status === 'error',
      { label: 'client C hits room-size-limit' }
    );

    const textC = clientC.doc.getText('content');
    textC.delete(baseline.length, textC.length - baseline.length);
    await waitFor(
      () => clientC.lastSaveStatus?.status === 'saved',
      { label: 'client C recovers to saved status after trimming' }
    );
  } finally {
    clientC.destroy();
    await server.close();
  }
});

test('Room TTL defaults to 6 hours, refreshes on edits, rejects expired rooms immediately, and can be disabled with 0', async () => {
  // Default TTL is 6 hours (21600s)
  const defaultServer = await startTestServer(createConfig());
  try {
    const beforeMs = Date.now();
    const res = await fetch(`${defaultServer.baseUrl}/api/rooms`, { method: 'POST' });
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.ok(created.expiresAt, 'expiresAt must be set by default');
    const ttlMs = new Date(created.expiresAt).getTime() - beforeMs;
    assert.ok(ttlMs > 5.9 * 60 * 60 * 1000 && ttlMs <= 6.01 * 60 * 60 * 1000, `unexpected default TTL ms: ${ttlMs}`);
  } finally {
    await defaultServer.close();
  }

  // Disabled TTL (0) leaves expiresAt null
  const noExpiryServer = await startTestServer(createConfig({ ROOM_TTL_SECONDS: '0' }));
  try {
    const res = await fetch(`${noExpiryServer.baseUrl}/api/rooms`, { method: 'POST' });
    assert.equal(res.status, 201);
    const created = await res.json();
    assert.equal(created.expiresAt, null);
  } finally {
    await noExpiryServer.close();
  }

  // Short TTL (1s): verify refresh on edit + immediate 404/WS rejection after expiry
  const shortServer = await startTestServer(createConfig({ ROOM_TTL_SECONDS: '1' }));
  try {
    const createRes = await fetch(`${shortServer.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Expiring Room' }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const firstExpiresAt = new Date(created.expiresAt).getTime();

    // Edit shortly after creation and verify expiresAt moves forward
    const client = openProvider({ wsUrl: shortServer.wsUrl, roomId: created.roomId });
    await waitFor(() => client.synced && client.lastSaveStatus?.status === 'saved', { label: 'initial sync' });
    await new Promise((r) => setTimeout(r, 250));
    client.doc.getText('content').insert(0, 'Keep alive');
    await waitFor(
      () => client.lastSaveStatus?.expiresAt && new Date(client.lastSaveStatus.expiresAt).getTime() > firstExpiresAt,
      { label: 'expiresAt refreshed on save' }
    );
    client.destroy();

    // Wait past expiry; HTTP and WS must reject immediately even before MongoDB's 60s TTL sweep
    await new Promise((r) => setTimeout(r, 1200));

    const getRes = await fetch(`${shortServer.baseUrl}/api/rooms/${created.roomId}`);
    assert.equal(getRes.status, 404);

    const expiredClient = openProvider({ wsUrl: shortServer.wsUrl, roomId: created.roomId });
    await waitFor(() => expiredClient.authFailedReason !== null, { label: 'expired room WS rejection' });
    assert.equal(expiredClient.authFailedReason, 'room-not-found');
    expiredClient.destroy();
  } finally {
    await shortServer.close();
  }
});
