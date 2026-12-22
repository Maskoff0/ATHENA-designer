/** Token bucket rate limiter.
 *
 * Refills `refillPerMinute` tokens per minute, up to `capacity`.
 * `consume()` returns true if a token was available (and consumed), false otherwise.
 * `nextAvailableAt()` returns ms until next token is available (0 if tokens remain).
 */
export class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  private readonly capacity: number;
  private readonly refillPerMinute: number;

  constructor({ capacity, refillPerMinute }: { capacity: number; refillPerMinute: number }) {
    this.capacity = capacity;
    this.refillPerMinute = refillPerMinute;
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  private refill() {
    const now = Date.now();
    const elapsedMs = now - this.lastRefill;
    const refillAmount = (elapsedMs * this.refillPerMinute) / 60000;
    this.tokens = Math.min(this.capacity, this.tokens + refillAmount);
    this.lastRefill = now;
  }

  /** Try to consume one token. Returns true if successful. */
  consume(): boolean {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return true;
    }
    return false;
  }

  /** Milliseconds until at least one token is available. */
  nextAvailableAt(): number {
    this.refill();
    if (this.tokens >= 1) return 0;
    const needed = 1 - this.tokens;
    return Math.ceil((needed * 60000) / this.refillPerMinute);
  }
}
