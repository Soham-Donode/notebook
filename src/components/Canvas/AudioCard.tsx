import { type FC, memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AudioElement, CanvasElement } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import { formatAudioTime } from '../../utils/audio';
import {
  getAudioPlaybackSnapshot,
  getPlaybackTime,
  seekAudioPlayback,
  setAudioPlaybackRate,
  stopAudioPlayback,
  subscribeAudioPlayback,
  toggleAudioPlayback,
} from '../../utils/audioPlayback';
import { getAudioBlob } from '../../store/imageStore';
import { save } from '@tauri-apps/plugin-dialog';
import { writeExportFile } from '../../services/exportFile';
import { isTauriEnvironment } from '../../services/storageService';
import { isDarkCanvasSurfaceForElement } from '../../utils/a4Pages';
import { getElementGroupIds, getSelectableGroupId } from '../../utils/canvasGrouping';
import {
  type DragSnapSession,
  createDragSnapSession,
} from '../../utils/canvasAlignment';
import {
  getPaneSectionImperative,
  getPaneViewportImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
} from '../Workspace/PaneContext';
import {
  applyLiveDragTransforms,
  clearLiveDragTransforms,
  enterGroupFromElement,
  prepareDragSelectionForElement,
  toggleElementSelectionAtScope,
} from '../../utils/elementActions';
import { Download, Maximize2, Minimize2, MusicNote01, Pause, Play, Trash2, X } from '../Common/Icons';

interface AudioCardProps {
  element: AudioElement;
}

const SPEEDS = [1, 1.5, 2] as const;
const BAR_MIN_HEIGHT = 0.07;

function toast(message: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail: message }));
}

function safeFileName(name: string, extension: string): string {
  const cleaned = name.replace(/[/\\:*?"<>|]/g, '_').trim() || 'Audio note';
  return `${cleaned}.${extension}`;
}

const AudioCardInner: FC<AudioCardProps> = ({ element }) => {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const selectedId = usePaneUiSelector((state) => state.selectedId);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const activeGroupId = usePaneUiSelector((state) => state.activeGroupId);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const activeTool = useUiStore((state) => state.activeTool);
  const theme = useThemeStore((state) => state.theme);
  const activeSection = usePaneSection();
  const isDark = isDarkCanvasSurfaceForElement(element, activeSection, theme === 'dark');

  const moveElement = useNotesStore((state) => state.moveElement);
  const moveElements = useNotesStore((state) => state.moveElements);
  const updateElement = useNotesStore((state) => state.updateElement);
  const deleteElement = useNotesStore((state) => state.deleteElement);

  const playback = useSyncExternalStore(subscribeAudioPlayback, getAudioPlaybackSnapshot);
  const isActive = playback.activeId === element.id;
  const isPlaying = isActive && playback.playing;

  const [position, setPosition] = useState(0);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(element.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const [speed, setSpeed] = useState<number>(1);

  const cardRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuToggleRef = useRef<HTMLButtonElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    offsets: Array<{ id: string; type: CanvasElement['type']; x: number; y: number }>;
    snapSession: DragSnapSession | null;
  } | null>(null);

  const isSelected = selectedId === element.id || selectedIds.includes(element.id);
  const compact = element.viewMode === 'compact';
  const isGroupedAtScope = getSelectableGroupId(element, activeGroupId) !== null;
  const peakBars = element.peaks.length ? element.peaks : [0.3, 0.6, 0.4, 0.8, 0.5];
  const progress = element.duration > 0 ? Math.min(1, position / element.duration) : 0;

  useEffect(() => {
    if (!isEditingName) setNameDraft(element.name);
  }, [element.name, isEditingName]);

  useEffect(() => {
    if (isEditingName) {
      const input = nameInputRef.current;
      input?.focus({ preventScroll: true });
      input?.select();
    }
  }, [isEditingName]);

  useEffect(() => {
    setPosition(isActive ? getPlaybackTime(element.id) : 0);
  }, [element.id, isActive]);

  useEffect(() => {
    if (!isPlaying) {
      setPosition(getPlaybackTime(element.id));
      return;
    }
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (now - last > 70) {
        last = now;
        setPosition(getPlaybackTime(element.id));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [element.id, isPlaying]);

  useEffect(() => {
    if (!isActive) setSpeed(1);
  }, [isActive]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || menuToggleRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    window.addEventListener('pointerdown', close, true);
    return () => {
      window.removeEventListener('pointerdown', close, true);
    };
  }, [menuOpen]);

  const commitName = useCallback(() => {
    setIsEditingName(false);
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === element.name) {
      setNameDraft(element.name);
      return;
    }
    updateElement(element.id, { name: trimmed } as Partial<CanvasElement>, true, paneTarget);
  }, [element.id, element.name, nameDraft, paneTarget, updateElement]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (activeTool !== 'select') return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, textarea, [data-audio-control]')) {
      e.stopPropagation();
      return;
    }

    e.stopPropagation();
    if (e.shiftKey) {
      toggleElementSelectionAtScope(element, paneTarget);
      return;
    }
    if (e.button !== 0) return;

    let draggedIds: string[];
    if (e.metaKey || e.ctrlKey) {
      const gids = getElementGroupIds(element);
      setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
      setSelectedId(element.id, paneId);
      draggedIds = [element.id];
    } else {
      draggedIds = prepareDragSelectionForElement(element, paneTarget);
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;

    const section = getPaneSectionImperative(notebookId, sectionId);
    const offsets = draggedIds
      .map((id) => section?.elements.find((el) => el.id === id))
      .filter((el): el is NonNullable<typeof el> => Boolean(el))
      .filter((el) => !('isLocked' in el && el.isLocked))
      .map((el) => ({ id: el.id, type: el.type, x: el.x, y: el.y }));

    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      offsets,
      snapSession: section ? createDragSnapSession(section.elements, draggedIds) : null,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !dragStartRef.current) return;
    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;
    const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
    const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
    const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
      zoom,
      disableSnap: e.altKey,
      snapToGrid: useSettingsStore.getState().snapToGrid,
    });
    const dx = snap ? snap.dx : rawDx;
    const dy = snap ? snap.dy : rawDy;
    useUiStore.getState().setAlignmentGuides(snap ? snap.guides : [], paneId);
    applyLiveDragTransforms(
      dragStartRef.current.offsets,
      getPaneSectionImperative(notebookId, sectionId)?.elements ?? [],
      dx,
      dy,
      paneId
    );
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides(paneId);
    if (!isDraggingRef.current || !dragStartRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Pointer may already be released.
    }
    isDraggingRef.current = false;

    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;
    const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
    const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
    const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
      zoom,
      disableSnap: e.altKey,
      snapToGrid: useSettingsStore.getState().snapToGrid,
    });
    const dx = snap ? snap.dx : rawDx;
    const dy = snap ? snap.dy : rawDy;
    const offsets = dragStartRef.current.offsets;
    const draggedIds = offsets.map((offset) => offset.id);
    dragStartRef.current = null;

    clearLiveDragTransforms(offsets, paneId);
    if (dx === 0 && dy === 0) return;

    if (draggedIds.length > 1) {
      moveElements(draggedIds, dx, dy, true, paneTarget);
    } else {
      moveElement(element.id, element.x + dx, element.y + dy, true, paneTarget);
    }
  };

  const seekPreview = (clientX: number, rect: DOMRect): number => {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const seconds = ratio * element.duration;
    setPosition(seconds);
    return seconds;
  };

  const handleSeek = async (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const seconds = seekPreview(e.clientX, e.currentTarget.getBoundingClientRect());
    if (!isActive) {
      await toggleAudioPlayback(element.id, element.audioKey, notebookId);
      seekAudioPlayback(element.id, seconds);
      return;
    }
    seekAudioPlayback(element.id, seconds);
    if (!isPlaying) void toggleAudioPlayback(element.id, element.audioKey, notebookId);
  };

  const handleSeekMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    e.stopPropagation();
    const seconds = seekPreview(e.clientX, e.currentTarget.getBoundingClientRect());
    seekAudioPlayback(element.id, seconds);
  };

  const handleToggle = () => {
    void toggleAudioPlayback(element.id, element.audioKey, notebookId);
  };

  const handleSpeed = () => {
    const currentIndex = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
    const next = SPEEDS[(currentIndex + 1) % SPEEDS.length];
    setSpeed(next);
    setAudioPlaybackRate(element.id, next);
  };

  const handleDownload = async () => {
    setMenuOpen(false);
    try {
      const extension = element.audioKey.startsWith('audio:m4a:') ? 'm4a' : 'webm';
      const filename = safeFileName(element.name, extension);
      const tauri = isTauriEnvironment();
      const destination = tauri
        ? await save({
            title: 'Save audio note',
            defaultPath: filename,
            filters: [{ name: 'Audio recording', extensions: [extension] }],
          })
        : null;
      if (tauri && !destination) return;
      const blob = await getAudioBlob(element.audioKey, notebookId);
      if (!blob) {
        toast('The recording file is unavailable.');
        return;
      }
      if (destination) {
        await writeExportFile(destination, new Uint8Array(await blob.arrayBuffer()));
        toast('Audio note saved.');
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      console.error('[AudioNote] Download failed:', error);
      toast('Could not download the recording.');
    }
  };

  const handleDelete = () => {
    setMenuOpen(false);
    if (isActive) stopAudioPlayback();
    void deleteElement(element.id, paneTarget);
  };

  const toggleView = () => {
    setMenuOpen(false);
    updateElement(element.id, {
      viewMode: compact ? 'full' : 'compact',
      height: compact ? 124 : 72,
    }, true, paneTarget);
  };

  return (
    <div
      ref={cardRef}
      id={`audio-${element.id}`}
      data-element-id={element.id}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={(e) => {
        if (activeTool !== 'select') return;
        e.stopPropagation();
        if (isGroupedAtScope) {
          enterGroupFromElement(element, paneTarget);
          return;
        }
        setNameDraft(element.name);
        setIsEditingName(true);
      }}
      className={`group absolute top-0 left-0 select-none ${
        isSelected
          ? 'rounded-[20px] ring-1 ring-[var(--ui-accent)]/70'
          : 'rounded-[20px] hover:ring-1 hover:ring-gray-400/30'
      }`}
      style={{
        transform: `translate(${element.x}px, ${element.y}px)`,
        width: element.width,
        height: element.height,
        zIndex: element.zIndex,
        cursor: activeTool === 'select' ? 'move' : 'crosshair',
      }}
    >
      <div
        className={`audio-note-surface relative flex h-full w-full flex-col overflow-hidden rounded-[18px] border px-3 ${compact ? 'py-1.5' : 'py-2.5'} ${
          isDark
            ? 'border-white/10 bg-[#24272e] text-[#f1f3f7]'
            : 'border-black/8 bg-[#fffdf9] text-[#242220]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`flex size-[18px] shrink-0 items-center justify-center rounded-full ${
              isDark ? 'bg-white/10 text-white/80' : 'bg-black/6 text-black/55'
            }`}
          >
            <MusicNote01 size={11} />
          </span>
          {isEditingName ? (
            <input
              ref={nameInputRef}
              value={nameDraft}
              data-audio-control
              aria-label="Audio note name"
              onChange={(e) => setNameDraft(e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitName();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setNameDraft(element.name);
                  setIsEditingName(false);
                }
              }}
              onBlur={commitName}
              className="min-w-0 flex-1 rounded-md bg-transparent px-1 py-0.5 text-[12.5px] font-semibold leading-tight outline-none ring-1 ring-[var(--ui-accent)]/60"
            />
          ) : (
            <button
              type="button"
              data-audio-control
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setNameDraft(element.name);
                setIsEditingName(true);
              }}
              title="Double-click to rename"
              className="min-w-0 flex-1 truncate text-left text-[12.5px] font-semibold leading-tight"
            >
              {element.name}
            </button>
          )}
          <button
            ref={menuToggleRef}
            type="button"
            data-audio-control
            aria-label="Audio note actions"
            aria-expanded={menuOpen}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((open) => !open);
            }}
            className={`flex size-6 shrink-0 items-center justify-center rounded-full transition-colors ${
              isDark ? 'hover:bg-white/10' : 'hover:bg-black/6'
            } ${menuOpen ? (isDark ? 'bg-white/10' : 'bg-black/6') : ''}`}
          >
            {menuOpen ? <X size={11} /> : <span className="text-[15px] leading-none tracking-[0.05em]">···</span>}
          </button>
        </div>

        <div className={`${compact ? 'mt-1 gap-2' : 'mt-1.5 gap-2.5'} flex min-h-0 flex-1 items-center`}>
          <button
            type="button"
            data-audio-control
            aria-label={isPlaying ? 'Pause audio note' : 'Play audio note'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              handleToggle();
            }}
            className={`flex shrink-0 items-center justify-center rounded-full shadow-sm transition-transform duration-150 hover:scale-[1.06] active:scale-95 ${compact ? 'size-6' : 'size-9'}`}
            style={{ background: 'var(--primary-fill)', color: 'var(--primary-ink)' }}
          >
            {isPlaying ? <Pause size={compact ? 12 : 15} /> : <Play size={compact ? 12 : 15} />}
          </button>

          <div
            data-audio-control
            role="slider"
            tabIndex={0}
            aria-label="Seek audio note"
            aria-valuemin={0}
            aria-valuemax={Math.round(element.duration)}
            aria-valuenow={Math.round(position)}
            onPointerDown={(e) => {
              void handleSeek(e);
            }}
            onPointerMove={handleSeekMove}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              e.stopPropagation();
              const delta = e.key === 'ArrowRight' ? 5 : -5;
              const next = Math.max(0, Math.min(element.duration, position + delta));
              setPosition(next);
              if (!isActive) {
                void toggleAudioPlayback(element.id, element.audioKey, notebookId).then(() =>
                  seekAudioPlayback(element.id, next)
                );
              } else {
                seekAudioPlayback(element.id, next);
              }
            }}
            className={`flex min-w-0 flex-1 cursor-pointer items-center gap-[1.5px] ${compact ? 'h-5' : 'h-9'}`}
          >
            {peakBars.map((peak, index) => {
              const played = index / Math.max(1, peakBars.length - 1) <= progress;
              return (
                <span
                  key={index}
                  className="min-w-[1px] flex-1 rounded-full transition-[background-color] duration-150"
                  style={{
                    height: `${Math.max(BAR_MIN_HEIGHT, peak) * 100}%`,
                    background: played
                      ? 'var(--ui-accent)'
                      : isDark
                        ? 'rgba(255,255,255,0.18)'
                        : 'rgba(0,0,0,0.14)',
                  }}
                />
              );
            })}
          </div>
          {compact && <span className={`shrink-0 text-[10px] tabular-nums ${isDark ? 'text-white/55' : 'text-black/45'}`}>{formatAudioTime(position)} / {formatAudioTime(element.duration)}</span>}
        </div>

        {!compact && <div className="mt-1 flex items-center justify-between text-[10.5px] tabular-nums">
          <span className={isDark ? 'text-white/55' : 'text-black/45'}>
            {formatAudioTime(position)} / {formatAudioTime(element.duration)}
          </span>
          <button
            type="button"
            data-audio-control
            title="Playback speed"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              handleSpeed();
            }}
            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
              isDark ? 'hover:bg-white/10' : 'hover:bg-black/6'
            } ${speed !== 1 ? 'text-[var(--ui-accent)]' : ''}`}
          >
            {speed}×
          </button>
        </div>}
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          data-audio-control
          onPointerDown={(e) => e.stopPropagation()}
          className={`absolute right-1 top-9 z-30 w-36 overflow-hidden rounded-xl border p-1 text-[11.5px] shadow-xl ${
            isDark
              ? 'border-white/12 bg-[#2a2d35] text-[#eef0f4]'
              : 'border-black/10 bg-white text-[#2b2926]'
          }`}
        >
          <button
            type="button"
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${isDark ? 'hover:bg-white/8' : 'hover:bg-black/5'}`}
            onClick={toggleView}
          >
            {compact ? <Maximize2 size={12} /> : <Minimize2 size={12} />} {compact ? 'Full view' : 'Compact view'}
          </button>
          <button
            type="button"
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${isDark ? 'hover:bg-white/8' : 'hover:bg-black/5'}`}
            onClick={() => {
              setMenuOpen(false);
              setNameDraft(element.name);
              setIsEditingName(true);
            }}
          >
            <MusicNote01 size={12} /> Rename
          </button>
          <button
            type="button"
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${isDark ? 'hover:bg-white/8' : 'hover:bg-black/5'}`}
            onClick={() => void handleDownload()}
          >
            <Download size={12} /> Download
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red-500 hover:bg-red-500/10"
            onClick={handleDelete}
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      )}
    </div>
  );
};

export const AudioCard = memo(AudioCardInner, (prev, next) => {
  const a = prev.element;
  const b = next.element;
  return (
    a.id === b.id &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.viewMode === b.viewMode &&
    a.name === b.name &&
    a.audioKey === b.audioKey &&
    a.duration === b.duration &&
    a.peaks === b.peaks &&
    a.zIndex === b.zIndex &&
    a.groupIds === b.groupIds
  );
});
