import { type FC, useEffect, useMemo, useRef } from 'react';
import { NotebookPen } from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import type { EditorLeafNode, PaneDropZone } from '../../types';
import { copyPaneSelection } from '../../utils/elementActions';
import { startSplitEmbedDrag } from '../../utils/embedActions';
import { getActiveTab } from '../../utils/editorLayout';
import { Canvas } from '../Canvas/Canvas';
import { A4Workspace } from '../Canvas/A4Workspace';
import { CanvasElements } from '../Canvas/CanvasElements';
import { MarkdownWorkspace } from '../Markdown/MarkdownWorkspace';
import { DocumentViewerWorkspace } from '../Document/DocumentViewerWorkspace';
import { PaneProvider, type PaneContextValue } from './PaneContext';
import { PaneTabBar } from './PaneTabBar';

interface EditorPaneProps {
  pane: EditorLeafNode;
  isActivePane: boolean;
  isTopLeftPane: boolean;
  isTopRightEdge?: boolean;
  isBelowRightEdge?: boolean;
  leafCount: number;
  isMaximized: boolean;
  hasMultipleNotebooksInWorkspace: boolean;
  onDoubleClickCanvas: (
    canvasX: number,
    canvasY: number,
    target?: { notebookId: string; sectionId: string; paneId: string }
  ) => void;
  onPageSettingsClick: (notebookId: string, sectionId: string) => void;
  onExportPdfClick: (notebookId: string, sectionId: string) => void;
  onGoToLibrary: () => void;
}

const DROP_ZONE_STYLES: Record<PaneDropZone, string> = {
  left: 'inset-y-2 left-2 right-1/2',
  right: 'inset-y-2 left-1/2 right-2',
  top: 'inset-x-2 top-2 bottom-1/2',
  bottom: 'inset-x-2 top-1/2 bottom-2',
  center: 'inset-2',
};

export const EditorPane: FC<EditorPaneProps> = ({
  pane,
  isActivePane,
  isTopLeftPane,
  isTopRightEdge = false,
  isBelowRightEdge = false,
  leafCount,
  isMaximized,
  hasMultipleNotebooksInWorkspace,
  onDoubleClickCanvas,
  onPageSettingsClick,
  onExportPdfClick,
  onGoToLibrary,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeTab = getActiveTab(pane);

  const section = useNotesStore((state) => {
    if (!activeTab) return undefined;
    const nb = state.notebooks.find((n) => n.id === activeTab.notebookId);
    return nb?.sections.find((s) => s.id === activeTab.sectionId);
  });

  const activeTool = useUiStore((state) => state.activeTool);
  const dropZone = useUiStore((state) =>
    state.editorDrag?.targetPaneId === pane.id ? state.editorDrag.dropZone : null
  );

  const activatePane = () => {
    if (!isActivePane) {
      useNotesStore.getState().setActivePane(pane.id);
    }
  };

  const contextValue = useMemo<PaneContextValue>(
    () => ({
      paneId: pane.id,
      tabId: activeTab?.id ?? '',
      notebookId: activeTab?.notebookId ?? '',
      sectionId: activeTab?.sectionId ?? '',
      isActivePane,
      containerRef,
    }),
    [pane.id, activeTab?.id, activeTab?.notebookId, activeTab?.sectionId, isActivePane]
  );

  useEffect(() => {
    if (!isActivePane || !activeTab) return;
    const target = { paneId: pane.id, tabId: activeTab.id, notebookId: activeTab.notebookId, sectionId: activeTab.sectionId };
    const onCopy = (event: ClipboardEvent) => {
      if (!document.querySelector('dialog[open]')) copyPaneSelection(event, target, containerRef.current);
    };
    window.addEventListener('copy', onCopy);
    return () => window.removeEventListener('copy', onCopy);
  }, [activeTab, isActivePane, pane.id]);

  const handlePaneDoubleClick = (canvasX: number, canvasY: number) => {
    if (!activeTab) return;
    onDoubleClickCanvas(canvasX, canvasY, {
      notebookId: activeTab.notebookId,
      sectionId: activeTab.sectionId,
      paneId: pane.id,
    });
  };

  return (
    <section
      data-pane-id={pane.id}
      data-pane-active={isActivePane ? 'true' : 'false'}
      data-pane-paper={
        section?.kind === 'a4-pages' || section?.kind === 'markdown' || section?.kind === 'document'
          ? undefined
          : section?.settings?.paper
      }
      onPointerDownCapture={activatePane}
      onFocusCapture={activatePane}
      data-below-right-edge={isBelowRightEdge || undefined}
      className="relative flex h-full w-full min-w-0 min-h-0 flex-col overflow-hidden bg-[var(--color-canvas)]"
    >
      <PaneTabBar
        pane={pane}
        isActivePane={isActivePane}
        isTopLeftPane={isTopLeftPane}
        leafCount={leafCount}
        isMaximized={isMaximized}
        hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
        onGoToLibrary={onGoToLibrary}
        onPageSettingsClick={onPageSettingsClick}
        onExportPdfClick={onExportPdfClick}
      />

      <div
        data-pane-body={pane.id}
        onPointerDownCapture={leafCount > 1 ? startSplitEmbedDrag : undefined}
        data-top-right-edge={isTopRightEdge || undefined}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        {activeTab && section ? (
          <PaneProvider value={contextValue}>
            {section.kind === 'document' ? (
              <DocumentViewerWorkspace key={`${pane.id}:${activeTab.id}`} section={section} />
            ) : section.kind === 'markdown' ? (
              <MarkdownWorkspace key={`${pane.id}:${activeTab.id}`} section={section} />
            ) : section.kind === 'a4-pages' ? (
              <A4Workspace
                key={`${pane.id}:${activeTab.id}`}
                onDoubleClickCanvas={handlePaneDoubleClick}
                onPageSettingsClick={() =>
                  onPageSettingsClick(activeTab.notebookId, activeTab.sectionId)
                }
              >
                <CanvasElements onDoubleClickCanvas={handlePaneDoubleClick} />
              </A4Workspace>
            ) : (
              <Canvas
                key={`${pane.id}:${activeTab.id}`}
                onDoubleClickCanvas={handlePaneDoubleClick}
              >
                <CanvasElements onDoubleClickCanvas={handlePaneDoubleClick} />
              </Canvas>
            )}

            {section.elements.length === 0 &&
              section.kind !== 'a4-pages' &&
              section.kind !== 'markdown' &&
              section.kind !== 'document' &&
              activeTool === 'select' && (
                <div className="board-empty">
                  <NotebookPen aria-hidden="true" size={30} strokeWidth={1.45} />
                  <p className="board-empty-mouse">Double-click anywhere to start a note.</p>
                  <p className="board-empty-touch">Use the toolbar to add a note.</p>
                </div>
              )}
          </PaneProvider>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-[var(--ui-muted)]">
            Select a section from the sidebar
          </div>
        )}

        {/* Drag-to-split / rearrange drop preview overlay */}
        {dropZone && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute z-50 rounded-xl border border-[var(--ui-accent)]/55 bg-[var(--ui-accent)]/14 backdrop-blur-[1px] transition-all duration-100 ${DROP_ZONE_STYLES[dropZone]}`}
          />
        )}
      </div>
    </section>
  );
};
