import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { Store } from '../../server/store.ts'
import { SYNC_BATCH_SIZE, type User } from '../../shared/protocol.ts'

let store: Store
let ana: User

const write = (body: string, id: string = randomUUID(), user = ana, roomId = 'general') =>
  store.append(user, { id, roomId, body })

beforeEach(() => {
  store = new Store(':memory:')
  ana = store.identify('Ana').user
})

describe('identify', () => {
  it('resumes the same person when given their token', () => {
    const first = store.identify('Ben')
    expect(store.identify('Someone else', first.token).user).toEqual(first.user)
  })

  it('creates a new person for an unknown token', () => {
    expect(store.identify('Ben', 'made-up').token).not.toBe('made-up')
  })
})

describe('append', () => {
  it('numbers messages from 1 without gaps, separately in each room', () => {
    write('one')
    write('two')
    write('elsewhere', randomUUID(), ana, 'ideas')
    expect(store.history('general', 0).messages.map(({ seq }) => seq)).toEqual([1, 2])
    expect(store.history('ideas', 0).messages.map(({ seq }) => seq)).toEqual([1])
  })

  it('stores a resent message once and uses no extra number', () => {
    const id = randomUUID()
    write('hello', id)
    expect(write('hello', id)).toMatchObject({ status: 'duplicate', message: { seq: 1 } })
    write('next')
    expect(store.history('general', 0).messages.map(({ body }) => body)).toEqual(['hello', 'next'])
    expect(store.rooms()[0]?.lastSeq).toBe(2)
  })

  it('refuses another person reusing an id', () => {
    const id = randomUUID()
    write('hello', id)
    expect(write('mine now', id, store.identify('Ben').user)).toEqual({ status: 'conflict' })
  })

  it('refuses unknown rooms', () => {
    expect(write('hello', randomUUID(), ana, 'nowhere')).toEqual({ status: 'unknown_room' })
  })
})

it('returns history in batches', () => {
  for (let i = 0; i <= SYNC_BATCH_SIZE; i++) write(`message ${i}`)
  const first = store.history('general', 0)
  expect(first.messages).toHaveLength(SYNC_BATCH_SIZE)
  expect(first.hasMore).toBe(true)
  const rest = store.history('general', SYNC_BATCH_SIZE)
  expect(rest.messages).toHaveLength(1)
  expect(rest.hasMore).toBe(false)
})

it('only moves read positions forward, and never past the last message', () => {
  write('one')
  write('two')
  expect(store.markRead(ana, 'general', 99)?.seq).toBe(2)
  expect(store.markRead(ana, 'general', 1)).toBeNull()
})

it('treats room names that differ only in case as the same', () => {
  expect(store.createRoom('Design')).not.toBeNull()
  expect(store.createRoom('design')).toBeNull()
})
