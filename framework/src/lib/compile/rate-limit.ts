export interface RateLimitPolicy {
  windowMs: number;
  maxPerSession: number;
  maxConcurrentPerSession: number;
  maxGlobal: number;
}

export type RateLimitDecision =
  { ok: true; release: () => void } | { ok: false; retryAfterSeconds: number; reason: string };

interface SessionUsage {
  timestamps: number[];
  inFlight: number;
}

const MILLISECONDS_PER_SECOND = 1000;
const MIN_RETRY_SECONDS = 1;

export const LIVE_COMPILE_POLICY: RateLimitPolicy = {
  windowMs: 10 * 60 * MILLISECONDS_PER_SECOND,
  maxPerSession: 20,
  maxConcurrentPerSession: 2,
  maxGlobal: 300,
};

export class RateLimiter {
  private readonly sessions = new Map<string, SessionUsage>();
  private globalTimestamps: number[] = [];

  constructor(private readonly policy: RateLimitPolicy) {}

  acquire(sessionId: string, now: number = Date.now()): RateLimitDecision {
    const windowStart = now - this.policy.windowMs;
    const usage = this.sessions.get(sessionId) ?? { timestamps: [], inFlight: 0 };

    usage.timestamps = usage.timestamps.filter((timestamp) => timestamp > windowStart);
    this.globalTimestamps = this.globalTimestamps.filter((timestamp) => timestamp > windowStart);

    if (usage.inFlight >= this.policy.maxConcurrentPerSession) {
      this.sessions.set(sessionId, usage);
      return {
        ok: false,
        retryAfterSeconds: MIN_RETRY_SECONDS,
        reason: "Another live compile is still running for this session",
      };
    }

    if (usage.timestamps.length >= this.policy.maxPerSession) {
      this.sessions.set(sessionId, usage);
      return {
        ok: false,
        retryAfterSeconds: this.retryAfter(usage.timestamps, now),
        reason: `This session used ${this.policy.maxPerSession} live compiles in the last ${this.policy.windowMs / 60_000} minutes`,
      };
    }

    if (this.globalTimestamps.length >= this.policy.maxGlobal) {
      return {
        ok: false,
        retryAfterSeconds: this.retryAfter(this.globalTimestamps, now),
        reason: "The live demo is busy; use an instant preset or try again shortly",
      };
    }

    usage.timestamps.push(now);
    usage.inFlight += 1;
    this.globalTimestamps.push(now);
    this.sessions.set(sessionId, usage);

    let released = false;

    return {
      ok: true,
      release: () => {
        if (released) {
          return;
        }

        released = true;
        usage.inFlight = Math.max(0, usage.inFlight - 1);
      },
    };
  }

  private retryAfter(timestamps: readonly number[], now: number): number {
    const oldest = timestamps[0] ?? now;
    const waitMs = oldest + this.policy.windowMs - now;

    return Math.max(MIN_RETRY_SECONDS, Math.ceil(waitMs / MILLISECONDS_PER_SECOND));
  }
}

const limiterCache = globalThis as typeof globalThis & { runesCompileLimiter?: RateLimiter };

export function liveCompileLimiter(): RateLimiter {
  if (limiterCache.runesCompileLimiter === undefined) {
    limiterCache.runesCompileLimiter = new RateLimiter(LIVE_COMPILE_POLICY);
  }

  return limiterCache.runesCompileLimiter;
}
