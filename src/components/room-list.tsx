import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import type { User } from '../../shared/protocol'
import { db, engine, useEngineState } from '@/lib/client'
import type { LocalRoom } from '@/lib/db'

type Props = {
  className: string
  rooms: LocalRoom[]
  self: User
  selectedId?: string
  onSelect: (id: string) => void
}

export function RoomList({ className, rooms, self, selectedId, onSelect }: Props) {
  const reads = useLiveQuery(() => db.reads.filter((read) => read.userId === self.id).toArray(), [self.id])
  const waiting = useLiveQuery(() => db.outbox.toArray())

  return (
    <nav aria-label="Rooms" className={`flex min-h-0 flex-col p-4 md:p-2 ${className}`}>
      <h1 className="text-2xl font-bold tracking-tight">Pigeonhole</h1>
      <ul className="mt-5 -mx-2 min-h-0 flex-1 overflow-y-auto">
        {rooms.map((room) => {
          const readSeq = reads?.find((read) => read.roomId === room.id)?.seq ?? 0
          const unread = reads ? Math.max(0, room.lastSeq - readSeq) : 0
          const held = waiting?.filter((message) => message.roomId === room.id).length ?? 0
          const selected = room.id === selectedId
          return (
            <li key={room.id}>
              <button
                aria-current={selected || undefined}
                onClick={() => onSelect(room.id)}
                className={`flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left ${
                  selected ? 'bg-sheet font-semibold' : 'hover:bg-sheet/60'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{room.name}</span>
                {held > 0 && (
                  <span className="rounded-sm bg-waiting px-1.5 text-sm font-semibold text-[#14243a]">
                    {held} waiting
                  </span>
                )}
                {unread > 0 && !selected && (
                  <span className="rounded-sm bg-post px-1.5 text-sm font-semibold text-white">{unread} new</span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <NewRoom />
      <ConnectionSwitch name={self.name} />
    </nav>
  )
}

function NewRoom() {
  const { connection, notice } = useEngineState()
  const [name, setName] = useState('')
  const offline = connection !== 'online'

  return (
    <form
      className="mt-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (name.trim() && engine.createRoom(name.trim())) setName('')
      }}
    >
      <label htmlFor="room-name" className="text-sm font-semibold">
        New room
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id="room-name"
          required
          maxLength={40}
          disabled={offline}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-line bg-sheet px-2.5 py-1.5 disabled:opacity-60"
        />
        <button disabled={offline} className="rounded-md border border-line px-3 font-semibold disabled:opacity-60">
          Create
        </button>
      </div>
      <p role="status" className="mt-1 text-sm text-faded">
        {offline ? 'Creating a room needs a connection.' : notice}
      </p>
    </form>
  )
}

function ConnectionSwitch({ name }: { name: string }) {
  const { connection, paused } = useEngineState()
  const status = {
    online: 'Connected',
    connecting: 'Connecting',
    offline: paused ? 'Offline, by choice' : 'Offline, trying to reconnect',
  }[connection]

  return (
    <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
      <div className="min-w-0">
        <p className="truncate font-semibold">{name}</p>
        <p role="status" className="text-sm text-faded">
          {status}
        </p>
      </div>
      <button
        onClick={() => engine.setPaused(!paused)}
        className="shrink-0 rounded-md border border-line px-3 py-1.5 font-semibold"
      >
        {paused ? 'Go online' : 'Go offline'}
      </button>
    </div>
  )
}
