import { type FC, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { FileMarkdown, FileText, Layers } from '../Common/Icons';
import { TOOLBAR_TOOLS, useSettingsStore } from '../../store/useSettingsStore';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { documentFormatIconClass } from '../../utils/documentFile';
import type { PaneDropZone } from '../../types';
import { findLeaf, getAllLeaves } from '../../utils/editorLayout';
import { EditorPane } from './EditorPane';
import { SplitContainer } from './SplitContainer';

interface EditorWorkspaceProps {
  renderTools: (docked: boolean) => ReactNode;
  onDoubleClickCanvas: (
    canvasX: number,
    canvasY: number,
    target?: { notebookId: string; sectionId: string; paneId: string }
  ) => void;
  onPageSettingsClick: (notebookId: string, sectionId: string) => void;
  onExportPdfClick: (notebookId: string, sectionId: string) => void;
  onGoToLibrary: () => void;
}

const EDGE_THRESHOLD = 0.28;

function resolvePaneDropZone(rect: DOMRect, clientX: number, clientY: number): PaneDropZone {
  const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
  const dLeft = nx;
  const dRight = 1 - nx;
  const dTop = ny;
  const dBottom = 1 - ny;
  const minDist = Math.min(dLeft, dRight, dTop, dBottom);
  if (minDist > EDGE_THRESHOLD) return 'center';
  if (minDist === dLeft) return 'left';
  if (minDist === dRight) return 'right';
  if (minDist === dTop) return 'top';
  return 'bottom';
}

export const EditorWorkspace: FC<EditorWorkspaceProps> = ({
  renderTools,
  onDoubleClickCanvas,
  onPageSettingsClick,
  onExportPdfClick,
  onGoToLibrary,
}) => {
  const editorLayout = useNotesStore((s) => s.editorLayout);
  const editorDrag = useUiStore((s) => s.editorDrag);
  const ghostRef = useRef<HTMLDivElement>(null);
  const position = useSettingsStore(state => state.toolbarPosition);
  const hasTools = useSettingsStore(state => state.hiddenToolbarTools.length < TOOLBAR_TOOLS.length);
  const activeSectionKind = useNotesStore((s) => {
    const nb = s.notebooks.find((n) => n.id === s.activeNotebookId);
    return nb?.sections.find((sec) => sec.id === s.activeSectionId)?.kind;
  });
  const showCanvasTools =
    hasTools && activeSectionKind !== 'markdown' && activeSectionKind !== 'document';

  const leaves = useMemo(() => getAllLeaves(editorLayout.root), [editorLayout.root]);
  const leafCount = leaves.length;

  const hasMultipleNotebooksInWorkspace = useMemo(() => {
    const nbIds = new Set<string>();
    for (const leaf of leaves) {
      for (const tab of leaf.tabs) {
        nbIds.add(tab.notebookId);
        if (nbIds.size > 1) return true;
      }
    }
    return false;
  }, [leaves]);

  const maximizedPane = useMemo(() => {
    if (!editorLayout.maximizedPaneId || leafCount <= 1) return null;
    return findLeaf(editorLayout.root, editorLayout.maximizedPaneId);
  }, [editorLayout.root, editorLayout.maximizedPaneId, leafCount]);
  const docked = showCanvasTools && leafCount > 1 && !maximizedPane;

  const topLeftPaneId = useMemo(() => {
    let cur = editorLayout.root;
    while (cur && cur.type === 'split') {
      cur = cur.children[0] ?? null;
    }
    return cur?.type === 'leaf' ? cur.id : null;
  }, [editorLayout.root]);

  useEffect(() => {
    if (!editorDrag) return;

    const updateGhost = (x: number, y: number) => {
      if (ghostRef.current) {
        ghostRef.current.style.transform = `translate(${x + 12}px, ${y + 12}px)`;
      }
    };
    updateGhost(editorDrag.initialX, editorDrag.initialY);
    document.body.style.cursor = 'grabbing';

    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== editorDrag.pointerId) return;
      updateGhost(e.clientX, e.clientY);

      const currentDrag = useUiStore.getState().editorDrag;
      if (!currentDrag) return;
      const layout = useNotesStore.getState().editorLayout;
      const hitElements = document.elementsFromPoint(e.clientX, e.clientY);

      let nextTargetPaneId: string | null = null;
      let nextDropZone: PaneDropZone | null = null;
      let nextTabBarPaneId: string | null = null;
      let nextTabInsertIndex: number | null = null;

      if (currentDrag.kind === 'tab') {
        const tabBarEl = hitElements.find((el): el is HTMLElement =>
          el instanceof HTMLElement && Boolean(el.dataset.paneTabbar)
        );
        if (tabBarEl?.dataset.paneTabbar) {
          nextTabBarPaneId = tabBarEl.dataset.paneTabbar;
          const tabNodes = Array.from(tabBarEl.querySelectorAll<HTMLElement>('[data-tab-id]'));
          let insertAt = tabNodes.length;
          for (let i = 0; i < tabNodes.length; i++) {
            const rect = tabNodes[i].getBoundingClientRect();
            if (e.clientX < rect.left + rect.width / 2) {
              insertAt = i;
              break;
            }
          }
          nextTabInsertIndex = insertAt;
        }
      }

      if (!nextTabBarPaneId) {
        const paneEl = hitElements.find((el): el is HTMLElement =>
          el instanceof HTMLElement && Boolean(el.dataset.paneId)
        );
        const hitPaneId = paneEl?.dataset.paneId ?? null;
        if (paneEl && hitPaneId) {
          const bodyEl =
            paneEl.querySelector<HTMLElement>('[data-pane-body]') ?? paneEl;
          const zone = resolvePaneDropZone(
            bodyEl.getBoundingClientRect(),
            e.clientX,
            e.clientY
          );

          if (currentDrag.kind === 'tab') {
            const sourceLeaf = findLeaf(layout.root, currentDrag.sourcePaneId);
            const isSoleTabSelf =
              hitPaneId === currentDrag.sourcePaneId && (sourceLeaf?.tabs.length ?? 0) <= 1;
            if (!isSoleTabSelf && !(hitPaneId === currentDrag.sourcePaneId && zone === 'center')) {
              nextTargetPaneId = hitPaneId;
              nextDropZone = zone;
            }
          } else if (hitPaneId !== currentDrag.sourcePaneId) {
            nextTargetPaneId = hitPaneId;
            nextDropZone = zone;
          }
        }
      }

      if (
        currentDrag.targetPaneId !== nextTargetPaneId ||
        currentDrag.dropZone !== nextDropZone ||
        currentDrag.tabBarTargetPaneId !== nextTabBarPaneId ||
        currentDrag.tabBarInsertIndex !== nextTabInsertIndex
      ) {
        useUiStore.getState().setEditorDrag({
          ...currentDrag,
          targetPaneId: nextTargetPaneId,
          dropZone: nextDropZone,
          tabBarTargetPaneId: nextTabBarPaneId,
          tabBarInsertIndex: nextTabInsertIndex,
        });
      }
    };

    const cancel = () => {
      const ui = useUiStore.getState();
      if (ui.editorDrag?.pointerId === editorDrag.pointerId) ui.setEditorDrag(null);
    };
    const onCancel = (e: PointerEvent) => {
      if (e.pointerId === editorDrag.pointerId) cancel();
    };

    const finish = (e: PointerEvent) => {
      if (e.pointerId !== editorDrag.pointerId) return;
      onMove(e);
      const currentDrag = useUiStore.getState().editorDrag;
      useUiStore.getState().setEditorDrag(null);
      if (!currentDrag) return;

      const store = useNotesStore.getState();
      if (currentDrag.kind === 'tab' && currentDrag.tabId) {
        if (currentDrag.tabBarTargetPaneId) {
          store.moveTabToPane(
            currentDrag.sourcePaneId,
            currentDrag.tabId,
            currentDrag.tabBarTargetPaneId,
            currentDrag.tabBarInsertIndex ?? undefined
          );
        } else if (currentDrag.targetPaneId && currentDrag.dropZone) {
          store.moveTabToSplit(
            currentDrag.sourcePaneId,
            currentDrag.tabId,
            currentDrag.targetPaneId,
            currentDrag.dropZone
          );
        }
      } else if (
        currentDrag.kind === 'pane' &&
        currentDrag.targetPaneId &&
        currentDrag.dropZone
      ) {
        store.movePaneToSplit(
          currentDrag.sourcePaneId,
          currentDrag.targetPaneId,
          currentDrag.dropZone
        );
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        useUiStore.getState().setEditorDrag(null);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.body.style.cursor = '';
      cancel();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [editorDrag?.pointerId]);

  return (
    <div
      className="workspace-editor-layout"
      data-tools-placement={!showCanvasTools ? 'hidden' : docked ? 'docked' : 'floating'}
      data-toolbar-position={position}
    >
      {showCanvasTools && !docked && (
        <div className="board-controls">
          {renderTools(false)}
        </div>
      )}

      <div id="canvas-work-area" className="workspace-editor-stage">
        {maximizedPane ? (
          <EditorPane
            pane={maximizedPane}
            isActivePane={maximizedPane.id === editorLayout.activePaneId}
            isTopLeftPane
            leafCount={leafCount}
            isMaximized
            hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
            onDoubleClickCanvas={onDoubleClickCanvas}
            onPageSettingsClick={onPageSettingsClick}
            onExportPdfClick={onExportPdfClick}
            onGoToLibrary={onGoToLibrary}
          />
        ) : editorLayout.root ? (
          <SplitContainer
            node={editorLayout.root}
            activePaneId={editorLayout.activePaneId}
            topLeftPaneId={topLeftPaneId}
            isTopEdge
            isRightEdge
            maximizedPaneId={editorLayout.maximizedPaneId}
            leafCount={leafCount}
            hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
            onDoubleClickCanvas={onDoubleClickCanvas}
            onPageSettingsClick={onPageSettingsClick}
            onExportPdfClick={onExportPdfClick}
            onGoToLibrary={onGoToLibrary}
          />
        ) : (
          <div className="flex w-full items-center justify-center text-xs text-[var(--ui-muted)]">No section open</div>
        )}

        {editorDrag && (
          <div
            ref={ghostRef}
            aria-hidden="true"
            className="app-material pointer-events-none fixed left-0 top-0 z-[9999] flex max-w-[220px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--ui-ink)] shadow-2xl"
          >
            {editorDrag.sectionKind === 'markdown' ? (
              <FileMarkdown size={12.5} className="shrink-0 opacity-75" />
            ) : editorDrag.sectionKind === 'document' ? (
              <FileText
                size={12.5}
                className={`shrink-0 opacity-85 ${documentFormatIconClass(editorDrag.documentFormat)}`}
              />
            ) : editorDrag.sectionKind === 'a4-pages' ? (
              <FileText size={12.5} className="shrink-0 opacity-75" />
            ) : (
              <Layers size={12.5} className="shrink-0 opacity-75" />
            )}
            <span className="truncate">{editorDrag.label}</span>
            {editorDrag.notebookName && (
              <span className="truncate text-[10px] text-[var(--ui-muted)]">
                · {editorDrag.notebookName}
              </span>
            )}
          </div>
        )}
      </div>

      {docked && (
        <aside aria-label="Workspace tools" className="split-tools-rail">
          {renderTools(true)}
        </aside>
      )}
    </div>
  );
};
