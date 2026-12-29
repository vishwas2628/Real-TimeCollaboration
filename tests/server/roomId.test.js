import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoomUrl,
  DEFAULT_ROOM_TITLE,
  generateRoomId,
  isValidRoomId,
  MAX_ROOM_TITLE_LENGTH,
  ROOM_ID_LENGTH,
  sanitizeRoomTitle,
} from '../../src/server/lib/roomId.js';

test('generateRoomId produces unique 32-char URL-safe cryptographically random IDs', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i += 1) {
    const id = generateRoomId();
    assert.equal(id.length, ROOM_ID_LENGTH);
    assert.equal(isValidRoomId(id), true);
    assert.equal(seen.has(id), false, 'collision detected');
    seen.add(id);
  }
});

test('isValidRoomId rejects malformed, short, oversized, or non-string inputs', () => {
  assert.equal(isValidRoomId(''), false);
  assert.equal(isValidRoomId('short'), false);
  assert.equal(isValidRoomId('a'.repeat(31)), false);
  assert.equal(isValidRoomId('a'.repeat(33)), false);
  assert.equal(isValidRoomId(`${'a'.repeat(31)}!`), false);
  assert.equal(isValidRoomId(`${'a'.repeat(31)}/`), false);
  assert.equal(isValidRoomId(`${'a'.repeat(31)}+`), false);
  assert.equal(isValidRoomId('../../../etc/passwd'.padEnd(32, 'a')), false);
  assert.equal(isValidRoomId(null), false);
  assert.equal(isValidRoomId(undefined), false);
  assert.equal(isValidRoomId(12345), false);
});

test('sanitizeRoomTitle strips control chars, collapses whitespace, and caps length', () => {
  assert.equal(sanitizeRoomTitle('  Sprint\n\tnotes\x00  '), 'Sprint notes');
  assert.equal(sanitizeRoomTitle(''), DEFAULT_ROOM_TITLE);
  assert.equal(sanitizeRoomTitle('   '), DEFAULT_ROOM_TITLE);
  assert.equal(sanitizeRoomTitle('', ''), '');
  assert.equal(sanitizeRoomTitle('x'.repeat(250)).length, MAX_ROOM_TITLE_LENGTH);
});

test('buildRoomUrl returns canonical URL when publicBaseUrl is configured', () => {
  const id = generateRoomId();
  assert.equal(
    buildRoomUrl(id, 'https://collab.example.com'),
    `https://collab.example.com/room/${id}`
  );
  assert.equal(buildRoomUrl(id, null), null);
});
