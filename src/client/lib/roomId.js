export const ROOM_ID_PATTERN = /^[A-Za-z0-9_-]{32}$/;

export function isValidRoomId(value) {
  return typeof value === 'string' && ROOM_ID_PATTERN.test(value);
}
