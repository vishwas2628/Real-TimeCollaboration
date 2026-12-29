import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../..');
export const DEFAULT_DIST_DIR = path.join(REPO_ROOT, 'dist');

function normalizeBaseUrl(rawValue, name) {
  if (!rawValue || !rawValue.trim()) return null;
  const trimmed = rawValue.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${name} must be a valid http(s) URL (got "${rawValue}")`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must use http:// or https:// protocol (got "${rawValue}")`);
  }
  return trimmed;
}

function parseOriginList(rawValue) {
  if (!rawValue || !rawValue.trim()) return [];
  return rawValue
    .split(',')
    .map((entry) => entry.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function parsePositiveInt(rawValue, fallback, name) {
  if (rawValue === undefined || rawValue === '') return fallback;
  const parsed = Number.parseInt(rawValue, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer (got "${rawValue}")`);
  }
  return parsed;
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const port = parsePositiveInt(env.PORT, 5000, 'PORT');
  const host = (env.HOST || '0.0.0.0').trim();
  const mongoUri = (env.MONGO_URI || '').trim();
  const mongoDbName = (env.MONGO_DB_NAME || '').trim() || undefined;
  const publicBaseUrl = normalizeBaseUrl(env.PUBLIC_BASE_URL, 'PUBLIC_BASE_URL');
  const distDir = env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : DEFAULT_DIST_DIR;

  const allowedOrigins = new Set(parseOriginList(env.CORS_ORIGINS));
  if (publicBaseUrl) {
    try {
      allowedOrigins.add(new URL(publicBaseUrl).origin);
    } catch {
      // Already validated above.
    }
  }
  if (!isProduction && allowedOrigins.size === 0 && port > 0) {
    allowedOrigins.add(`http://localhost:${port}`);
    allowedOrigins.add(`http://127.0.0.1:${port}`);
  }

  const maxRoomBytes = parsePositiveInt(env.MAX_ROOM_BYTES, 2 * 1024 * 1024, 'MAX_ROOM_BYTES');
  const roomTtlSeconds = parsePositiveInt(env.ROOM_TTL_SECONDS, 6 * 60 * 60, 'ROOM_TTL_SECONDS');
  const hocuspocusDebounceMs = parsePositiveInt(env.HOCUSPOCUS_DEBOUNCE_MS, 250, 'HOCUSPOCUS_DEBOUNCE_MS');
  const hocuspocusMaxDebounceMs = parsePositiveInt(
    env.HOCUSPOCUS_MAX_DEBOUNCE_MS,
    1200,
    'HOCUSPOCUS_MAX_DEBOUNCE_MS'
  );
  const createRoomRateLimit = parsePositiveInt(env.CREATE_ROOM_RATE_LIMIT, 30, 'CREATE_ROOM_RATE_LIMIT');
  const trustProxy = env.TRUST_PROXY === 'true' || env.TRUST_PROXY === '1' ? 1 : false;

  return {
    nodeEnv,
    isProduction,
    port,
    host,
    mongoUri,
    mongoDbName,
    publicBaseUrl,
    distDir,
    allowedOrigins: Array.from(allowedOrigins),
    maxRoomBytes,
    roomTtlSeconds,
    hocuspocusDebounceMs,
    hocuspocusMaxDebounceMs,
    createRoomRateLimit,
    trustProxy,
  };
}
