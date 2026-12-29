import {
  type FC,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { altKeyLabel, modKeyLabel, shiftKeyLabel } from '../../utils/platform';
import { isTauri } from '@tauri-apps/api/core';
import { writeText as writeNativeText } from '@tauri-apps/plugin-clipboard-manager';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ClipboardPaste,
  Link2,
  Copy,
  CopyPlus,
  CornerUpRight,
  CornerDownRight,
  FolderOpen,
  Group,
  Lock,
  LogOut,
  MicrophoneIcon,
  Minus,
  Pencil,
  RotateCcw,
  Scissors,
  Sparkles,
  Spline,
  Trash2,
  Type,
  Ungroup,
  Unlink2,
  Unlock,
  MousePointer2,
  Star,
  Pin,
} from '../Common/Icons';
import { CanvasElement, ConnectorLineStyle, ConnectorRouting, ImageElement, RectElement } from '../../types';
import { SHAPE_CATALOG } from '../../utils/shapeGeometry';
import { ShapeGlyph } from '../Layout/ShapePicker';
import { getElementLabelPreview } from '../../utils/links';
import { selectionEmbed, requestEmbed } from '../../utils/embedActions';
import { backlinkIndex } from '../../utils/backlinkIndex';
import { copyInternalLinkToClipboard } from '../../utils/linkNavigation';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import {
  getPaneSectionImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
} from '../Workspace/PaneContext';
import {
  alignSelection,
  bringElementsToFront,
  copyElements,
  distributeSelection,
  duplicateElements,
  enterGroupFromElement,
  getSelectedElements,
  groupSelection,
  removeElements,
  sendElementsToBack,
  ungroupSelection,
} from '../../utils/elementActions';
import {
  canGroupSelection,
  canUngroupSelection,
  getElementGroupIds,
  getGroupMemberElements,
  getParentGroupId,
  getSelectedGroupId,
} from '../../utils/canvasGrouping';
import { type AlignmentKind, buildSelectionUnits } from '../../utils/canvasAlignment';
import { hasClipboardContent, pasteFromClipboard } from '../../utils/clipboard';

interface CanvasContextMenuProps {
  x: number;
  y: number;
  element: CanvasElement | null;
  canvasX: number;
  canvasY: number;
  onClose: () => void;
  onCreateNote: (canvasX: number, canvasY: number) => void;
  onAskSelection?: () => void;
}

interface MenuItemProps {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

const MenuItem: FC<MenuItemProps> = ({
  icon,
  label,
  shortcut,
  disabled = false,
  danger = false,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-xs font-medium transition text-left cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent ${
      danger
        ? 'text-red-600 dark:text-red-400 hover:bg-red-500/10 dark:hover:bg-red-500/15'
        : 'text-gray-800 dark:text-gray-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
    }`}
  >
    <span className={danger ? 'text-red-500 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}>
      {icon}
    </span>
    <span className="flex-1 truncate">{label}</span>
    {shortcut && (
      <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500">{shortcut}</span>
    )}
  </button>
);

const Separator: FC = () => (
  <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1 mx-1" />
);

export const CanvasContextMenu: FC<CanvasContextMenuProps> = ({
  x,
  y,
  element,
  canvasX,
  canvasY,
  onClose,
  onCreateNote,
  onAskSelection,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  const clipboardElements = useUiStore((state) => state.clipboardElements);
  const appHasClipboard = Boolean(clipboardElements && clipboardElements.length > 0);
  const [systemHasClipboard, setSystemHasClipboard] = useState(true);
  const hasClipboard = appHasClipboard || systemHasClipboard;

  const [selectedPdfText] = useState(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return '';
    const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (!anchor?.closest('.pdf-text-layer')) return '';
    return sel.toString();
  });

  // Ask the OS clipboard whether Paste should be enabled. If we can't read
  // it, keep the item enabled rather than falsely greying it out.
  useEffect(() => {
    let cancelled = false;
    hasClipboardContent().then((hasContent) => {
      if (!cancelled) setSystemHasClipboard(hasContent);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const paneSection = usePaneSection();
  const activeSectionElements = paneSection?.elements ?? [];
  const activeElementCount = activeSectionElements.length;
  const activeGroupId = usePaneUiSelector((ui) => ui.activeGroupId);
  const selection = element ? getSelectedElements(element, paneTarget) : [];
  const used = element ? backlinkIndex.getIncomingBacklinks(sectionId,element.id)
    .flatMap(group => group.occurrences).filter(o => o.kind === 'embed').length : 0;
  const selectionIds = selection.map((item) => item.id);
  const canGroup = canGroupSelection(activeSectionElements, selectionIds, activeGroupId);
  const canUngroup = canUngroupSelection(activeSectionElements, selectionIds, activeGroupId);
  const selectedGroupId = getSelectedGroupId(activeSectionElements, selectionIds, null);
  const alignUnits = buildSelectionUnits(activeSectionElements, selectionIds, activeGroupId);
  const canAlign = alignUnits.length >= 2 && alignUnits.some((u) => u.hasUnlocked);
  const canDistribute = alignUnits.length >= 3 && alignUnits.some((u) => u.hasUnlocked);
  const alignButtons: Array<{ kind: AlignmentKind; label: string; Icon: typeof AlignStartVertical }> = [
    { kind: 'left', label: 'Align left', Icon: AlignStartVertical },
    { kind: 'centerX', label: 'Align center horizontally', Icon: AlignCenterVertical },
    { kind: 'right', label: 'Align right', Icon: AlignEndVertical },
    { kind: 'top', label: 'Align top', Icon: AlignStartHorizontal },
    { kind: 'centerY', label: 'Align middle vertically', Icon: AlignCenterHorizontal },
    { kind: 'bottom', label: 'Align bottom', Icon: AlignEndHorizontal },
  ];

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    setPosition({
      left: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      top: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    });
  }, [x, y, element]);

  // Dismiss on outside click, Escape, scroll or resize.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        // Consume the key: the canvas-global Escape chain must not also run.
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [onClose]);

  const run = (action: () => void) => () => {
    action();
    onClose();
  };

  const handleCut = () => {
    copyElements(selection);
    removeElements(selection, paneTarget);
  };

  const lockableSelection = selection.filter(
    (item): item is Extract<CanvasElement, { type: 'image' | 'pdf-page' }> =>
      item.type === 'image' || item.type === 'pdf-page'
  );
  const lockedCount = lockableSelection.filter((item) => item.isLocked).length;
  const unlockedCount = lockableSelection.length - lockedCount;

  const setSelectionLocked = (isLocked: boolean) => {
    if (lockableSelection.length === 0) return;
    useNotesStore.getState().setElementsLocked(
      lockableSelection.map((item) => item.id),
      isLocked,
      paneTarget
    );
  };

  const copySelectedPdfText = () => {
    if (!selectedPdfText) return;
    if (isTauri()) {
      void writeNativeText(selectedPdfText).catch(() => {
        void navigator.clipboard?.writeText(selectedPdfText).catch(() => {});
      });
    } else {
      void navigator.clipboard?.writeText(selectedPdfText).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Copied selected text' }));
  };

  const handleSelectAll = () => {
    const sec = getPaneSectionImperative(notebookId, sectionId);
    if (!sec) return;
    useUiStore.getState().setSelectedIds(sec.elements.map((el) => el.id), paneId);
  };

  const handleEdit = () => {
    if (!element || element.type !== 'text') return;
    const gids = getElementGroupIds(element);
    if (gids.length > 0) {
      useUiStore.getState().setActiveGroupId(gids[gids.length - 1], paneId);
    }
    useUiStore.getState().setSelectedId(element.id, paneId);
    useUiStore.getState().setEditingId(element.id, paneId);
  };

  const handleExitGroup = () => {
    if (!activeGroupId) return;
    const parent = getParentGroupId(activeSectionElements, activeGroupId);
    const members = getGroupMemberElements(activeSectionElements, activeGroupId);
    useUiStore.getState().setActiveGroupId(parent, paneId);
    if (members.length > 0) {
      useUiStore.getState().setSelectedIds(members.map((m) => m.id), paneId);
    }
  };

  const toggleNoteFlag = (flag: 'favorite' | 'pinned') => {
    const { toggleNoteFlag } = useNotesStore.getState();
    if (element?.type !== 'text' || !notebookId || !sectionId) return;
    toggleNoteFlag(notebookId, sectionId, element.id, flag);
  };

  const selectedArrows = selection.filter(
    (item): item is Extract<CanvasElement, { type: 'arrow' }> => item.type === 'arrow'
  );

  const updateSelectedArrows = (patch: Partial<Extract<CanvasElement, { type: 'arrow' }>>) => {
    if (selectedArrows.length === 0) return;
    useUiStore.getState().setShapeDefaults(patch);
    useNotesStore.getState().updateElementsBatch(
      selectedArrows.map((a) => ({ id: a.id, patch })),
      true,
      paneTarget
    );
  };

  const selectedImages = selection.filter(
    (item): item is ImageElement => item.type === 'image'
  );

  const updateSelectedImages = (
    updater: Partial<ImageElement> | ((img: ImageElement) => Partial<ImageElement>)
  ) => {
    if (selectedImages.length === 0) return;
    useNotesStore.getState().updateElementsBatch(
      selectedImages.map((img) => ({
        id: img.id,
        patch: typeof updater === 'function' ? updater(img) : updater,
      })),
      true,
      paneTarget
    );
  };

  const selectedShapes = selection.filter(
    (item): item is RectElement => item.type === 'rect'
  );

  const updateSelectedShapes = (
    updater: Partial<RectElement> | ((shape: RectElement) => Partial<RectElement>)
  ) => {
    if (selectedShapes.length === 0) return;
    useNotesStore.getState().updateElementsBatch(
      selectedShapes.map((shape) => ({
        id: shape.id,
        patch: typeof updater === 'function' ? updater(shape) : updater,
      })),
      true,
      paneTarget
    );
  };

  const imageBorderColors: Array<{ label: string; value: string | undefined }> = [
    { label: 'Default', value: undefined },
    { label: 'Red', value: '#EF4444' },
    { label: 'Amber', value: '#F59E0B' },
    { label: 'Green', value: '#10B981' },
    { label: 'Blue', value: '#3B82F6' },
    { label: 'Purple', value: '#8B5CF6' },
    { label: 'Gray', value: '#6B7280' },
  ];

  return (
    <div
      ref={menuRef}
      onWheel={e => e.stopPropagation()}
      data-canvas-context-menu="true"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{ left: position.left, top: position.top }}
      className="app-material fixed z-[10000] w-60 max-h-[calc(100vh-16px)] overflow-y-auto origin-top-left rounded-lg p-1 no-drag"
    >
      {element ? (
        <>
          {selectedPdfText && (
            <>
              <MenuItem icon={<Copy size={14} />} label="Copy selected text" shortcut={`${modKeyLabel()}C`} onClick={run(copySelectedPdfText)} />
              <Separator />
            </>
          )}
          <MenuItem icon={<Link2 size={14}/>} label="Copy as Embed"
            onClick={run(() => copyElements([selectionEmbed(paneTarget,element)]))}/>
          <MenuItem icon={<CornerUpRight size={14}/>} label="Embed in Section…"
            onClick={run(() => requestEmbed({card:selectionEmbed(paneTarget,element)}))}/>
          {used > 0 && <MenuItem icon={<Link2 size={14}/>} label={`Used in ${used} place${used===1?'':'s'}`}
            onClick={run(() => useUiStore.getState().setBacklinksPanelOpen(true, element.id))}/>}
          {element.type === 'pdf-page' && <MenuItem icon={<Scissors size={14}/>} label="Select page region"
            onClick={run(()=>window.dispatchEvent(new CustomEvent('notebook-select-region',{detail:{paneId,id:element.id}})))}/>}
          <Separator/>
          {onAskSelection && (
            <>
              <MenuItem icon={<Sparkles size={14} />} label="Ask" shortcut={`${altKeyLabel()}A`} onClick={run(onAskSelection)} />
              <Separator />
            </>
          )}

          {element.type === 'text' && (
            <>
              <MenuItem icon={<Pencil size={14} />} label="Edit note" onClick={run(handleEdit)} />
              <MenuItem
                icon={<Link2 size={14} />}
                label="Insert link ([[)"
                onClick={run(() => {
                  window.dispatchEvent(
                    new CustomEvent('notebook-insert-link', {
                      detail: { elementId: element.id, paneId },
                    })
                  );
                })}
              />
              <MenuItem icon={<Star size={14} />} label={element.favorite ? 'Remove favorite' : 'Add to favorites'} onClick={run(() => toggleNoteFlag('favorite'))} />
              <MenuItem icon={<Pin size={14} />} label={element.pinned ? 'Unpin note' : 'Pin note'} onClick={run(() => toggleNoteFlag('pinned'))} />
              <Separator />
            </>
          )}

          {element.type === 'arrow' && (
            <>
              <MenuItem
                icon={<Type size={14} />}
                label={element.label ? 'Edit label' : 'Add label'}
                onClick={run(() => {
                  useUiStore.getState().setSelectedId(element.id, paneId);
                  window.dispatchEvent(new CustomEvent('notebook-edit-arrow-label', { detail: { id: element.id, paneId } }));
                })}
              />
              <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Connector
              </div>
              <div className="grid grid-cols-3 gap-1 px-1.5 pb-1">
                {(
                  [
                    { id: 'curved', label: 'Curved', Icon: Spline },
                    { id: 'straight', label: 'Straight', Icon: Minus },
                    { id: 'orthogonal', label: 'Elbow', Icon: CornerDownRight },
                  ] as Array<{ id: ConnectorRouting; label: string; Icon: typeof Spline }>
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={run(() =>
                      updateSelectedArrows({
                        routing: id,
                        ...(id === 'curved' ? {} : { controlOffset: 0 }),
                      })
                    )}
                    className={`h-7 rounded-md flex items-center justify-center gap-1 text-[11px] font-medium transition cursor-pointer ${
                      (element.routing ?? 'curved') === id
                        ? 'bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    <Icon size={12} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-1 px-1.5 pb-1">
                {(['solid', 'dashed', 'dotted'] as ConnectorLineStyle[]).map((style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={run(() => updateSelectedArrows({ lineStyle: style }))}
                    className={`h-6 rounded-md text-[11px] font-medium capitalize transition cursor-pointer ${
                      (element.lineStyle ?? 'solid') === style
                        ? 'bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    {style}
                  </button>
                ))}
              </div>
              {selectedArrows.some((a) => a.startBinding || a.endBinding) && (
                <MenuItem
                  icon={<Unlink2 size={14} />}
                  label="Detach connection"
                  onClick={run(() => updateSelectedArrows({ startBinding: null, endBinding: null }))}
                />
              )}
              <Separator />
            </>
          )}

          {selectedImages.length > 0 && (() => {
            const firstImage = selectedImages[0];
            const activeRadius = Math.round(firstImage.borderRadius ?? 0);
            const activeBorderWidth = firstImage.borderWidth ?? 0;
            const activeBorderColor = firstImage.borderColor;
            const customColorValue = activeBorderColor ?? '#3B82F6';
            const radiusPresets: Array<{ label: string; value: number | 'full' }> = [
              { label: '0', value: 0 },
              { label: '12', value: 12 },
              { label: '24', value: 24 },
              { label: 'Full', value: 'full' },
            ];
            const widthPresets = [0, 2, 4, 8];

            return (
              <>
                <div className="px-3 py-1.5" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Corner radius
                    </span>
                    <span className="text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                      {activeRadius}px
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 mb-2.5">
                    {radiusPresets.map((preset) => {
                      const targetForFirst =
                        preset.value === 'full'
                          ? Math.round(Math.min(firstImage.width, firstImage.height) / 2)
                          : preset.value;
                      const isActive = Math.abs(activeRadius - targetForFirst) <= 1;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            updateSelectedImages((img) => ({
                              borderRadius:
                                preset.value === 'full'
                                  ? Math.round(Math.min(img.width, img.height) / 2)
                                  : preset.value,
                            }))
                          }
                          className={`px-1.5 py-1 rounded text-[11px] font-medium transition-colors ${
                            isActive
                              ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Border
                    </span>
                    <span className="text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                      {activeBorderWidth > 0 ? `${activeBorderWidth}px` : 'None'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 mb-2">
                    {widthPresets.map((w) => {
                      const isActive = activeBorderWidth === w;
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => updateSelectedImages({ borderWidth: w })}
                          className={`px-1.5 py-1 rounded text-[11px] font-medium transition-colors ${
                            isActive
                              ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                              : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700'
                          }`}
                        >
                          {w === 0 ? 'None' : `${w}px`}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    {imageBorderColors.map((swatch) => {
                      const isSelected =
                        activeBorderWidth > 0 && activeBorderColor === swatch.value;
                      return (
                        <button
                          key={swatch.label}
                          type="button"
                          title={swatch.label}
                          onClick={() =>
                            updateSelectedImages((img) => ({
                              borderColor: swatch.value,
                              borderWidth: img.borderWidth && img.borderWidth > 0 ? img.borderWidth : 2,
                            }))
                          }
                          className={`w-5 h-5 rounded-full border transition-transform hover:scale-110 ${
                            swatch.value === undefined
                              ? 'bg-neutral-900 dark:bg-neutral-100 border-black/20 dark:border-white/25'
                              : 'border-black/15 dark:border-white/20'
                          } ${isSelected ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-neutral-900' : ''}`}
                          style={swatch.value ? { backgroundColor: swatch.value } : undefined}
                        />
                      );
                    })}
                    <label
                      title="Custom border color"
                      className="relative w-5 h-5 rounded-full border border-black/15 dark:border-white/25 overflow-hidden cursor-pointer shrink-0"
                      style={{
                        background:
                          'conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)',
                      }}
                    >
                      <input
                        type="color"
                        value={customColorValue}
                        onChange={(e) => {
                          const nextColor = e.target.value;
                          updateSelectedImages((img) => ({
                            borderColor: nextColor,
                            borderWidth: img.borderWidth && img.borderWidth > 0 ? img.borderWidth : 2,
                          }));
                        }}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </label>
                  </div>
                </div>
                <Separator />
              </>
            );
          })()}

          {selectedShapes.length > 0 && (() => {
            const firstShape = selectedShapes[0];
            const activeKind = firstShape.shapeKind ?? 'rectangle';
            const activeLineStyle = firstShape.lineStyle ?? 'solid';
            const activeStrokeWidth = firstShape.strokeWidth;
            const activeRadius = Math.round(firstShape.radius ?? 12);
            const activeFillColor = firstShape.fillColor;
            const activeFillOpacity = firstShape.fillOpacity ?? 0.24;
            const showRadiusControls =
              activeKind === 'rectangle' || activeKind === 'callout';

            const strokeSwatches = [
              { label: 'Default', value: '' },
              { label: 'Red', value: '#EF4444' },
              { label: 'Amber', value: '#F59E0B' },
              { label: 'Green', value: '#16A34A' },
              { label: 'Blue', value: '#2563EB' },
              { label: 'Purple', value: '#7C3AED' },
            ];
            const fillSwatches: Array<{ label: string; value: string | undefined }> = [
              { label: 'Auto tint', value: undefined },
              { label: 'No fill', value: 'none' },
              { label: 'Red', value: '#EF4444' },
              { label: 'Amber', value: '#F59E0B' },
              { label: 'Green', value: '#16A34A' },
              { label: 'Blue', value: '#2563EB' },
              { label: 'Purple', value: '#7C3AED' },
            ];

            return (
              <>
                {selectedShapes.length === 1 && (
                  <MenuItem
                    icon={<Type size={14} />}
                    label={firstShape.label ? 'Edit label' : 'Add label'}
                    onClick={run(() => {
                      useUiStore.getState().setSelectedId(firstShape.id, paneId);
                      window.dispatchEvent(
                        new CustomEvent('notebook-edit-shape-label', {
                          detail: { id: firstShape.id, paneId },
                        })
                      );
                    })}
                  />
                )}
                <div className="px-2.5 py-1.5" onClick={(e) => e.stopPropagation()}>
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    Shape
                  </div>
                  <div className="grid grid-cols-5 gap-1 mb-2.5">
                    {SHAPE_CATALOG.map(({ kind, label }) => {
                      const isActive = activeKind === kind;
                      return (
                        <button
                          key={kind}
                          type="button"
                          title={label}
                          aria-label={label}
                          onClick={() => {
                            useUiStore.getState().setShapeDefaults({ shapeKind: kind });
                            updateSelectedShapes({ shapeKind: kind });
                          }}
                          className={`h-7 rounded-md flex items-center justify-center transition cursor-pointer ${
                            isActive
                              ? 'bg-black/[0.08] dark:bg-white/[0.12] text-[var(--ui-accent)]'
                              : 'text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <ShapeGlyph kind={kind} size={15} />
                        </button>
                      );
                    })}
                  </div>

                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Stroke
                    </span>
                    <div className="flex items-center gap-1">
                      {(['solid', 'dashed', 'dotted'] as ConnectorLineStyle[]).map((style) => (
                        <button
                          key={style}
                          type="button"
                          onClick={() => {
                            useUiStore.getState().setShapeDefaults({ lineStyle: style });
                            updateSelectedShapes({ lineStyle: style });
                          }}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium capitalize transition cursor-pointer ${
                            activeLineStyle === style
                              ? 'bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white'
                              : 'text-neutral-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          {style === 'dashed' ? 'Dash' : style === 'dotted' ? 'Dot' : 'Solid'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-1 mb-2">
                    {[0, 1.5, 2, 4, 6].map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => {
                          useUiStore.getState().setShapeDefaults({ rectStrokeWidth: w });
                          updateSelectedShapes({ strokeWidth: w });
                        }}
                        className={`py-1 rounded text-[10.5px] font-medium transition cursor-pointer ${
                          activeStrokeWidth === w
                            ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                            : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700'
                        }`}
                      >
                        {w === 0 ? 'None' : `${w}px`}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between gap-1 mb-2.5">
                    {strokeSwatches.map((swatch) => {
                      const isActive = (firstShape.color || '') === swatch.value;
                      return (
                        <button
                          key={swatch.label}
                          type="button"
                          title={swatch.label}
                          onClick={() => {
                            useUiStore.getState().setShapeDefaults({ color: swatch.value });
                            updateSelectedShapes({ color: swatch.value });
                          }}
                          className={`w-5 h-5 rounded-full border transition-transform hover:scale-110 cursor-pointer ${
                            swatch.value === ''
                              ? 'bg-neutral-900 dark:bg-neutral-100 border-black/20 dark:border-white/25'
                              : 'border-black/15 dark:border-white/20'
                          } ${isActive ? 'ring-2 ring-[var(--ui-accent)] ring-offset-1 dark:ring-offset-neutral-900' : ''}`}
                          style={swatch.value ? { backgroundColor: swatch.value } : undefined}
                        />
                      );
                    })}
                    <label
                      title="Custom stroke color"
                      className="relative w-5 h-5 rounded-full border border-black/15 dark:border-white/25 overflow-hidden cursor-pointer shrink-0"
                      style={{
                        background:
                          'conic-gradient(#ef4444, #f59e0b, #10b981, #3b82f6, #8b5cf6, #ef4444)',
                      }}
                    >
                      <input
                        type="color"
                        value={firstShape.color || '#2563EB'}
                        onChange={(e) => {
                          const c = e.target.value;
                          useUiStore.getState().setShapeDefaults({ color: c });
                          updateSelectedShapes({ color: c });
                        }}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </label>
                  </div>

                  {showRadiusControls && (
                    <>
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                          Corner radius
                        </span>
                        <span className="text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                          {activeRadius}px
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1 mb-2.5">
                        {[0, 8, 16, 28].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => {
                              useUiStore.getState().setShapeDefaults({ rectRadius: r });
                              updateSelectedShapes({ radius: r });
                            }}
                            className={`py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                              activeRadius === r
                                ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
                                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-700'
                            }`}
                          >
                            {r}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Fill
                    </span>
                    {activeFillColor && activeFillColor !== 'none' && (
                      <div className="flex items-center gap-1">
                        {[
                          { label: 'Tint', value: 0.24 },
                          { label: 'Solid', value: 0.88 },
                        ].map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => {
                              useUiStore.getState().setShapeDefaults({ fillOpacity: opt.value });
                              updateSelectedShapes({ fillOpacity: opt.value });
                            }}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition cursor-pointer ${
                              Math.abs(activeFillOpacity - opt.value) < 0.15
                                ? 'bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white'
                                : 'text-neutral-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    {fillSwatches.map((swatch) => {
                      const isActive = activeFillColor === swatch.value;
                      return (
                        <button
                          key={swatch.label}
                          type="button"
                          title={swatch.label}
                          onClick={() => {
                            useUiStore.getState().setShapeDefaults({ fillColor: swatch.value });
                            updateSelectedShapes({ fillColor: swatch.value });
                          }}
                          className={`w-5 h-5 rounded-full border transition-transform hover:scale-110 cursor-pointer flex items-center justify-center text-[9px] font-bold ${
                            swatch.value === undefined
                              ? 'bg-[var(--ui-selection)] text-[var(--ui-muted)] border-black/15 dark:border-white/25'
                              : swatch.value === 'none'
                              ? 'bg-transparent text-[var(--ui-muted)] border-black/20 dark:border-white/25'
                              : 'border-black/15 dark:border-white/20'
                          } ${isActive ? 'ring-2 ring-[var(--ui-accent)] ring-offset-1 dark:ring-offset-neutral-900' : ''}`}
                          style={
                            swatch.value && swatch.value !== 'none'
                              ? { backgroundColor: swatch.value }
                              : undefined
                          }
                        >
                          {swatch.value === undefined ? 'A' : swatch.value === 'none' ? '∅' : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Separator />
              </>
            );
          })()}

          <MenuItem icon={<Scissors size={14} />} label="Cut" shortcut={`${modKeyLabel()}X`} onClick={run(handleCut)} />
          <MenuItem
            icon={<Copy size={14} />}
            label="Copy"
            shortcut={`${modKeyLabel()}C`}
            onClick={run(() => copyElements(selection))}
          />
          <MenuItem
            icon={<Link2 size={14} />}
            label="Copy link"
            onClick={run(() => {
              if (!sectionId) return;
              void copyInternalLinkToClipboard(sectionId, element.id, getElementLabelPreview(element));
            })}
          />
          <MenuItem
            icon={<ClipboardPaste size={14} />}
            label="Paste here"
            disabled={!hasClipboard}
            onClick={run(() => void pasteFromClipboard({ anchor: element }, paneTarget))}
          />
          <MenuItem
            icon={<CopyPlus size={14} />}
            label="Duplicate"
            shortcut={`${modKeyLabel()}D`}
            onClick={run(() => duplicateElements(selection, paneTarget))}
          />

          {(canGroup || canUngroup || selectedGroupId || activeGroupId) && (
            <>
              <Separator />
              {canGroup && (
                <MenuItem
                  icon={<Group size={14} />}
                  label="Group"
                  shortcut={`${modKeyLabel()}G`}
                  onClick={run(() => groupSelection(selection, paneTarget))}
                />
              )}
              {canUngroup && (
                <MenuItem
                  icon={<Ungroup size={14} />}
                  label="Ungroup"
                  shortcut={`${shiftKeyLabel()}${modKeyLabel()}G`}
                  onClick={run(() => ungroupSelection(selection, paneTarget))}
                />
              )}
              {selectedGroupId && selectedGroupId !== activeGroupId && (
                <MenuItem
                  icon={<FolderOpen size={14} />}
                  label="Enter group"
                  shortcut="↵"
                  onClick={run(() => enterGroupFromElement(element, paneTarget))}
                />
              )}
              {activeGroupId && (
                <MenuItem
                  icon={<LogOut size={14} />}
                  label="Exit group"
                  shortcut="Esc"
                  onClick={run(handleExitGroup)}
                />
              )}
            </>
          )}

          <Separator />

          {canAlign && (
            <>
              <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Align
              </div>
              <div className="grid grid-cols-6 gap-0.5 px-1.5 pb-1">
                {alignButtons.map(({ kind, label, Icon }) => (
                  <button
                    key={kind}
                    type="button"
                    title={label}
                    aria-label={label}
                    onClick={run(() => alignSelection(kind, selection, paneTarget))}
                    className="h-7 rounded-md flex items-center justify-center text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition cursor-pointer"
                  >
                    <Icon size={13} />
                  </button>
                ))}
              </div>
              {canDistribute && (
                <>
                  <MenuItem
                    icon={<AlignHorizontalSpaceAround size={14} />}
                    label="Distribute horizontally"
                    onClick={run(() => distributeSelection('horizontal', selection, paneTarget))}
                  />
                  <MenuItem
                    icon={<AlignVerticalSpaceAround size={14} />}
                    label="Distribute vertically"
                    onClick={run(() => distributeSelection('vertical', selection, paneTarget))}
                  />
                </>
              )}
              <Separator />
            </>
          )}

          <MenuItem
            icon={<CornerUpRight size={14} />}
            label="Bring to front"
            onClick={run(() => bringElementsToFront(selection, paneTarget))}
          />
          <MenuItem
            icon={<CornerDownRight size={14} />}
            label="Send to back"
            onClick={run(() => sendElementsToBack(selection, paneTarget))}
          />

          {lockableSelection.length > 0 && (
            <>
              <Separator />
              {unlockedCount > 0 && (
                <MenuItem
                  icon={<Lock size={14} />}
                  label={lockableSelection.length > 1 ? `Lock ${lockableSelection.length} items` : 'Lock'}
                  onClick={run(() => setSelectionLocked(true))}
                />
              )}
              {lockedCount > 0 && (
                <MenuItem
                  icon={<Unlock size={14} />}
                  label={lockableSelection.length > 1 ? `Unlock ${lockableSelection.length} items` : 'Unlock'}
                  onClick={run(() => setSelectionLocked(false))}
                />
              )}
            </>
          )}

          <Separator />

          <MenuItem
            icon={<Trash2 size={14} />}
            label="Delete"
            shortcut="⌫"
            danger
            onClick={run(() => removeElements(selection, paneTarget))}
          />
        </>
      ) : (
        <>
          <MenuItem
            icon={<ClipboardPaste size={14} />}
            label="Paste"
            disabled={!hasClipboard}
            onClick={run(() => void pasteFromClipboard({ point: { x: canvasX, y: canvasY } }, paneTarget))}
          />
          <MenuItem
            icon={<MousePointer2 size={14} />}
            label="Select all"
            shortcut={`${modKeyLabel()}A`}
            disabled={activeElementCount === 0}
            onClick={run(handleSelectAll)}
          />
          <MenuItem
            icon={<Pencil size={14} />}
            label="New note here"
            onClick={run(() => onCreateNote(canvasX, canvasY))}
          />
          <MenuItem
            icon={<MicrophoneIcon size={14} />}
            label="Record audio note here"
            onClick={run(() => {
              window.dispatchEvent(
                new CustomEvent('notebook-record-audio', {
                  detail: { x: canvasX, y: canvasY, target: paneTarget },
                })
              );
            })}
          />

          <Separator />

          <MenuItem
            icon={<RotateCcw size={14} />}
            label="Reset view"
            shortcut={`${modKeyLabel()}0`}
            onClick={run(() => useNotesStore.getState().resetViewport(paneTarget))}
          />
        </>
      )}
    </div>
  );
};
