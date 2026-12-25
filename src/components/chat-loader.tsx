'use client'

import dynamic from 'next/dynamic'

/** Everything shown comes from IndexedDB, which only exists in the browser. */
const Chat = dynamic(() => import('./chat').then((module) => module.Chat), {
  ssr: false,
  loading: () => <p className="grid h-dvh place-items-center text-faded">Opening your messages</p>,
})

export function ChatLoader() {
  return <Chat />
}
