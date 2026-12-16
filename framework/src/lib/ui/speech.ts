export interface SpeechResultLike {
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}

export interface SpeechResultEventLike {
  readonly results: SpeechResultLike;
}

export interface SpeechRecognizerLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechWindow {
  SpeechRecognition?: new () => SpeechRecognizerLike;
  webkitSpeechRecognition?: new () => SpeechRecognizerLike;
}

export function createSpeechRecognizer(): SpeechRecognizerLike | null {
  if (typeof window === "undefined") {
    return null;
  }

  const scope = window as unknown as SpeechWindow;
  const Constructor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;

  if (Constructor === undefined) {
    return null;
  }

  try {
    const recognizer = new Constructor();
    recognizer.lang = "en-US";
    recognizer.interimResults = false;
    recognizer.continuous = false;

    return recognizer;
  } catch {
    return null;
  }
}

export function readTranscript(event: SpeechResultEventLike): string {
  const parts: string[] = [];

  for (let index = 0; index < event.results.length; index += 1) {
    parts.push(event.results[index].transcript);
  }

  return parts.join(" ").replace(/\s+/g, " ").trim();
}
