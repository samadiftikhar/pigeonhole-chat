import 'fake-indexeddb/auto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatServer } from '../../server/chat-server.ts'
import { Store } from '../../server/store.ts'
import { ChatDatabase } from '../../src/lib/db.ts'
import { SyncEngine } from '../../src/lib/sync-engine.ts'

/** Real engine, real server and a real WebSocket between them. Only IndexedDB is simulated. */

type Client = { db: ChatDatabase; engine: SyncEngine }

let port = 0
let store: Store
let chat: ChatServer
let http: Server
let clients: Client[] = []

async function startServer(nextStore = new Store(':memory:')) {
  store = nextStore
  chat = new ChatServer(store)
  http = createServer()
  http.on('upgrade', (request, socket, head) => chat.handleUpgrade(request, socket, head))
  await new Promise<void>((resolve) => http.listen(port, resolve))
  port = (http.address() as AddressInfo).port
}

async function stopServer() {
  chat.close()
  await new Promise((resolve) => http.close(resolve))
}

function createClient(): Client {
  const db = new ChatDatabase(`test-${randomUUID()}`)
  const client = { db, engine: new SyncEngine(db, `ws://localhost:${port}/ws`) }
  clients.push(client)
  client.engine.start()
  return client
}

async function join(name: string) {
  const client = createClient()
  await client.engine.join(name)
  await online(client)
  return client
}

const online = ({ engine }: Client) =>
  vi.waitFor(() => expect(engine.getState().connection).toBe('online'), { timeout: 5000 })

const bodies = async ({ db }: Client, roomId = 'general') =>
  (await db.messages.where('[roomId+seq]').between([roomId, 0], [roomId, Infinity]).toArray()).map(
    ({ body }) => body,
  )

const sees = (client: Client, expected: string[]) =>
  vi.waitFor(async () => expect(await bodies(client)).toEqual(expected), { timeout: 5000 })

beforeEach(() => startServer())

afterEach(async () => {
  for (const { engine, db } of clients) {
    engine.stop()
    await db.delete()
  }
  clients = []
  await stopServer()
  store.close()
  port = 0
})

it('delivers messages to everyone', async () => {
  const [ana, ben] = [await join('Ana'), await join('Ben')]
  await ana.engine.sendMessage('general', 'hello')
  await sees(ben, ['hello'])
  await sees(ana, ['hello'])
  expect(await ana.db.outbox.count()).toBe(0)
})

describe('without a connection', () => {
  it('keeps messages, then sends them in the order they were written', async () => {
    const [ana, ben] = [await join('Ana'), await join('Ben')]
    ana.engine.setPaused(true)
    for (const body of ['one', 'two', 'three']) await ana.engine.sendMessage('general', body)
    expect(await ana.db.outbox.count()).toBe(3)
    expect(await bodies(ben)).toEqual([])

    ana.engine.setPaused(false)
    await sees(ben, ['one', 'two', 'three'])
    await vi.waitFor(async () => expect(await ana.db.outbox.count()).toBe(0))
  })

  it('catches up on what others wrote', async () => {
    const [ana, ben] = [await join('Ana'), await join('Ben')]
    await ana.engine.sendMessage('general', 'before')
    await sees(ben, ['before'])
    ben.engine.setPaused(true)
    await ana.engine.sendMessage('general', 'while away')
    await sees(ana, ['before', 'while away'])
    expect(await bodies(ben)).toEqual(['before'])

    ben.engine.setPaused(false)
    await sees(ben, ['before', 'while away'])
  })

  it('catches up across several batches', async () => {
    const { user } = store.identify('Writer')
    const expected = Array.from({ length: 450 }, (_, i) => `message ${i}`)
    for (const body of expected) store.append(user, { id: randomUUID(), roomId: 'general', body })
    await sees(await join('Ana'), expected)
  })
})

it('does not duplicate a message whose confirmation was lost', async () => {
  const ana = await join('Ana')
  const self = (await ana.db.session.get('session'))!.self!
  ana.engine.setPaused(true)
  await ana.engine.sendMessage('general', 'only once')
  // The server has it, but the connection dropped before Ana heard back.
  const [pending] = await ana.db.outbox.toArray()
  store.append(self, { id: pending!.id, roomId: 'general', body: 'only once' })

  ana.engine.setPaused(false)
  await sees(ana, ['only once'])
  await vi.waitFor(async () => expect(await ana.db.outbox.count()).toBe(0))
  expect(store.history('general', 0).messages).toHaveLength(1)
})

it('reconnects by itself after the server restarts', async () => {
  const ana = await join('Ana')
  await stopServer()
  await vi.waitFor(() => expect(ana.engine.getState().connection).not.toBe('online'))
  await ana.engine.sendMessage('general', 'sent during the outage')
  await startServer(store)
  await online(ana)
  await sees(ana, ['sent during the outage'])
})

it('drops stale copies but keeps unsent messages when the server database is replaced', async () => {
  const ana = await join('Ana')
  await ana.engine.sendMessage('general', 'old history')
  await sees(ana, ['old history'])
  ana.engine.setPaused(true)
  await ana.engine.sendMessage('general', 'not sent yet')
  await stopServer()
  store.close()
  await startServer(new Store(':memory:'))

  ana.engine.setPaused(false)
  await sees(ana, ['not sent yet'])
})

it('sets aside a refused message and carries on with the rest', async () => {
  const ana = await join('Ana')
  await ana.engine.sendMessage('no-such-room', 'refused')
  await ana.engine.sendMessage('general', 'accepted')
  await sees(ana, ['accepted'])
  expect(await ana.db.outbox.toArray()).toMatchObject([
    { body: 'refused', failed: 'That room no longer exists.' },
  ])
})

it('shares read positions, including ones made offline', async () => {
  const [ana, ben] = [await join('Ana'), await join('Ben')]
  await ana.engine.sendMessage('general', 'hello')
  await sees(ben, ['hello'])
  ben.engine.setPaused(true)
  await ben.engine.markRead('general', 1)
  ben.engine.setPaused(false)
  await vi.waitFor(async () => {
    const reads = await ana.db.reads.where('roomId').equals('general').toArray()
    expect(reads).toMatchObject([{ userName: 'Ben', seq: 1 }])
  })
})

it('sends a long backlog in full even when it hits the rate limit', async () => {
  const ana = await join('Ana')
  ana.engine.setPaused(true)
  const expected = Array.from({ length: 90 }, (_, i) => `queued ${i}`)
  for (const body of expected) await ana.engine.sendMessage('general', body)
  ana.engine.setPaused(false)
  await vi.waitFor(async () => expect(await bodies(ana)).toEqual(expected), { timeout: 15_000 })
}, 20_000)
