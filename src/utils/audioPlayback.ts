/**
 * Single shared <audio> element for every audio note.
 *
 * Cards read `{ activeId, playing }` through `useSyncExternalStore`; the
 * actively playing card polls `getPlaybackTime` while a local rAF loop runs, so
 * time updates never re-render the other cards.
 */

import { acquireAudioUrl } from '../store/imageStore';

export interface AudioPlaybackSnapshot {
  activeId: string | null;
  playing: boolean;
}

let snapshot: AudioPlaybackSnapshot = { activeId: null, playing: false };
let audio: HTMLAudioElement | null = null;
let releaseUrl: (() => void) | null = null;
let requestToken = 0;
const listeners = new Set<() => void>();

function emit(next: AudioPlaybackSnapshot) {
  if (next.activeId === snapshot.activeId && next.playing === snapshot.playing) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

export function subscribeAudioPlayback(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAudioPlaybackSnapshot(): AudioPlaybackSnapshot {
  return snapshot;
}

export function getPlaybackTime(id: string): number {
  if (!audio || snapshot.activeId !== id) return 0;
  return Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
}

export function getPlaybackRate(id: string): number {
  if (!audio || snapshot.activeId !== id) return 1;
  return audio.playbackRate || 1;
}

function teardown() {
  requestToken += 1;
  if (audio) {
    audio.onplay = null;
    audio.onpause = null;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio = null;
  }
  releaseUrl?.();
  releaseUrl = null;
}

export function stopAudioPlayback() {
  teardown();
  emit({ activeId: null, playing: false });
}

function toast(message: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail: message }));
}

/** Toggles `id`, replacing whatever was playing before. */
export async function toggleAudioPlayback(id: string, key: string, notebookId?: string, startAt = 0) {
  if (audio && snapshot.activeId === id) {
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        toast('Could not play this recording.');
      }
    } else {
      audio.pause();
    }
    return;
  }

  teardown();
  emit({ activeId: id, playing: false });
  const token = requestToken;

  const handle = acquireAudioUrl(key, notebookId);
  releaseUrl = handle.release;
  const url = await handle.url;
  if (token !== requestToken) return;
  if (!url) {
    releaseUrl?.();
    releaseUrl = null;
    emit({ activeId: null, playing: false });
    toast('This recording is unavailable.');
    return;
  }

  const element = new Audio(url);
  element.preload = 'metadata';
  audio = element;
  if (startAt > 0) {
    const applyStart = () => {
      try {
        element.currentTime = startAt;
      } catch {
        // Ignore if media cannot seek yet.
      }
    };
    if (element.readyState >= 1) applyStart();
    else element.addEventListener('loadedmetadata', applyStart, { once: true });
  }
  element.onplay = () => emit({ activeId: id, playing: true });
  element.onpause = () => emit({ activeId: id, playing: false });
  element.onended = () => {
    element.currentTime = startAt;
    emit({ activeId: id, playing: false });
  };
  element.onerror = () => {
    toast('This recording could not be played.');
    stopAudioPlayback();
  };

  try {
    await element.play();
  } catch {
    if (token === requestToken) {
      stopAudioPlayback();
      toast('Could not play this recording.');
    }
  }
}

export function pauseAudioPlayback(id?: string) {
  if (!audio) return;
  if (id && snapshot.activeId !== id) return;
  audio.pause();
}

export function seekAudioPlayback(id: string, seconds: number) {
  if (!audio || snapshot.activeId !== id) return;
  const duration = Number.isFinite(audio.duration) ? audio.duration : seconds;
  audio.currentTime = Math.max(0, Math.min(duration || seconds, seconds));
}

export function setAudioPlaybackRate(id: string, rate: number) {
  if (!audio || snapshot.activeId !== id) return;
  audio.playbackRate = Math.max(0.5, Math.min(3, rate));
}
