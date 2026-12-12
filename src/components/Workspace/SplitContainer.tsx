import { Fragment, type FC, useEffect, useRef, useState } from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import type { EditorNode, EditorSplitNode } from '../../types';
import { normalizeSizes } from '../../utils/editorLayout';
import { EditorPane } from './EditorPane';

const MIN_PANE_WIDTH_PX = 200;
const MIN_PANE_HEIGHT_PX = 160;

interface SplitContainerProps {
  node: EditorNode;
  activePaneId: string | null;
  topLeftPaneId: string | null;
  isTopEdge?: boolean;
  isRightEdge?: boolean;
  maximizedPaneId: string | null;
  leafCount: number;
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

export const SplitContainer: FC<SplitContainerProps> = ({
  node,
  activePaneId,
  topLeftPaneId,
  isTopEdge = false,
  isRightEdge = false,
  maximizedPaneId,
  leafCount,
  hasMultipleNotebooksInWorkspace,
  onDoubleClickCanvas,
  onPageSettingsClick,
  onExportPdfClick,
  onGoToLibrary,
}) => {
  if (node.type === 'leaf') {
    return (
      <EditorPane
        pane={node}
        isActivePane={node.id === activePaneId}
        isTopLeftPane={node.id === topLeftPaneId}
        isTopRightEdge={isTopEdge && isRightEdge}
        isBelowRightEdge={!isTopEdge && isRightEdge}
        leafCount={leafCount}
        isMaximized={maximizedPaneId === node.id}
        hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
        onDoubleClickCanvas={onDoubleClickCanvas}
        onPageSettingsClick={onPageSettingsClick}
        onExportPdfClick={onExportPdfClick}
        onGoToLibrary={onGoToLibrary}
      />
    );
  }

  return (
    <SplitNodeView
      node={node}
      activePaneId={activePaneId}
      topLeftPaneId={topLeftPaneId}
      isTopEdge={isTopEdge}
      isRightEdge={isRightEdge}
      maximizedPaneId={maximizedPaneId}
      leafCount={leafCount}
      hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
      onDoubleClickCanvas={onDoubleClickCanvas}
      onPageSettingsClick={onPageSettingsClick}
      onExportPdfClick={onExportPdfClick}
      onGoToLibrary={onGoToLibrary}
    />
  );
};

interface SplitNodeViewProps extends Omit<SplitContainerProps, 'node'> {
  node: EditorSplitNode;
}

const SplitNodeView: FC<SplitNodeViewProps> = ({
  node,
  activePaneId,
  topLeftPaneId,
  isTopEdge = false,
  isRightEdge = false,
  maximizedPaneId,
  leafCount,
  hasMultipleNotebooksInWorkspace,
  onDoubleClickCanvas,
  onPageSettingsClick,
  onExportPdfClick,
  onGoToLibrary,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const setSplitSizes = useNotesStore((s) => s.setSplitSizes);

  const normalizedSizes = normalizeSizes(node.sizes, node.children.length);
  const [dragSizes, setDragSizes] = useState<number[] | null>(null);
  const [activeDivider, setActiveDivider] = useState<number | null>(null);
  const dragSizesRef = useRef<number[] | null>(null);
  const cancelDragRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDragRef.current?.(), []);

  useEffect(() => {
    cancelDragRef.current?.();
    setDragSizes(null);
    dragSizesRef.current = null;
  }, [node.sizes, node.children.length]);

  const effectiveSizes = dragSizes ?? normalizedSizes;
  const isHorizontal = node.direction === 'horizontal';

  const handleDividerPointerDown = (e: React.PointerEvent, index: number) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const container = containerRef.current;
    if (!container || cancelDragRef.current) return;
    e.preventDefault();
    e.stopPropagation();

    const rect = container.getBoundingClientRect();
    const totalPx = isHorizontal ? rect.width : rect.height;
    if (totalPx <= 0) return;

    const minPx = isHorizontal ? MIN_PANE_WIDTH_PX : MIN_PANE_HEIGHT_PX;
    const startSizes = [...normalizedSizes];
    const combinedPct = startSizes[index] + startSizes[index + 1];
    const minPct = Math.min(combinedPct * 0.45, (minPx / totalPx) * 100);
    const startPos = isHorizontal ? e.clientX : e.clientY;
    const pointerId = e.pointerId;

    const workspaceShell = container.closest('.workspace-shell');
    workspaceShell?.setAttribute('data-split-resizing', 'true');
    document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize';
    setActiveDivider(index);

    const onMove = (moveEv: PointerEvent) => {
      if (moveEv.pointerId !== pointerId) return;
      const curPos = isHorizontal ? moveEv.clientX : moveEv.clientY;
      const deltaPct = ((curPos - startPos) / totalPx) * 100;
      const nextA = Math.max(minPct, Math.min(combinedPct - minPct, startSizes[index] + deltaPct));
      const nextB = combinedPct - nextA;
      const next = [...startSizes];
      next[index] = nextA;
      next[index + 1] = nextB;
      dragSizesRef.current = next;
      setDragSizes(next);
    };

    const cleanup = () => {
      cancelDragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('blur', cleanup);
      workspaceShell?.removeAttribute('data-split-resizing');
      document.body.style.cursor = '';
      setActiveDivider(null);
      dragSizesRef.current = null;
      setDragSizes(null);
    };

    const finish = (upEv: PointerEvent) => {
      if (upEv.pointerId !== pointerId) return;
      const finalSizes = dragSizesRef.current;
      cleanup();
      if (finalSizes && upEv.type === 'pointerup') {
        setSplitSizes(node.id, finalSizes);
      }
    };

    cancelDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('blur', cleanup);
  };

  const handleDividerDoubleClick = (index: number) => {
    const combined = normalizedSizes[index] + normalizedSizes[index + 1];
    const next = [...normalizedSizes];
    next[index] = combined / 2;
    next[index + 1] = combined / 2;
    setSplitSizes(node.id, next);
  };

  return (
    <div
      ref={containerRef}
      data-split-id={node.id}
      className={`flex h-full w-full min-w-0 min-h-0 overflow-hidden ${
        isHorizontal ? 'flex-row' : 'flex-col'
      }`}
    >
      {node.children.map((child, idx) => (
        <Fragment key={child.id}>
          <div
            className="min-w-0 min-h-0 overflow-hidden"
            style={{ flex: `${effectiveSizes[idx]} 1 0%` }}
          >
            <SplitContainer
              node={child}
              activePaneId={activePaneId}
              topLeftPaneId={topLeftPaneId}
              isTopEdge={node.direction === 'horizontal' ? isTopEdge : isTopEdge && idx === 0}
              isRightEdge={
                node.direction === 'horizontal'
                  ? isRightEdge && idx === node.children.length - 1
                  : isRightEdge
              }
              maximizedPaneId={maximizedPaneId}
              leafCount={leafCount}
              hasMultipleNotebooksInWorkspace={hasMultipleNotebooksInWorkspace}
              onDoubleClickCanvas={onDoubleClickCanvas}
              onPageSettingsClick={onPageSettingsClick}
              onExportPdfClick={onExportPdfClick}
              onGoToLibrary={onGoToLibrary}
            />
          </div>

          {idx < node.children.length - 1 && (
            <div
              role="separator"
              aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
              onPointerDown={(e) => handleDividerPointerDown(e, idx)}
              onDoubleClick={() => handleDividerDoubleClick(idx)}
              className={`split-divider group/div relative shrink-0 select-none ${
                isHorizontal ? 'w-[1px] cursor-col-resize' : 'h-[1px] cursor-row-resize'
              } bg-[var(--ui-line)]`}
            >
              {/* Invisible generous hit area for effortless grabbing */}
              <span
                aria-hidden="true"
                className={`absolute z-20 ${
                  isHorizontal ? 'inset-y-0 -left-1 -right-1' : 'inset-x-0 -top-1 -bottom-1'
                }`}
              />
              {/* Subtle highlight bar on hover / active resize */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute z-20 transition-opacity duration-150 ${
                  isHorizontal ? 'inset-y-0 -left-[0.5px] w-[2px]' : 'inset-x-0 -top-[0.5px] h-[2px]'
                } bg-[var(--ui-accent)]/60 ${
                  activeDivider === idx ? 'opacity-100' : 'opacity-0 group-hover/div:opacity-100'
                }`}
              />
            </div>
          )}
        </Fragment>
      ))}
    </div>
  );
};
