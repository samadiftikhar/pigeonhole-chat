import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import {
  clientEventSchema,
  parseEvent,
  type ClientEvent,
  type ServerEvent,
  type User,
} from '../shared/protocol.ts'
import { RateLimiter } from './rate-limiter.ts'
import type { Store } from './store.ts'

const HEARTBEAT_MS = 30_000

type Connection = { socket: WebSocket; user: User | null; limiter: RateLimiter; alive: boolean }

export class ChatServer {
  private wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })
  private connections = new Set<Connection>()
  private heartbeat: NodeJS.Timeout

  constructor(private store: Store) {
    this.wss.on('connection', (socket) => this.accept(socket))
    this.heartbeat = setInterval(() => this.dropDeadConnections(), HEARTBEAT_MS)
  }

  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
    this.wss.handleUpgrade(request, socket, head, (ws) => this.wss.emit('connection', ws, request))
  }

  close() {
    clearInterval(this.heartbeat)
    for (const { socket } of this.connections) socket.terminate()
    this.wss.close()
  }

  private accept(socket: WebSocket) {
    const connection: Connection = { socket, user: null, limiter: new RateLimiter(60, 20), alive: true }
    this.connections.add(connection)

    socket.on('pong', () => (connection.alive = true))
    socket.on('error', () => socket.terminate())
    socket.on('close', () => {
      this.connections.delete(connection)
      if (connection.user) this.broadcastPresence()
    })
    socket.on('message', (data) => {
      const event = parseEvent(clientEventSchema, data.toString())
      if (!event) {
        // Echo the id back when there is one, so the client can stop retrying that message.
        return this.send(connection, {
          type: 'error',
          code: 'invalid',
          message: 'That request was not understood.',
          messageId: readId(data.toString()),
        })
      }
      if (!connection.limiter.take()) {
        return this.send(connection, {
          type: 'error',
          code: 'rate_limited',
          message: 'Too many requests. Slow down.',
        })
      }
      this.handle(connection, event)
    })
  }

  private handle(connection: Connection, event: ClientEvent) {
    if (event.type === 'ping') return this.send(connection, { type: 'pong' })
    if (event.type === 'hello') {
      const { user, token } = this.store.identify(event.name, event.token)
      connection.user = user
      this.send(connection, {
        type: 'welcome',
        epoch: this.store.epoch,
        self: user,
        token,
        rooms: this.store.rooms(),
        reads: this.store.reads(),
      })
      return this.broadcastPresence()
    }

    const { user } = connection
    if (!user) return connection.socket.close(1008, 'Say hello first')

    switch (event.type) {
      case 'createRoom': {
        const room = this.store.createRoom(event.name)
        if (room) return this.broadcast({ type: 'room', room })
        return this.send(connection, {
          type: 'error',
          code: 'room_exists',
          message: `There is already a room called ${event.name}.`,
        })
      }
      case 'sync':
        return this.send(connection, {
          type: 'history',
          roomId: event.roomId,
          ...this.store.history(event.roomId, event.afterSeq),
        })
      case 'send': {
        const result = this.store.append(user, event)
        // The message itself is the acknowledgement, so there is no separate "ack" to lose.
        if (result.status === 'created') return this.broadcast({ type: 'message', message: result.message })
        if (result.status === 'duplicate') {
          return this.send(connection, { type: 'message', message: result.message })
        }
        return this.send(connection, {
          type: 'error',
          code: result.status === 'unknown_room' ? 'unknown_room' : 'invalid',
          message: result.status === 'unknown_room' ? 'That room no longer exists.' : 'That message was refused.',
          messageId: event.id,
        })
      }
      case 'read': {
        const read = this.store.markRead(user, event.roomId, event.seq)
        if (read) this.broadcast({ type: 'read', read })
        return
      }
      case 'typing':
        return this.broadcast({ type: 'typing', roomId: event.roomId, user }, connection)
    }
  }

  private send({ socket }: Connection, event: ServerEvent) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event))
  }

  private broadcast(event: ServerEvent, except?: Connection) {
    for (const connection of this.connections) {
      if (connection.user && connection !== except) this.send(connection, event)
    }
  }

  private broadcastPresence() {
    const users = new Map<string, User>()
    for (const { user } of this.connections) if (user) users.set(user.id, user)
    this.broadcast({ type: 'presence', users: [...users.values()] })
  }

  private dropDeadConnections() {
    for (const connection of this.connections) {
      if (!connection.alive) {
        connection.socket.terminate()
        continue
      }
      connection.alive = false
      connection.socket.ping()
    }
  }
}

function readId(raw: string): string | undefined {
  try {
    const value: unknown = JSON.parse(raw)?.id
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}
