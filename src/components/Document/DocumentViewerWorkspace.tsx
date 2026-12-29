import {
  type ChangeEvent,
  type DragEvent,
  type FC,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Import,
  Minus,
  MoreHorizontal,
  PanelLeft,
  Plus,
} from '../Common/Icons';
import type { Section } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { getNotebookFolderName, isTauriEnvironment } from '../../services/storageService';
import {
  deleteOriginalDocument,
  downloadDocumentBlob,
  loadOriginalDocument,
  openDocumentExternally,
  revealDocumentFile,
  saveOriginalDocument,
} from '../../services/documentStorage';
import { revealFileManagerLabel } from '../../utils/platform';
import {
  buildDocumentFileName,
  detectDocumentFormat,
  documentFormatBadgeClass,
  documentFormatLabel,
  formatFileSize,
  stripDocumentExtension,
} from '../../utils/documentFile';
import { usePaneContext } from '../Workspace/PaneContext';
import { PdfNativeViewer } from './PdfNativeViewer';
import { OfficeNativeViewer } from './OfficeNativeViewer';

interface DocumentViewerWorkspaceProps {
  section: Section;
}

export const DocumentViewerWorkspace: FC<DocumentViewerWorkspaceProps> = ({ section }) => {
  const { notebookId, sectionId } = usePaneContext();
  const notebook = useNotesStore((s) => s.notebooks.find((n) => n.id === notebookId));
  const updateDocumentConfig = useNotesStore((s) => s.updateDocumentConfig);
  const renameSection = useNotesStore((s) => s.renameSection);

  const notebookFolder = notebook ? getNotebookFolderName(notebook) : '';
  const docConfig = section.documentConfig;

  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(docConfig?.fileName));
  const [isDragging, setIsDragging] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [showThumbnails, setShowThumbnails] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number }>({
    top: 48,
    right: 12,
  });

  const [zoom, setZoom] = useState<number>(docConfig?.zoom ?? 1);
  const [fitWidth, setFitWidth] = useState<boolean>(true);
  const [pdfMeta, setPdfMeta] = useState<{ totalPages: number; currentPage: number }>({
    totalPages: 0,
    currentPage: 1,
  });
  const [pageInput, setPageInput] = useState('1');

  const scrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const jumpToPageRef = useRef<((page: number) => void) | null>(null);

  useEffect(() => {
    setPageInput(String(pdfMeta.currentPage));
  }, [pdfMeta.currentPage]);

  // Load original unmodified file bytes
  useEffect(() => {
    let cancelled = false;
    setPdfMeta({ totalPages: 0, currentPage: 1 });
    if (!docConfig?.fileName || !notebookFolder) {
      setBlob(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadOriginalDocument(
      notebookFolder,
      sectionId,
      docConfig.fileName,
      docConfig.format
    ).then((loaded) => {
      if (cancelled) return;
      setBlob(loaded);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [docConfig?.fileName, docConfig?.format, notebookFolder, sectionId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => setIsScrolled(el.scrollTop > 8);
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [blob]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(target) &&
        !menuPopoverRef.current?.contains(target)
      ) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const importFile = useCallback(
    async (file: File) => {
      const format = detectDocumentFormat(file.name);
      if (!format) {
        window.dispatchEvent(
          new CustomEvent('notebook-toast', {
            detail: 'Choose a .pdf, .docx, or .pptx file.',
          })
        );
        return;
      }
      if (!notebook || !notebookFolder) return;

      const existingFiles = new Set(
        notebook.sections
          .filter((s) => s.id !== sectionId)
          .map((s) => s.documentConfig?.fileName)
          .filter((f): f is string => Boolean(f))
      );
      const targetFileName = buildDocumentFileName(file.name, existingFiles);

      try {
        const previousFileName = docConfig?.fileName;
        const ok = await saveOriginalDocument(
          notebook.id,
          notebookFolder,
          sectionId,
          targetFileName,
          file
        );
        if (!ok) throw new Error('Could not store the file.');
        updateDocumentConfig(notebook.id, sectionId, {
          fileName: targetFileName,
          format,
          fileSize: file.size,
          zoom: 1,
        });
        if (previousFileName && previousFileName !== targetFileName) {
          void deleteOriginalDocument(notebookFolder, sectionId, previousFileName, notebook.id);
        }
        if (!docConfig?.fileName && (section.name === 'New section' || section.name === 'Document')) {
          renameSection(notebook.id, sectionId, stripDocumentExtension(file.name));
        }
        setBlob(file);
        setZoom(1);
        setFitWidth(true);
        setMenuOpen(false);
        window.dispatchEvent(
          new CustomEvent('notebook-toast', { detail: `Imported ${file.name}` })
        );
      } catch (err) {
        window.dispatchEvent(
          new CustomEvent('notebook-toast', {
            detail: err instanceof Error ? err.message : 'Could not import file.',
          })
        );
      }
    },
    [docConfig?.fileName, notebook, notebookFolder, renameSection, section.name, sectionId, updateDocumentConfig]
  );

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void importFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void importFile(file);
  };

  const stepZoom = (delta: number) => {
    setFitWidth(false);
    setZoom((prev) => {
      const next = Math.max(0.5, Math.min(3, Math.round((prev + delta) * 10) / 10));
      updateDocumentConfig(notebookId, sectionId, { zoom: next });
      return next;
    });
  };

  const handlePdfMeta = useCallback((info: { totalPages: number; currentPage: number }) => {
    setPdfMeta(info);
  }, []);

  const handlePageSubmit = () => {
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isNaN(parsed) && parsed >= 1 && parsed <= pdfMeta.totalPages) {
      jumpToPageRef.current?.(parsed);
    } else {
      setPageInput(String(pdfMeta.currentPage));
    }
  };

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
      onChange={handleFileChange}
      className="hidden"
    />
  );

  if (!docConfig?.fileName || (!loading && !blob)) {
    return (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className="doc-viewer-shell flex h-full w-full items-center justify-center p-8"
      >
        {fileInput}
        <div
          className={`flex w-full max-w-md flex-col items-center rounded-2xl border border-dashed px-8 py-12 text-center transition ${
            isDragging
              ? 'border-[var(--ui-accent)] bg-[var(--ui-selection)] scale-[1.01]'
              : 'border-[var(--ui-line)] bg-[var(--ui-surface)]/75'
          }`}
        >
          <div className="mb-4 flex items-center gap-2">
            {(['pdf', 'docx', 'pptx'] as const).map((fmt) => (
              <span
                key={fmt}
                className={`rounded-md px-2 py-1 font-mono text-[10.5px] font-bold uppercase tracking-wide ${documentFormatBadgeClass(fmt)}`}
              >
                {fmt}
              </span>
            ))}
          </div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[var(--ui-ink)]">
            {docConfig?.fileName ? 'File not found on disk' : 'Open a document as-is'}
          </h2>
          <p className="mt-1.5 max-w-[300px] text-[12.5px] leading-relaxed text-[var(--ui-muted)]">
            {docConfig?.fileName
              ? `Could not locate “${docConfig.fileName}”. Drop or choose a file to restore it.`
              : 'Drop a PDF, Word (.docx), or PowerPoint (.pptx) file here. It opens directly in the viewer without being converted to notes.'}
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="app-action mt-5 inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] px-4 text-[12.5px] font-semibold active:scale-[0.97] transition"
          >
            <Import size={14} />
            <span>Choose file…</span>
          </button>
        </div>
      </div>
    );
  }

  const isPdf = docConfig.format === 'pdf';
  const sizeLabel = formatFileSize(docConfig.fileSize ?? blob?.size);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className="doc-viewer-shell relative flex h-full w-full min-h-0 flex-col overflow-hidden"
    >
      {fileInput}

      {/* Floating Apple Preview-style translucent toolbar */}
      <header className="doc-topbar" data-scrolled={isScrolled ? 'true' : undefined}>
        <div className="flex min-w-0 items-center gap-2">
          {isPdf && (
            <button
              type="button"
              onClick={() => setShowThumbnails((v) => !v)}
              title={showThumbnails ? 'Hide thumbnails' : 'Show thumbnails'}
              aria-label="Toggle page thumbnails"
              aria-pressed={showThumbnails}
              data-active={showThumbnails ? 'true' : undefined}
              className="md-icon-btn h-7 w-7 shrink-0"
            >
              <PanelLeft size={14.5} />
            </button>
          )}
          <span
            className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-wide ${
              documentFormatBadgeClass(docConfig.format)
            }`}
          >
            {docConfig.format}
          </span>
          <span className="truncate text-[12px] font-medium text-[var(--ui-ink)]">
            {docConfig.fileName}
          </span>
          {sizeLabel && (
            <span className="hidden lg:inline shrink-0 text-[11px] tabular-nums text-[var(--ui-muted)]">
              {sizeLabel}
            </span>
          )}
        </div>

        {/* Center pagination + zoom controls */}
        <div className="flex shrink-0 items-center justify-center gap-1.5">
          {(isPdf || docConfig.format === 'pptx') && pdfMeta.totalPages > 0 && (
            <div className="flex items-center gap-0.5 rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-fill)] px-1 py-0.5">
              <button
                type="button"
                disabled={pdfMeta.currentPage <= 1}
                onClick={() => jumpToPageRef.current?.(pdfMeta.currentPage - 1)}
                aria-label={isPdf ? 'Previous page' : 'Previous slide'}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ui-ink)] hover:bg-[var(--ui-press)] disabled:opacity-35"
              >
                <ChevronLeft size={13} />
              </button>
              <input
                type="text"
                inputMode="numeric"
                aria-label={isPdf ? 'Current page' : 'Current slide'}
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={handlePageSubmit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handlePageSubmit();
                    e.currentTarget.blur();
                  }
                }}
                className="w-8 bg-transparent text-center text-[11.5px] font-medium tabular-nums text-[var(--ui-ink)] focus:outline-none"
              />
              <span className="pr-1 text-[11px] tabular-nums text-[var(--ui-muted)]">
                / {pdfMeta.totalPages}
              </span>
              <button
                type="button"
                disabled={pdfMeta.currentPage >= pdfMeta.totalPages}
                onClick={() => jumpToPageRef.current?.(pdfMeta.currentPage + 1)}
                aria-label={isPdf ? 'Next page' : 'Next slide'}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ui-ink)] hover:bg-[var(--ui-press)] disabled:opacity-35"
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}

          <div className="hidden sm:flex items-center gap-0.5 rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-fill)] px-1 py-0.5">
            <button
              type="button"
              onClick={() => stepZoom(-0.15)}
              aria-label="Zoom out"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ui-ink)] hover:bg-[var(--ui-press)]"
            >
              <Minus size={12.5} />
            </button>
            <button
              type="button"
              onClick={() => {
                if (isPdf) {
                  setFitWidth(true);
                  setZoom(1);
                } else {
                  setZoom(1);
                }
              }}
              title="Reset zoom"
              className="min-w-[44px] cursor-pointer rounded-md px-1 py-0.5 text-[11px] font-medium tabular-nums text-[var(--ui-ink)] hover:bg-[var(--ui-press)]"
            >
              {isPdf && fitWidth ? 'Fit' : `${Math.round(zoom * 100)}%`}
            </button>
            <button
              type="button"
              onClick={() => stepZoom(0.15)}
              aria-label="Zoom in"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ui-ink)] hover:bg-[var(--ui-press)]"
            >
              <Plus size={12.5} />
            </button>
          </div>
        </div>

        {/* Right actions */}
        <div className="flex shrink-0 items-center justify-self-end gap-1">
          {isTauriEnvironment() && (
            <button
              type="button"
              onClick={() => {
                void openDocumentExternally(notebookFolder, docConfig.fileName).then((ok) => {
                  if (!ok) {
                    window.dispatchEvent(
                      new CustomEvent('notebook-toast', { detail: 'Could not open this document externally.' })
                    );
                  }
                });
              }}
              title={menuOpen ? undefined : `Open in default ${documentFormatLabel(docConfig.format)} app`}
              aria-label="Open in default app"
              className="md-icon-btn h-7 w-7"
            >
              <ExternalLink size={14} />
            </button>
          )}

          <div ref={menuRef} className="relative">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => {
                const next = !menuOpen;
                if (next && menuBtnRef.current) {
                  const rect = menuBtnRef.current.getBoundingClientRect();
                  setMenuAnchor({
                    top: Math.min(rect.bottom + 8, window.innerHeight - 200),
                    right: Math.max(10, window.innerWidth - rect.right),
                  });
                }
                setMenuOpen(next);
              }}
              aria-label="Document actions"
              aria-expanded={menuOpen}
              data-active={menuOpen ? 'true' : undefined}
              className="md-icon-btn h-7 w-7"
            >
              <MoreHorizontal size={14.5} />
            </button>

            {typeof document !== 'undefined' &&
              createPortal(
                <AnimatePresence>
                  {menuOpen && (
                    <motion.div
                      ref={menuPopoverRef}
                      initial={{ opacity: 0, scale: 0.96, y: -4 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96, y: -4 }}
                      transition={{ type: 'spring', bounce: 0, duration: 0.18 }}
                      style={{
                        position: 'fixed',
                        top: menuAnchor.top,
                        right: menuAnchor.right,
                        zIndex: 10050,
                        transformOrigin: 'top right',
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="md-popover w-52 max-w-[calc(100vw-20px)] p-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (blob) downloadDocumentBlob(docConfig.fileName, blob);
                          setMenuOpen(false);
                        }}
                        className="md-menu-row"
                      >
                        <Download size={13} />
                        <span>Download original…</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="md-menu-row"
                      >
                        <Import size={13} />
                        <span>Replace file…</span>
                      </button>
                      {isTauriEnvironment() && (
                        <>
                          <div className="my-1 border-t border-[var(--md-hairline-strong)]" />
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              void openDocumentExternally(notebookFolder, docConfig.fileName).then((ok) => {
                                if (!ok) {
                                  window.dispatchEvent(
                                    new CustomEvent('notebook-toast', { detail: 'Could not open this document externally.' })
                                  );
                                }
                              });
                            }}
                            className="md-menu-row"
                          >
                            <ExternalLink size={13} />
                            <span>Open in default app</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuOpen(false);
                              void revealDocumentFile(notebookFolder, docConfig.fileName).then((ok) => {
                                if (!ok) {
                                  window.dispatchEvent(
                                    new CustomEvent('notebook-toast', { detail: 'Could not reveal this document on disk.' })
                                  );
                                }
                              });
                            }}
                            className="md-menu-row"
                          >
                            <FolderOpen size={13} />
                            <span>{revealFileManagerLabel()}</span>
                          </button>
                        </>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>,
                document.body
              )}
          </div>
        </div>
      </header>

      {/* Main Viewer Stage */}
      {loading || !blob ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[var(--ui-muted)]">
          <FileText size={15} className="opacity-60" />
          <span>Loading {docConfig.fileName}…</span>
        </div>
      ) : docConfig.format === 'pdf' ? (
        <PdfNativeViewer
          blob={blob}
          zoom={zoom}
          fitWidth={fitWidth}
          showThumbnails={showThumbnails}
          scrollRef={scrollRef}
          onMeta={handlePdfMeta}
          jumpToPageRef={jumpToPageRef}
        />
      ) : (
        <OfficeNativeViewer
          blob={blob}
          format={docConfig.format}
          zoom={zoom}
          scrollRef={scrollRef}
          onMeta={handlePdfMeta}
          jumpToPageRef={jumpToPageRef}
        />
      )}

      {/* Drag-to-replace overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-[var(--ui-accent)] bg-[var(--ui-selection)]/85 backdrop-blur-sm">
          <span className="text-sm font-semibold text-[var(--ui-accent)]">
            Drop to replace document
          </span>
        </div>
      )}
    </div>
  );
};
