import { pickRecorderMimeType, type CaptureFailureKind } from "./voice";

const RECORDER_TIMESLICE_MS = 250;
const ANALYSER_FFT_SIZE = 256;
const LEVEL_GAIN = 4;
const SAMPLE_CENTER = 128;
const DEFAULT_MIME_TYPE = "audio/webm";
const DENIED_ERRORS = ["NotAllowedError", "SecurityError", "PermissionDeniedError"];
const NO_DEVICE_ERRORS = ["NotFoundError", "OverconstrainedError", "DevicesNotFoundError"];

export class AudioCaptureError extends Error {
  readonly kind: CaptureFailureKind;

  constructor(kind: CaptureFailureKind) {
    super(`Audio capture failed: ${kind}`);
    this.name = "AudioCaptureError";
    this.kind = kind;
  }
}

export interface AudioCapture {
  mimeType: string;
  readLevel(): number | null;
  readRms(): number | null;
  stop(): Promise<Blob>;
  cancel(): void;
}

type AudioContextConstructor = new () => AudioContext;

function classifyMediaError(error: unknown): CaptureFailureKind {
  const name = error instanceof Error ? error.name : "";

  if (DENIED_ERRORS.includes(name)) {
    return "denied";
  }

  if (NO_DEVICE_ERRORS.includes(name)) {
    return "no_device";
  }

  return "failed";
}

function audioContextConstructor(): AudioContextConstructor | null {
  const scope = window as Window & { webkitAudioContext?: AudioContextConstructor };

  if (typeof window.AudioContext === "function") {
    return window.AudioContext;
  }

  return scope.webkitAudioContext ?? null;
}

function createAnalyser(
  stream: MediaStream,
): { context: AudioContext; analyser: AnalyserNode } | null {
  const Context = audioContextConstructor();

  if (Context === null) {
    return null;
  }

  try {
    const context = new Context();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = ANALYSER_FFT_SIZE;
    source.connect(analyser);

    return { context, analyser };
  } catch {
    return null;
  }
}

function supportedMimeType(): string {
  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }

  return pickRecorderMimeType((mimeType) => MediaRecorder.isTypeSupported(mimeType));
}

export async function startAudioCapture(): Promise<AudioCapture> {
  const mediaDevices = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  const canRecord = typeof MediaRecorder !== "undefined";

  if (mediaDevices === undefined || typeof mediaDevices.getUserMedia !== "function" || !canRecord) {
    throw new AudioCaptureError("unsupported");
  }

  let stream: MediaStream;

  try {
    stream = await mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    throw new AudioCaptureError(classifyMediaError(error));
  }

  const preferredMimeType = supportedMimeType();
  let recorder: MediaRecorder;

  try {
    if (preferredMimeType.length > 0) {
      recorder = new MediaRecorder(stream, { mimeType: preferredMimeType });
    } else {
      recorder = new MediaRecorder(stream);
    }
  } catch {
    stream.getTracks().forEach((track) => track.stop());
    throw new AudioCaptureError("failed");
  }

  const chunks: Blob[] = [];
  const meter = createAnalyser(stream);
  const samples = meter === null ? null : new Uint8Array(meter.analyser.fftSize);
  let released = false;

  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  const release = () => {
    if (released) {
      return;
    }

    released = true;
    stream.getTracks().forEach((track) => track.stop());

    if (meter !== null) {
      void meter.context.close().catch(() => undefined);
    }
  };

  try {
    recorder.start(RECORDER_TIMESLICE_MS);
  } catch {
    release();
    throw new AudioCaptureError("failed");
  }

  const computeRms = (): number | null => {
    if (meter === null || samples === null) {
      return null;
    }

    meter.analyser.getByteTimeDomainData(samples);
    let sumOfSquares = 0;

    for (const sample of samples) {
      const centered = (sample - SAMPLE_CENTER) / SAMPLE_CENTER;
      sumOfSquares += centered * centered;
    }

    return Math.sqrt(sumOfSquares / samples.length);
  };

  const resolvedMimeType = () => {
    if (recorder.mimeType.length > 0) {
      return recorder.mimeType;
    }

    if (preferredMimeType.length > 0) {
      return preferredMimeType;
    }

    return DEFAULT_MIME_TYPE;
  };

  return {
    get mimeType() {
      return resolvedMimeType();
    },
    readRms() {
      return computeRms();
    },
    readLevel() {
      const rms = computeRms();

      if (rms === null) {
        return null;
      }

      return Math.min(1, rms * LEVEL_GAIN);
    },
    stop() {
      return new Promise<Blob>((resolve) => {
        const finish = () => {
          release();
          resolve(new Blob(chunks, { type: resolvedMimeType() }));
        };

        if (recorder.state === "inactive") {
          finish();
          return;
        }

        recorder.onstop = finish;
        recorder.stop();
      });
    },
    cancel() {
      recorder.ondataavailable = null;
      recorder.onstop = null;

      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          chunks.length = 0;
        }
      }

      chunks.length = 0;
      release();
    },
  };
}
