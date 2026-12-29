import crypto from 'node:crypto';

export const ROOM_ID_BYTES = 24;
export const ROOM_ID_LENGTH = 32;
export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{32}$/;
export const MAX_ROOM_TITLE_LENGTH = 120;
export const DEFAULT_ROOM_TITLE = 'Untitled room';

/**
 * Generates a cryptographically random, URL-safe bearer room ID (192 bits of entropy).
 */
export function generateRoomId() {
  return crypto.randomBytes(ROOM_ID_BYTES).toString('base64url');
}

/**
 * Validates that a candidate room ID strictly matches the expected bearer token format.
 */
export function isValidRoomId(value) {
  return typeof value === 'string' && ROOM_ID_PATTERN.test(value);
}

/**
 * Normalizes a room title by stripping control chars/newlines and bounding length.
 */
export function sanitizeRoomTitle(value, fallback = DEFAULT_ROOM_TITLE) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ROOM_TITLE_LENGTH);
  return cleaned || fallback;
}

/**
 * Builds the canonical shareable room URL when PUBLIC_BASE_URL is configured.
 */
export function buildRoomUrl(roomId, publicBaseUrl) {
  if (!publicBaseUrl) return null;
  return `${publicBaseUrl}/room/${roomId}`;
}
