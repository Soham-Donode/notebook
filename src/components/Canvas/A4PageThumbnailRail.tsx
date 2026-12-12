import { type FC, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  FileText,
  Plus,
  Trash2,
} from '../Common/Icons';
import type { CanvasElement } from '../../types';
import {
  type A4PageRect,
  getElementPageIndex,
} from '../../utils/a4Pages';
import { measureElementBounds } from '../../utils/canvasGrouping';

interface A4PageThumbnailRailProps {
  pageRects: A4PageRect[];
  elements: CanvasElement[];
  activePageIndex: number;
  onSelectPage: (index: number) => void;
  onAddPage: (afterIndex: number) => void;
  onDuplicatePage: (index: number) => void;
  onDeletePage: (index: number) => void;
  onReorderPage: (fromIndex: number, toIndex: number) => void;
}

export const A4PageThumbnailRail: FC<A4PageThumbnailRailProps> = ({
  pageRects,
  elements,
  activePageIndex,
  onSelectPage,
  onAddPage,
  onDuplicatePage,
  onDeletePage,
  onReorderPage,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  const elementsByPage = useMemo(() => {
    if (!isOpen) return [];
    const items: Array<Array<{ x: number; y: number; w: number; h: number; type: CanvasElement['type'] }>> =
      pageRects.map(() => []);

    for (const el of elements) {
      const b = measureElementBounds(el);
      const idx = getElementPageIndex(b, pageRects);
      const rect = pageRects[idx];
      if (!rect) continue;
      items[idx].push({
        x: (b.minX - rect.x) / rect.width,
        y: (b.minY - rect.y) / rect.height,
        w: (b.maxX - b.minX) / rect.width,
        h: (b.maxY - b.minY) / rect.height,
        type: el.type,
      });
    }
    return items;
  }, [elements, isOpen, pageRects]);

  return (
    <div
      className="absolute bottom-3.5 left-3.5 z-40 flex flex-col items-start gap-2 pointer-events-auto no-drag"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {isOpen && (
        <div className="app-material w-44 max-h-[60vh] rounded-xl flex flex-col overflow-hidden shadow-xl animate-fade-in">
          <div className="flex items-center justify-between px-2.5 py-2 border-b border-[var(--ui-line)]">
            <span className="text-[11px] font-semibold tracking-tight text-neutral-700 dark:text-neutral-200">
              Pages ({pageRects.length})
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              title="Hide page navigator"
              className="p-1 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer transition"
            >
              <ChevronLeft size={13} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {pageRects.map((rect, idx) => {
              const isActive = idx === activePageIndex;
              const thumbW = rect.orientation === 'landscape' ? 112 : 84;
              const thumbH = Math.round(thumbW * (rect.height / rect.width));
              const items = elementsByPage[idx] ?? [];
              const isDropTarget = dropTargetIndex === idx && dragIndex !== null && dragIndex !== idx;

              return (
                <div
                  key={rect.page.id}
                  draggable={pageRects.length > 1}
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    if (dragIndex === null) return;
                    e.preventDefault();
                    setDropTargetIndex(idx);
                  }}
                  onDragLeave={() => {
                    if (dropTargetIndex === idx) setDropTargetIndex(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null && dragIndex !== idx) {
                      onReorderPage(dragIndex, idx);
                    }
                    setDragIndex(null);
                    setDropTargetIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDropTargetIndex(null);
                  }}
                  onClick={() => onSelectPage(idx)}
                  className={`group relative flex flex-col items-center p-1.5 rounded-lg cursor-pointer transition ${
                    isActive
                      ? 'bg-black/[0.07] dark:bg-white/[0.11]'
                      : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]'
                  } ${isDropTarget ? 'ring-2 ring-[var(--ui-accent)]' : ''}`}
                >
                  {/* Mini Page Preview */}
                  <div
                    className={`relative overflow-hidden rounded-[3px] shadow-xs transition ${
                      isActive
                        ? 'ring-2 ring-neutral-900 dark:ring-white'
                        : 'border border-black/15 dark:border-white/15'
                    }`}
                    style={{
                      width: thumbW,
                      height: thumbH,
                      backgroundColor: rect.backgroundColor,
                      ...(rect.pageStyle === 'ruled' || rect.pageStyle === 'realistic'
                        ? {
                            backgroundImage:
                              'repeating-linear-gradient(to bottom, transparent, transparent 4px, rgba(100, 116, 139, 0.18) 4px, rgba(100, 116, 139, 0.18) 5px)',
                          }
                        : rect.pageStyle === 'dotted'
                        ? {
                            backgroundImage:
                              'radial-gradient(rgba(15, 23, 42, 0.26) 0.65px, transparent 0.65px)',
                            backgroundSize: '4.5px 4.5px',
                          }
                        : rect.pageStyle === 'grid'
                        ? {
                            backgroundImage:
                              'linear-gradient(to right, rgba(15, 23, 42, 0.12) 0.6px, transparent 0.6px), linear-gradient(to bottom, rgba(15, 23, 42, 0.12) 0.6px, transparent 0.6px)',
                            backgroundSize: '5px 5px',
                          }
                        : {}),
                    }}
                  >
                    {items.map((item, i) => (
                      <div
                        key={i}
                        className="absolute rounded-[1px]"
                        style={{
                          left: `${Math.max(0, Math.min(96, item.x * 100))}%`,
                          top: `${Math.max(0, Math.min(96, item.y * 100))}%`,
                          width: `${Math.max(4, Math.min(100, item.w * 100))}%`,
                          height: `${Math.max(2, Math.min(100, item.h * 100))}%`,
                          backgroundColor:
                            item.type === 'text'
                              ? 'rgba(39, 39, 42, 0.34)'
                              : item.type === 'rect'
                              ? 'rgba(59, 130, 246, 0.25)'
                              : item.type === 'arrow'
                              ? 'rgba(113, 113, 122, 0.45)'
                              : 'rgba(100, 116, 139, 0.28)',
                        }}
                      />
                    ))}
                  </div>

                  {/* Label + Hover Actions */}
                  <div className="mt-1 flex w-full items-center justify-between px-1">
                    <span
                      className={`text-[10.5px] font-medium ${
                        isActive
                          ? 'text-neutral-900 dark:text-white'
                          : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        title="Duplicate page"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicatePage(idx);
                        }}
                        className="p-0.5 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                      >
                        <CopyPlus size={11} />
                      </button>
                      {pageRects.length > 1 && (
                        <button
                          type="button"
                          title="Delete page"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeletePage(idx);
                          }}
                          className="p-0.5 rounded text-neutral-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-[var(--ui-line)] p-1.5">
            <button
              type="button"
              onClick={() => onAddPage(pageRects.length - 1)}
              className="w-full py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer transition"
            >
              <Plus size={12} />
              <span>Add Page</span>
            </button>
          </div>
        </div>
      )}

      {/* Compact collapsed/toggle pill */}
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        title={isOpen ? 'Hide page thumbnails' : 'Show page thumbnails'}
        className="app-material h-8 px-2.5 rounded-xl flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white shadow-sm cursor-pointer transition"
      >
        <FileText size={13} className="opacity-75" />
        <span>
          Page {activePageIndex + 1} / {pageRects.length}
        </span>
        {isOpen ? (
          <ChevronLeft size={12} className="opacity-60" />
        ) : (
          <ChevronRight size={12} className="opacity-60" />
        )}
      </button>
    </div>
  );
};
