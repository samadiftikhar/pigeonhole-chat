import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { User } from '../../shared/protocol'
import { db, engine, useEngineState } from '@/lib/client'
import type { LocalRoom } from '@/lib/db'
import { Composer } from './composer'
import { MessageList } from './message-list'
import { WaitingTray } from './waiting-tray'

const PAGE_SIZE = 60

type Props = { className: string; room: LocalRoom; self: User; onShowRooms: () => void }

export function Conversation({ className, room, self, onShowRooms }: Props) {
  const { connection, online, typing } = useEngineState()
  const [limit, setLimit] = useState(PAGE_SIZE)
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)

  const messages = useLiveQuery(
    () =>
      db.messages
        .where('[roomId+seq]')
        .between([room.id, 0], [room.id, Infinity])
        .reverse()
        .limit(limit)
        .toArray()
        .then((list) => list.reverse()),
    [room.id, limit],
  )
  const waiting = useLiveQuery(() => db.outbox.where('roomId').equals(room.id).sortBy('order'), [room.id])
  const newestSeq = messages?.at(-1)?.seq ?? 0
  const oldestSeq = messages?.[0]?.seq ?? 0

  // Follow new messages, unless the person has scrolled up to read.
  useLayoutEffect(() => {
    if (atBottom.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [newestSeq, waiting?.length])

  // Seen means on screen, so wait until the tab is visible.
  useEffect(() => {
    if (!newestSeq) return
    const markRead = () => {
      if (document.visibilityState === 'visible') void engine.markRead(room.id, newestSeq)
    }
    markRead()
    document.addEventListener('visibilitychange', markRead)
    return () => document.removeEventListener('visibilitychange', markRead)
  }, [room.id, newestSeq])

  const others = online.filter(({ id }) => id !== self.id).map(({ name }) => name)
  const typers = typing.filter((entry) => entry.roomId === room.id && entry.user.id !== self.id)

  return (
    <main className={`flex min-h-0 min-w-0 flex-col bg-sheet md:rounded-lg ${className}`}>
      <header className="flex items-center gap-3 border-b border-line px-4 py-3 md:px-6">
        <button
          onClick={onShowRooms}
          className="rounded-md border border-line px-3 py-1.5 font-semibold md:hidden"
        >
          Rooms
        </button>
        <div className="min-w-0">
          <h2 className="truncate text-xl font-bold">{room.name}</h2>
          <p className="truncate text-sm text-faded">
            {connection !== 'online'
              ? 'You’re offline. Messages here are up to date as of your last connection.'
              : others.length
                ? `Online now: ${others.join(', ')}`
                : 'Nobody else is online'}
          </p>
        </div>
      </header>

      <div
        ref={scroller}
        // Lets keyboard users scroll the conversation.
        tabIndex={0}
        role="log"
        aria-label={`Messages in ${room.name}`}
        onScroll={({ currentTarget: box }) => {
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6"
      >
        {oldestSeq > 1 && (
          <button
            onClick={() => setLimit(limit + PAGE_SIZE)}
            className="mx-auto mb-5 block rounded-md border border-line px-3 py-1.5 font-semibold"
          >
            Show earlier messages
          </button>
        )}
        {messages && <MessageList messages={messages} self={self} />}
        {messages?.length === 0 && waiting?.length === 0 && (
          <p className="py-16 text-center text-faded">No messages here yet. Write the first one below.</p>
        )}
      </div>

      <p role="status" className="min-h-6 px-4 text-sm text-faded md:px-6">
        {typers.length > 0 &&
          `${typers.map(({ user }) => user.name).join(', ')} ${typers.length === 1 ? 'is' : 'are'} typing`}
      </p>
      {waiting && waiting.length > 0 && <WaitingTray messages={waiting} />}
      <Composer roomId={room.id} roomName={room.name} />
    </main>
  )
}
