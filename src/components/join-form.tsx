import { useState } from 'react'
import { engine, useEngineState } from '@/lib/client'

export function JoinForm({ pendingName }: { pendingName?: string }) {
  const { connection } = useEngineState()
  const [name, setName] = useState(pendingName ?? '')

  return (
    <main className="grid h-dvh place-items-center p-6">
      <form
        className="w-full max-w-md"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim()) void engine.join(name.trim())
        }}
      >
        <h1 className="text-5xl font-bold tracking-tight">Pigeonhole</h1>
        <p className="mt-3 text-lg text-faded">
          A group chat that keeps working without a connection. Write any time, and your messages go out when
          you’re back.
        </p>
        <label htmlFor="name" className="mt-8 block font-semibold">
          Your name
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id="name"
            autoFocus
            required
            maxLength={40}
            autoComplete="nickname"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="min-w-0 flex-1 rounded-md border border-line bg-slip px-3 py-2.5"
          />
          <button className="rounded-md bg-post px-5 font-semibold text-white">Join</button>
        </div>
        <p role="status" className="mt-3 min-h-6 text-faded">
          {pendingName &&
            (connection === 'offline'
              ? 'You need a connection the first time you join. Trying again shortly.'
              : 'Joining')}
        </p>
      </form>
    </main>
  )
}
