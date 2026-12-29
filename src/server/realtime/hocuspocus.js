import { Hocuspocus } from '@hocuspocus/server';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import Room from '../models/Room.js';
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

export function attachRealtimeServer(httpServer, config, { rejectOtherPaths = true } = {}) {
  const wsPath = '/ws';
  const maxPayload = Math.max(config.maxRoomBytes + 64 * 1024, 1024 * 1024);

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

      const exists = await Room.exists({ roomId: documentName });
      if (!exists) {
        throw createAuthError('Room not found.', 'room-not-found');
      }

      return { roomId: documentName };
    },

    async onLoadDocument({ documentName, document }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }

      const room = await Room.findOne({ roomId: documentName }, { yjsState: 1 });
      if (!room) {
        throw createAuthError('Room not found.', 'room-not-found');
      }

      const bytes = extractBinaryBytes(room.yjsState);
      if (bytes && bytes.byteLength > 0) {
        Y.applyUpdate(document, bytes);
      }
    },

    async onStoreDocument({ documentName, document }) {
      if (!isValidRoomId(documentName)) {
        throw createAuthError('Invalid room ID format.', 'invalid-room-id');
      }

      const state = Buffer.from(Y.encodeStateAsUpdate(document));
      if (state.byteLength > config.maxRoomBytes) {
        throw new Error(`Room exceeds maximum allowed size (${config.maxRoomBytes} bytes).`);
      }

      const title = sanitizeRoomTitle(document.getText('title').toString());
      await Room.updateOne(
        { roomId: documentName },
        {
          $set: {
            yjsState: state,
            title,
            byteSize: state.byteLength,
          },
        },
        { upsert: false }
      );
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
