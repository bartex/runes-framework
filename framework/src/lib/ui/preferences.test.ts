import { describe, expect, it, vi } from "vitest";
import {
  AUTO_ACTIVATE_STORAGE_KEY,
  DEFAULT_RESULT_DISMISS_SEC,
  readAutoActivate,
  readResultDismissSec,
  readVoiceEnabled,
  RESULT_DISMISS_STORAGE_KEY,
  setAutoActivatePreference,
  subscribeAutoActivate,
  VOICE_ENABLED_STORAGE_KEY,
  writeAutoActivate,
  writeResultDismissSec,
  writeVoiceEnabled,
  type StorageLike,
} from "./preferences";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const values = new Map(Object.entries(initial));

  return {
    getItem: vi.fn((key: string) => values.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
}

describe("auto-activate preference", () => {
  it("defaults to false when nothing is stored", () => {
    const storage = memoryStorage();

    expect(readAutoActivate(storage)).toBe(false);
  });

  it("reads a stored true value", () => {
    const storage = memoryStorage({ [AUTO_ACTIVATE_STORAGE_KEY]: "true" });

    expect(readAutoActivate(storage)).toBe(true);
  });

  it("writes the value under the shared key", () => {
    const storage = memoryStorage();

    writeAutoActivate(storage, true);
    expect(readAutoActivate(storage)).toBe(true);

    writeAutoActivate(storage, false);
    expect(readAutoActivate(storage)).toBe(false);
    expect(storage.setItem).toHaveBeenCalledWith(AUTO_ACTIVATE_STORAGE_KEY, "true");
    expect(storage.setItem).toHaveBeenCalledWith(AUTO_ACTIVATE_STORAGE_KEY, "false");
  });

  it("falls back to false when storage is unavailable or throws", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };

    expect(readAutoActivate(null)).toBe(false);
    expect(readAutoActivate(broken)).toBe(false);
    expect(() => writeAutoActivate(null, true)).not.toThrow();
    expect(() => writeAutoActivate(broken, true)).not.toThrow();
  });

  it("notifies subscribers when the preference is set", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAutoActivate(listener);

    setAutoActivatePreference(true);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setAutoActivatePreference(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("voice input preference", () => {
  it("is off by default", () => {
    expect(readVoiceEnabled(memoryStorage())).toBe(false);
    expect(readVoiceEnabled(null)).toBe(false);
  });

  it("persists under runes:voice-enabled", () => {
    const storage = memoryStorage();

    writeVoiceEnabled(storage, true);

    expect(VOICE_ENABLED_STORAGE_KEY).toBe("runes:voice-enabled");
    expect(storage.setItem).toHaveBeenCalledWith("runes:voice-enabled", "true");
    expect(readVoiceEnabled(storage)).toBe(true);

    writeVoiceEnabled(storage, false);
    expect(readVoiceEnabled(storage)).toBe(false);
  });

  it("does not share the auto-activate key", () => {
    const storage = memoryStorage();

    writeVoiceEnabled(storage, true);

    expect(readAutoActivate(storage)).toBe(false);
  });
});

describe("result auto-hide preference", () => {
  it("defaults to 3 seconds", () => {
    expect(DEFAULT_RESULT_DISMISS_SEC).toBe(3);
    expect(readResultDismissSec(memoryStorage())).toBe(3);
    expect(readResultDismissSec(null)).toBe(3);
  });

  it("persists the chosen value under runes:result-dismiss-sec", () => {
    const storage = memoryStorage();

    writeResultDismissSec(storage, 10);
    expect(RESULT_DISMISS_STORAGE_KEY).toBe("runes:result-dismiss-sec");
    expect(storage.setItem).toHaveBeenCalledWith("runes:result-dismiss-sec", "10");
    expect(readResultDismissSec(storage)).toBe(10);

    writeResultDismissSec(storage, 0);
    expect(readResultDismissSec(storage)).toBe(0);
  });

  it("falls back to 3 for unknown or broken values", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };

    expect(readResultDismissSec(memoryStorage({ [RESULT_DISMISS_STORAGE_KEY]: "7" }))).toBe(3);
    expect(readResultDismissSec(memoryStorage({ [RESULT_DISMISS_STORAGE_KEY]: "abc" }))).toBe(3);
    expect(readResultDismissSec(broken)).toBe(3);
    expect(() => writeResultDismissSec(broken, 5)).not.toThrow();
  });
});
