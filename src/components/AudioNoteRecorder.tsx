import { type FC, type RefObject, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Loader2, Stop, X } from './Common/Icons';
import {
  type AudioNoteDraft,
  type AudioNoteRecorder,
  type AudioRecordingTarget,
  useAudioNoteRecorder,
} from '../hooks/useAudioNoteRecorder';
import { formatAudioTime } from '../utils/audio';

export interface AudioNoteRecorderController {
  start: (target: AudioRecordingTarget) => void;
  cancel: () => void;
}

interface AudioNoteRecorderHostProps {
  controllerRef: RefObject<AudioNoteRecorderController | null>;
  onComplete: (draft: AudioNoteDraft) => void | Promise<void>;
}

/**
 * Owns the recorder state so the 25 fps waveform updates only re-render this
 * subtree, never the whole workspace.
 */
export const AudioNoteRecorderHost: FC<AudioNoteRecorderHostProps> = ({
  controllerRef,
  onComplete,
}) => {
  const recorder = useAudioNoteRecorder({ onComplete });

  useEffect(() => {
    controllerRef.current = {
      start: (target) => void recorder.start(target),
      cancel: recorder.cancel,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, recorder.start, recorder.cancel]);

  return <AudioNoteRecorderOverlay recorder={recorder} />;
};

interface AudioNoteRecorderOverlayProps {
  recorder: AudioNoteRecorder;
}

/** Animated recording HUD shown while an audio note is being captured. */
export const AudioNoteRecorderOverlay: FC<AudioNoteRecorderOverlayProps> = ({ recorder }) => {
  const reduceMotion = useReducedMotion();
  const { phase, elapsedMs, levels, stop, cancel } = recorder;
  const visible = phase === 'requesting' || phase === 'recording' || phase === 'saving';

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (phase === 'saving') return;
      cancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [cancel, phase, visible]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {visible && (
        <motion.div
          key="audio-recorder"
          className="pointer-events-none fixed inset-x-0 bottom-6 z-[90] flex justify-center px-4"
          initial={reduceMotion ? false : { opacity: 0, y: 16, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.95 }}
          transition={reduceMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 420, damping: 32 }}
        >
          <div className="audio-recorder-pill pointer-events-auto flex items-center gap-3 rounded-full border border-white/12 bg-[rgba(22,22,25,0.88)] py-2 pl-4 pr-2 text-white shadow-[0_18px_50px_rgba(0,0,0,0.45)] backdrop-blur-2xl">
            <span className="relative flex size-7 shrink-0 items-center justify-center">
              <span className="audio-recording-ring absolute inset-0 rounded-full bg-[#ff5a5f]/35" />
              <span className="audio-recording-ring audio-recording-ring-delayed absolute inset-0 rounded-full bg-[#ff5a5f]/25" />
              <span className="audio-recording-dot relative size-2.5 rounded-full bg-[#ff5a5f]" />
            </span>

            <span className="w-[3.35rem] shrink-0 text-[12.5px] font-semibold tabular-nums text-white/90">
              {formatAudioTime(elapsedMs / 1000)}
            </span>

            <span
              aria-hidden="true"
              className="flex h-8 w-[124px] shrink-0 items-center gap-[2px] overflow-hidden"
            >
              {levels.map((level, index) => (
                <span
                  key={index}
                  className="w-[2px] shrink-0 rounded-full bg-gradient-to-t from-[#ff5a5f] to-[#ffb4a8]"
                  style={{
                    height: `${Math.max(3, Math.min(30, 3 + level * 27))}px`,
                    opacity: 0.55 + Math.max(0, level) * 0.45,
                    transition: 'height 70ms linear, opacity 70ms linear',
                  }}
                />
              ))}
            </span>

            <span className="hidden shrink-0 text-[10px] font-medium uppercase tracking-[0.16em] text-white/40 sm:block">
              {phase === 'saving'
                ? 'Saving'
                : phase === 'requesting'
                  ? 'Mic'
                  : 'Recording'}
            </span>

            {phase === 'saving' ? (
              <span className="flex size-9 items-center justify-center">
                <Loader2 size={16} className="animate-spin text-white/80" />
              </span>
            ) : (
              <button
                type="button"
                aria-label="Stop recording"
                title="Stop recording"
                onClick={() => stop()}
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white text-[#1c1c1e] shadow-sm transition-transform duration-150 hover:scale-105 active:scale-95"
              >
                <Stop size={15} />
              </button>
            )}

            <button
              type="button"
              aria-label="Cancel recording"
              title="Cancel recording (Esc)"
              onClick={() => cancel()}
              disabled={phase === 'saving'}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white/90 disabled:opacity-40"
            >
              <X size={14} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
