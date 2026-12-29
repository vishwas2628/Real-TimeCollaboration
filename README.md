# Collab Rooms

Anonymous, link-based real-time plain-text collaboration in a **single consolidated Node.js project**. Anyone with the same generated room URL can open the room from any browser or device, edit simultaneously, and see each other's changes in real time. No login or account is required.

> **Public access note:** Local development works on your machine or LAN. To let people collaborate from anywhere on the internet, deploy this app behind **HTTPS / WSS** with a **public hostname** and configure `PUBLIC_BASE_URL`.

## Project Structure

```
.
├── package.json              # Single manifest & scripts
├── package-lock.json         # Single lockfile
├── .env.example              # Single environment configuration template
├── vite.config.js            # Vite 8 & Vitest configuration
├── src/
│   ├── client/               # React 19 + dark editor UI (built to dist/)
│   │   ├── index.html
│   │   ├── public/favicon.svg
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── lib/
│   │   ├── pages/
│   │   └── styles/theme.css
│   └── server/               # Express 5 + Hocuspocus/Yjs + MongoDB server
│       ├── app.js            # Single-port server (Vite middleware in dev, dist/ in prod)
│       ├── server.js
│       ├── config/
│       ├── lib/
│       ├── models/Room.js
│       ├── realtime/hocuspocus.js
│       └── routes/rooms.js
└── tests/
    ├── client/               # Vitest unit & component tests
    └── server/               # Node test runner unit, integration, and single-port tests
```

## How Single-Port Architecture Works

- **Development (`npm run dev`)**: Express mounts Vite middleware (with HMR on `/__vite_hmr`) alongside `/api` routes and Hocuspocus `/ws` on **one origin and one port** (default `http://localhost:5000`). No separate frontend server or dev proxy is needed. `nodemon` watches only `src/server` so client edits hot-reload without restarting MongoDB or WebSockets.
- **Production (`npm run build && npm start`)**: Vite builds the React bundle into `dist/`, and the same Express server serves `dist/` (with SPA fallback for `/room/:roomId`), `/api`, and `/ws` with production CSP headers enabled.
- **Realtime collaboration**: [Yjs](https://yjs.dev/) CRDT shared text (`Y.Text('content')` and `Y.Text('title')`) synced over WebSockets (`/ws`) via [Hocuspocus](https://tiptap.dev/docs/hocuspocus/getting-started) (`@hocuspocus/server` & `@hocuspocus/provider`).
  - Plain-text `<textarea>` edits apply minimal character-level splice diffs inside Yjs transactions instead of replacing the entire document (no last-write-wins clobbering).
  - Remote edits transform local caret/selection offsets.
  - Presence and connection state use Yjs Awareness with anonymous auto-generated display names (editable per browser tab, no accounts).
- **Database**: **MongoDB / Mongoose** only. Binary Yjs state (`Y.encodeStateAsUpdate(doc)`) is stored in MongoDB as a `Buffer` (`rooms` collection) so content survives closed tabs and server restarts.

## Security Model (Bearer Capability Links)

- **No authentication / no accounts**: Login, signup, user model, JWT, bcrypt, validator, and legacy `/api/auth` / `/api/documents` / Socket.IO endpoints are completely removed.
- **No room listing**: There is no `GET /api/rooms` endpoint. Rooms cannot be enumerated.
- **Unguessable IDs**: 24 cryptographically random bytes encoded as base64url (32 characters, 192 bits of entropy).
- **Explicit creation only**: Only `POST /api/rooms` creates a room. `GET /api/rooms/:roomId` or connecting to `/ws` with an unknown room ID returns `404` / permission denied and **never** creates a room.
- **Validation on every path**: Room ID format and existence are verified on HTTP routes, Hocuspocus `onAuthenticate`, and `onLoadDocument`. `onStoreDocument` updates with `{ upsert: false }`.
- **Same-origin & secret isolation**: Browser requests use same-origin `/api` and `/ws`. Only `VITE_*` variables are exposed to Vite client builds; `MONGO_URI` and server config never enter `dist/`.
- **Headers & rate limiting**: Helmet sets `Referrer-Policy: no-referrer` (also set in `index.html`), room API responses set `Cache-Control: no-store`, production enables strict CSP, WebSocket `Origin` checks block unauthorized cross-origin upgrades, and `POST /api/rooms` is rate-limited.

Anyone who obtains a room URL can read and edit that room, so treat room links like passwords.

## Requirements

- **Node.js**: Active LTS (`>=22.12.0`; `.nvmrc` pins `24`)
- **MongoDB**: Local MongoDB 7+/8+, Docker MongoDB, or MongoDB Atlas

## Setup & Commands (from repo root)

### 1. Start MongoDB

Option A — **Docker**:

```bash
docker run -d --name collab-mongo -p 27017:27017 -v collab-mongo-data:/data/db mongo:7
```

Option B — **Local MongoDB service**: install MongoDB Community Edition and start `mongod` on `127.0.0.1:27017`.

Option C — **MongoDB Atlas**: create a cluster and put its connection string in `MONGO_URI` inside `.env`.

### 2. Configure `.env`

```bash
cp .env.example .env
```

Never commit `.env` or live credentials. Key variables:

| Variable | Description | Default |
| --- | --- | --- |
| `MONGO_URI` | MongoDB connection string (required) | — |
| `MONGO_DB_NAME` | Optional database name override | from URI |
| `PORT` | Single HTTP & WebSocket listen port | `5000` |
| `HOST` | Interface to bind | `0.0.0.0` |
| `NODE_ENV` | `development` or `production` | `development` |
| `PUBLIC_BASE_URL` | Optional canonical public origin for generated room URLs | current browser origin |
| `VITE_PUBLIC_BASE_URL` | Optional client-side share URL origin override (build-time) | current browser origin |
| `CORS_ORIGINS` | Optional extra allowed browser origins (comma-separated) | same-origin |
| `TRUST_PROXY` | Set `true` behind Nginx/Caddy/Cloudflare | `false` |
| `MAX_ROOM_BYTES` | Maximum stored Yjs binary size per room | `2097152` (2 MiB) |
| `HOCUSPOCUS_DEBOUNCE_MS` | Delay before persisting edits to MongoDB | `250` |
| `HOCUSPOCUS_MAX_DEBOUNCE_MS` | Maximum delay during continuous typing | `1200` |
| `CREATE_ROOM_RATE_LIMIT` | Max `POST /api/rooms` requests per IP/min | `30` |

### 3. Install & run

```bash
npm install
npm run dev
```

Open `http://localhost:5000`, click **New room**, and open the generated `/room/<id>` URL in a second browser tab or device to collaborate simultaneously.

### 4. Production build & start

```bash
npm run build
npm start
```

### 5. Run tests

```bash
# Run both server tests (requires reachable MongoDB) and client Vitest tests
npm test

# Or individually:
npm run test:server
npm run test:client
```

> Note: Run `npm run build` before `npm run test:server` so the production single-port test can verify the real `dist/` output.

## API Endpoints

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/api/health` | Health and MongoDB connection status |
| `POST` | `/api/rooms` | Explicitly creates a new room (optional `{ "title": "..." }`), returns `201` with `{ roomId, title, url, createdAt, updatedAt }` |
| `GET` | `/api/rooms/:roomId` | Returns room metadata if it exists; `400` invalid format; `404` unknown (never creates) |
| `WS` | `/ws` | Hocuspocus / Yjs sync endpoint (validates `documentName` format and existence in MongoDB) |

## Public Deployment Checklist

1. Provision a public domain name and host/container platform (e.g., Fly.io, Render, Railway, VPS + Caddy/Nginx).
2. Configure **HTTPS** and **WebSocket (`wss://`)** termination with upgrade headers (`Upgrade`, `Connection`) enabled.
3. Run `npm install && npm run build`, then start with `npm start`.
4. Set production environment variables:
   - `NODE_ENV=production`
   - `MONGO_URI` (managed MongoDB / Atlas with TLS & auth)
   - `PUBLIC_BASE_URL=https://your-domain.example`
   - `TRUST_PROXY=true` (when behind a reverse proxy)
5. Never commit `.env` files, database credentials, or live tokens.
