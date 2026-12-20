export const AUTO_ACTIVATE_STORAGE_KEY = "runes:auto-activate";
export const VOICE_ENABLED_STORAGE_KEY = "runes:voice-enabled";
export const RESULT_DISMISS_STORAGE_KEY = "runes:result-dismiss-sec";
export const RESULT_DISMISS_OPTIONS = [0, 3, 5, 10] as const;
export const DEFAULT_RESULT_DISMISS_SEC = 3;

export type ResultDismissSec = (typeof RESULT_DISMISS_OPTIONS)[number];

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

function isResultDismissSec(value: number): value is ResultDismissSec {
  return RESULT_DISMISS_OPTIONS.some((option) => option === value);
}

export function readResultDismissSec(storage: StorageLike | null): ResultDismissSec {
  if (storage === null) {
    return DEFAULT_RESULT_DISMISS_SEC;
  }

  let raw: string | null = null;

  try {
    raw = storage.getItem(RESULT_DISMISS_STORAGE_KEY);
  } catch {
    return DEFAULT_RESULT_DISMISS_SEC;
  }

  if (raw === null) {
    return DEFAULT_RESULT_DISMISS_SEC;
  }

  const parsed = Number(raw);

  if (!isResultDismissSec(parsed)) {
    return DEFAULT_RESULT_DISMISS_SEC;
  }

  return parsed;
}

export function writeResultDismissSec(storage: StorageLike | null, value: ResultDismissSec): void {
  if (storage === null) {
    return;
  }

  try {
    storage.setItem(RESULT_DISMISS_STORAGE_KEY, String(value));
  } catch {
    return;
  }
}

export function getResultDismissSnapshot(): ResultDismissSec {
  return readResultDismissSec(browserStorage());
}

export function serverResultDismissSnapshot(): ResultDismissSec {
  return DEFAULT_RESULT_DISMISS_SEC;
}

export function setResultDismissPreference(value: ResultDismissSec): void {
  writeResultDismissSec(browserStorage(), value);
  notifyListeners();
}

export const RECENT_PROMPTS_STORAGE_KEY = "runes:recent-prompts";
export const MAX_RECENT_PROMPTS = 10;

const EMPTY_PROMPTS: readonly string[] = [];
let recentPromptsCache: { raw: string | null; value: readonly string[] } = {
  raw: null,
  value: EMPTY_PROMPTS,
};

function parsePrompts(raw: string | null): readonly string[] {
  if (raw === null) {
    return EMPTY_PROMPTS;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return EMPTY_PROMPTS;
    }

    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return EMPTY_PROMPTS;
  }
}

export function readRecentPrompts(storage: StorageLike | null): readonly string[] {
  if (storage === null) {
    return EMPTY_PROMPTS;
  }

  let raw: string | null = null;

  try {
    raw = storage.getItem(RECENT_PROMPTS_STORAGE_KEY);
  } catch {
    return EMPTY_PROMPTS;
  }

  if (raw === recentPromptsCache.raw) {
    return recentPromptsCache.value;
  }

  const value = parsePrompts(raw);
  recentPromptsCache = { raw, value };

  return value;
}

export function rememberPrompt(storage: StorageLike | null, prompt: string): void {
  const trimmed = prompt.trim();

  if (storage === null || trimmed.length === 0) {
    return;
  }

  const existing = readRecentPrompts(storage).filter(
    (entry) => entry.toLowerCase() !== trimmed.toLowerCase(),
  );
  const next = [trimmed, ...existing].slice(0, MAX_RECENT_PROMPTS);

  try {
    storage.setItem(RECENT_PROMPTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
}

export function getRecentPromptsSnapshot(): readonly string[] {
  return readRecentPrompts(browserStorage());
}

export function serverRecentPromptsSnapshot(): readonly string[] {
  return EMPTY_PROMPTS;
}

export function rememberPromptPreference(prompt: string): void {
  rememberPrompt(browserStorage(), prompt);
  notifyListeners();
}
