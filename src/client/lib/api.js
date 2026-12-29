import { getApiBaseUrl } from './config.js';

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function parseErrorMessage(response, fallback) {
  try {
    const data = await response.json();
    if (data && typeof data.error === 'string' && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Non-JSON error body.
  }
  return fallback;
}

export async function createRoom({ title = '' } = {}) {
  const baseUrl = getApiBaseUrl();
  const payload = title.trim() ? { title: title.trim() } : {};

  const response = await fetch(`${baseUrl}/api/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new ApiError(
      await parseErrorMessage(response, 'Could not create a new room.'),
      response.status
    );
  }

  return response.json();
}

export async function fetchRoomMeta(roomId, { signal } = {}) {
  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}/api/rooms/${encodeURIComponent(roomId)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal,
  });

  if (!response.ok) {
    throw new ApiError(
      await parseErrorMessage(response, 'Unable to load room.'),
      response.status
    );
  }

  return response.json();
}
