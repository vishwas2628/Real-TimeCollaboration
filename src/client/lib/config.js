function stripTrailingSlash(value) {
  return value ? value.trim().replace(/\/+$/, '') : '';
}

export function getApiBaseUrl() {
  return '';
}

export function getWebSocketUrl() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getPublicBaseUrl() {
  const configured = stripTrailingSlash(import.meta.env.VITE_PUBLIC_BASE_URL || '');
  return configured || window.location.origin;
}

export function buildShareableRoomUrl(roomId, serverUrl) {
  const explicitClientOrigin = stripTrailingSlash(import.meta.env.VITE_PUBLIC_BASE_URL || '');
  if (explicitClientOrigin) {
    return `${explicitClientOrigin}/room/${roomId}`;
  }
  if (serverUrl) {
    return serverUrl;
  }
  return `${window.location.origin}/room/${roomId}`;
}
