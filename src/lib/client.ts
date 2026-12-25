import { useEffect, useSyncExternalStore } from 'react'
import { ChatDatabase } from './db'
import { initialState, SyncEngine } from './sync-engine'

/** One database and one engine per tab. This module is only ever loaded in the browser. */
export const db = new ChatDatabase()

const { protocol, host } = window.location
export const engine = new SyncEngine(db, `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`)

export function useEngineState() {
  return useSyncExternalStore(engine.subscribe, engine.getState, () => initialState)
}

export function useEngineLifecycle() {
  useEffect(() => {
    const online = () => engine.networkChanged(true)
    const offline = () => engine.networkChanged(false)
    engine.start()
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    return () => {
      engine.stop()
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
    }
  }, [])
}

/** Lets the page itself open without a connection. See public/sw.js. */
export function useOfflinePage() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
    void navigator.serviceWorker.register('/sw.js')
    void navigator.serviceWorker.ready.then((registration) => {
      // These files loaded before the worker existed, so it has to be told about them.
      const urls = performance
        .getEntriesByType('resource')
        .map(({ name }) => name)
        .filter((url) => url.startsWith(`${window.location.origin}/_next/static/`))
      registration.active?.postMessage({ type: 'cache', urls })
    })
  }, [])
}
