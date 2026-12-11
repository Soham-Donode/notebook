import {
  createContext,
  useContext,
  type FC,
  type ReactNode,
  type RefObject,
} from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { DEFAULT_PANE_UI, type PaneUiState, useUiStore } from '../../store/useUiStore';
import type { Notebook, Section, SectionTab, Viewport } from '../../types';
import { findLeaf, getActiveTab } from '../../utils/editorLayout';

export interface PaneContextValue {
  paneId: string;
  tabId: string;
  notebookId: string;
  sectionId: string;
  isActivePane: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
}

const PaneContext = createContext<PaneContextValue | null>(null);

export const PaneProvider: FC<{ value: PaneContextValue; children: ReactNode }> = ({
  value,
  children,
}) => <PaneContext.Provider value={value}>{children}</PaneContext.Provider>;

export function useOptionalPaneContext(): PaneContextValue | null {
  return useContext(PaneContext);
}

export function usePaneContext(): PaneContextValue {
  const ctx = useContext(PaneContext);
  const fallbackNotebookId = useNotesStore((s) => ctx ? null : s.activeNotebookId) ?? '';
  const fallbackSectionId = useNotesStore((s) => ctx ? null : s.activeSectionId) ?? '';
  const fallbackPaneId = useNotesStore((s) => ctx ? null : s.editorLayout.activePaneId) ?? '';
  const fallbackTabId = useNotesStore((s) => {
    if (ctx) return '';
    const leaf = findLeaf(s.editorLayout.root, s.editorLayout.activePaneId);
    return getActiveTab(leaf)?.id ?? '';
  });

  if (ctx) return ctx;
  return {
    paneId: fallbackPaneId,
    tabId: fallbackTabId,
    notebookId: fallbackNotebookId,
    sectionId: fallbackSectionId,
    isActivePane: true,
    containerRef: { current: null },
  };
}

export function usePaneNotebook(): Notebook | undefined {
  const { notebookId } = usePaneContext();
  return useNotesStore((state) => state.notebooks.find((n) => n.id === notebookId));
}

export function usePaneSection(): Section | undefined {
  const { notebookId, sectionId } = usePaneContext();
  return useNotesStore((state) => {
    const nb = state.notebooks.find((n) => n.id === notebookId);
    return nb?.sections.find((s) => s.id === sectionId);
  });
}

export function usePaneTab(): SectionTab | undefined {
  const { paneId, tabId } = usePaneContext();
  return useNotesStore((state) => {
    const leaf = findLeaf(state.editorLayout.root, paneId);
    return leaf?.tabs.find((t) => t.id === tabId) ?? getActiveTab(leaf) ?? undefined;
  });
}

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export function usePaneViewport(): Viewport {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  return useNotesStore((state) => {
    const leaf = findLeaf(state.editorLayout.root, paneId);
    const tab = leaf?.tabs.find((t) => t.id === tabId) ?? getActiveTab(leaf);
    if (tab) return tab.viewport;
    const nb = state.notebooks.find((n) => n.id === notebookId);
    return nb?.sections.find((s) => s.id === sectionId)?.viewport ?? DEFAULT_VIEWPORT;
  });
}

export function usePaneUiSelector<T>(selector: (ui: PaneUiState) => T): T {
  const { paneId } = usePaneContext();
  return useUiStore((state) => {
    const key = paneId || state.activePaneId;
    const paneUi = (key ? state.paneStates[key] : undefined) ?? DEFAULT_PANE_UI;
    return selector(paneUi);
  });
}

export function getPaneSectionImperative(notebookId: string, sectionId: string): Section | undefined {
  const state = useNotesStore.getState();
  return state.notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
}

export function getPaneViewportImperative(
  paneId: string,
  tabId: string,
  notebookId: string,
  sectionId: string
): Viewport {
  const state = useNotesStore.getState();
  const leaf = findLeaf(state.editorLayout.root, paneId);
  const tab = leaf?.tabs.find((t) => t.id === tabId) ?? getActiveTab(leaf);
  if (tab) return tab.viewport;
  return (
    state.notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId)
      ?.viewport ?? DEFAULT_VIEWPORT
  );
}
