/** Token bucket: allows short bursts, then a steady rate. */
export class RateLimiter {
  private tokens: number
  private updatedAt: number

  constructor(
    private burst: number,
    private perSecond: number,
    private now: () => number = Date.now,
  ) {
    this.tokens = burst
    this.updatedAt = now()
  }

  take(): boolean {
    const time = this.now()
    this.tokens = Math.min(this.burst, this.tokens + ((time - this.updatedAt) / 1000) * this.perSecond)
    this.updatedAt = time
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}
