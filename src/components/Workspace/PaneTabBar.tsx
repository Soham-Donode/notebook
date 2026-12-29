import { type FC, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  FileMarkdown,
  FileText,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  PanelLeft,
  X,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { copyInternalLinkToClipboard } from '../../utils/linkNavigation';
import { documentFormatIconClass } from '../../utils/documentFile';
import { modKeyLabel, shiftKeyLabel } from '../../utils/platform';
import type { EditorLeafNode, SectionTab } from '../../types';
import { getActiveTab } from '../../utils/editorLayout';
import { PaneSectionActions } from './PaneSectionActions';

const ZOOM_PERCENTAGES = [25, 50, 75, 100, 125, 150, 200, 250, 300];

const SplitRightIcon: FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <line x1="8" y1="2.5" x2="8" y2="13.5" />
  </svg>
);

const SplitDownIcon: FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.4"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="2" y="2.5" width="12" height="11" rx="2" />
    <line x1="2" y1="8" x2="14" y2="8" />
  </svg>
);

interface PaneTabBarProps {
  pane: EditorLeafNode;
  isActivePane: boolean;
  isTopLeftPane: boolean;
  leafCount: number;
  isMaximized: boolean;
  hasMultipleNotebooksInWorkspace: boolean;
  onGoToLibrary: () => void;
  onPageSettingsClick: (notebookId: string, sectionId: string) => void;
  onExportPdfClick: (notebookId: string, sectionId: string) => void;
}

export const PaneTabBar: FC<PaneTabBarProps> = ({
  pane,
  isActivePane,
  isTopLeftPane,
  leafCount,
  isMaximized,
  hasMultipleNotebooksInWorkspace,
  onGoToLibrary,
  onPageSettingsClick,
  onExportPdfClick,
}) => {
  const notebooks = useNotesStore((s) => s.notebooks);
  const activateTabInPane = useNotesStore((s) => s.activateTabInPane);
  const closeTab = useNotesStore((s) => s.closeTab);
  const closeOtherTabs = useNotesStore((s) => s.closeOtherTabs);
  const closePane = useNotesStore((s) => s.closePane);
  const openSectionInSplit = useNotesStore((s) => s.openSectionInSplit);
  const toggleMaximizePane = useNotesStore((s) => s.toggleMaximizePane);
  const setZoomLevel = useNotesStore((s) => s.setZoomLevel);
  const setPaneTabFitMode = useNotesStore((s) => s.setPaneTabFitMode);

  const isSidebarOpen = useUiStore((s) => s.isSidebarOpen);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);
  const editorDrag = useUiStore((s) => s.editorDrag);
  const setEditorDrag = useUiStore((s) => s.setEditorDrag);

  const activeTab = getActiveTab(pane);
  const activeNotebook = activeTab
    ? notebooks.find((n) => n.id === activeTab.notebookId)
    : undefined;
  const activeSection = activeNotebook?.sections.find((s) => s.id === activeTab?.sectionId);

  const [tabMenu, setTabMenu] = useState<{
    tab: SectionTab;
    x: number;
    y: number;
  } | null>(null);
  const [hoveredTabIdx, setHoveredTabIdx] = useState<number | null>(null);
  const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  const cancelThresholdRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelThresholdRef.current?.(), []);

  useEffect(() => {
    const el = tabsScrollRef.current;
    if (!el) return;
    const updateEdges = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setScrollEdges((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right }
      );
    };
    updateEdges();
    const ro = new ResizeObserver(updateEdges);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', updateEdges, { passive: true });
    window.addEventListener('resize', updateEdges);
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', updateEdges);
      window.removeEventListener('resize', updateEdges);
    };
  }, [pane.tabs.length]);

  // Keep the newly activated tab smoothly visible inside a crowded tab strip
  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container || !activeTab?.id) return;
    const activeEl = container.querySelector<HTMLElement>(
      `[data-tab-id="${CSS.escape(activeTab.id)}"]`
    );
    activeEl?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, [activeTab?.id]);

  useEffect(() => {
    if (!tabMenu) return;
    const closeOnOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTabMenu(null);
      }
    };
    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabMenu(null);
    };
    window.addEventListener('mousedown', closeOnOutside);
    window.addEventListener('keydown', closeOnEsc);
    return () => {
      window.removeEventListener('mousedown', closeOnOutside);
      window.removeEventListener('keydown', closeOnEsc);
    };
  }, [tabMenu]);

  const tabMeta = useMemo(() => {
    return pane.tabs.map((tab) => {
      const nb = notebooks.find((n) => n.id === tab.notebookId);
      const sec = nb?.sections.find((s) => s.id === tab.sectionId);
      return {
        tab,
        notebookName: nb?.name ?? 'Notebook',
        sectionName: sec?.name ?? 'Section',
        kind: sec?.kind ?? 'canvas',
        documentFormat: sec?.documentConfig?.format,
      };
    });
  }, [pane.tabs, notebooks]);

  const startDragThreshold = (
    e: React.PointerEvent,
    payload: Omit<
      NonNullable<typeof editorDrag>,
      'pointerId' | 'initialX' | 'initialY' | 'targetPaneId' | 'dropZone' | 'tabBarTargetPaneId' | 'tabBarInsertIndex'
    >,
    onClick?: () => void
  ) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    cancelThresholdRef.current?.();
    const cleanup = () => {
      cancelThresholdRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', cleanup);
    };

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
      cleanup();
      setEditorDrag({
        ...payload,
        pointerId,
        initialX: moveEv.clientX,
        initialY: moveEv.clientY,
        targetPaneId: null,
        dropZone: null,
        tabBarTargetPaneId: null,
        tabBarInsertIndex: null,
      });
    };

    const onUp = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      cleanup();
      if (upEv.type === 'pointerup') onClick?.();
    };

    cancelThresholdRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', cleanup);
  };

  const zoomPercent = Math.round((activeTab?.viewport.zoom ?? 1) * 100);
  const isA4Section = activeSection?.kind === 'a4-pages';
  const isMarkdownSection = activeSection?.kind === 'markdown';
  const isDocumentSection = activeSection?.kind === 'document';
  const a4FitMode = activeTab?.fitMode ?? activeSection?.a4Config?.fitMode ?? 'manual';
  const zoomSelectValue =
    isA4Section && a4FitMode !== 'manual' ? a4FitMode : String(zoomPercent);

  const showInsertIndicator =
    editorDrag?.kind === 'tab' &&
    editorDrag.tabBarTargetPaneId === pane.id &&
    editorDrag.tabBarInsertIndex !== null;

  const canCloseTab = pane.tabs.length > 1 || leafCount > 1;
  const activeTabIdx = tabMeta.findIndex((item) => item.tab.id === activeTab?.id);
  const utilityBtn = 'pane-utility-btn';

  const scrollMaskClass =
    scrollEdges.left && scrollEdges.right
      ? 'pane-tabs-mask-both'
      : scrollEdges.left
      ? 'pane-tabs-mask-left'
      : scrollEdges.right
      ? 'pane-tabs-mask-right'
      : '';

  return (
    <div
      data-pane-tabbar={pane.id}
      data-top-left-pane={isTopLeftPane ? 'true' : undefined}
      className="pane-tab-bar relative flex shrink-0 items-center justify-between gap-1 select-none"
    >
      {/* Subtle active-pane top hairline in multi-pane mode */}
      {leafCount > 1 && isActivePane && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-[var(--ui-accent)]/55"
        />
      )}

      {/* Merged Sidebar & Library navigation controls on the top-left pane */}
      {isTopLeftPane && (
        <div className="no-drag flex shrink-0 items-center gap-0.5 pr-1">
          <button
            type="button"
            id="open-notebook-sidebar"
            className={`${utilityBtn} ${isSidebarOpen ? 'pane-utility-btn-active' : ''}`}
            title={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            aria-label={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            aria-pressed={isSidebarOpen}
            aria-controls="notebook-sidebar"
            onClick={toggleSidebar}
          >
            <PanelLeft size={14.5} />
          </button>
          <button
            type="button"
            className={utilityBtn}
            title="Back to Library"
            aria-label="Back to Library"
            onClick={onGoToLibrary}
          >
            <ArrowLeft size={14.5} />
          </button>
          <span aria-hidden="true" className="pane-bar-divider mx-1" />
        </div>
      )}

      {/* Tabs strip + draggable empty pane header space */}
      <div
        ref={tabsScrollRef}
        onWheel={(e) => {
          const el = tabsScrollRef.current;
          if (!el || el.scrollWidth <= el.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            el.scrollLeft += e.deltaY;
          }
        }}
        onMouseLeave={() => setHoveredTabIdx(null)}
        className={`pane-tabs-scroll flex min-w-0 flex-1 items-center gap-0.5 self-stretch overflow-x-auto scrollbar-none px-1 ${scrollMaskClass}`}
      >
        {tabMeta.map(({ tab, notebookName, sectionName, kind, documentFormat }, idx) => {
          const isActive = tab.id === activeTab?.id;
          const isBeingDragged =
            editorDrag?.kind === 'tab' &&
            editorDrag.sourcePaneId === pane.id &&
            editorDrag.tabId === tab.id;
          const showNbPrefix =
            hasMultipleNotebooksInWorkspace || tab.notebookId !== activeNotebook?.id;
          const nextIsActiveOrHovered =
            idx + 1 === activeTabIdx || idx + 1 === hoveredTabIdx;
          const showDivider =
            idx < tabMeta.length - 1 &&
            !isActive &&
            idx !== hoveredTabIdx &&
            !nextIsActiveOrHovered;

          return (
            <div key={tab.id} className="relative flex shrink-0 items-center">
              {showInsertIndicator && editorDrag.tabBarInsertIndex === idx && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -left-0.5 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[var(--ui-accent)] z-20"
                />
              )}
              <div
                role="tab"
                aria-selected={isActive}
                data-tab-id={tab.id}
                data-tab-index={idx}
                title={`${notebookName} — ${sectionName}`}
                onMouseEnter={() => setHoveredTabIdx(idx)}
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('[data-tab-close]')) return;
                  if (e.button === 1 && canCloseTab) {
                    e.preventDefault();
                    closeTab(pane.id, tab.id);
                    return;
                  }
                  startDragThreshold(
                    e,
                    {
                      kind: 'tab',
                      sourcePaneId: pane.id,
                      tabId: tab.id,
                      label: sectionName,
                      sectionKind: kind,
                      documentFormat,
                      notebookName,
                    },
                    () => activateTabInPane(pane.id, tab.id)
                  );
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  activateTabInPane(pane.id, tab.id);
                  setTabMenu({ tab, x: e.clientX, y: e.clientY });
                }}
                className={`pane-tab no-drag group/tab relative flex cursor-pointer items-center gap-1.5 pl-2.5 pr-1.5 text-[12px] ${
                  isBeingDragged ? 'opacity-40' : ''
                }`}
              >
                <span className="pane-tab-icon shrink-0">
                  {kind === 'markdown' ? (
                    <FileMarkdown size={13} />
                  ) : kind === 'document' ? (
                    <FileText size={13} className={documentFormatIconClass(documentFormat)} />
                  ) : kind === 'a4-pages' ? (
                    <FileText size={13} />
                  ) : (
                    <Layers size={13} />
                  )}
                </span>
                <span className="pane-tab-label truncate">{sectionName}</span>
                {showNbPrefix && (
                  <span className="pane-tab-nb hidden md:inline truncate">
                    {notebookName}
                  </span>
                )}
                {canCloseTab && (
                  <button
                    type="button"
                    data-tab-close
                    aria-label={`Close ${sectionName}`}
                    title="Close tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(pane.id, tab.id);
                    }}
                    className={`pane-tab-close ${
                      isActive
                        ? 'opacity-65 hover:opacity-100'
                        : 'opacity-0 group-hover/tab:opacity-75 hover:!opacity-100'
                    }`}
                  >
                    <X size={10} strokeWidth={2.2} />
                  </button>
                )}
              </div>
              <span
                aria-hidden="true"
                className="pane-tab-divider"
                data-visible={showDivider ? 'true' : undefined}
              />
              {showInsertIndicator &&
                idx === tabMeta.length - 1 &&
                editorDrag.tabBarInsertIndex === tabMeta.length && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -right-0.5 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[var(--ui-accent)] z-20"
                  />
                )}
            </div>
          );
        })}

        {/* Empty area after tabs: drag to rearrange pane (or drag window in single-pane), double-click to maximize/restore */}
        <div
          className={`h-7 min-w-[20px] flex-1 ${leafCount === 1 ? 'drag-region' : ''}`}
          data-tauri-drag-region={leafCount === 1 ? '' : undefined}
          onDoubleClick={() => {
            if (leafCount > 1) toggleMaximizePane(pane.id);
          }}
          onPointerDown={(e) => {
            if (leafCount <= 1 || !activeTab) return;
            startDragThreshold(e, {
              kind: 'pane',
              sourcePaneId: pane.id,
              label: activeSection?.name ?? 'Pane',
              sectionKind: activeSection?.kind ?? 'canvas',
              notebookName: activeNotebook?.name,
            });
          }}
        />
      </div>

      {/* Compact per-pane utility controls */}
      <div className="no-drag flex shrink-0 items-center gap-0.5 pl-1">
        {activeSection && activeTab && !isMarkdownSection && !isDocumentSection && (
          <div className="relative mr-0.5 flex-none" title="Pane zoom percentage">
            <span
              aria-hidden="true"
              className="inline-flex h-6 min-w-[40px] items-center justify-center rounded-md px-1.5 text-[11px] font-medium tabular-nums text-[var(--ui-muted)] transition pointer-events-none"
            >
              {zoomPercent}%
            </span>
            <select
              aria-label="Pane zoom percentage"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              value={zoomSelectValue}
              onChange={(event) => {
                const val = event.target.value;
                if (val === 'fit-width' || val === 'fit-page') {
                  window.dispatchEvent(
                    new CustomEvent('notebook-a4-fit', { detail: { mode: val, paneId: pane.id } })
                  );
                  return;
                }
                if (isA4Section) {
                  setPaneTabFitMode(pane.id, activeTab.id, 'manual');
                }
                setZoomLevel(Number(val) / 100, {
                  paneId: pane.id,
                  tabId: activeTab.id,
                  notebookId: activeTab.notebookId,
                  sectionId: activeTab.sectionId,
                });
              }}
            >
              {isA4Section && (
                <>
                  <option value="fit-width">Fit Width ({zoomPercent}%)</option>
                  <option value="fit-page">Fit Page</option>
                </>
              )}
              {(ZOOM_PERCENTAGES.includes(zoomPercent)
                ? ZOOM_PERCENTAGES
                : [...ZOOM_PERCENTAGES, zoomPercent].sort((a, b) => a - b)
              ).map((percent) => (
                <option key={percent} value={String(percent)}>
                  {percent}%
                </option>
              ))}
            </select>
          </div>
        )}

        {activeTab && (
          <>
            <button
              type="button"
              title={`Split Right (${modKeyLabel()}\\)`}
              aria-label="Split Right"
              onClick={() =>
                openSectionInSplit(activeTab.notebookId, activeTab.sectionId, 'right', pane.id)
              }
              className={utilityBtn}
            >
              <SplitRightIcon size={13.5} />
            </button>
            <button
              type="button"
              title={`Split Down (${shiftKeyLabel()}${modKeyLabel()}\\)`}
              aria-label="Split Down"
              onClick={() =>
                openSectionInSplit(activeTab.notebookId, activeTab.sectionId, 'bottom', pane.id)
              }
              className={utilityBtn}
            >
              <SplitDownIcon size={13.5} />
            </button>
          </>
        )}

        {(leafCount > 1 || isMaximized) && (
          <button
            type="button"
            title={isMaximized ? 'Restore Pane' : 'Maximize Pane'}
            aria-label={isMaximized ? 'Restore Pane' : 'Maximize Pane'}
            onClick={() => toggleMaximizePane(pane.id)}
            className={utilityBtn}
          >
            {isMaximized ? <Minimize2 size={12.5} /> : <Maximize2 size={12.5} />}
          </button>
        )}

        {leafCount > 1 && (
          <button
            type="button"
            title="Close Pane"
            aria-label="Close Pane"
            onClick={() => closePane(pane.id)}
            className={utilityBtn}
          >
            <X size={13} />
          </button>
        )}

        {isActivePane && activeSection && activeTab && (
          <>
            <span aria-hidden="true" className="pane-bar-divider mx-1" />
            <PaneSectionActions
              paneId={pane.id}
              tabId={activeTab.id}
              notebookId={activeTab.notebookId}
              section={activeSection}
              buttonClassName={utilityBtn}
              onPageSettingsClick={() =>
                onPageSettingsClick(activeTab.notebookId, activeTab.sectionId)
              }
              onExportPdfClick={() =>
                onExportPdfClick(activeTab.notebookId, activeTab.sectionId)
              }
            />
          </>
        )}
      </div>

      {/* Tab Right-Click Context Menu */}
      {tabMenu && (
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: Math.min(tabMenu.x, window.innerWidth - 190),
            top: Math.min(tabMenu.y, window.innerHeight - 210),
          }}
          className="app-material z-[9999] w-44 rounded-xl p-1 text-xs shadow-2xl animate-fade-in"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => {
              const t = tabMenu.tab;
              setTabMenu(null);
              openSectionInSplit(t.notebookId, t.sectionId, 'right', pane.id);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
          >
            <SplitRightIcon size={13} />
            <span>Open to the Right</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const t = tabMenu.tab;
              setTabMenu(null);
              openSectionInSplit(t.notebookId, t.sectionId, 'bottom', pane.id);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
          >
            <SplitDownIcon size={13} />
            <span>Open Below</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const t = tabMenu.tab;
              setTabMenu(null);
              void copyInternalLinkToClipboard(t.sectionId, undefined, undefined);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
          >
            <Link2 size={13} />
            <span>Copy Link</span>
          </button>
          <div className="my-1 border-t border-[var(--ui-line)]" />
          {canCloseTab && (
            <button
              type="button"
              onClick={() => {
                const tid = tabMenu.tab.id;
                setTabMenu(null);
                closeTab(pane.id, tid);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
            >
              <X size={13} />
              <span>Close Tab</span>
            </button>
          )}
          {pane.tabs.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const tid = tabMenu.tab.id;
                setTabMenu(null);
                closeOtherTabs(pane.id, tid);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
            >
              <span className="w-[13px]" />
              <span>Close Other Tabs</span>
            </button>
          )}
          {leafCount > 1 && (
            <button
              type="button"
              onClick={() => {
                setTabMenu(null);
                closePane(pane.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              <X size={13} />
              <span>Close Pane</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
