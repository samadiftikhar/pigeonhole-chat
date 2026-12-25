import { z } from 'zod'

/** Every message that crosses the WebSocket is described and validated here. */

export const MAX_BODY_LENGTH = 2000
export const SYNC_BATCH_SIZE = 200

const id = z.string().min(1).max(64)
const seq = z.number().int().nonnegative()
const name = z.string().trim().min(1).max(40)

export const userSchema = z.object({ id, name })
export const roomSchema = z.object({ id, name, lastSeq: seq })
export const readSchema = z.object({ roomId: id, userId: id, userName: name, seq })
export const messageSchema = z.object({
  id,
  roomId: id,
  /** Position in the room. Assigned by the server, starts at 1, has no gaps. */
  seq,
  author: userSchema,
  body: z.string(),
  createdAt: z.number(),
})

export const clientEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), name, token: z.string().max(100).optional() }),
  z.object({ type: z.literal('createRoom'), name }),
  z.object({ type: z.literal('sync'), roomId: id, afterSeq: seq }),
  z.object({
    type: z.literal('send'),
    /** Created by the client, so sending the same message twice is harmless. */
    id: z.uuid(),
    roomId: id,
    body: z.string().trim().min(1).max(MAX_BODY_LENGTH),
  }),
  z.object({ type: z.literal('read'), roomId: id, seq }),
  z.object({ type: z.literal('typing'), roomId: id }),
  z.object({ type: z.literal('ping') }),
])

export const serverEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    /** Changes when the server's database is replaced, which makes local copies stale. */
    epoch: id,
    self: userSchema,
    token: z.string(),
    rooms: z.array(roomSchema),
    reads: z.array(readSchema),
  }),
  z.object({ type: z.literal('room'), room: roomSchema }),
  z.object({ type: z.literal('message'), message: messageSchema }),
  z.object({
    type: z.literal('history'),
    roomId: id,
    messages: z.array(messageSchema),
    hasMore: z.boolean(),
  }),
  z.object({ type: z.literal('read'), read: readSchema }),
  z.object({ type: z.literal('presence'), users: z.array(userSchema) }),
  z.object({ type: z.literal('typing'), roomId: id, user: userSchema }),
  z.object({ type: z.literal('pong') }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['invalid', 'unknown_room', 'room_exists', 'rate_limited']),
    message: z.string(),
    messageId: z.string().optional(),
  }),
])

export type User = z.infer<typeof userSchema>
export type Room = z.infer<typeof roomSchema>
export type Read = z.infer<typeof readSchema>
export type Message = z.infer<typeof messageSchema>
export type ClientEvent = z.infer<typeof clientEventSchema>
export type ServerEvent = z.infer<typeof serverEventSchema>

/** Returns null instead of throwing: bad input from the network is expected. */
export function parseEvent<T>(schema: z.ZodType<T>, raw: string): T | null {
  try {
    const result = schema.safeParse(JSON.parse(raw))
    return result.success ? result.data : null
  } catch {
    return null
  }
}
