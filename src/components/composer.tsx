import { useRef, useState } from 'react'
import { MAX_BODY_LENGTH } from '../../shared/protocol'
import { engine } from '@/lib/client'

const TYPING_EVERY_MS = 2_500

export function Composer({ roomId, roomName }: { roomId: string; roomName: string }) {
  const [body, setBody] = useState('')
  const lastTyping = useRef(0)

  function send() {
    const text = body.trim()
    if (!text) return
    setBody('')
    lastTyping.current = 0
    // If this device cannot save it, for example because storage is full, give the text back.
    engine.sendMessage(roomId, text).catch(() => setBody((current) => current || text))
  }

  return (
    <form
      className="flex items-end gap-2 border-t border-line p-4 md:px-6"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <label htmlFor="message" className="sr-only">
        Message {roomName}
      </label>
      <textarea
        id="message"
        rows={1}
        maxLength={MAX_BODY_LENGTH}
        placeholder={`Message ${roomName}`}
        value={body}
        onChange={(event) => {
          setBody(event.target.value)
          if (event.target.value && Date.now() - lastTyping.current > TYPING_EVERY_MS) {
            lastTyping.current = Date.now()
            engine.sendTyping(roomId)
          }
        }}
        onKeyDown={(event) => {
          // Enter also confirms a word in Japanese, Chinese and Korean keyboards. Leave that alone.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          send()
        }}
        className="field-sizing-content max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-md border border-line bg-slip px-3 py-2.5 placeholder:text-faded"
      />
      <button className="h-11 rounded-md bg-post px-5 font-semibold text-white">Send</button>
    </form>
  )
}
