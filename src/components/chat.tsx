'use client'

import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db, useEngineLifecycle, useOfflinePage } from '@/lib/client'
import { Conversation } from './conversation'
import { JoinForm } from './join-form'
import { RoomList } from './room-list'

export function Chat() {
  useEngineLifecycle()
  useOfflinePage()

  const session = useLiveQuery(async () => (await db.session.get('session')) ?? null)
  const rooms = useLiveQuery(async () =>
    (await db.rooms.toArray()).sort((a, b) => a.name.localeCompare(b.name)),
  )
  const [selectedId, setSelectedId] = useState('general')
  /** On small screens only one of the two panes fits. */
  const [showRooms, setShowRooms] = useState(false)

  if (session === undefined || rooms === undefined) return null
  if (!session?.self) return <JoinForm pendingName={session?.name} />

  const room = rooms.find(({ id }) => id === selectedId) ?? rooms[0]

  return (
    <div className="mx-auto grid h-dvh max-w-6xl md:grid-cols-[17rem_1fr] md:gap-4 md:p-4">
      <RoomList
        className={showRooms ? '' : 'max-md:hidden'}
        rooms={rooms}
        self={session.self}
        selectedId={room?.id}
        onSelect={(id) => {
          setSelectedId(id)
          setShowRooms(false)
        }}
      />
      {room && (
        <Conversation
          key={room.id}
          className={showRooms ? 'max-md:hidden' : ''}
          room={room}
          self={session.self}
          onShowRooms={() => setShowRooms(true)}
        />
      )}
    </div>
  )
}
