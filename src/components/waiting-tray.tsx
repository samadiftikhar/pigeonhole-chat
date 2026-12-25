import { engine, useEngineState } from '@/lib/client'
import type { OutboxMessage } from '@/lib/db'

/** Messages saved on this device that the server has not confirmed yet. */
export function WaitingTray({ messages }: { messages: OutboxMessage[] }) {
  const { connection } = useEngineState()
  const failed = messages.filter((message) => message.failed)
  const waiting = messages.length - failed.length

  return (
    <section
      aria-label="Waiting to send"
      className="mx-4 mb-3 rounded-md border-2 border-dashed border-[#8a6a00] bg-waiting text-[#14243a] md:mx-6"
    >
      <p role="status" className="px-3 pt-2 font-semibold">
        {waiting > 0
          ? connection === 'online'
            ? 'Sending'
            : `${waiting} ${waiting === 1 ? 'message' : 'messages'} saved here, to send when you’re back online.`
          : 'Could not be sent'}
      </p>
      <ul className="max-h-40 overflow-y-auto px-3 py-2">
        {messages.map((message) => (
          <li key={message.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-0.5">
            <span className="min-w-0 wrap-anywhere whitespace-pre-wrap">{message.body}</span>
            {message.failed ? (
              <span className="flex gap-3">
                <span>{message.failed}</span>
                <button className="font-semibold underline" onClick={() => void engine.retry(message.order)}>
                  Try again
                </button>
                <button className="font-semibold underline" onClick={() => void engine.discard(message.order)}>
                  Delete
                </button>
              </span>
            ) : (
              connection !== 'online' && (
                <button
                  aria-label={`Delete unsent message: ${message.body}`}
                  className="font-semibold underline"
                  onClick={() => void engine.discard(message.order)}
                >
                  Delete
                </button>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
