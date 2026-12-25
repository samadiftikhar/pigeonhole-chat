const BASE_MS = 500
const MAX_MS = 15_000

/**
 * Wait time before reconnect attempt number `attempt` (starting at 0).
 * The random part stops every client reconnecting at the same moment after an outage.
 */
export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_MS, BASE_MS * 2 ** attempt)
  return ceiling / 2 + (ceiling / 2) * random()
}
