import {
  useState,
  useEffect,
  useRef,
  useMemo,
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Search, Layers, Notebook as NotebookIcon, CornerDownLeft, Command, FileText } from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { buildWorkspaceIndex } from '../../utils/workspaceSearch';
import { canGroupSelection, canUngroupSelection } from '../../utils/canvasGrouping';
import { buildSelectionUnits } from '../../utils/canvasAlignment';
import {
  alignSelection,
  distributeSelection,
  getSelectedElements,
  groupSelection,
  ungroupSelection,
} from '../../utils/elementActions';
import {
  searchAndRankItems,
  type SearchItem,
  type ScoredSearchItem,
} from '../../utils/fuzzySearch';
import { getAllLeaves, resolveActiveSelection } from '../../utils/editorLayout';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSettingsClick: () => void;
  onGoToLibrary?: () => void;
}

export const CommandPalette: FC<CommandPaletteProps> = ({ isOpen, onClose, onSettingsClick, onGoToLibrary }) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);

  const notebooks = useNotesStore((state) => state.notebooks);
  const activeNotebookId = useNotesStore((state) => state.activeNotebookId);
  const editorLayout = useNotesStore((state) => state.editorLayout);
  const setActiveNotebook = useNotesStore((state) => state.setActiveNotebook);
  const navigateToSection = useNotesStore((state) => state.navigateToSection);

  const commandMode = query.startsWith('>');
  const effectiveQuery = commandMode ? query.slice(1).trimStart() : query;
  const allSearchItems = useMemo<SearchItem[]>(() => {
    if (!isOpen) return [];
    return buildWorkspaceIndex(notebooks, activeNotebookId);
  }, [isOpen, notebooks, activeNotebookId]);

  const results: ScoredSearchItem[] = useMemo(() => {
    if (!commandMode) {
      const items = effectiveQuery.trim() ? allSearchItems :
        allSearchItems.filter(({ type }) => type === 'notebook' || type === 'section');
      return searchAndRankItems(items, effectiveQuery).slice(0, 60);
    }
    const commands: Array<[string, () => void]> = [['Open settings', onSettingsClick]];
    const activeSelection = resolveActiveSelection(editorLayout);
    const leaves = getAllLeaves(editorLayout.root);
    const activePaneId = activeSelection.activePaneId ?? undefined;
    const activeTarget = {
      paneId: activePaneId,
      tabId: activeSelection.activeTab?.id,
      notebookId: activeSelection.activeNotebookId ?? activeNotebookId ?? undefined,
      sectionId: activeSelection.activeSectionId ?? undefined,
    };

    if (activeNotebookId || activeSelection.activeNotebookId) {
      commands.push(
        ['New section', () => window.dispatchEvent(new CustomEvent('notebook-open-new-section'))],
        ['Return to library', () => (onGoToLibrary ? onGoToLibrary() : setActiveNotebook(null))],
        ['Toggle sidebar', () => useUiStore.getState().toggleSidebar()],
        ['Toggle Backlinks panel', () => useUiStore.getState().toggleBacklinksPanel()],
        [
          'Insert internal link ([[)',
          () => {
            const paneUi = useUiStore.getState().getPaneUi(activePaneId);
            const targetId = paneUi.editingId || paneUi.selectedId;
            if (targetId) {
              window.dispatchEvent(
                new CustomEvent('notebook-insert-link', {
                  detail: { elementId: targetId, paneId: activePaneId ?? undefined },
                })
              );
            } else {
              window.dispatchEvent(
                new CustomEvent('notebook-toast', {
                  detail: 'Select or edit a note first to insert a link',
                })
              );
            }
          },
        ],
        ['Reset canvas view', () => useNotesStore.getState().resetViewport(activeTarget)],
        [
          useSettingsStore.getState().snapToGrid ? 'Disable snap to grid' : 'Enable snap to grid',
          () => {
            const settings = useSettingsStore.getState();
            settings.setSnapToGrid(!settings.snapToGrid);
          },
        ],
      );
      if (activeSelection.activeNotebookId && activeSelection.activeSectionId) {
        const targetNbId = activeSelection.activeNotebookId;
        const targetSecId = activeSelection.activeSectionId;
        commands.push(
          ['Split editor right', () => useNotesStore.getState().openSectionInSplit(targetNbId, targetSecId, 'right')],
          ['Split editor down', () => useNotesStore.getState().openSectionInSplit(targetNbId, targetSecId, 'bottom')],
        );
      }
      if (leaves.length > 1 && activePaneId) {
        commands.push(
          ['Focus next editor pane', () => useNotesStore.getState().focusRelativePane(1)],
          ['Focus previous editor pane', () => useNotesStore.getState().focusRelativePane(-1)],
          [
            editorLayout.maximizedPaneId === activePaneId
              ? 'Restore editor pane'
              : 'Maximize editor pane',
            () => useNotesStore.getState().toggleMaximizePane(),
          ],
          ['Close active editor pane', () => useNotesStore.getState().closePane(activePaneId)],
        );
      }
      const nb = notebooks.find((n) => n.id === activeSelection.activeNotebookId);
      const sec = nb?.sections.find((s) => s.id === activeSelection.activeSectionId);
      const ui = useUiStore.getState().getPaneUi(activePaneId);
      if (sec) {
        const selectedIds = getSelectedElements(undefined, activeTarget).map((el) => el.id);
        if (canGroupSelection(sec.elements, selectedIds, ui.activeGroupId)) {
          commands.push(['Group selection', () => groupSelection(undefined, activeTarget)]);
        }
        if (canUngroupSelection(sec.elements, selectedIds, ui.activeGroupId)) {
          commands.push(['Ungroup selection', () => ungroupSelection(undefined, activeTarget)]);
        }
        const units = buildSelectionUnits(sec.elements, selectedIds, ui.activeGroupId);
        if (units.length >= 2 && units.some((u) => u.hasUnlocked)) {
          commands.push(
            ['Align left', () => alignSelection('left', undefined, activeTarget)],
            ['Align center horizontally', () => alignSelection('centerX', undefined, activeTarget)],
            ['Align right', () => alignSelection('right', undefined, activeTarget)],
            ['Align top', () => alignSelection('top', undefined, activeTarget)],
            ['Align middle vertically', () => alignSelection('centerY', undefined, activeTarget)],
            ['Align bottom', () => alignSelection('bottom', undefined, activeTarget)],
          );
        }
        if (units.length >= 3 && units.some((u) => u.hasUnlocked)) {
          commands.push(
            ['Distribute horizontally', () => distributeSelection('horizontal', undefined, activeTarget)],
            ['Distribute vertically', () => distributeSelection('vertical', undefined, activeTarget)],
          );
        }
        const selectedArrows = getSelectedElements(undefined, activeTarget).filter(
          (el): el is Extract<typeof sec.elements[number], { type: 'arrow' }> => el.type === 'arrow'
        );
        if (selectedArrows.length > 0) {
          const batchArrowPatch = (patch: Partial<typeof selectedArrows[number]>) => {
            useUiStore.getState().setShapeDefaults(patch);
            useNotesStore.getState().updateElementsBatch(
              selectedArrows.map((a) => ({ id: a.id, patch })),
              true,
              activeTarget
            );
          };
          commands.push(
            ['Connector: Curved', () => batchArrowPatch({ routing: 'curved' })],
            ['Connector: Straight', () => batchArrowPatch({ routing: 'straight', controlOffset: 0 })],
            ['Connector: Orthogonal elbow', () => batchArrowPatch({ routing: 'orthogonal', controlOffset: 0 })],
            ['Connector: Solid line', () => batchArrowPatch({ lineStyle: 'solid' })],
            ['Connector: Dashed line', () => batchArrowPatch({ lineStyle: 'dashed' })],
            ['Connector: Dotted line', () => batchArrowPatch({ lineStyle: 'dotted' })],
          );
          if (selectedArrows.some((a) => a.startBinding || a.endBinding)) {
            commands.push([
              'Connector: Detach connections',
              () => batchArrowPatch({ startBinding: null, endBinding: null }),
            ]);
          }
        }
      }
    }
    return searchAndRankItems(commands.map(([title, run]) => ({
      id: `command-${title}`, type: 'command', title, run,
      notebookId: '', notebookName: '', isCurrentNotebook: false, isCurrentNotebookSection: false,
    })), effectiveQuery);
  }, [activeNotebookId, allSearchItems, commandMode, editorLayout, effectiveQuery, notebooks, onGoToLibrary, onSettingsClick, setActiveNotebook]);

  // Reset state on open
  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      const focusTimer = setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 30);
      return () => clearTimeout(focusTimer);
    }
  }, [isOpen]);

  useEffect(() => { setSelectedIndex(0); }, [query]);

  useEffect(() => {
    if (itemRefs.current[selectedIndex]) {
      itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  const handleSelect = (scoredItem?: ScoredSearchItem) => {
    if (!scoredItem) return;
    const item = scoredItem.item;
    if (item.run) {
      item.run();
    } else if (item.sectionId) {
      navigateToSection(item.notebookId, item.sectionId);
      useUiStore.getState().setEditingId(null);
      useUiStore.getState().setSelectedId(item.elementId ?? null);
      if (item.elementId) useNotesStore.getState().resetViewport();
    } else if (item.type === 'notebook') {
      setActiveNotebook(item.notebookId);
    }
    onClose();
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length === 0) return;
      setSelectedIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length === 0) return;
      setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[selectedIndex]) handleSelect(results[selectedIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const renderTitle = (title: string, indices: number[]) => {
    if (!indices || indices.length === 0) return <span>{title}</span>;
    const indexSet = new Set(indices);
    return (
      <span>
        {title.split('').map((char, idx) =>
          indexSet.has(idx) ? (
            <span key={idx} className="font-bold underline decoration-current/35">{char}</span>
          ) : (
            <span key={idx}>{char}</span>
          )
        )}
      </span>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[9999] flex select-none items-start justify-center bg-black/35 p-4 pt-[15vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Quick switcher"
        className="app-sheet flex max-h-[70vh] w-full max-w-[580px] flex-col overflow-hidden rounded-xl text-neutral-900 no-drag dark:text-neutral-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div
          className="flex items-center gap-3 border-b border-black/10 px-4 py-3.5 dark:border-white/10"
        >
          {/* Icon: switch between search and switcher icon */}
          {commandMode ? (
            <Command size={17} className="shrink-0 text-[var(--ui-accent)]" />
          ) : (
            <Search size={16} className="shrink-0 text-gray-500 dark:text-gray-400" />
          )}

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label={commandMode ? 'Search commands' : 'Search workspace'}
            role="combobox"
            aria-expanded="true"
            aria-controls="notebook-search-results"
            aria-activedescendant={results[selectedIndex] ? `search-result-${selectedIndex}` : undefined}
            placeholder={commandMode ? 'Search commands…' : 'Search notebooks, notes, and documents…'}
            className="min-w-0 flex-1 bg-transparent text-base focus:shadow-none placeholder:text-neutral-500 dark:placeholder:text-neutral-400"
          />

          <kbd
            className="shrink-0 rounded-md bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-gray-500 dark:bg-white/10 dark:text-gray-400"
          >
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div ref={listRef} id="notebook-search-results" role="listbox" aria-label="Search results"
          className="min-h-0 max-h-[400px] flex-1 space-y-0.5 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="py-14 px-4 text-center">
              <Search size={26} className="mx-auto mb-3 text-gray-400" />
              <p className="text-xs font-medium text-gray-600 dark:text-gray-400">
                {effectiveQuery ? `No results matching “${effectiveQuery}”` : 'No results yet'}
              </p>
            </div>
          ) : (
            results.map((scored, index) => {
              const item = scored.item;
              const isSelected = index === selectedIndex;
              const Icon = item.type === 'command' ? Command : item.type === 'notebook' ? NotebookIcon :
                item.type === 'section' ? Layers : FileText;

              return (
                <div
                  key={item.id}
                  id={`search-result-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  ref={(el) => { itemRefs.current[index] = el; }}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => handleSelect(scored)}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-md px-3 py-2 text-xs ${isSelected ? 'app-selected' : ''}`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1 mr-2">
                    {/* Icon */}
                    <div
                       className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-black/5 dark:bg-white/10"
                    >
                      <Icon size={14} strokeWidth={2} className="text-gray-600 dark:text-gray-400" />
                    </div>

                    {/* Title & subtitle */}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 truncate">
                        <span className="truncate text-[13px] font-medium">
                          {renderTitle(item.title, scored.indices)}
                        </span>
                        {item.type === 'notebook' && item.isCurrentNotebook && (
                          <span
                            className="shrink-0 rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-medium dark:bg-white/10"
                          >
                            Current
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-gray-600 dark:text-gray-400">
                        {item.type === 'notebook' ? (
                          <span>{item.sectionCount} {item.sectionCount === 1 ? 'section' : 'sections'}</span>
                        ) : item.sectionId && (
                          <span>{item.notebookName}{item.elementId && ` / ${item.sectionName}`}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right side */}
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-600 dark:bg-white/10 dark:text-gray-400"
                    >
                       {item.type}
                    </span>
                    {isSelected && (
                      <span className="hidden items-center gap-1 pl-1 text-[11px] font-medium text-gray-600 sm:flex dark:text-gray-400">
                        <span>Open</span>
                        <CornerDownLeft size={11} strokeWidth={2.2} />
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div
          className="flex shrink-0 items-center gap-4 border-t border-black/10 px-4 py-2.5 text-gray-600 dark:border-white/10 dark:text-gray-400"
        >
          <span className="flex items-center gap-1.5 text-[11px]">
            <kbd className="px-1 py-0.5 rounded text-[10px]" style={{ background: 'rgba(255,255,255,0.07)' }}>↑↓</kbd>
            navigate
          </span>
          <span className="flex items-center gap-1.5 text-[11px]">
            <kbd className="px-1 py-0.5 rounded text-[10px]" style={{ background: 'rgba(255,255,255,0.07)' }}>↵</kbd>
            open
          </span>
          {!commandMode && (
            <span className="flex items-center gap-1.5 text-[11px]">
              <kbd className="px-1 py-0.5 rounded text-[10px]" style={{ background: 'rgba(255,255,255,0.07)' }}>&gt;</kbd>
              commands
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
