import { describe, expect, it } from "vitest";
import { RateLimiter } from "./rate-limit";

const POLICY = { windowMs: 60_000, maxPerSession: 3, maxConcurrentPerSession: 1, maxGlobal: 5 };
const START = 1_000_000;

function acquireAndRelease(limiter: RateLimiter, sessionId: string, now: number) {
  const decision = limiter.acquire(sessionId, now);

  if (decision.ok) {
    decision.release();
  }

  return decision;
}

describe("live compile rate limiter", () => {
  it("allows calls up to the per-session budget, then reports when to retry", () => {
    const limiter = new RateLimiter(POLICY);

    expect(acquireAndRelease(limiter, "a", START).ok).toBe(true);
    expect(acquireAndRelease(limiter, "a", START + 1).ok).toBe(true);
    expect(acquireAndRelease(limiter, "a", START + 2).ok).toBe(true);

    const blocked = acquireAndRelease(limiter, "a", START + 3);

    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? 0 : blocked.retryAfterSeconds).toBe(60);
  });

  it("frees budget once the window passes", () => {
    const limiter = new RateLimiter(POLICY);

    for (let call = 0; call < POLICY.maxPerSession; call += 1) {
      acquireAndRelease(limiter, "a", START);
    }

    expect(acquireAndRelease(limiter, "a", START + POLICY.windowMs + 1).ok).toBe(true);
  });

  it("limits concurrent calls per session until the slot is released", () => {
    const limiter = new RateLimiter(POLICY);
    const first = limiter.acquire("a", START);

    expect(first.ok).toBe(true);
    expect(limiter.acquire("a", START + 1).ok).toBe(false);

    if (first.ok) {
      first.release();
      first.release();
    }

    expect(limiter.acquire("a", START + 2).ok).toBe(true);
  });

  it("keeps sessions apart but caps the whole demo", () => {
    const limiter = new RateLimiter(POLICY);

    for (const sessionId of ["a", "b", "c", "d", "e"]) {
      expect(acquireAndRelease(limiter, sessionId, START).ok).toBe(true);
    }

    expect(acquireAndRelease(limiter, "f", START).ok).toBe(false);
  });
});
