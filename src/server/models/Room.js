import { Schema, model } from 'mongoose';
import { DEFAULT_ROOM_TITLE, MAX_ROOM_TITLE_LENGTH, ROOM_ID_PATTERN } from '../lib/roomId.js';

const roomSchema = new Schema(
  {
    roomId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      immutable: true,
      validate: {
        validator: (value) => ROOM_ID_PATTERN.test(value),
        message: 'Invalid room ID format',
      },
    },
    title: {
      type: String,
      required: true,
      default: DEFAULT_ROOM_TITLE,
      maxlength: MAX_ROOM_TITLE_LENGTH,
      trim: true,
    },
    yjsState: {
      type: Buffer,
      required: true,
    },
    byteSize: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    collection: 'rooms',
    timestamps: true,
    versionKey: false,
  }
);

// MongoDB background TTL cleanup for rooms with an expiration timestamp.
roomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function computeRoomExpiresAt(ttlSeconds, now = Date.now()) {
  if (!ttlSeconds || ttlSeconds <= 0) return null;
  return new Date(now + ttlSeconds * 1000);
}

export function activeRoomFilter(roomId, now = new Date()) {
  return {
    roomId,
    $or: [
      { expiresAt: { $exists: false } },
      { expiresAt: null },
      { expiresAt: { $gt: now } },
    ],
  };
}

export function isRoomExpired(room, now = Date.now()) {
  return Boolean(room?.expiresAt && new Date(room.expiresAt).getTime() <= now);
}

export default model('Room', roomSchema);
