import { useLiveQuery } from 'dexie-react-hooks'
import type { Message, User } from '../../shared/protocol'
import { db } from '@/lib/client'

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const GROUP_WITHIN_MS = 5 * 60_000

export function MessageList({ messages, self }: { messages: Message[]; self: User }) {
  const roomId = messages[0]?.roomId ?? ''
  const reads = useLiveQuery(() => db.reads.where('roomId').equals(roomId).toArray(), [roomId])
  const lastOwn = messages.findLast(({ author }) => author.id === self.id)
  const seenBy = lastOwn
    ? (reads ?? []).filter((read) => read.userId !== self.id && read.seq >= lastOwn.seq)
    : []

  return (
    <ol>
      {messages.map((message, index) => {
        const previous = messages[index - 1]
        const own = message.author.id === self.id
        const date = day.format(message.createdAt)
        const newDay = !previous || day.format(previous.createdAt) !== date
        const grouped =
          !newDay &&
          previous.author.id === message.author.id &&
          message.createdAt - previous.createdAt < GROUP_WITHIN_MS

        return (
          <li key={message.id} className={grouped ? 'mt-1' : 'mt-4 first:mt-0'}>
            {newDay && <h3 className="mb-4 text-center text-sm text-faded">{date}</h3>}
            <div className={`flex flex-col ${own ? 'items-end' : 'items-start'} ${message === lastOwn ? 'settle' : ''}`}>
              {!grouped && (
                <p className="mb-1 text-sm">
                  <span className="font-semibold">{own ? 'You' : message.author.name}</span>{' '}
                  <time dateTime={new Date(message.createdAt).toISOString()} className="ml-1 text-faded">
                    {time.format(message.createdAt)}
                  </time>
                </p>
              )}
              <p
                className={`max-w-[min(34rem,85%)] rounded-md px-3 py-2 wrap-anywhere whitespace-pre-wrap ${
                  own ? 'bg-post text-white' : 'bg-slip ring-1 ring-line'
                }`}
              >
                {message.body}
              </p>
              {message === lastOwn && (
                <p className="mt-1 text-sm text-faded">
                  {seenBy.length ? `Seen by ${seenBy.map(({ userName }) => userName).join(', ')}` : 'Sent'}
                </p>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
