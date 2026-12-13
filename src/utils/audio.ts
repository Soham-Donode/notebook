/**
 * Audio-note helpers.
 *
 * Recordings are stored as blobs under keys of the form
 * `audio:<webm|m4a>:<uuid>`. WKWebView records `audio/mp4`; Chromium records
 * `audio/webm`. The container is encoded in the key so the disk mirror and
 * `.notebook` archives keep the correct extension without extra metadata.
 */

import type { AudioFormat } from '../types';

/** Matches the 32 MiB attachment limit used by `.notebook` archives. */
export const AUDIO_MAX_BYTES = 32 * 1024 * 1024;

const MIN_PEAK = 0.045;
const MAX_PEAKS = 512;

export interface AudioRecordingFormat {
  mimeType: string;
  format: AudioFormat;
}

const MIME_CANDIDATES: Array<{ mimeType: string; format: AudioFormat }> = [
  { mimeType: 'audio/webm;codecs=opus', format: 'webm' },
  { mimeType: 'audio/webm', format: 'webm' },
  { mimeType: 'audio/mp4;codecs=mp4a.40.2', format: 'm4a' },
  { mimeType: 'audio/mp4', format: 'm4a' },
];

export function audioFormatFromMimeType(mimeType: string | undefined | null): AudioFormat {
  const value = (mimeType ?? '').toLowerCase();
  return value.includes('mp4') || value.includes('m4a') || value.includes('aac') ? 'm4a' : 'webm';
}

/**
 * Picks the best container this webview can record. `null` means the platform
 * has no MediaRecorder at all (Safari before 14.1 / macOS before 11.3).
 */
export function pickAudioRecordingFormat(): AudioRecordingFormat | null {
  if (typeof MediaRecorder === 'undefined') return null;

  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
        return { ...candidate };
      }
    } catch {
      // Some webviews throw instead of returning false.
    }
  }

  // Let the browser choose its default container.
  return { mimeType: '', format: 'webm' };
}

export function audioKeyFor(mimeType: string, id = crypto.randomUUID()): string {
  return `audio:${audioFormatFromMimeType(mimeType)}:${id}`;
}

export function isAudioKey(key: string): boolean {
  return /^audio:(?:webm|m4a):[\w-]{1,200}$/.test(key);
}

export function audioFormatFromKey(key: string): AudioFormat {
  return key.startsWith('audio:m4a:') ? 'm4a' : 'webm';
}

export function audioMimeTypeForKey(key: string): string {
  return audioFormatFromKey(key) === 'm4a' ? 'audio/mp4' : 'audio/webm';
}

/** `7` → `0:07`, `83` → `1:23`, `3723` → `1:02:03`. */
export function formatAudioTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const paddedSecs = secs.toString().padStart(2, '0');
  if (hours > 0) return `${hours}:${minutes.toString().padStart(2, '0')}:${paddedSecs}`;
  return `${minutes}:${paddedSecs}`;
}

/**
 * Reduces decoded audio to `bins` normalised peak values. Pure and
 * dependency-free so it can be unit-tested outside the browser.
 */
export function downsampleAudioPeaks(
  samples: Float32Array | readonly number[],
  bins = 96
): number[] {
  const length = samples.length;
  if (!length) return [];

  const safeBins = Math.max(1, Math.min(MAX_PEAKS, Math.floor(bins), length));
  const blockSize = Math.max(1, Math.floor(length / safeBins));
  const peaks: number[] = [];

  for (let bin = 0; bin < safeBins; bin += 1) {
    const start = bin * blockSize;
    if (start >= length) {
      peaks.push(0);
      continue;
    }
    const end = bin === safeBins - 1 ? length : Math.min(length, start + blockSize);
    let peak = 0;
    for (let index = start; index < end; index += 1) {
      const value = Math.abs(samples[index]);
      if (value > peak) peak = value;
    }
    peaks.push(peak);
  }

  let max = 0;
  for (const peak of peaks) {
    if (peak > max) max = peak;
  }

  return peaks.map((peak) => {
    const normalised = max > 1e-5 ? peak / max : 0;
    const shaped = Math.max(MIN_PEAK, Math.pow(normalised, 0.72));
    return Math.round(shaped * 1000) / 1000;
  });
}

/** Safe fallback waveform when decoding fails (e.g. an exotic webview codec). */
export function syntheticAudioPeaks(seed = 0, bins = 96): number[] {
  const peaks: number[] = [];
  for (let index = 0; index < bins; index += 1) {
    const wave =
      Math.sin(index * 0.55 + seed) * 0.34 +
      Math.sin(index * 0.19 + seed * 0.6) * 0.24 +
      Math.sin(index * 1.31 + seed * 1.7) * 0.12;
    peaks.push(Math.round(Math.max(MIN_PEAK, 0.42 + wave) * 1000) / 1000);
  }
  return peaks;
}

export function clampAudioPeaks(value: unknown, bins = 96): number[] {
  if (!Array.isArray(value)) return syntheticAudioPeaks();
  const peaks = value
    .filter((entry): entry is number => typeof entry === 'number' && Number.isFinite(entry))
    .slice(0, MAX_PEAKS)
    .map((entry) => Math.round(Math.max(0, Math.min(1, entry)) * 1000) / 1000);
  if (!peaks.length) return syntheticAudioPeaks();
  return peaks.slice(0, Math.max(8, Math.min(bins, peaks.length)));
}

/** Default display name for a freshly finished recording. */
export function defaultAudioNoteName(date = new Date()): string {
  return `Audio note · ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
