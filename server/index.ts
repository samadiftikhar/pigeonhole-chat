import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname } from 'node:path'
import next from 'next'
import { ChatServer } from './chat-server.ts'
import { Store } from './store.ts'

const port = Number(process.env.PORT ?? 3000)
const databasePath = process.env.DATABASE_PATH ?? 'data/chat.db'

mkdirSync(dirname(databasePath), { recursive: true })
const store = new Store(databasePath)
const chat = new ChatServer(store)

const app = next({ dev: process.env.NODE_ENV !== 'production', port })
await app.prepare()
const handle = app.getRequestHandler()
const handleNextUpgrade = app.getUpgradeHandler()

const server = createServer((request, response) => void handle(request, response))
server.on('upgrade', (request, socket, head) => {
  // One port serves both the page and the chat. Next.js uses its own socket for hot reload.
  if (request.url === '/ws') chat.handleUpgrade(request, socket, head)
  else void handleNextUpgrade(request, socket, head)
})
server.listen(port, () => console.log(`Pigeonhole is running at http://localhost:${port}`))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    chat.close()
    store.close()
    process.exit(0)
  })
}
