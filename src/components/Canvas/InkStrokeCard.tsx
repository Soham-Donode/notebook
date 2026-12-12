import { memo } from 'react';
import type { InkElement } from '../../types';
import { useUiStore } from '../../store/useUiStore';
import { getElementGroupIds } from '../../utils/canvasGrouping';
import { cachedInkPath, inkColor } from '../../utils/inkGeometry';
import { selectElementAtScope, toggleElementSelectionAtScope } from '../../utils/elementActions';
import { usePaneContext, usePaneUiSelector } from '../Workspace/PaneContext';

export const InkStrokeCard = memo(function InkStrokeCard({ stroke, dark }: { stroke: InkElement; dark: boolean }) {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const canSelect = useUiStore((state) => state.activeTool === 'select');
  const selected = usePaneUiSelector((state) => state.selectedId === stroke.id || state.selectedIds.includes(stroke.id));
  const target = { paneId, tabId, notebookId, sectionId };

  return (
    <svg
      data-element-id={stroke.id}
      data-ink-stroke
      aria-hidden="true"
      viewBox={`0 0 ${stroke.sourceWidth} ${stroke.sourceHeight}`}
      preserveAspectRatio="none"
      className="ink-stroke"
      style={{ width: stroke.width, height: stroke.height, transform: `translate(${stroke.x}px, ${stroke.y}px)`, zIndex: stroke.zIndex }}
    >
      <path
        d={cachedInkPath(stroke)}
        fill={inkColor(stroke.style.color, dark)}
        opacity={stroke.style.opacity}
        pointerEvents={canSelect ? 'visiblePainted' : 'none'}
        onPointerDown={(event) => {
          if (event.button !== 0 || !canSelect) return;
          event.stopPropagation();
          if (event.shiftKey) {
            toggleElementSelectionAtScope(stroke, target);
          } else if (event.metaKey || event.ctrlKey) {
            const ui = useUiStore.getState();
            const groupIds = getElementGroupIds(stroke);
            ui.setActiveGroupId(groupIds[groupIds.length - 1] ?? null, paneId);
            ui.setSelectedId(stroke.id, paneId);
          } else {
            selectElementAtScope(stroke, target);
          }
        }}
      />
      {selected && canSelect && (
        <rect data-ai-capture-hide x={1} y={1} width={stroke.sourceWidth - 2} height={stroke.sourceHeight - 2}
          fill="none" stroke="var(--ui-accent)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
});
