export const AUTO_ACTIVATE_STORAGE_KEY = "runes:auto-activate";
export const VOICE_ENABLED_STORAGE_KEY = "runes:voice-enabled";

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

export function readBooleanPreference(storage: StorageLike | null, key: string): boolean {
  if (storage === null) {
    return false;
  }

  try {
    return storage.getItem(key) === "true";
  } catch {
    return false;
  }
}

export function writeBooleanPreference(
  storage: StorageLike | null,
  key: string,
  value: boolean,
): void {
  if (storage === null) {
    return;
  }

  try {
    storage.setItem(key, value ? "true" : "false");
  } catch {
    return;
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function serverPreferenceSnapshot(): boolean {
  return false;
}

export function readAutoActivate(storage: StorageLike | null): boolean {
  return readBooleanPreference(storage, AUTO_ACTIVATE_STORAGE_KEY);
}

export function writeAutoActivate(storage: StorageLike | null, value: boolean): void {
  writeBooleanPreference(storage, AUTO_ACTIVATE_STORAGE_KEY, value);
}

export function subscribeAutoActivate(listener: () => void): () => void {
  return subscribePreferences(listener);
}

export function getAutoActivateSnapshot(): boolean {
  return readAutoActivate(browserStorage());
}

export function setAutoActivatePreference(value: boolean): void {
  writeAutoActivate(browserStorage(), value);
  notifyListeners();
}

export function readVoiceEnabled(storage: StorageLike | null): boolean {
  return readBooleanPreference(storage, VOICE_ENABLED_STORAGE_KEY);
}

export function writeVoiceEnabled(storage: StorageLike | null, value: boolean): void {
  writeBooleanPreference(storage, VOICE_ENABLED_STORAGE_KEY, value);
}

export function getVoiceEnabledSnapshot(): boolean {
  return readVoiceEnabled(browserStorage());
}

export function setVoiceEnabledPreference(value: boolean): void {
  writeVoiceEnabled(browserStorage(), value);
  notifyListeners();
}
