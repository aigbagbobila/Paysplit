export interface ProviderRateLimiterOptions {
  /** Requests allowed per minute. HePaid's documented limit is 300/min. */
  ratePerMinute: number;
  /** Maximum burst tokens; defaults to a conservative fraction of the rate. */
  burst?: number;
  /** Maximum simultaneous in-flight requests. */
  maxConcurrency?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Small in-process token bucket + concurrency gate for provider calls.
 * It keeps one API instance below the provider's request budget; a 429 can
 * put the limiter into a cooldown for the Retry-After duration.
 */
export class ProviderRateLimiter {
  private readonly ratePerMs: number;
  private readonly burst: number;
  private readonly maxConcurrency: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private tokens: number;
  private lastRefill: number;
  private active = 0;
  private cooldownUntil = 0;

  constructor(options: ProviderRateLimiterOptions) {
    if (!Number.isFinite(options.ratePerMinute) || options.ratePerMinute <= 0) {
      throw new Error('ratePerMinute must be positive');
    }
    this.ratePerMs = options.ratePerMinute / 60_000;
    this.burst = Math.max(
      1,
      Math.floor(options.burst ?? Math.min(20, Math.ceil(options.ratePerMinute / 12))),
    );
    this.maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? 4));
    this.now = options.now ?? (() => Date.now());
    this.sleep =
      options.sleep ??
      ((ms) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, ms);
        }));
    this.tokens = this.burst;
    this.lastRefill = this.now();
  }

  /** Pause all acquisitions for at least `ms` (used for Retry-After). */
  penalize(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.cooldownUntil = Math.max(this.cooldownUntil, this.now() + ms);
  }

  /** Resolves with a release callback once a token and concurrency slot exist. */
  async acquire(): Promise<() => void> {
    for (;;) {
      const current = this.now();
      this.refill(current);

      if (current >= this.cooldownUntil && this.active < this.maxConcurrency && this.tokens >= 1) {
        this.tokens -= 1;
        this.active += 1;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          this.active -= 1;
        };
      }

      let waitMs = 25;
      if (current < this.cooldownUntil) {
        waitMs = Math.max(waitMs, this.cooldownUntil - current);
      } else if (this.tokens < 1) {
        waitMs = Math.max(waitMs, Math.ceil((1 - this.tokens) / this.ratePerMs));
      }
      await this.sleep(waitMs);
    }
  }

  private refill(now: number): void {
    if (now <= this.lastRefill) return;
    const elapsed = now - this.lastRefill;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerMs);
    this.lastRefill = now;
  }
}

/** Parses RFC 9110 Retry-After (delay seconds or HTTP date) into milliseconds. */
export function parseRetryAfterMs(
  value: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds * 1000)) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}
