import {
  parseEvent,
  serverEventSchema,
  type ClientEvent,
  type Message,
  type ServerEvent,
  type User,
} from '../../shared/protocol.ts'
import { reconnectDelay } from './backoff.ts'
import type { ChatDatabase } from './db.ts'

const PING_MS = 20_000
const PONG_TIMEOUT_MS = 8_000
const TYPING_VISIBLE_MS = 4_000
const RATE_LIMIT_WAIT_MS = 1_000

export type EngineState = {
  connection: 'connecting' | 'online' | 'offline'
  /** True when the person switched to offline themselves. */
  paused: boolean
  online: User[]
  typing: { roomId: string; user: User }[]
  notice: string | null
}

export const initialState: EngineState = {
  connection: 'connecting',
  paused: false,
  online: [],
  typing: [],
  notice: null,
}

/**
 * Keeps the local database and the server in step.
 *
 * The interface only ever reads from and writes to the local database. This class
 * moves data between that database and the server whenever there is a connection.
 */
export class SyncEngine {
  private state = initialState
  private listeners = new Set<() => void>()
  private socket: WebSocket | null = null
  private started = false
  private ready = false
  private attempt = 0
  private inFlight: string | null = null
  private flushing = false
  private flushAgain = false
  /** Events are applied one at a time, because each may depend on the last one's writes. */
  private queue: Promise<void> = Promise.resolve()
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private pingTimer?: ReturnType<typeof setInterval>
  private pongTimer?: ReturnType<typeof setTimeout>
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private db: ChatDatabase,
    private url: string,
  ) {}

  // State, in the shape React's useSyncExternalStore expects

  getState = () => this.state

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  // Lifecycle

  start() {
    this.started = true
    void this.connect()
  }

  stop() {
    this.started = false
    this.disconnect()
  }

  setPaused(paused: boolean) {
    this.update({ paused })
    if (paused) return this.disconnect()
    this.attempt = 0
    void this.connect()
  }

  /** Call when the browser reports a network change, to skip the current wait. */
  networkChanged(online: boolean) {
    if (!online) return this.disconnect()
    this.attempt = 0
    void this.connect()
  }

  // Actions

  async join(name: string) {
    await this.db.session.put({ key: 'session', name })
    await this.connect()
  }

  /** Saves the message locally first. It is safe from this point, connected or not. */
  async sendMessage(roomId: string, body: string) {
    await this.db.outbox.add({ id: crypto.randomUUID(), roomId, body, writtenAt: Date.now() })
    void this.flush()
  }

  async retry(order: number) {
    await this.db.outbox.update(order, { failed: undefined })
    void this.flush()
  }

  async discard(order: number) {
    await this.db.outbox.delete(order)
  }

  createRoom(name: string) {
    this.update({ notice: null })
    return this.send({ type: 'createRoom', name })
  }

  sendTyping(roomId: string) {
    this.send({ type: 'typing', roomId })
  }

  async markRead(roomId: string, seq: number) {
    const self = (await this.db.session.get('session'))?.self
    if (!self) return
    const current = await this.db.reads.get([roomId, self.id])
    if (current && current.seq >= seq) return
    await this.db.reads.put({ roomId, userId: self.id, userName: self.name, seq })
    this.send({ type: 'read', roomId, seq })
  }

  // Connection

  private async connect() {
    clearTimeout(this.reconnectTimer)
    if (!this.started || this.state.paused || this.socket) return
    const session = await this.db.session.get('session')
    // Checked again: things may have changed while the database was being read.
    if (!session || !this.started || this.state.paused || this.socket) return

    this.update({ connection: 'connecting' })
    const socket = new WebSocket(this.url)
    this.socket = socket
    socket.onopen = () => this.send({ type: 'hello', name: session.name, token: session.token })
    socket.onmessage = ({ data }) => {
      const event = parseEvent(serverEventSchema, String(data))
      if (!event) return
      this.queue = this.queue
        .then(() => (this.socket === socket ? this.apply(event) : undefined))
        .catch((error) => console.error('Could not apply', event.type, error))
    }
    socket.onclose = () => {
      if (this.socket !== socket) return
      this.disconnect()
      if (this.started && !this.state.paused) {
        this.reconnectTimer = setTimeout(() => void this.connect(), reconnectDelay(this.attempt++))
      }
    }
  }

  private disconnect() {
    clearTimeout(this.reconnectTimer)
    clearInterval(this.pingTimer)
    clearTimeout(this.pongTimer)
    for (const timer of this.typingTimers.values()) clearTimeout(timer)
    this.typingTimers.clear()
    const socket = this.socket
    this.socket = null
    this.ready = false
    // Anything unanswered is still in the outbox and will be sent again.
    this.inFlight = null
    socket?.close()
    this.update({ connection: 'offline', online: [], typing: [] })
  }

  private send(event: ClientEvent): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false
    this.socket.send(JSON.stringify(event))
    return true
  }

  /** A dropped network does not always close the socket, so ask the server directly. */
  private startPinging() {
    clearInterval(this.pingTimer)
    this.pingTimer = setInterval(() => {
      const socket = this.socket
      if (!this.send({ type: 'ping' })) return
      clearTimeout(this.pongTimer)
      this.pongTimer = setTimeout(() => {
        if (this.socket !== socket) return
        this.disconnect()
        void this.connect()
      }, PONG_TIMEOUT_MS)
    }, PING_MS)
  }

  // Incoming events

  private async apply(event: ServerEvent) {
    switch (event.type) {
      case 'welcome':
        return this.applyWelcome(event)
      case 'room':
        await this.db.rooms.put({ ...event.room, syncedSeq: 0 })
        return
      case 'message':
        return this.applyMessage(event.message)
      case 'history':
        return this.applyHistory(event)
      case 'read': {
        const { read } = event
        const current = await this.db.reads.get([read.roomId, read.userId])
        if (!current || read.seq > current.seq) await this.db.reads.put(read)
        return
      }
      case 'presence':
        return this.update({ online: event.users })
      case 'typing':
        return this.showTyping(event.roomId, event.user)
      case 'pong':
        return clearTimeout(this.pongTimer)
      case 'error':
        return this.applyError(event)
    }
  }

  private async applyWelcome(event: Extract<ServerEvent, { type: 'welcome' }>) {
    const { db } = this
    await db.transaction('rw', db.session, db.rooms, db.messages, db.reads, async () => {
      const session = await db.session.get('session')
      if (session?.epoch && session.epoch !== event.epoch) {
        // The server has a new database, so positions we remember mean nothing there.
        // The outbox is kept: those messages exist nowhere else.
        await Promise.all([db.messages.clear(), db.rooms.clear(), db.reads.clear()])
      }
      await db.session.put({
        key: 'session',
        name: event.self.name,
        self: event.self,
        token: event.token,
        epoch: event.epoch,
      })
      for (const room of event.rooms) {
        const local = await db.rooms.get(room.id)
        await db.rooms.put({ ...room, syncedSeq: local?.syncedSeq ?? 0 })
      }
    })

    // Read positions can move forward on either side while apart, so the later one wins.
    for (const read of event.reads) {
      const local = await db.reads.get([read.roomId, read.userId])
      if (!local || read.seq > local.seq) await db.reads.put(read)
    }
    const ownReads = await db.reads.filter((read) => read.userId === event.self.id).toArray()
    for (const { roomId, seq } of ownReads) {
      const known = event.reads.find((read) => read.roomId === roomId && read.userId === event.self.id)
      if (!known || seq > known.seq) this.send({ type: 'read', roomId, seq })
    }

    await this.requestMissing()
    this.attempt = 0
    this.ready = true
    this.startPinging()
    this.update({ connection: 'online' })
    void this.flush()
  }

  private async requestMissing() {
    for (const room of await this.db.rooms.toArray()) {
      if (room.lastSeq > room.syncedSeq) {
        this.send({ type: 'sync', roomId: room.id, afterSeq: room.syncedSeq })
      }
    }
  }

  private async applyMessage(message: Message) {
    const { db } = this
    const gapAfter = await db.transaction('rw', db.messages, db.outbox, db.rooms, async () => {
      await db.messages.put(message)
      await db.outbox.where('id').equals(message.id).delete()
      const room = await db.rooms.get(message.roomId)
      if (!room) return null
      const isNext = message.seq === room.syncedSeq + 1
      await db.rooms.update(room.id, {
        lastSeq: Math.max(room.lastSeq, message.seq),
        syncedSeq: isNext ? message.seq : room.syncedSeq,
      })
      return message.seq > room.syncedSeq + 1 ? room.syncedSeq : null
    })

    this.hideTyping(message.roomId, message.author.id)
    // Something arrived before the messages in front of it. Fetch what is missing.
    if (gapAfter !== null) this.send({ type: 'sync', roomId: message.roomId, afterSeq: gapAfter })
    if (this.inFlight === message.id) {
      this.inFlight = null
      void this.flush()
    }
  }

  private async applyHistory(event: Extract<ServerEvent, { type: 'history' }>) {
    const { db } = this
    const last = event.messages.at(-1)
    if (!last) return
    await db.transaction('rw', db.messages, db.outbox, db.rooms, async () => {
      await db.messages.bulkPut(event.messages)
      await db.outbox.where('id').anyOf(event.messages.map(({ id }) => id)).delete()
      const room = await db.rooms.get(event.roomId)
      if (!room) return
      await db.rooms.update(room.id, {
        syncedSeq: Math.max(room.syncedSeq, last.seq),
        lastSeq: Math.max(room.lastSeq, last.seq),
      })
    })
    if (event.hasMore) this.send({ type: 'sync', roomId: event.roomId, afterSeq: last.seq })
    if (event.messages.some(({ id }) => id === this.inFlight)) {
      this.inFlight = null
      void this.flush()
    }
  }

  private async applyError(event: Extract<ServerEvent, { type: 'error' }>) {
    if (event.code === 'rate_limited') {
      this.inFlight = null
      setTimeout(() => {
        void this.requestMissing()
        void this.flush()
      }, RATE_LIMIT_WAIT_MS)
      return
    }
    if (event.messageId) {
      await this.db.outbox.where('id').equals(event.messageId).modify({ failed: event.message })
      if (this.inFlight === event.messageId) this.inFlight = null
      void this.flush()
      return
    }
    this.update({ notice: event.message })
  }

  // Outbox

  /** Sends the oldest waiting message. The next goes only once this one is confirmed, which keeps order. */
  private async flush() {
    if (!this.ready || this.inFlight) return
    if (this.flushing) {
      // Something was added while the outbox was being read. Look once more afterwards.
      this.flushAgain = true
      return
    }
    this.flushing = true
    try {
      const next = await this.db.outbox.orderBy('order').filter((message) => !message.failed).first()
      if (!next || !this.ready) return
      this.inFlight = next.id
      const { id, roomId, body } = next
      if (!this.send({ type: 'send', id, roomId, body })) this.inFlight = null
    } finally {
      this.flushing = false
      if (this.flushAgain) {
        this.flushAgain = false
        void this.flush()
      }
    }
  }

  // Typing

  private showTyping(roomId: string, user: User) {
    this.hideTyping(roomId, user.id)
    this.update({ typing: [...this.state.typing, { roomId, user }] })
    this.typingTimers.set(
      `${roomId}:${user.id}`,
      setTimeout(() => this.hideTyping(roomId, user.id), TYPING_VISIBLE_MS),
    )
  }

  private hideTyping(roomId: string, userId: string) {
    clearTimeout(this.typingTimers.get(`${roomId}:${userId}`))
    const typing = this.state.typing.filter((entry) => entry.roomId !== roomId || entry.user.id !== userId)
    if (typing.length !== this.state.typing.length) this.update({ typing })
  }

  private update(changes: Partial<EngineState>) {
    this.state = { ...this.state, ...changes }
    for (const listener of this.listeners) listener()
  }
}
