import { describe, expect, it, vi } from "vitest";
import {
  AUTO_ACTIVATE_STORAGE_KEY,
  readAutoActivate,
  setAutoActivatePreference,
  subscribeAutoActivate,
  writeAutoActivate,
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
