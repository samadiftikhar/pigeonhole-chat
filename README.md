# Pigeonhole

A group chat that keeps working without a connection. Messages you write offline are saved on your device, then sent once and in order when you reconnect.

![Two messages waiting to send while offline](docs/offline.png)

Built with Next.js, TypeScript, WebSocket, IndexedDB (Dexie), Tailwind CSS and SQLite.

## Try it

You need Node.js 22.13 or later.

```bash
git clone https://github.com/samadiftikhar/pigeonhole-chat.git
cd pigeonhole-chat
npm install
npm run dev
```

1. Open http://localhost:3000 and join.
2. Join as someone else in a private window.
3. Press **Go offline** in one window and write a few messages. They wait in the yellow tray.
4. Press **Go online** and watch them arrive in the other window.

To test opening the page itself with no network, run `npm run build` and `npm start` first. The service worker is only active in production.

## Features

- Write, read history and reload the page while offline
- Automatic reconnect and catch-up on missed messages
- Read receipts, typing indicators, unread counts and who is online
- Multiple rooms
- Light and dark themes, small screens and keyboard use

## How it works

```mermaid
flowchart LR
  UI[React interface] <--> DB[(IndexedDB)]
  DB <--> Engine[Sync engine]
  Engine <-->|WebSocket| Server[Node.js server]
  Server <--> SQLite[(SQLite)]
```

The interface reads and writes messages in IndexedDB, never over the network. The [sync engine](src/lib/sync-engine.ts) moves data between IndexedDB and the server whenever there is a connection, so being offline is not a special case for the rest of the app.

### Sending each message once

A message gets its id on the device and goes into an outbox. The server stores each id once. If the connection drops before the confirmation arrives, the client sends the message again and gets the original back, so nothing is duplicated.

The outbox sends one message at a time and waits for confirmation, which keeps them in order. A long backlog takes one round trip per message. Sending in batches would be faster, but then a refused message in the middle needs more careful handling.

### Finding what was missed

The server numbers the messages in each room from 1, without gaps. The client remembers the last number up to which it has everything, and asks for anything after it when it reconnects. If a live message arrives with a higher number than expected, the client fetches the ones in between.

### Replaced server data

The server sends an id for its database when a client connects. If that id changes, the client drops its old copies but keeps the outbox, because unsent messages exist nowhere else.

## Tests

```bash
npm test                          # unit and integration
npx playwright install chromium   # once
npm run build && npm run test:e2e # in a real browser
```

The integration tests run the real sync engine against the real server over a WebSocket. They cover lost confirmations, server restarts, long backlogs and refused messages. The browser tests include reloading the page with the network off.

## Project structure

```
shared/   Message formats, validated on both sides with Zod
server/   WebSocket server, SQLite storage and rate limiting
src/      Next.js app, local database and sync engine
public/   Service worker
tests/    Unit, integration and browser tests
```

## Limits

- **No accounts.** People are recognised by a random token kept in their browser. Every room is open to everyone on the server.
- **No end-to-end encryption.** The server can read messages.
- **One server process.** Running several would need a shared way to pass messages between them, such as Redis.
- **SQLite support in Node.js 22 is marked experimental**, so it prints a warning at startup.

## Hosting

The page and the WebSocket run in one Node.js process, so it needs a host that keeps processes running and allows WebSocket connections. Set `PORT` and `DATABASE_PATH`, and put the database on a disk that survives restarts.

The included [render.yaml](render.yaml) sets it up on Render's free plan. That plan clears the disk on every restart, so it suits a demo rather than real use.

## Licence

[MIT](LICENSE)
