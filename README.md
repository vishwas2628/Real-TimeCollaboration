# Collab Rooms

Collab Rooms is a simple, anonymous real-time plain-text editor. Create a room, share its private link, and anyone with that link can type together right away—no account needed.

## Key Features

- **No signup required** — Open the app and start writing immediately with an auto-generated display name you can change anytime.
- **Easy, private link sharing** — Every room gets a long, hard-to-guess link. Rooms are not listed publicly, and opening an unknown link will never create a new room. Treat each link like a password.
- **Simultaneous edits that merge** — Multiple people can type at the same time in the same room without overwriting each other's work.
- **Saved room content** — Notes are saved automatically to MongoDB and stay intact if everyone closes their tab or the server restarts. Inactive rooms expire after 6 hours (configurable with `ROOM_TTL_SECONDS`).
- **Focused dark editor** — Includes a shared room title, live connection status, active collaborator count, line-wrap toggle, and one-click `.txt` download.

## Prerequisites

- **Node.js** `22.12.0` or newer (Node `24` is pinned in `.nvmrc`)
- **MongoDB** (local install, Docker container, or a cloud database like MongoDB Atlas)

## Setup and Run

All commands run from the project root folder.

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Create your environment file:**

   ```bash
   cp .env.example .env
   ```

   Open `.env` and make sure `MONGO_URI` points to a running MongoDB database.

3. **Start MongoDB** (skip if MongoDB is already running or you are using MongoDB Atlas):

   ```bash
   docker run -d --name collab-mongo -p 27017:27017 -v collab-mongo-data:/data/db mongo:7
   ```

4. **Run in development mode** (starts the app, API, and real-time sync together on one port):

   ```bash
   npm run dev
   ```

   Open `http://localhost:5000` in your browser.

5. **Run in production mode:**

   ```bash
   npm run build
   npm start
   ```

6. **Run tests** (requires MongoDB to be reachable; run `npm run build` first so the production test can check the built app):

   ```bash
   npm test
   ```

## Required Environment Variables

Create a `.env` file by copying `.env.example` (never commit `.env` or real database passwords).

| Variable | Required | Description |
| --- | --- | --- |
| `MONGO_URI` | Yes | Your MongoDB connection string (for example, `mongodb://127.0.0.1:27017/collab_rooms`). |

Other settings in `.env.example` have working defaults for local use (such as `PORT=5000` and `HOST=0.0.0.0`). If your `MONGO_URI` does not include a database name, set `MONGO_DB_NAME`.

## How to Create and Share a Room

1. Open the app in your browser (locally, `http://localhost:5000`).
2. Optionally type a room title, then click **New room**.
3. Click **Copy URL** in the top-right corner of the editor and send that link to anyone you want to collaborate with.
4. Anyone who opens the link can edit the title and text live with you. Click the download button to save a `.txt` copy anytime.

## Sharing Over the Public Internet

Running locally only works on your computer (or local network). To let people open rooms from anywhere, deploy this project on a hosting provider or server with:

- A **public domain name**
- **HTTPS** (including secure WebSocket support for `/ws`)
- A **hosted MongoDB database** with authentication enabled (set in `MONGO_URI`)
- `PUBLIC_BASE_URL` set to your public site URL (for example, `https://collab.example.com`)
- `TRUST_PROXY=true` if the host runs behind a proxy or load balancer (most cloud platforms do)

Build and start the app with `npm run build` followed by `npm start`.
