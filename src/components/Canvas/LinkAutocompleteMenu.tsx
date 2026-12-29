import { type FC, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, ArrowLeft, FileMarkdown, FileText, Layers, Link2 } from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import type { CanvasElement, Notebook, Section } from '../../types';
import { getElementLabelPreview } from '../../utils/links';
import { documentFormatIconClass } from '../../utils/documentFile';

export interface LinkAutocompletePick {
  targetNotebookId: string;
  targetSectionId: string;
  targetElementId?: string;
  displayText: string;
  labelMode: 'auto' | 'custom';
}

interface LinkAutocompleteMenuProps {
  embedFrom?: string;
  query: string;
  currentNotebookId: string;
  currentSectionId: string;
  coords: { left: number; top: number; bottom: number };
  onSelect: (pick: LinkAutocompletePick) => void;
  onClose: () => void;
}

interface SectionOption {
  notebook: Notebook;
  section: Section;
  isCurrentNotebook: boolean;
  isCurrentSection: boolean;
}

export const LinkAutocompleteMenu: FC<LinkAutocompleteMenuProps> = ({
  query, embedFrom,
  currentNotebookId,
  currentSectionId,
  coords,
  onSelect,
  onClose,
}) => {
  const notebooks = useNotesStore((s) => s.notebooks);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [drillSection, setDrillSection] = useState<{ notebook: Notebook; section: Section } | null>(
    null
  );
  const [blockQuery, setBlockQuery] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  // Support `[[Section Name|Custom Label]]` syntax
  const pipeIndex = query.indexOf('|');
  const rawSearch = (pipeIndex >= 0 ? query.slice(0, pipeIndex) : query).trim().toLowerCase();
  const customLabel = pipeIndex >= 0 ? query.slice(pipeIndex + 1).trim() : '';

  const sectionOptions = useMemo<SectionOption[]>(() => {
    const list: SectionOption[] = [];
    for (const notebook of notebooks) {
      if (notebook.trashedAt) continue;
      for (const section of notebook.sections) {
        if (rawSearch) {
          const matchesSection = section.name.toLowerCase().includes(rawSearch);
          const matchesNotebook = notebook.name.toLowerCase().includes(rawSearch);
          if (!matchesSection && !matchesNotebook) continue;
        }
        list.push({
          notebook,
          section,
          isCurrentNotebook: notebook.id === currentNotebookId,
          isCurrentSection: section.id === currentSectionId,
        });
      }
    }
    list.sort((a, b) => {
      if (a.isCurrentNotebook !== b.isCurrentNotebook) return a.isCurrentNotebook ? -1 : 1;
      if (a.isCurrentSection !== b.isCurrentSection) return a.isCurrentSection ? 1 : -1;
      return a.section.name.localeCompare(b.section.name);
    });
    return list.slice(0, 30);
  }, [notebooks, rawSearch, currentNotebookId, currentSectionId]);

  const blockOptions = useMemo<Array<{ element: CanvasElement; label: string }>>(() => {
    if (!drillSection) return [];
    const q = blockQuery.trim().toLowerCase();
    return drillSection.section.elements
      .filter((el) => embedFrom ? el.id !== embedFrom : el.type !== 'ink')
      .map((el) => ({ element: el, label: getElementLabelPreview(el) }))
      .filter((item) => (!q ? true : item.label.toLowerCase().includes(q)))
      .slice(0, 30);
  }, [drillSection, blockQuery, embedFrom]);

  const itemCount = drillSection ? blockOptions.length : sectionOptions.length;

  useEffect(() => {
    setSelectedIndex(0);
  }, [rawSearch, drillSection, blockQuery]);

  useEffect(() => {
    const active = menuRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (drillSection) {
          setDrillSection(null);
          setBlockQuery('');
        } else {
          onClose();
        }
        return;
      }
      if (e.key === 'ArrowDown' && itemCount > 0) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev + 1) % itemCount);
        return;
      }
      if (e.key === 'ArrowUp' && itemCount > 0) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev - 1 + itemCount) % itemCount);
        return;
      }
      if (e.key === 'ArrowRight' && !drillSection && sectionOptions.length > 0) {
        const chosen = sectionOptions[selectedIndex] ?? sectionOptions[0];
        if (chosen && chosen.section.elements.some((el) => embedFrom ? el.id !== embedFrom : el.type !== 'ink')) {
          e.preventDefault();
          e.stopPropagation();
          setDrillSection({ notebook: chosen.notebook, section: chosen.section });
          setBlockQuery('');
        }
        return;
      }
      if (e.key === 'ArrowLeft' && drillSection && !blockQuery) {
        e.preventDefault();
        e.stopPropagation();
        setDrillSection(null);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && itemCount > 0) {
        e.preventDefault();
        e.stopPropagation();
        if (drillSection) {
          const chosenBlock = blockOptions[selectedIndex] ?? blockOptions[0];
          if (chosenBlock) {
            onSelect({
              targetNotebookId: drillSection.notebook.id,
              targetSectionId: drillSection.section.id,
              targetElementId: chosenBlock.element.id,
              displayText: customLabel || `${drillSection.section.name} › ${chosenBlock.label}`,
              labelMode: customLabel ? 'custom' : 'auto',
            });
          }
        } else {
          const chosen = sectionOptions[selectedIndex] ?? sectionOptions[0];
          if (chosen && embedFrom) {
            setDrillSection(chosen);
          } else if (chosen) {
            onSelect({
              targetNotebookId: chosen.notebook.id,
              targetSectionId: chosen.section.id,
              displayText: customLabel || chosen.section.name,
              labelMode: customLabel ? 'custom' : 'auto',
            });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    drillSection,
    blockQuery,
    itemCount,
    selectedIndex,
    sectionOptions,
    blockOptions,
    customLabel, embedFrom,
    onSelect,
    onClose,
  ]);

  const menuWidth = 296;
  const maxHeight = 290;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const left = Math.max(12, Math.min(coords.left, vw - menuWidth - 12));
  const openAbove = coords.bottom + 8 + maxHeight > vh && coords.top - 8 - maxHeight > 12;
  const top = openAbove ? Math.max(12, coords.top - 6 - maxHeight) : Math.min(coords.bottom + 6, vh - maxHeight - 12);

  return createPortal(
    <div
      ref={menuRef} data-link-picker
      onPointerDown={(e) => {
        e.stopPropagation();
      }}
      style={{ position: 'fixed', left, top, width: menuWidth, maxHeight }}
      className="app-material z-[10050] flex flex-col overflow-hidden rounded-xl border border-[var(--ui-line)] p-1.5 text-[var(--ui-ink)] shadow-2xl no-drag"
      role="listbox"
      aria-label="Link to section or block"
    >
      <div className="flex items-center justify-between gap-1.5 px-2 py-1 border-b border-[var(--ui-line)] mb-1">
        {drillSection ? (
          <button
            type="button"
            onClick={() => {
              setDrillSection(null);
              setBlockQuery('');
            }}
            className="flex items-center gap-1 text-[11px] font-semibold text-[var(--ui-accent)] hover:underline cursor-pointer"
          >
            <ArrowLeft size={12} />
            <span className="truncate max-w-[180px]">{drillSection.section.name}</span>
          </button>
        ) : (
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ui-muted)]">
            <Link2 size={12} />
            {embedFrom ? 'Embed from section' : 'Link to section'}
          </span>
        )}
        <span className="text-[10px] text-[var(--ui-muted)]">
          {embedFrom ? (drillSection ? '↵ embed' : '→ choose source') : drillSection ? '↵ link block' : '→ blocks · | alias'}
        </span>
      </div>

      {drillSection && (
        <div className="px-1 pb-1">
          <input
            type="text"
            value={blockQuery}
            onChange={(e) => setBlockQuery(e.target.value)}
            placeholder="Filter blocks or pages…"
            autoFocus
            className="w-full rounded-md border border-[var(--ui-line)] bg-[var(--ui-fill)] px-2 py-1 text-xs text-[var(--ui-ink)] outline-none focus:border-[var(--ui-accent)]"
          />
        </div>
      )}

      <div className="flex-1 overflow-y-auto scrollbar-none space-y-0.5">
        {!drillSection ? (
          sectionOptions.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-[var(--ui-muted)]">
              No matching sections
            </div>
          ) : (
            sectionOptions.map((opt, idx) => {
              const active = idx === selectedIndex;
              const hasBlocks = opt.section.elements.some((el) => embedFrom ? el.id !== embedFrom : el.type !== 'ink');
              return (
                <div
                  key={opt.section.id}
                  data-active={active}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition-colors ${
                    active ? 'bg-[var(--ui-selection)] text-[var(--ui-ink)]' : 'hover:bg-[var(--ui-fill)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      embedFrom ? setDrillSection(opt) : onSelect({
                        targetNotebookId: opt.notebook.id,
                        targetSectionId: opt.section.id,
                        displayText: customLabel || opt.section.name,
                        labelMode: customLabel ? 'custom' : 'auto',
                      })
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <span className={active ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-muted)]'}>
                      {opt.section.kind === 'markdown' ? (
                        <FileMarkdown size={13} />
                      ) : opt.section.kind === 'document' ? (
                        <FileText
                          size={13}
                          className={documentFormatIconClass(opt.section.documentConfig?.format)}
                        />
                      ) : opt.section.kind === 'a4-pages' ? (
                        <FileText size={13} />
                      ) : (
                        <Layers size={13} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{opt.section.name}</span>
                      <span className="block truncate text-[10.5px] text-[var(--ui-muted)]">
                        {opt.notebook.name}
                        {opt.isCurrentSection ? ' · Current' : ''}
                      </span>
                    </span>
                  </button>
                  {hasBlocks && (
                    <button
                      type="button"
                      title="Link to specific block or page"
                      aria-label={`Browse blocks in ${opt.section.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDrillSection({ notebook: opt.notebook, section: opt.section });
                        setBlockQuery('');
                      }}
                      className="flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--ui-muted)] hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)] cursor-pointer"
                    >
                      <ChevronRight size={13} />
                    </button>
                  )}
                </div>
              );
            })
          )
        ) : blockOptions.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-[var(--ui-muted)]">
            No linkable blocks in this section
          </div>
        ) : (
          blockOptions.map((item, idx) => {
            const active = idx === selectedIndex;
            return (
              <button
                key={item.element.id}
                type="button"
                data-active={active}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() =>
                  onSelect({
                    targetNotebookId: drillSection.notebook.id,
                    targetSectionId: drillSection.section.id,
                    targetElementId: item.element.id,
                    displayText: customLabel || `${drillSection.section.name} › ${item.label}`,
                    labelMode: customLabel ? 'custom' : 'auto',
                  })
                }
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                  active ? 'bg-[var(--ui-selection)] text-[var(--ui-ink)]' : 'hover:bg-[var(--ui-fill)]'
                }`}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
};
