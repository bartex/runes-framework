export interface TelemetryPoint {
  assetId: string;
  metricKey: string;
  ts: string;
  value: number;
}

export interface MetricProfile {
  assetId: string;
  metricKey: string;
  baseline: number;
  noise: number;
  rampStartsMinutesAgo?: number;
  rampPerMinute?: number;
}

export interface SeriesWindow {
  now: Date;
  points: number;
  stepMinutes: number;
}

const MILLISECONDS_PER_MINUTE = 60_000;
const VALUE_DECIMALS = 2;
const UINT32_RANGE = 4_294_967_296;

function hashSeed(text: string): number {
  let hash = 2_166_136_261;

  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    hash = Math.imul(hash ^ code, 16_777_619);
  }

  return hash >>> 0;
}

export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const unsigned = (mixed ^ (mixed >>> 14)) >>> 0;

    return unsigned / UINT32_RANGE;
  };
}

function roundValue(value: number): number {
  const factor = 10 ** VALUE_DECIMALS;
  return Math.round(value * factor) / factor;
}

function rampOffset(profile: MetricProfile, minutesAgo: number): number {
  const rampStart = profile.rampStartsMinutesAgo;
  const rampPerMinute = profile.rampPerMinute ?? 0;

  if (rampStart === undefined || minutesAgo > rampStart) {
    return 0;
  }

  return (rampStart - minutesAgo) * rampPerMinute;
}

export function generateSeries(profile: MetricProfile, window: SeriesWindow): TelemetryPoint[] {
  const seedText = `${profile.assetId}:${profile.metricKey}`;
  const random = createSeededRandom(hashSeed(seedText));
  const series: TelemetryPoint[] = [];

  for (let index = window.points - 1; index >= 0; index -= 1) {
    const minutesAgo = index * window.stepMinutes;
    const timestamp = window.now.getTime() - minutesAgo * MILLISECONDS_PER_MINUTE;
    const jitter = (random() * 2 - 1) * profile.noise;
    const value = profile.baseline + jitter + rampOffset(profile, minutesAgo);

    series.push({
      assetId: profile.assetId,
      metricKey: profile.metricKey,
      ts: new Date(timestamp).toISOString(),
      value: roundValue(value),
    });
  }

  return series;
}

export function minutesBefore(now: Date, minutes: number): string {
  const timestamp = now.getTime() - minutes * MILLISECONDS_PER_MINUTE;
  return new Date(timestamp).toISOString();
}
