import { Hocuspocus } from '@hocuspocus/server';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import Room, { activeRoomFilter, computeRoomExpiresAt } from '../models/Room.js';
import { isValidRoomId, sanitizeRoomTitle } from '../lib/roomId.js';

function createAuthError(message, reason) {
  const error = new Error(message);
  error.reason = reason;
  return error;
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return new Uint8Array(data);
}

function extractBinaryBytes(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  // Handle BSON Binary returned by Mongoose `.lean()` queries.
  if (typeof value.subarray === 'function' && typeof value.length === 'function') {
    const len = value.length();
    if (len > 0) {
      const slice = value.subarray(0, len);
      return new Uint8Array(slice.buffer, slice.byteOffset, slice.byteLength);
    }
  }
  if (value.buffer && Buffer.isBuffer(value.buffer)) {
    const len = typeof value.position === 'number' ? value.position : value.buffer.byteLength;
    return new Uint8Array(value.buffer.buffer, value.buffer.byteOffset, len);
  }
  return null;
}

function isOriginAllowed(origin, hostHeader, allowedOrigins) {
  // Non-browser clients (CLI, tests) omit Origin; room ID bearer validation still applies.
  if (!origin) return true;

  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (allowedOrigins.includes(parsedOrigin.origin)) {
    return true;
  }

  // Allow same-origin reverse-proxy deployments where Origin host matches request Host.
  if (hostHeader && parsedOrigin.host.toLowerCase() === hostHeader.toLowerCase()) {
    return true;
  }

  return false;
}

function rejectUpgrade(socket, statusCode, message) {
  const body = `${message}\n`;
  socket.write(
    `HTTP/1.1 ${statusCode} ${message}\r\n` +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      'Connection: close\r\n\r\n' +
      body
  );
  socket.destroy();
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildSaveStatusPayload(state) {
  return JSON.stringify({
    type: 'save-status',
    ...state,
  });
}

export function attachRealtimeServer(httpServer, config, { rejectOtherPaths = true } = {}) {
  const wsPath = '/ws';
  const maxPayload = Math.max(config.maxRoomBytes + 64 * 1024, 1024 * 1024);
  const saveStatusByRoom = new Map();

  function setAndBroadcastSaveStatus(documentName, document, nextState) {
    saveStatusByRoom.set(documentName, nextState);
    if (document) {
      document.broadcastStateless(buildSaveStatusPayload(nextState));
    }
  }

  const hocuspocus = new Hocuspocus({
    name: 'collab-rooms',
    quiet: true,
    debounce: config.hocuspocusDebounceMs,
    maxDebounce: config.hocuspocusMaxDebounceMs,
    unloadImmediately: true,

    async onAuthenticate({ documentName, token }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }

      if (token && token !== documentName) {
        throw createAuthError('Room token mismatch.', 'room-token-mismatch');
      }

      const exists = await Room.exists(activeRoomFilter(documentName));
      if (!exists) {
        throw createAuthError('Room not found.', 'room-not-found');
      }

      return { roomId: documentName };
    },

    async onLoadDocument({ documentName, document }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }

      const room = await Room.findOne(activeRoomFilter(documentName), { yjsState: 1, updatedAt: 1, expiresAt: 1 });
      if (!room) {
        throw createAuthError('Room not found.', 'room-not-found');
      }

      const bytes = extractBinaryBytes(room.yjsState);
      const loadedBytes = bytes ? bytes.byteLength : 0;
      if (bytes && bytes.byteLength > 0) {
        Y.applyUpdate(document, bytes);
      }

      const savedAt = room.updatedAt ? new Date(room.updatedAt).toISOString() : null;
      const expiresAt = room.expiresAt ? new Date(room.expiresAt).toISOString() : null;
      if (loadedBytes > config.maxRoomBytes) {
        saveStatusByRoom.set(documentName, {
          status: 'error',
          reason: 'room-size-limit',
          message: `Room exceeds the ${formatBytes(config.maxRoomBytes)} save limit (${formatBytes(loadedBytes)}). Changes cannot be saved until you shorten the text.`,
          currentBytes: loadedBytes,
          maxRoomBytes: config.maxRoomBytes,
          savedBytes: loadedBytes,
          savedAt,
          expiresAt,
        });
      } else {
        saveStatusByRoom.set(documentName, {
          status: 'saved',
          reason: null,
          message: null,
          currentBytes: loadedBytes,
          maxRoomBytes: config.maxRoomBytes,
          savedBytes: loadedBytes,
          savedAt,
          expiresAt,
        });
      }
    },

    async connected({ documentName, connection }) {
      const state = saveStatusByRoom.get(documentName) || {
        status: 'saved',
        reason: null,
        message: null,
        currentBytes: 0,
        maxRoomBytes: config.maxRoomBytes,
        savedBytes: 0,
        savedAt: null,
      };
      connection.sendStateless(buildSaveStatusPayload(state));
    },

    async onChange({ documentName, document }) {
      const current = saveStatusByRoom.get(documentName);
      // Keep error state visible until a subsequent MongoDB save actually succeeds.
      if (current?.status === 'error' || current?.status === 'saving') {
        return;
      }
      setAndBroadcastSaveStatus(documentName, document, {
        status: 'saving',
        reason: null,
        message: null,
        currentBytes: current?.currentBytes ?? 0,
        maxRoomBytes: config.maxRoomBytes,
        savedBytes: current?.savedBytes ?? 0,
        savedAt: current?.savedAt ?? null,
      });
    },

    async onStoreDocument({ documentName, document }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }

      const previous = saveStatusByRoom.get(documentName);
      const state = Buffer.from(Y.encodeStateAsUpdate(document));

      if (state.byteLength > config.maxRoomBytes) {
        const message = `Room exceeds the ${formatBytes(config.maxRoomBytes)} save limit (${formatBytes(state.byteLength)}). Latest changes are NOT saved and will be lost if the server restarts. Remove text or download a .txt copy.`;
        setAndBroadcastSaveStatus(documentName, document, {
          status: 'error',
          reason: 'room-size-limit',
          message,
          currentBytes: state.byteLength,
          maxRoomBytes: config.maxRoomBytes,
          savedBytes: previous?.savedBytes ?? 0,
          savedAt: previous?.savedAt ?? null,
        });
        throw new Error(`Room exceeds maximum allowed size (${config.maxRoomBytes} bytes).`);
      }

      const title = sanitizeRoomTitle(document.getText('title').toString());
      const nextExpiresAt = computeRoomExpiresAt(config.roomTtlSeconds);
      try {
        const result = await Room.updateOne(
          activeRoomFilter(documentName),
          {
            $set: {
              yjsState: state,
              title,
              byteSize: state.byteLength,
              expiresAt: nextExpiresAt,
            },
          },
          { upsert: false }
        );
        if (result.matchedCount === 0) {
          setAndBroadcastSaveStatus(documentName, document, {
            status: 'error',
            reason: 'room-expired',
            message: 'This room has expired after inactivity. Latest changes are NOT saved — download a .txt copy to keep your work.',
            currentBytes: state.byteLength,
            maxRoomBytes: config.maxRoomBytes,
            savedBytes: previous?.savedBytes ?? 0,
            savedAt: previous?.savedAt ?? null,
            expiresAt: previous?.expiresAt ?? null,
          });
          throw createAuthError('Room has expired or no longer exists.', 'room-not-found');
        }
      } catch (error) {
        if (error?.reason === 'room-not-found') {
          throw error;
        }
        setAndBroadcastSaveStatus(documentName, document, {
          status: 'error',
          reason: 'storage-error',
          message: 'Changes could not be saved to MongoDB right now. Download a .txt copy to avoid losing your work.',
          currentBytes: state.byteLength,
          maxRoomBytes: config.maxRoomBytes,
          savedBytes: previous?.savedBytes ?? 0,
          savedAt: previous?.savedAt ?? null,
          expiresAt: previous?.expiresAt ?? null,
        });
        throw error;
      }

      setAndBroadcastSaveStatus(documentName, document, {
        status: 'saved',
        reason: null,
        message: null,
        currentBytes: state.byteLength,
        maxRoomBytes: config.maxRoomBytes,
        savedBytes: state.byteLength,
        savedAt: new Date().toISOString(),
        expiresAt: nextExpiresAt ? nextExpiresAt.toISOString() : null,
      });
    },

    async afterUnloadDocument({ documentName }) {
      saveStatusByRoom.delete(documentName);
    },

    async beforeHandleMessage({ documentName, update }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }
      if (update && update.byteLength > config.maxRoomBytes) {
        throw new Error('Incoming update exceeds maximum allowed size.');
      }
    },
  });

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload,
  });

  const onUpgrade = (req, socket, head) => {
    let requestUrl;
    try {
      const protocol = req.socket?.encrypted ? 'https:' : 'http:';
      const host = req.headers.host || 'localhost';
      requestUrl = new URL(req.url || '/', `${protocol}//${host}`);
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request');
      return;
    }

    if (requestUrl.pathname !== wsPath) {
      // In development, leave non-/ws upgrades (e.g. Vite HMR on /__vite_hmr) for Vite's listener.
      if (rejectOtherPaths) {
        rejectUpgrade(socket, 404, 'Not Found');
      }
      return;
    }

    if (!isOriginAllowed(req.headers.origin, req.headers.host, config.allowedOrigins)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, requestUrl);
    });
  };

  wss.on('connection', (ws, req, requestUrl) => {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const item of value) headers.append(key, item);
      } else {
        headers.set(key, value);
      }
    }

    const webRequest = new Request(requestUrl.toString(), { headers });
    const clientConnection = hocuspocus.handleConnection(ws, webRequest);

    ws.on('message', (data) => {
      clientConnection.handleMessage(toUint8Array(data));
    });

    ws.on('pong', () => {
      clientConnection.touch();
    });

    ws.on('close', (code, reason) => {
      clientConnection.handleClose({
        code,
        reason: reason ? reason.toString() : '',
      });
    });

    ws.on('error', () => {
      // Errors are surfaced via close events; avoid crashing on abrupt client drops.
    });
  });

  httpServer.on('upgrade', onUpgrade);

  async function close() {
    httpServer.off('upgrade', onUpgrade);
    await hocuspocus.destroy();
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return { hocuspocus, wss, close };
}
