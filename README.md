# Collab Rooms

Anonymous, link-based real-time plain-text collaboration. Anyone with the same generated room URL can open the room from any browser or device, edit simultaneously, and see each other's changes in real time. No login or account is required.

> **Public access note:** Local development works on your machine or LAN. To let people collaborate from anywhere on the internet, deploy this app behind **HTTPS / WSS** with a **public hostname** and configure `PUBLIC_BASE_URL` and `CORS_ORIGINS`.

## Architecture

- **Frontend (`frontend/`)**: React 19 + Vite 8 + React Router 7 with a responsive dark editor theme and zero external CDN dependencies.
- **Realtime collaboration**: [Yjs](https://yjs.dev/) CRDT shared text (`Y.Text('content')` and `Y.Text('title')`) synced over WebSockets (`/ws`) via [Hocuspocus](https://tiptap.dev/docs/hocuspocus/getting-started) (`@hocuspocus/server` & `@hocuspocus/provider`).
  - Plain-text `<textarea>` edits apply minimal character-level splice diffs inside Yjs transactions instead of replacing the entire document (no last-write-wins clobbering).
  - Remote edits transform the local selection/caret position so typing together stays smooth.
  - Presence and connection state are shared via Yjs Awareness with anonymous auto-generated display names (editable per browser tab, no accounts).
- **Backend (`backend/`)**: Node.js + Express 5 HTTP API + Hocuspocus attached to the same HTTP server on `/ws`.
- **Database**: **MongoDB / Mongoose** only. Binary Yjs state (`Y.encodeStateAsUpdate(doc)`) is stored in MongoDB as a `Buffer` (`rooms` collection) so content survives closed tabs and backend restarts.

## Security Model (Bearer Capability Links)

- **No authentication / no user accounts**: Login, signup, user model, JWT, bcrypt, validator, and legacy `/api/auth` / `/api/documents` / Socket.IO endpoints have been completely removed.
- **No room listing**: There is no `GET /api/rooms` endpoint. Rooms cannot be enumerated.
- **Unguessable IDs**: Room IDs are 24 cryptographically random bytes encoded as base64url (32 characters, 192 bits of entropy).
- **Explicit creation only**: Only `POST /api/rooms` creates a room. Visiting `GET /api/rooms/:roomId` or connecting to `/ws` with an unknown room ID returns `404` / permission denied and **never** creates a room.
- **Validation on every path**: Room ID format and existence are verified on HTTP routes, Hocuspocus `onAuthenticate`, and `onLoadDocument`. `onStoreDocument` updates with `{ upsert: false }`.
- **Referrer privacy & headers**: Helmet sets `Referrer-Policy: no-referrer` (also set in `index.html`) and room API responses set `Cache-Control: no-store` to reduce secret URL leakage.
- **Origin enforcement & rate limiting**: CORS and WebSocket `Origin` checks restrict cross-origin access to configured origins (plus same-origin reverse-proxy hosts), and `POST /api/rooms` is rate-limited.

Anyone who obtains a room URL can read and edit that room, so treat room links like passwords.

## Requirements

- **Node.js**: Active LTS (`>=22.12.0`; `.nvmrc` pins `24`)
- **MongoDB**: Local MongoDB 7+/8+, Docker MongoDB, or MongoDB Atlas

## Local Setup

### 1. Start MongoDB

Option A — **Docker** (quickest for local development):

```bash
docker run -d --name collab-mongo -p 27017:27017 -v collab-mongo-data:/data/db mongo:7
```

Option B — **Local MongoDB service**: install MongoDB Community Edition and start `mongod` on `127.0.0.1:27017`.

Option C — **MongoDB Atlas**: create a free cluster, copy its connection string (including database name), and set `MONGO_URI` in `backend/.env`.

### 2. Configure environment files

Copy the example files (never commit real `.env` files or credentials):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Key backend variables (`backend/.env`):

| Variable | Description | Default |
| --- | --- | --- |
| `MONGO_URI` | MongoDB connection string (required) | — |
| `MONGO_DB_NAME` | Optional database name override | from URI |
| `PORT` | HTTP & WebSocket listen port | `5000` |
| `HOST` | Interface to bind | `0.0.0.0` |
| `PUBLIC_BASE_URL` | Canonical public origin for generated URLs | `http://localhost:5173` (example) |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:5173,http://127.0.0.1:5173` |
| `TRUST_PROXY` | Set `true` behind Nginx/Caddy/Cloudflare | `false` |
| `MAX_ROOM_BYTES` | Maximum stored Yjs binary size per room | `2097152` (2 MiB) |
| `HOCUSPOCUS_DEBOUNCE_MS` | Delay before persisting edits to MongoDB | `250` |
| `HOCUSPOCUS_MAX_DEBOUNCE_MS` | Maximum delay during continuous typing | `1200` |
| `CREATE_ROOM_RATE_LIMIT` | Max `POST /api/rooms` requests per IP/min | `30` |
| `STATIC_DIR` | Optional path to `frontend/dist` for single-origin serving | unset |

Key frontend variables (`frontend/.env`):

- `VITE_PUBLIC_BASE_URL`: optional override for copyable share URLs (defaults to `window.location.origin`).
- `VITE_API_BASE_URL`: optional API origin (defaults to same-origin `/api`).
- `VITE_WS_URL`: optional WebSocket URL (defaults to `ws(s)://<current-host>/ws`).
- `VITE_DEV_PROXY_TARGET`: Vite dev-only proxy target for `/api` and `/ws` (default `http://127.0.0.1:5000`).

No `localhost` URLs are hardcoded in browser source code.

### 3. Install and run

Terminal 1 — Backend:

```bash
cd backend
npm install
npm run dev   # or npm start
```

Terminal 2 — Frontend:

```bash
cd frontend
npm install
npm run dev
```

Open the URL printed by Vite (typically `http://localhost:5173`), click **New room**, and open the generated `/room/<id>` URL in a second browser tab or window to edit simultaneously.

## API Endpoints

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/health` | Health and MongoDB connection status |
| `POST` | `/api/rooms` | Explicitly creates a new room (optional `{ "title": "..." }`), returns `201` with `{ roomId, title, url, createdAt, updatedAt }` |
| `GET` | `/api/rooms/:roomId` | Returns room metadata if it exists; `400` invalid format; `404` unknown (never creates) |
| `WS` | `/ws` | Hocuspocus / Yjs sync endpoint (validates `documentName` format and existence in MongoDB) |

## Building & Testing

```bash
# Frontend production build
cd frontend && npm run build

# Frontend unit & component tests (Vitest)
cd frontend && npm test

# Backend tests (requires reachable MongoDB via MONGO_URI or defaults to mongodb://127.0.0.1:27017)
cd backend && npm test
```

## Public Deployment Checklist

To make rooms genuinely accessible from any device/network:

1. Provision a public domain name and a host/container platform (e.g., Fly.io, Render, Railway, VPS + Caddy/Nginx).
2. Configure **HTTPS** and **WebSocket (`wss://`)** termination at your reverse proxy or platform edge.
3. Build `frontend/` (`npm run build`) and either:
   - Serve `frontend/dist` from the backend by setting `STATIC_DIR=../frontend/dist`, **or**
   - Host `frontend/dist` separately and proxy `/api` and `/ws` (or set `VITE_API_BASE_URL` / `VITE_WS_URL`).
4. Set production environment variables:
   - `NODE_ENV=production`
   - `MONGO_URI` (managed MongoDB / Atlas with TLS & auth)
   - `PUBLIC_BASE_URL=https://your-domain.example`
   - `CORS_ORIGINS=https://your-domain.example`
   - `TRUST_PROXY=true` (when behind a reverse proxy)
5. Never commit `.env` files, database credentials, or live tokens.
6. Note that HTTP-to-HTTPS redirect and reverse-proxy WebSocket upgrade headers (`Upgrade`, `Connection`) must be enabled.
