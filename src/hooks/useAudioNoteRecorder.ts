/**
 * Records an audio note with MediaRecorder and turns the result into a
 * waveform that can be stored on the canvas element without decoding again.
 *
 * The hook owns the whole lifecycle (permission → recording → decode → save)
 * so the caller only supplies the placement target and persists the draft.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUDIO_MAX_BYTES,
  downsampleAudioPeaks,
  pickAudioRecordingFormat,
  syntheticAudioPeaks,
} from '../utils/audio';

export type AudioRecorderPhase = 'idle' | 'requesting' | 'recording' | 'saving';

export interface AudioRecordingTarget {
  notebookId: string;
  sectionId: string;
  paneId?: string;
  tabId?: string;
  /** Canvas-space top-left where the finished widget should appear. */
  x: number;
  y: number;
}

export interface AudioNoteDraft {
  blob: Blob;
  mimeType: string;
  duration: number;
  peaks: number[];
  target: AudioRecordingTarget;
}

interface UseAudioNoteRecorderOptions {
  onComplete: (draft: AudioNoteDraft) => void | Promise<void>;
}

export interface AudioNoteRecorder {
  phase: AudioRecorderPhase;
  elapsedMs: number;
  levels: number[];
  start: (target: AudioRecordingTarget) => Promise<void>;
  stop: () => void;
  cancel: () => void;
}

const LEVEL_BARS = 40;
const LEVEL_INTERVAL_MS = 40;
const ELAPSED_INTERVAL_MS = 200;

function toast(message: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail: message }));
}

function resolveAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const legacy = (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return window.AudioContext ?? legacy ?? null;
}

function emptyLevels(): number[] {
  return new Array(LEVEL_BARS).fill(0.06);
}

import { micPermissionHint } from '../utils/platform';

function permissionMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return micPermissionHint();
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found. Connect one and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'The microphone is already in use by another app.';
  }
  return 'Could not start recording. Check your microphone and try again.';
}

async function analyseBlob(
  blob: Blob,
  fallbackDurationMs: number
): Promise<{ duration: number; peaks: number[] }> {
  const AudioCtor = resolveAudioContextCtor();
  const fallbackDuration = Math.max(0.1, fallbackDurationMs / 1000);
  if (!AudioCtor) {
    return { duration: fallbackDuration, peaks: syntheticAudioPeaks(fallbackDuration) };
  }

  let context: AudioContext | null = null;
  try {
    context = new AudioCtor();
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    const channel = buffer.getChannelData(0);
    return {
      duration: Number.isFinite(buffer.duration) ? buffer.duration : fallbackDuration,
      peaks: downsampleAudioPeaks(channel),
    };
  } catch {
    return { duration: fallbackDuration, peaks: syntheticAudioPeaks(fallbackDuration) };
  } finally {
    if (context) void context.close().catch(() => undefined);
  }
}

export function useAudioNoteRecorder({ onComplete }: UseAudioNoteRecorderOptions): AudioNoteRecorder {
  const [phase, setPhase] = useState<AudioRecorderPhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>(emptyLevels);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const bytesRef = useRef(0);
  const contextRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const lastLevelAtRef = useRef(0);
  const formatRef = useRef<string>('');
  const targetRef = useRef<AudioRecordingTarget | null>(null);
  const cancelledRef = useRef(false);
  const finalizingRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const cleanup = useCallback(async () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    bytesRef.current = 0;
    lastLevelAtRef.current = 0;

    const context = contextRef.current;
    contextRef.current = null;
    if (context) {
      await context.close().catch(() => undefined);
    }
  }, []);

  const finalize = useCallback(async () => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    try {
      const recorder = recorderRef.current;
      const chunks = chunksRef.current;
      const mimeType = recorder?.mimeType || formatRef.current || chunks[0]?.type || 'audio/webm';
      const target = targetRef.current;
      const elapsed = Math.max(0, Date.now() - startedAtRef.current);
      const cancelled = cancelledRef.current;

      await cleanup();
      setElapsedMs(0);

      if (cancelled || !target) {
        cancelledRef.current = false;
        targetRef.current = null;
        setLevels(emptyLevels());
        setPhase('idle');
        return;
      }

      if (!chunks.length) {
        toast('Nothing was recorded. Check your microphone and try again.');
        targetRef.current = null;
        setLevels(emptyLevels());
        setPhase('idle');
        return;
      }

      setPhase('saving');
      const blob = new Blob(chunks, { type: mimeType });
      if (!blob.size) {
        toast('Nothing was recorded. Check your microphone and try again.');
        targetRef.current = null;
        setLevels(emptyLevels());
        setPhase('idle');
        return;
      }

      const { duration, peaks } = await analyseBlob(blob, elapsed);
      const draft: AudioNoteDraft = {
        blob,
        mimeType,
        duration,
        peaks,
        target,
      };
      targetRef.current = null;
      setLevels(emptyLevels());
      setPhase('idle');

      try {
        await onCompleteRef.current(draft);
      } catch (error) {
        console.error('[AudioNote] Could not save the recording:', error);
        toast('Could not save the audio note.');
      }
    } finally {
      finalizingRef.current = false;
    }
  }, [cleanup]);

  const start = useCallback(async (target: AudioRecordingTarget) => {
    if (recorderRef.current) return;

    const format = pickAudioRecordingFormat();
    if (!format) {
      toast('Audio recording is not supported in this browser or webview.');
      return;
    }

    const mediaDevices = navigator.mediaDevices;
    if (!mediaDevices?.getUserMedia) {
      toast('Audio notes are unavailable in this webview. Microphone access requires a secure context.');
      return;
    }

    setPhase('requesting');
    setElapsedMs(0);
    setLevels(emptyLevels());
    cancelledRef.current = false;

    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      console.error('[AudioNote] Microphone request failed:', error);
      setPhase('idle');
      toast(permissionMessage(error));
      return;
    }

    if (cancelledRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      cancelledRef.current = false;
      setPhase('idle');
      return;
    }

    try {
      const recorder = format.mimeType
        ? new MediaRecorder(stream, { mimeType: format.mimeType })
        : new MediaRecorder(stream);

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      bytesRef.current = 0;
      formatRef.current = recorder.mimeType || format.mimeType || 'audio/webm';
      targetRef.current = target;
      startedAtRef.current = Date.now();
      lastLevelAtRef.current = 0;

      recorder.ondataavailable = (event) => {
        if (!event.data?.size) return;
        chunksRef.current.push(event.data);
        bytesRef.current += event.data.size;
        if (bytesRef.current >= AUDIO_MAX_BYTES && recorder.state === 'recording') {
          toast('Recording stopped at the 32 MB audio limit.');
          setPhase('saving');
          try {
            recorder.stop();
          } catch {
            void finalize();
          }
        }
      };
      recorder.onerror = (event) => {
        console.error('[AudioNote] MediaRecorder error:', event);
        toast('Recording stopped unexpectedly.');
        try {
          recorder.stop();
        } catch {
          void finalize();
        }
      };
      recorder.onstop = () => {
        void finalize();
      };

      // Live metering for the recording overlay.
      const AudioCtor = resolveAudioContextCtor();
      if (AudioCtor) {
        try {
          const context = new AudioCtor();
          contextRef.current = context;
          const source = context.createMediaStreamSource(stream);
          const analyser = context.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.55;
          source.connect(analyser);
          void context.resume().catch(() => undefined);

          const samples = new Float32Array(analyser.fftSize);
          const tick = (now: number) => {
            if (now - lastLevelAtRef.current >= LEVEL_INTERVAL_MS) {
              lastLevelAtRef.current = now;
              analyser.getFloatTimeDomainData(samples);
              let sum = 0;
              for (let index = 0; index < samples.length; index += 1) {
                sum += samples[index] * samples[index];
              }
              const rms = Math.sqrt(sum / samples.length);
              const level = Math.min(1, Math.pow(rms * 5, 0.7));
              setLevels((previous) => [...previous.slice(-(LEVEL_BARS - 1)), Math.max(0.05, level)]);
            }
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        } catch (error) {
          console.warn('[AudioNote] Live metering unavailable:', error);
        }
      }

      let lastElapsed = 0;
      intervalRef.current = window.setInterval(() => {
        const next = Date.now() - startedAtRef.current;
        if (Math.abs(next - lastElapsed) >= ELAPSED_INTERVAL_MS) {
          lastElapsed = next;
          setElapsedMs(next);
        }
      }, ELAPSED_INTERVAL_MS);

      recorder.start(1000);
      setPhase('recording');
      setElapsedMs(0);
    } catch (error) {
      console.error('[AudioNote] Could not start MediaRecorder:', error);
      await cleanup();
      setPhase('idle');
      toast('Could not start recording on this device.');
    }
  }, [cleanup, finalize]);

  const stop = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    setPhase('saving');
    try {
      recorder.stop();
    } catch {
      void finalize();
    }
  }, [finalize]);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // Ignore — cleanup below tears everything down.
      }
    }
    void cleanup().then(() => {
      targetRef.current = null;
      setElapsedMs(0);
      setLevels(emptyLevels());
      setPhase('idle');
    });
  }, [cleanup]);

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      void cleanup();
    };
  }, [cleanup]);

  return { phase, elapsedMs, levels, start, stop, cancel };
}
