import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { SYNC_BATCH_SIZE, type Message, type Read, type Room, type User } from '../shared/protocol.ts'

type MessageRow = {
  id: string
  room_id: string
  seq: number
  user_id: string
  user_name: string
  body: string
  created_at: number
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

const toMessage = (row: MessageRow): Message => ({
  id: row.id,
  roomId: row.room_id,
  seq: row.seq,
  author: { id: row.user_id, name: row.user_name },
  body: row.body,
  createdAt: row.created_at,
})

const SELECT_MESSAGE = `
  SELECT m.*, u.name AS user_name FROM messages m JOIN users u ON u.id = m.user_id`

export class Store {
  readonly epoch: string
  private db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, last_seq INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id),
        seq INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id),
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (room_id, seq)
      );
      CREATE TABLE IF NOT EXISTS reads (
        room_id TEXT NOT NULL REFERENCES rooms(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        seq INTEGER NOT NULL,
        PRIMARY KEY (room_id, user_id)
      );
      INSERT OR IGNORE INTO rooms (id, name) VALUES ('general', 'General'), ('ideas', 'Ideas');
    `)
    this.db.prepare(`INSERT OR IGNORE INTO meta VALUES ('epoch', ?)`).run(randomUUID())
    this.epoch = (this.db.prepare(`SELECT value FROM meta WHERE key = 'epoch'`).get() as { value: string }).value
  }

  /** Resumes the person who owns the token, or creates someone new. */
  identify(name: string, token?: string): { user: User; token: string } {
    if (token) {
      const row = this.db.prepare(`SELECT id, name FROM users WHERE token_hash = ?`).get(hash(token))
      if (row) return { user: { ...(row as User) }, token }
    }
    const user = { id: randomUUID(), name }
    const newToken = randomBytes(32).toString('base64url')
    this.db.prepare(`INSERT INTO users VALUES (?, ?, ?)`).run(user.id, user.name, hash(newToken))
    return { user, token: newToken }
  }

  rooms(): Room[] {
    return this.db
      .prepare(`SELECT id, name, last_seq AS lastSeq FROM rooms ORDER BY rowid`)
      .all()
      .map((row) => ({ ...(row as Room) }))
  }

  /** Returns null when a room with that name already exists. */
  createRoom(name: string): Room | null {
    const room = { id: randomUUID(), name, lastSeq: 0 }
    const result = this.db.prepare(`INSERT OR IGNORE INTO rooms (id, name) VALUES (?, ?)`).run(room.id, name)
    return result.changes ? room : null
  }

  /**
   * Saves a message and gives it the next position in its room.
   * A repeated id returns the original, so clients can safely resend.
   */
  append(user: User, input: { id: string; roomId: string; body: string }):
    | { status: 'created' | 'duplicate'; message: Message }
    | { status: 'unknown_room' | 'conflict' } {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = this.appendInTransaction(user, input)
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  private appendInTransaction(
    user: User,
    input: { id: string; roomId: string; body: string },
  ): ReturnType<Store['append']> {
    const existing = this.db.prepare(`${SELECT_MESSAGE} WHERE m.id = ?`).get(input.id) as MessageRow | undefined
    if (existing) {
      return existing.user_id === user.id
        ? { status: 'duplicate', message: toMessage(existing) }
        : { status: 'conflict' }
    }
    const room = this.db
      .prepare(`UPDATE rooms SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq AS seq`)
      .get(input.roomId) as { seq: number } | undefined
    if (!room) return { status: 'unknown_room' }

    const message: Message = { ...input, seq: room.seq, author: user, createdAt: Date.now() }
    this.db
      .prepare(`INSERT INTO messages (id, room_id, seq, user_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(message.id, message.roomId, message.seq, user.id, message.body, message.createdAt)
    return { status: 'created', message }
  }

  history(roomId: string, afterSeq: number): { messages: Message[]; hasMore: boolean } {
    const rows = this.db
      .prepare(`${SELECT_MESSAGE} WHERE m.room_id = ? AND m.seq > ? ORDER BY m.seq LIMIT ?`)
      .all(roomId, afterSeq, SYNC_BATCH_SIZE + 1) as MessageRow[]
    return {
      messages: rows.slice(0, SYNC_BATCH_SIZE).map(toMessage),
      hasMore: rows.length > SYNC_BATCH_SIZE,
    }
  }

  /** Read positions only move forward. Returns null when nothing changed. */
  markRead(user: User, roomId: string, seq: number): Read | null {
    const room = this.db.prepare(`SELECT last_seq FROM rooms WHERE id = ?`).get(roomId) as
      | { last_seq: number }
      | undefined
    if (!room) return null
    const position = Math.min(seq, room.last_seq)
    const result = this.db
      .prepare(
        `INSERT INTO reads VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET seq = excluded.seq WHERE excluded.seq > reads.seq`,
      )
      .run(roomId, user.id, position)
    return result.changes ? { roomId, userId: user.id, userName: user.name, seq: position } : null
  }

  reads(): Read[] {
    return this.db
      .prepare(
        `SELECT r.room_id AS roomId, r.user_id AS userId, u.name AS userName, r.seq
         FROM reads r JOIN users u ON u.id = r.user_id`,
      )
      .all()
      .map((row) => ({ ...(row as Read) }))
  }

  close() {
    this.db.close()
  }
}
