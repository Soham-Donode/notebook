import { modKeyLabel, shiftKeyLabel } from '../../utils/platform';
import {
  type FC,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ChevronDown,
  ChevronRight,
  Group,
  Ungroup,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { CanvasElement } from '../../types';
import {
  type CanvasBox,
  canGroupSelection,
  canUngroupSelection,
  computeGroupResizeUpdates,
  getGroupAncestorChain,
  getGroupMemberElements,
  getSelectedGroupId,
  measureElementsBox,
} from '../../utils/canvasGrouping';
import {
  type AlignmentKind,
  buildSelectionUnits,
  collectNeighborBoxes,
  computeResizeSnap,
} from '../../utils/canvasAlignment';
import {
  alignSelection,
  distributeSelection,
  groupSelection,
  ungroupSelection,
} from '../../utils/elementActions';
import {
  getPaneSectionImperative,
  getPaneViewportImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
  usePaneViewport,
} from '../Workspace/PaneContext';

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const MIN_GROUP_SIZE = 40;

const RESIZE_HANDLES: Array<{ handle: ResizeHandle; posClass: string; cursor: string }> = [
  { handle: 'nw', posClass: 'top-0 left-0 -translate-x-1/2 -translate-y-1/2', cursor: 'cursor-nwse-resize' },
  { handle: 'n', posClass: 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2', cursor: 'cursor-ns-resize' },
  { handle: 'ne', posClass: 'top-0 right-0 translate-x-1/2 -translate-y-1/2', cursor: 'cursor-nesw-resize' },
  { handle: 'e', posClass: 'top-1/2 right-0 translate-x-1/2 -translate-y-1/2', cursor: 'cursor-ew-resize' },
  { handle: 'se', posClass: 'bottom-0 right-0 translate-x-1/2 translate-y-1/2', cursor: 'cursor-nwse-resize' },
  { handle: 's', posClass: 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2', cursor: 'cursor-ns-resize' },
  { handle: 'sw', posClass: 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2', cursor: 'cursor-nesw-resize' },
  { handle: 'w', posClass: 'top-1/2 left-0 -translate-x-1/2 -translate-y-1/2', cursor: 'cursor-ew-resize' },
];

/**
 * Renders:
 * 1. A subtle scope outline + breadcrumb when drilled inside a group (`activeGroupId`).
 * 2. A unified bounding box, resize handles, and floating action bar for selected
 *    groups and multi-selections.
 */
export const GroupSelectionOverlay: FC = () => {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const activeSection = usePaneSection();
  const selectedId = usePaneUiSelector((ui) => ui.selectedId);
  const selectedIds = usePaneUiSelector((ui) => ui.selectedIds);
  const activeGroupId = usePaneUiSelector((ui) => ui.activeGroupId);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const setSelectedIds = useUiStore((state) => state.setSelectedIds);
  const editingId = usePaneUiSelector((ui) => ui.editingId);
  const activeTool = useUiStore((state) => state.activeTool);

  const elements = activeSection?.elements ?? [];
  const zoom = usePaneViewport().zoom;

  const selectedElements = useMemo(() => {
    const idSet = new Set<string>(selectedIds);
    if (selectedId) idSet.add(selectedId);
    if (idSet.size < 2) return [];
    return elements.filter((el) => idSet.has(el.id));
  }, [elements, selectedId, selectedIds]);

  const activeScopeMembers = useMemo(
    () => (activeGroupId ? getGroupMemberElements(elements, activeGroupId) : []),
    [elements, activeGroupId]
  );

  const ancestorChain = useMemo(
    () => (activeGroupId ? getGroupAncestorChain(elements, activeGroupId) : []),
    [elements, activeGroupId]
  );

  const [selectionBox, setSelectionBox] = useState<CanvasBox | null>(null);
  const [scopeBox, setScopeBox] = useState<CanvasBox | null>(null);
  const [alignOpen, setAlignOpen] = useState(false);
  const alignMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAlignOpen(false);
  }, [selectedIds, selectedId]);

  useEffect(() => {
    if (!alignOpen) return;
    const close = (e: MouseEvent) => {
      if (alignMenuRef.current && !alignMenuRef.current.contains(e.target as Node)) {
        setAlignOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setAlignOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [alignOpen]);

  const measureBoxes = useCallback(() => {
    setSelectionBox(selectedElements.length >= 2 ? measureElementsBox(selectedElements) : null);
    setScopeBox(activeScopeMembers.length >= 2 ? measureElementsBox(activeScopeMembers) : null);
  }, [selectedElements, activeScopeMembers]);

  useLayoutEffect(() => {
    measureBoxes();
  }, [measureBoxes]);

  // Keep bounding boxes tight while a child note auto-grows during editing or layout shifts.
  useEffect(() => {
    const ids = new Set<string>([
      ...selectedElements.filter((el) => el.type === 'text').map((el) => el.id),
      ...activeScopeMembers.filter((el) => el.type === 'text').map((el) => el.id),
    ]);
    if (ids.size === 0 || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => measureBoxes());
    for (const id of ids) {
      const node = document.querySelector<HTMLElement>(
        `[data-pane-id="${CSS.escape(paneId)}"] [data-element-id="${CSS.escape(id)}"]`
      );
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, [paneId, selectedElements, activeScopeMembers, measureBoxes]);

  // Live group resize state
  const resizeSessionRef = useRef<{
    handle: ResizeHandle;
    startClientX: number;
    startClientY: number;
    initialBox: CanvasBox;
    initialElements: CanvasElement[];
    preSectionElements: CanvasElement[];
    neighbors: CanvasBox[];
    didMutate: boolean;
  } | null>(null);

  const handleResizePointerDown = (e: React.PointerEvent, handle: ResizeHandle) => {
    if (activeTool !== 'select' || !selectionBox || selectedElements.length < 2) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const section = getPaneSectionImperative(notebookId, sectionId);
    if (!section) return;

    const excluded = new Set(selectedElements.map((el) => el.id));
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeSessionRef.current = {
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialBox: selectionBox,
      initialElements: selectedElements,
      preSectionElements: section.elements,
      neighbors: collectNeighborBoxes(section.elements, excluded),
      didMutate: false,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent) => {
    const session = resizeSessionRef.current;
    if (!session) return;
    e.stopPropagation();

    const currentZoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

    const dx = (e.clientX - session.startClientX) / currentZoom;
    const dy = (e.clientY - session.startClientY) / currentZoom;
    const { handle, initialBox } = session;
    const isCorner = handle.length === 2;
    const aspect = Math.max(0.05, initialBox.width / Math.max(1, initialBox.height));

    let { x, y, width, height } = initialBox;

    if (handle.includes('e')) width = initialBox.width + dx;
    if (handle.includes('s')) height = initialBox.height + dy;
    if (handle.includes('w')) {
      width = initialBox.width - dx;
      x = initialBox.x + dx;
    }
    if (handle.includes('n')) {
      height = initialBox.height - dy;
      y = initialBox.y + dy;
    }

    // Corner handles scale the group proportionally so mixed text/images/arrows stay aligned.
    if (isCorner) {
      if (Math.abs(dx) / Math.max(1, initialBox.width) >= Math.abs(dy) / Math.max(1, initialBox.height)) {
        height = width / aspect;
        if (handle.includes('n')) y = initialBox.y + initialBox.height - height;
      } else {
        width = height * aspect;
        if (handle.includes('w')) x = initialBox.x + initialBox.width - width;
      }
    }

    if (width < MIN_GROUP_SIZE) {
      const clampedW = MIN_GROUP_SIZE;
      if (isCorner) {
        height = clampedW / aspect;
        if (handle.includes('n')) y = initialBox.y + initialBox.height - height;
      }
      if (handle.includes('w')) x = initialBox.x + initialBox.width - clampedW;
      width = clampedW;
    }
    if (height < MIN_GROUP_SIZE) {
      const clampedH = MIN_GROUP_SIZE;
      if (isCorner) {
        width = clampedH * aspect;
        if (handle.includes('w')) x = initialBox.x + initialBox.width - width;
      }
      if (handle.includes('n')) y = initialBox.y + initialBox.height - clampedH;
      height = clampedH;
    }

    const snapped = computeResizeSnap({ x, y, width, height }, handle, session.neighbors, {
      zoom: currentZoom,
      disableSnap: e.altKey,
      snapToGrid: useSettingsStore.getState().snapToGrid,
      aspectRatio: isCorner ? aspect : undefined,
      minWidth: MIN_GROUP_SIZE,
      minHeight: MIN_GROUP_SIZE,
    });
    useUiStore.getState().setAlignmentGuides(snapped.guides, paneId);

    const newBox = snapped.box;
    const updates = computeGroupResizeUpdates(session.initialElements, initialBox, newBox, {
      scaleText: isCorner,
    });
    if (updates.length > 0) {
      session.didMutate = true;
      useNotesStore.getState().updateElementsBatch(updates, false, paneTarget);
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    const session = resizeSessionRef.current;
    useUiStore.getState().clearAlignmentGuides(paneId);
    if (!session) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Pointer may already be released.
    }
    resizeSessionRef.current = null;

    if (session.didMutate) {
      useNotesStore.getState().commitUndoSnapshot(session.preSectionElements, paneTarget);
    }
  };

  const selectedGroupId = useMemo(
    () => getSelectedGroupId(elements, selectedIds, selectedId),
    [elements, selectedIds, selectedId]
  );

  const canGroup = useMemo(
    () => canGroupSelection(elements, selectedElements.map((el) => el.id), activeGroupId),
    [elements, selectedElements, activeGroupId]
  );

  const canUngroup = useMemo(
    () => canUngroupSelection(elements, selectedElements.map((el) => el.id), activeGroupId),
    [elements, selectedElements, activeGroupId]
  );

  const selectionUnitCount = useMemo(
    () => buildSelectionUnits(elements, selectedElements.map((el) => el.id), activeGroupId).length,
    [elements, selectedElements, activeGroupId]
  );

  const alignItems: Array<{ kind: AlignmentKind; label: string; Icon: typeof AlignStartVertical }> = [
    { kind: 'left', label: 'Align left', Icon: AlignStartVertical },
    { kind: 'centerX', label: 'Align center horizontally', Icon: AlignCenterVertical },
    { kind: 'right', label: 'Align right', Icon: AlignEndVertical },
    { kind: 'top', label: 'Align top', Icon: AlignStartHorizontal },
    { kind: 'centerY', label: 'Align middle vertically', Icon: AlignCenterHorizontal },
    { kind: 'bottom', label: 'Align bottom', Icon: AlignEndHorizontal },
  ];

  const hasUnlocked = selectedElements.some((el) => !('isLocked' in el && el.isLocked));
  const strokePx = 1.5 / zoom;
  const scopeStrokePx = 1 / zoom;
  const invScale = 1 / zoom;
  const scopePad = 10 / zoom;
  const selPad = 4 / zoom;

  const showSelectionBox =
    Boolean(selectionBox) && selectedElements.length >= 2 && !editingId && activeTool !== 'ai-capture';

  return (
    <>
      {/* Active Entered Group Scope Outline + Breadcrumb */}
      {scopeBox && activeGroupId && activeTool !== 'ai-capture' && (
        <div
          data-group-scope-outline="true"
          className="pointer-events-none absolute top-0 left-0"
          style={{
            left: `${scopeBox.x - scopePad}px`,
            top: `${scopeBox.y - scopePad}px`,
            width: `${scopeBox.width + scopePad * 2}px`,
            height: `${scopeBox.height + scopePad * 2}px`,
            borderRadius: `${10 / zoom}px`,
            border: `${scopeStrokePx}px dashed var(--ui-accent)`,
            opacity: 0.72,
            zIndex: 9994,
          }}
        >
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              left: 0,
              bottom: '100%',
              marginBottom: `${6 / zoom}px`,
              transform: `scale(${invScale})`,
              transformOrigin: 'bottom left',
            }}
            className="pointer-events-auto flex items-center gap-0.5 rounded-lg border border-[var(--ui-line)] bg-[var(--ui-material)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ui-muted)] shadow-sm backdrop-blur-md no-drag"
          >
            <button
              type="button"
              onClick={() => {
                const outerMembers = ancestorChain[0]
                  ? getGroupMemberElements(elements, ancestorChain[0])
                  : [];
                setActiveGroupId(null, paneId);
                if (outerMembers.length > 0) {
                  setSelectedIds(outerMembers.map((el) => el.id), paneId);
                }
              }}
              className="rounded px-1 py-0.5 hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] transition cursor-pointer"
              title="Exit to canvas (Esc)"
            >
              Canvas
            </button>
            {ancestorChain.map((gid, index) => {
              const isCurrent = index === ancestorChain.length - 1;
              const label = index === 0 ? 'Group' : `Group ${index + 1}`;
              return (
                <span key={gid} className="flex items-center gap-0.5">
                  <ChevronRight size={11} className="opacity-50" />
                  {isCurrent ? (
                    <span className="px-1 py-0.5 font-semibold text-[var(--ui-ink)]">{label}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const nextScope = gid;
                        const childId = ancestorChain[index + 1];
                        setActiveGroupId(nextScope, paneId);
                        if (childId) {
                          setSelectedIds(
                            getGroupMemberElements(elements, childId).map((el) => el.id),
                            paneId
                          );
                        }
                      }}
                      className="rounded px-1 py-0.5 hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] transition cursor-pointer"
                    >
                      {label}
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Group or Multi-Selection Bounding Box */}
      {showSelectionBox && selectionBox && (
        <div
          data-group-selection-box="true"
          className="pointer-events-none absolute top-0 left-0"
          style={{
            left: `${selectionBox.x - selPad}px`,
            top: `${selectionBox.y - selPad}px`,
            width: `${selectionBox.width + selPad * 2}px`,
            height: `${selectionBox.height + selPad * 2}px`,
            borderRadius: `${8 / zoom}px`,
            border: `${strokePx}px ${selectedGroupId ? 'solid' : 'dashed'} var(--ui-accent)`,
            zIndex: 9995,
          }}
        >
          {/* Unified Group & Alignment Floating Action Bar */}
          {(canGroup || canUngroup || selectedGroupId || (selectionUnitCount >= 2 && hasUnlocked)) && (
            <div
              data-control-bar="true"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: '50%',
                bottom: '100%',
                marginBottom: `${10 / zoom}px`,
                transform: `translateX(-50%) scale(${invScale})`,
                transformOrigin: 'bottom center',
              }}
              className="pointer-events-auto flex items-center gap-1 px-2 py-1 rounded-xl bg-white/95 dark:bg-[#262626]/95 backdrop-blur-xl border border-black/[0.08] dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.1)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.4)] animate-fade-in no-drag whitespace-nowrap"
            >
              {selectedGroupId && (
                <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 select-none">
                  Group
                </span>
              )}
              {canGroup && (
                <button
                  type="button"
                  onClick={() => groupSelection(selectedElements, paneTarget)}
                  title={`Group selection (${modKeyLabel()}G)`}
                  className="px-2 py-1 rounded-lg flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <Group size={13} />
                  <span>Group</span>
                </button>
              )}
              {canUngroup && (
                <button
                  type="button"
                  onClick={() => ungroupSelection(selectedElements, paneTarget)}
                  title={`Ungroup (${shiftKeyLabel()}${modKeyLabel()}G)`}
                  className="px-2 py-1 rounded-lg flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <Ungroup size={13} />
                  <span>Ungroup</span>
                </button>
              )}
              {selectionUnitCount >= 2 && hasUnlocked && (
                <div ref={alignMenuRef} className="relative flex items-center">
                  <button
                    type="button"
                    onClick={() => setAlignOpen((prev) => !prev)}
                    aria-expanded={alignOpen}
                    title="Align & distribute"
                    className={`px-2 py-1 rounded-lg flex items-center gap-1 text-xs font-medium transition cursor-pointer ${
                      alignOpen
                        ? 'bg-black/[0.07] dark:bg-white/[0.12] text-black dark:text-white'
                        : 'text-gray-700 dark:text-gray-200 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <AlignStartVertical size={13} />
                    <span>Align</span>
                    <ChevronDown size={11} className="opacity-60" />
                  </button>
                  {alignOpen && (
                    <div className="app-material absolute left-1/2 bottom-full mb-2 -translate-x-1/2 rounded-xl p-1.5 z-50 animate-fade-in no-drag min-w-[196px]">
                      <div className="grid grid-cols-6 gap-0.5">
                        {alignItems.map(({ kind, label, Icon }) => (
                          <button
                            key={kind}
                            type="button"
                            title={label}
                            aria-label={label}
                            onClick={() => {
                              alignSelection(kind, selectedElements, paneTarget);
                              setAlignOpen(false);
                            }}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition cursor-pointer"
                          >
                            <Icon size={14} />
                          </button>
                        ))}
                      </div>
                      {selectionUnitCount >= 3 && (
                        <>
                          <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />
                          <button
                            type="button"
                            onClick={() => {
                              distributeSelection('horizontal', selectedElements, paneTarget);
                              setAlignOpen(false);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer text-left"
                          >
                            <AlignHorizontalSpaceAround size={13} className="text-gray-500 dark:text-gray-400" />
                            <span>Distribute horizontally</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              distributeSelection('vertical', selectedElements, paneTarget);
                              setAlignOpen(false);
                            }}
                            className="w-full px-2 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer text-left"
                          >
                            <AlignVerticalSpaceAround size={13} className="text-gray-500 dark:text-gray-400" />
                            <span>Distribute vertically</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 8 Unified Resize Handles (when at least one element is unlocked and Select tool is active) */}
          {hasUnlocked && activeTool === 'select' && (
            <>
              {RESIZE_HANDLES.map(({ handle, posClass, cursor }) => {
                const isEdge = handle.length === 1;
                return (
                  <div
                    key={handle}
                    data-group-resize-handle={handle}
                    onPointerDown={(e) => handleResizePointerDown(e, handle)}
                    onPointerMove={handleResizePointerMove}
                    onPointerUp={handleResizePointerUp}
                    onPointerCancel={handleResizePointerUp}
                    title={isEdge ? 'Drag to resize' : 'Drag corner to scale group'}
                    style={{
                      width: `${16 / zoom}px`,
                      height: `${16 / zoom}px`,
                    }}
                    className={`pointer-events-auto absolute ${posClass} ${cursor} flex items-center justify-center group/ghandle z-30`}
                  >
                    <div
                      style={{
                        transform: `scale(${invScale})`,
                      }}
                      className={
                        isEdge
                          ? handle === 'n' || handle === 's'
                            ? 'w-3.5 h-1.5 rounded-full bg-white dark:bg-[#262626] border border-gray-600 dark:border-gray-300 shadow-xs group-hover/ghandle:scale-125 transition-transform'
                            : 'w-1.5 h-3.5 rounded-full bg-white dark:bg-[#262626] border border-gray-600 dark:border-gray-300 shadow-xs group-hover/ghandle:scale-125 transition-transform'
                          : 'w-2.5 h-2.5 rounded-full bg-white dark:bg-[#262626] border-[1.5px] border-gray-700 dark:border-gray-200 shadow-xs group-hover/ghandle:scale-125 transition-transform'
                      }
                    />
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
    </>
  );
};
