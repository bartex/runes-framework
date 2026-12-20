export const AUTO_ACTIVATE_STORAGE_KEY = "runes:auto-activate";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const listeners = new Set<() => void>();

export function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readAutoActivate(storage: StorageLike | null): boolean {
  if (storage === null) {
    return false;
  }

  try {
    return storage.getItem(AUTO_ACTIVATE_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeAutoActivate(storage: StorageLike | null, value: boolean): void {
  if (storage === null) {
    return;
  }

  try {
    storage.setItem(AUTO_ACTIVATE_STORAGE_KEY, value ? "true" : "false");
  } catch {
    return;
  }
}

export function subscribeAutoActivate(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function getAutoActivateSnapshot(): boolean {
  return readAutoActivate(browserStorage());
}

export function setAutoActivatePreference(value: boolean): void {
  writeAutoActivate(browserStorage(), value);

  for (const listener of listeners) {
    listener();
  }
}
