import Dexie, { type EntityTable, type Table } from 'dexie'
import type { Message, Read, Room, User } from '../../shared/protocol.ts'

export type OutboxMessage = {
  /** Local order of writing. Messages are sent in this order. */
  order: number
  id: string
  roomId: string
  body: string
  writtenAt: number
  /** Set when the server refused the message. It stays until the person decides. */
  failed?: string
}

export type LocalRoom = Room & {
  /** Everything up to and including this position is stored locally. */
  syncedSeq: number
}

export type Session = { key: 'session'; name: string; token?: string; self?: User; epoch?: string }

export class ChatDatabase extends Dexie {
  messages!: EntityTable<Message, 'id'>
  outbox!: EntityTable<OutboxMessage, 'order'>
  rooms!: EntityTable<LocalRoom, 'id'>
  reads!: Table<Read, [string, string]>
  session!: Table<Session, string>

  constructor(name = 'pigeonhole') {
    super(name)
    this.version(1).stores({
      messages: 'id, [roomId+seq]',
      outbox: '++order, &id, roomId',
      rooms: 'id',
      reads: '[roomId+userId], roomId',
      session: 'key',
    })
  }
}
