import express from 'express';
import { rateLimit } from 'express-rate-limit';
import * as Y from 'yjs';
import Room, { computeRoomExpiresAt, isRoomExpired } from '../models/Room.js';
import {
  buildRoomUrl,
  generateRoomId,
  isValidRoomId,
  MAX_ROOM_TITLE_LENGTH,
  sanitizeRoomTitle,
} from '../lib/roomId.js';

const MAX_ID_COLLISION_RETRIES = 3;

function serializeRoom(room, publicBaseUrl, maxRoomBytes) {
  return {
    roomId: room.roomId,
    title: room.title,
    url: buildRoomUrl(room.roomId, publicBaseUrl),
    maxRoomBytes,
    expiresAt: room.expiresAt || null,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}

export function createInitialYjsState(initialTitle = '') {
  const doc = new Y.Doc();
  try {
    const cleanedTitle = sanitizeRoomTitle(initialTitle, '');
    if (cleanedTitle) {
      doc.getText('title').insert(0, cleanedTitle);
    }
    return Buffer.from(Y.encodeStateAsUpdate(doc));
  } finally {
    doc.destroy();
  }
}

export function createRoomsRouter({
  publicBaseUrl,
  createRoomRateLimit = 30,
  maxRoomBytes,
  roomTtlSeconds = 6 * 60 * 60,
}) {
  const router = express.Router();

  // Never cache bearer-capability room metadata responses.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    next();
  });

  const createLimiter = createRoomRateLimit > 0
    ? rateLimit({
        windowMs: 60 * 1000,
        max: createRoomRateLimit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: 'Too many rooms created. Please wait a moment and try again.' },
      })
    : (_req, _res, next) => next();

  // Explicit room creation. No global room listing endpoint is exposed.
  router.post('/', createLimiter, async (req, res, next) => {
    try {
      const rawTitle = req.body?.title;
      if (rawTitle !== undefined && typeof rawTitle !== 'string') {
        return res.status(400).json({ error: 'Title must be a string.' });
      }
      if (typeof rawTitle === 'string' && rawTitle.length > MAX_ROOM_TITLE_LENGTH * 2) {
        return res.status(400).json({ error: `Title must be at most ${MAX_ROOM_TITLE_LENGTH} characters.` });
      }

      const initialTitle = typeof rawTitle === 'string' ? sanitizeRoomTitle(rawTitle, '') : '';
      const storedTitle = sanitizeRoomTitle(initialTitle);
      const yjsState = createInitialYjsState(initialTitle);

      let room = null;
      for (let attempt = 0; attempt < MAX_ID_COLLISION_RETRIES; attempt += 1) {
        try {
          room = await Room.create({
            roomId: generateRoomId(),
            title: storedTitle,
            yjsState,
            byteSize: yjsState.byteLength,
            expiresAt: computeRoomExpiresAt(roomTtlSeconds),
          });
          break;
        } catch (error) {
          if (error?.code === 11000 && attempt < MAX_ID_COLLISION_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      return res.status(201).json(serializeRoom(room, publicBaseUrl, maxRoomBytes));
    } catch (error) {
      return next(error);
    }
  });

  // Check existence and return metadata for a single known room ID.
  // Unknown IDs return 404 and are NEVER silently created.
  router.get('/:roomId', async (req, res, next) => {
    try {
      const { roomId } = req.params;
      if (!isValidRoomId(roomId)) {
        return res.status(400).json({ error: 'Invalid room ID format.' });
      }

      const room = await Room.findOne(
        { roomId },
        { roomId: 1, title: 1, expiresAt: 1, createdAt: 1, updatedAt: 1 }
      ).lean();

      if (!room || isRoomExpired(room)) {
        return res.status(404).json({ error: 'Room not found.' });
      }

      return res.status(200).json(serializeRoom(room, publicBaseUrl, maxRoomBytes));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
