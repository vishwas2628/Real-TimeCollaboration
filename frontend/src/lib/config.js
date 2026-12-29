function stripTrailingSlash(value) {
  return value ? value.trim().replace(/\/+$/, '') : '';
}

export function getApiBaseUrl() {
  return stripTrailingSlash(import.meta.env.VITE_API_BASE_URL || '');
}

export function getWebSocketUrl() {
  const configured = stripTrailingSlash(import.meta.env.VITE_WS_URL || '');
  if (configured) return configured;

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function getPublicBaseUrl() {
  const configured = stripTrailingSlash(import.meta.env.VITE_PUBLIC_BASE_URL || '');
  return configured || window.location.origin;
}

export function buildShareableRoomUrl(roomId, serverUrl) {
  if (serverUrl && !import.meta.env.VITE_PUBLIC_BASE_URL) {
    // Prefer configured frontend public origin; otherwise use the current browser origin
    // so reverse-proxy / preview / LAN access links match what the user is actually visiting.
    return `${window.location.origin}/room/${roomId}`;
  }
  return `${getPublicBaseUrl()}/room/${roomId}`;
}
