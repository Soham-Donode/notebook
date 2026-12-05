import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, useSettingsStore } from '../../store/useSettingsStore';
import { clamp } from '../../utils/canvasMath';

function maxWidth(workspace: HTMLElement) {
  // Match the 64 px of canvas kept clear on compact screens.
  return Math.min(MAX_SIDEBAR_WIDTH, workspace.clientWidth - 64);
}

export function SidebarResizeHandle() {
  const width = useSettingsStore((state) => state.sidebarWidth);
  const setWidth = useSettingsStore((state) => state.setSidebarWidth);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const drag = useRef<{ workspace: HTMLElement; pointerId: number; x: number; width: number; next?: number } | null>(null);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const panel = event.currentTarget.parentElement;
    const workspace = panel?.closest<HTMLElement>('.workspace-shell');
    if (!panel || !workspace) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { workspace, pointerId: event.pointerId, x: event.clientX, width: panel.offsetWidth };
    workspace.dataset.sidebarResizing = 'true';
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const session = drag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const next = Math.round(clamp(session.width + event.clientX - session.x, MIN_SIDEBAR_WIDTH, maxWidth(session.workspace)));
    if (next === (session.next ?? session.width)) return;
    session.next = next;
    session.workspace.style.setProperty('--workspace-sidebar-width', `${next}px`);
    setPreviewWidth(next);
  }

  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const session = drag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    drag.current = null;
    if (session.next !== undefined) {
      if (commit) setWidth(session.next);
      else session.workspace.style.setProperty('--workspace-sidebar-width', `${useSettingsStore.getState().sidebarWidth}px`);
    }
    delete session.workspace.dataset.sidebarResizing;
    setPreviewWidth(null);
  }

  function resizeWithKeys(event: KeyboardEvent<HTMLDivElement>) {
    const panel = event.currentTarget.parentElement;
    const workspace = panel?.closest<HTMLElement>('.workspace-shell');
    if (!panel || !workspace) return;
    const step = 8;
    const limit = maxWidth(workspace);
    const targets: Record<string, number> = {
      ArrowLeft: panel.offsetWidth - step,
      ArrowRight: panel.offsetWidth + step,
      Home: MIN_SIDEBAR_WIDTH,
      End: limit,
    };
    if (!Object.prototype.hasOwnProperty.call(targets, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setWidth(clamp(targets[event.key], MIN_SIDEBAR_WIDTH, limit));
  }

  return (
    <div role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-controls="notebook-sidebar"
      aria-valuemin={MIN_SIDEBAR_WIDTH} aria-valuemax={MAX_SIDEBAR_WIDTH} aria-valuenow={previewWidth ?? width}
      tabIndex={0} className="sidebar-resize-handle"
      onPointerDown={start} onPointerMove={move} onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)} onLostPointerCapture={(event) => finish(event, false)}
      onKeyDown={resizeWithKeys} />
  );
}
