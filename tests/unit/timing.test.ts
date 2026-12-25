import { expect, it } from 'vitest'
import { RateLimiter } from '../../server/rate-limiter.ts'
import { reconnectDelay } from '../../src/lib/backoff.ts'

it('waits longer after each failed attempt, up to a limit', () => {
  const longest = [0, 1, 2, 3, 20].map((attempt) => reconnectDelay(attempt, () => 1))
  expect(longest).toEqual([500, 1000, 2000, 4000, 15_000])
})

it('spreads reconnects over the second half of the wait', () => {
  expect(reconnectDelay(2, () => 0)).toBe(1000)
})

it('allows a burst, then refills at a steady rate', () => {
  let now = 0
  const limiter = new RateLimiter(2, 1, () => now)
  expect([limiter.take(), limiter.take(), limiter.take()]).toEqual([true, true, false])
  now = 1000
  expect([limiter.take(), limiter.take()]).toEqual([true, false])
})
