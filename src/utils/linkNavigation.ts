import { useNotesStore } from '../store/useNotesStore';
import { useUiStore } from '../store/useUiStore';
import { resolveLinkTarget } from './backlinkIndex';
import { measureElementBounds } from './canvasGrouping';
import { findLeaf, getActiveTab } from './editorLayout';
import { buildInternalLinkHref } from './links';

export interface NavigateToLinkOptions {
  openInSplit?: 'current' | 'right' | 'below';
}

/**
 * Navigates directly to a target section and optional element/block,
 * opening in the active pane or creating a split pane, then selecting and
 * scrolling/panning the viewport onto the referenced block.
 */
export function navigateToInternalLink(
  targetSectionId: string,
  targetElementId?: string,
  options: NavigateToLinkOptions = {}
): boolean {
  const notes = useNotesStore.getState();
  const resolved = resolveLinkTarget(notes.notebooks, targetSectionId, targetElementId);

  if (!resolved.notebook || !resolved.section) {
    window.dispatchEvent(
      new CustomEvent('notebook-toast', { detail: 'Linked section was not found' })
    );
    return false;
  }

  const { notebook, section, element } = resolved;
  const openMode = options.openInSplit ?? 'current';

  if (openMode === 'right') {
    notes.openSectionInSplit(notebook.id, section.id, 'right');
  } else if (openMode === 'below') {
    notes.openSectionInSplit(notebook.id, section.id, 'bottom');
  } else {
    notes.openSectionInActivePane(notebook.id, section.id);
  }

  if (!targetElementId) return true;

  if (!element) {
    window.dispatchEvent(
      new CustomEvent('notebook-toast', {
        detail: 'Linked block was removed — opened section instead',
      })
    );
    return true;
  }

  const nextState = useNotesStore.getState();
  const paneId = nextState.editorLayout.activePaneId;
  const leaf = findLeaf(nextState.editorLayout.root, paneId);
  const tab = getActiveTab(leaf);
  if (!paneId || !tab) return true;

  const ui = useUiStore.getState();
  ui.setEditingId(null, paneId);
  ui.setSelectedId(element.id, paneId);

  const bounds = measureElementBounds(element);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const paneBody = document.querySelector<HTMLElement>(`[data-pane-body="${paneId}"]`);
      if (!paneBody) return;

      if (section.kind === 'a4-pages') {
        const elNode = paneBody.querySelector<HTMLElement>(`[data-element-id="${element.id}"]`);
        if (elNode) {
          elNode.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
        }
        return;
      }

      const rect = paneBody.getBoundingClientRect();
      const zoom = tab.viewport.zoom || 1;
      useNotesStore.getState().setViewport(
        {
          x: Math.round(rect.width / 2 - centerX * zoom),
          y: Math.round(rect.height / 2 - centerY * zoom),
        },
        {
          paneId,
          tabId: tab.id,
          notebookId: notebook.id,
          sectionId: section.id,
        }
      );
    });
  });

  return true;
}

export async function copyInternalLinkToClipboard(
  sectionId: string,
  elementId?: string,
  label?: string
): Promise<void> {
  const href = buildInternalLinkHref(sectionId, elementId);
  try {
    await navigator.clipboard.writeText(href);
    window.dispatchEvent(
      new CustomEvent('notebook-toast', {
        detail: label ? `Copied link to "${label}"` : 'Copied internal link',
      })
    );
  } catch {
    window.dispatchEvent(
      new CustomEvent('notebook-toast', { detail: 'Could not copy link to clipboard' })
    );
  }
}
