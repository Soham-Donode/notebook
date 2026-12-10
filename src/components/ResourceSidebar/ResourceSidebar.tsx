import {
  type FC,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowUp,
  Bookmark,
  ChevronDown,
  ExternalLink,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  PlaySquare,
  Tag,
  Trash2,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import {
  DEFAULT_RESOURCE_SIDEBAR_WIDTH,
  MIN_RESOURCE_SIDEBAR_WIDTH,
  getMaxResourceSidebarWidth,
  useUiStore,
} from '../../store/useUiStore';
import type { NotebookResource } from '../../types';
import {
  formatResourceHost,
  normalizeEmbedUrl,
  normalizeResourceLink,
  openExternalResourceUrl,
  parseExternalUrl,
} from '../../utils/resourceUrl';

const EMPTY_RESOURCES: NotebookResource[] = [];

export const ResourceSidebar: FC = () => {
  const isOpen = useUiStore((s) => s.isResourceSidebarOpen);
  const setResourceSidebarOpen = useUiStore((s) => s.setResourceSidebarOpen);
  const width = useUiStore((s) => s.resourceSidebarWidth);
  const setWidth = useUiStore((s) => s.setResourceSidebarWidth);
  const aiEnabled = useSettingsStore((s) => s.aiEnabled);

  const activeNotebookId = useNotesStore((s) => s.activeNotebookId);
  const resources = useNotesStore((s) => {
    const nb = s.notebooks.find((n) => n.id === s.activeNotebookId);
    return nb?.resources ?? EMPTY_RESOURCES;
  });
  const addResource = useNotesStore((s) => s.addResource);
  const updateResource = useNotesStore((s) => s.updateResource);
  const removeResource = useNotesStore((s) => s.removeResource);

  const [isResizing, setIsResizing] = useState(false);
  const resizeSessionRef = useRef<{
    workspace: HTMLElement;
    pointerId: number;
    x: number;
    width: number;
    next?: number;
  } | null>(null);

  const [composerMode, setComposerMode] = useState<'link' | 'embed'>('link');
  const [manualMode, setManualMode] = useState(false);
  const [showTitleInput, setShowTitleInput] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLTextAreaElement>(null);

  const [expandedEmbeds, setExpandedEmbeds] = useState<Record<string, boolean>>({});
  const [tallEmbeds, setTallEmbeds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const handleWindowResize = () => {
      const maxWidth = getMaxResourceSidebarWidth();
      const current = useUiStore.getState().resourceSidebarWidth;
      if (current > maxWidth) setWidth(maxWidth);
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [setWidth]);

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => urlInputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const { pinnedResources, otherResources } = useMemo(() => {
    const pinned: NotebookResource[] = [];
    const other: NotebookResource[] = [];
    for (const item of resources) {
      if (item.pinned) pinned.push(item);
      else other.push(item);
    }
    return { pinnedResources: pinned, otherResources: other };
  }, [resources]);

  const handleResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    const panel = e.currentTarget.parentElement;
    const workspace = panel?.closest<HTMLElement>('.workspace-shell');
    if (!panel || !workspace) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeSessionRef.current = {
      workspace,
      pointerId: e.pointerId,
      x: e.clientX,
      width: panel.offsetWidth,
    };
    workspace.dataset.resourceResizing = 'true';
    setIsResizing(true);
  };

  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const session = resizeSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    const maxWidth = getMaxResourceSidebarWidth();
    const next = Math.round(
      Math.min(maxWidth, Math.max(MIN_RESOURCE_SIDEBAR_WIDTH, session.width + (session.x - e.clientX)))
    );
    if (next === (session.next ?? session.width)) return;
    session.next = next;
    session.workspace.style.setProperty('--resource-sidebar-width', `${next}px`);
  };

  const handleResizeEnd = (e: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const session = resizeSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    resizeSessionRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Pointer may already be released.
    }
    if (session.next !== undefined) {
      if (commit) setWidth(session.next);
      else session.workspace.style.setProperty('--resource-sidebar-width', `${useUiStore.getState().resourceSidebarWidth}px`);
    }
    delete session.workspace.dataset.resourceResizing;
    setIsResizing(false);
  };

  const toggleHalfWidth = () => {
    const half = getMaxResourceSidebarWidth();
    const next = width >= half - 24 ? DEFAULT_RESOURCE_SIDEBAR_WIDTH : half;
    setWidth(next);
  };

  const autoGrowComposer = () => {
    const el = urlInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  };

  const handleUrlInputChange = (value: string) => {
    setUrlInput(value);
    if (formError) setFormError(null);
    if (!manualMode) {
      const trimmed = value.trim().toLowerCase();
      if (
        trimmed.includes('<iframe') ||
        /(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(trimmed)
      ) {
        setComposerMode('embed');
      } else if (!trimmed) {
        setComposerMode('link');
      }
    }
  };

  const submitResource = () => {
    if (!activeNotebookId || !urlInput.trim()) return;
    const normalized =
      composerMode === 'embed'
        ? normalizeEmbedUrl(urlInput)
        : normalizeResourceLink(urlInput);

    if (!normalized) {
      setFormError(
        composerMode === 'embed'
          ? 'Enter a valid YouTube URL, <iframe>, or HTTPS embed link.'
          : 'Enter a valid web link (http or https).'
      );
      return;
    }

    const created = addResource(activeNotebookId, {
      kind: composerMode,
      title: titleInput.trim() || normalized.suggestedTitle,
      url: normalized.url,
      pinned: false,
    });
    if (created && composerMode === 'embed') {
      setExpandedEmbeds((prev) => ({ ...prev, [created.id]: true }));
    }
    setUrlInput('');
    setTitleInput('');
    setShowTitleInput(false);
    setManualMode(false);
    setComposerMode('link');
    setFormError(null);
    if (urlInputRef.current) {
      urlInputRef.current.style.height = 'auto';
    }
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitResource();
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitResource();
    }
  };

  const renderResourceItem = (item: NotebookResource) => {
    const url = parseExternalUrl(item.url);
    if (!url) return null;
    const isPinned = Boolean(item.pinned);

    if (item.kind === 'embed') {
      const isCollapsed = !expandedEmbeds[item.id];
      const isTall = Boolean(tallEmbeds[item.id]);
      const host = formatResourceHost(item.url);

      return (
        <div
          key={item.id}
          className="group overflow-hidden rounded-xl border border-black/[0.07] bg-black/[0.02] dark:border-white/[0.08] dark:bg-white/[0.03]"
        >
          <div className="flex items-center gap-2 px-2.5 py-2">
            <button
              type="button"
              onClick={() => setExpandedEmbeds((prev) => ({ ...prev, [item.id]: isCollapsed }))}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              aria-expanded={!isCollapsed}
            >
              <PlaySquare size={15} className="shrink-0 text-[var(--ui-accent)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[var(--ui-ink)]">{item.title}</p>
                <p className="truncate text-[11px] text-[var(--ui-muted)]">{host}</p>
              </div>
              <ChevronDown
                size={14}
                aria-hidden="true"
                className={`shrink-0 text-[var(--ui-muted)] transition-transform duration-150 ${
                  isCollapsed ? '-rotate-90' : ''
                }`}
              />
            </button>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                aria-pressed={isPinned}
                title={isPinned ? 'Unpin resource' : 'Pin resource'}
                aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
                onClick={() => activeNotebookId && updateResource(activeNotebookId, item.id, { pinned: !isPinned })}
                className={`flex size-6 items-center justify-center rounded-md transition ${
                  isPinned
                    ? 'bg-[var(--ui-selection)] text-[var(--ui-ink)]'
                    : 'text-[var(--ui-muted)] hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)]'
                }`}
              >
                <Pin size={12} fill={isPinned ? 'currentColor' : 'none'} />
              </button>
              {!isCollapsed && (
                <button
                  type="button"
                  title={isTall ? 'Compact 16:9 height' : 'Taller embed height'}
                  aria-label={isTall ? 'Compact 16:9 height' : 'Taller embed height'}
                  onClick={() => setTallEmbeds((prev) => ({ ...prev, [item.id]: !isTall }))}
                  className="flex size-6 items-center justify-center rounded-md text-[var(--ui-muted)] transition hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)]"
                >
                  {isTall ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                </button>
              )}
              <button
                type="button"
                title="Open in browser"
                aria-label={`Open ${item.title} in browser`}
                onClick={() => void openExternalResourceUrl(item.url)}
                className="flex size-6 items-center justify-center rounded-md text-[var(--ui-muted)] transition hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)]"
              >
                <ExternalLink size={12} />
              </button>
              <button
                type="button"
                title="Remove embed"
                aria-label={`Remove ${item.title}`}
                onClick={() => activeNotebookId && removeResource(activeNotebookId, item.id)}
                className="flex size-6 items-center justify-center rounded-md text-[var(--ui-muted)] transition hover:bg-red-500/15 hover:text-red-500 dark:hover:text-red-300"
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>

          {!isCollapsed && url.protocol === 'https:' && (
            <div className="relative border-t border-[var(--ui-line)] bg-black">
              <iframe
                src={url.href}
                title={item.title}
                sandbox="allow-scripts allow-presentation"
                className={`block w-full border-0 ${isTall ? 'h-[420px]' : 'aspect-video'} ${
                  isResizing ? 'pointer-events-none' : ''
                }`}
                allow="encrypted-media; picture-in-picture; fullscreen"
                referrerPolicy="strict-origin"
                allowFullScreen
              />
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        key={item.id}
        className="group flex items-center gap-2 rounded-xl border border-black/[0.07] bg-black/[0.02] px-2.5 py-2 transition hover:bg-black/[0.045] dark:border-white/[0.08] dark:bg-white/[0.03] dark:hover:bg-white/[0.06]"
      >
        <button
          type="button"
          onClick={() => void openExternalResourceUrl(item.url)}
          title={item.url}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-black/5 text-[var(--ui-muted)] dark:bg-white/[0.06]">
            <Link2 size={14} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-[var(--ui-ink)]">{item.title}</span>
            <span className="block truncate text-[11px] text-[var(--ui-muted)]">{formatResourceHost(item.url)}</span>
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-pressed={isPinned}
            title={isPinned ? 'Unpin resource' : 'Pin resource'}
            aria-label={isPinned ? `Unpin ${item.title}` : `Pin ${item.title}`}
            onClick={() => activeNotebookId && updateResource(activeNotebookId, item.id, { pinned: !isPinned })}
            className={`flex size-6 items-center justify-center rounded-md transition ${
              isPinned
                ? 'bg-[var(--ui-selection)] text-[var(--ui-ink)] opacity-100'
                : 'text-[var(--ui-muted)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/10 hover:text-[var(--ui-ink)] dark:hover:bg-white/10'
            }`}
          >
            <Pin size={12} fill={isPinned ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            title="Remove link"
            aria-label={`Remove ${item.title}`}
            onClick={() => activeNotebookId && removeResource(activeNotebookId, item.id)}
            className="flex size-6 items-center justify-center rounded-md text-[var(--ui-muted)] opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-red-500/15 hover:text-red-500 dark:hover:text-red-300"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setResourceSidebarOpen(true)}
        title="Resources & Embeds"
        aria-label="Resources & Embeds"
        aria-hidden={isOpen}
        tabIndex={isOpen ? -1 : 0}
        className={`board-resource-launcher app-material app-control fixed right-5 z-40 flex size-10 items-center justify-center rounded-full text-[var(--ui-muted)] no-drag ${
          aiEnabled ? 'bottom-[68px]' : 'bottom-5'
        }`}
      >
        <Bookmark size={18} />
      </button>

      <aside
        data-resource-panel
        data-open={isOpen}
        aria-label="Resources & Embeds"
        aria-hidden={!isOpen}
        inert={!isOpen}
        className="app-material resource-sidebar flex flex-col no-drag"
      >
        {/* Left-edge resize handle — drag left up to nearly half the page */}
        <div
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={(e) => handleResizeEnd(e, true)}
          onPointerCancel={(e) => handleResizeEnd(e, false)}
          onLostPointerCapture={(e) => handleResizeEnd(e, false)}
          onDoubleClick={toggleHalfWidth}
          title="Drag to resize (double-click to toggle wide)"
          className="no-drag absolute left-0 top-0 bottom-0 z-50 flex w-2 cursor-col-resize items-center justify-center group"
        >
          <div
            className={`h-12 w-1 rounded-full transition-colors duration-150 ${
              isResizing
                ? 'bg-gray-400 dark:bg-gray-500'
                : 'bg-transparent group-hover:bg-gray-300 dark:group-hover:bg-white/25'
            }`}
          />
        </div>

        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 dark:border-white/[0.06]">
          <div className="flex min-w-0 items-center gap-2 select-none">
            <span className="flex size-6 shrink-0 items-center justify-center text-[var(--ui-accent)]">
              <Bookmark size={15} />
            </span>
            <span className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
              Resources
            </span>
            {resources.length > 0 && (
              <span className="rounded-md bg-[var(--ui-fill)] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--ui-muted)]">
                {resources.length}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setResourceSidebarOpen(false)}
              title="Minimize"
              aria-label="Minimize resources sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ui-muted)] transition hover:bg-black/[0.05] hover:text-[var(--ui-ink)] active:scale-95 dark:hover:bg-white/[0.08]"
            >
              <Minus size={14} />
            </button>
          </div>
        </div>

        {/* Feed */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3">
          {resources.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center select-none">
              <p className="text-[15px] font-medium tracking-tight text-[var(--ui-ink)]">
                Keep references close at hand
              </p>
              <p className="mt-1 text-xs text-[var(--ui-muted)]">
                Paste a link, YouTube URL, or iframe below.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {pinnedResources.length > 0 && (
                <section aria-label="Pinned resources" className="space-y-2">
                  <div className="flex items-center gap-1.5 px-0.5 text-[11px] font-medium tracking-wide text-[var(--ui-muted)]">
                    <Pin size={11} aria-hidden="true" />
                    <span>Pinned</span>
                  </div>
                  <div className="space-y-2">{pinnedResources.map(renderResourceItem)}</div>
                </section>
              )}
              {otherResources.length > 0 && (
                <section aria-label="Saved resources" className="space-y-2">
                  {pinnedResources.length > 0 && (
                    <div className="px-0.5 text-[11px] font-medium tracking-wide text-[var(--ui-muted)]">
                      Saved
                    </div>
                  )}
                  <div className="space-y-2">{otherResources.map(renderResourceItem)}</div>
                </section>
              )}
            </div>
          )}
        </div>

        {/* ChatGPT-style Bottom Pill Composer */}
        <form onSubmit={handleAddSubmit} className="shrink-0 px-3 pb-3 pt-1">
          {formError && (
            <p className="mb-1.5 px-2 text-[11px] text-red-600 dark:text-red-300">{formError}</p>
          )}
          <div
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button, input, textarea')) return;
              urlInputRef.current?.focus();
            }}
            className="cursor-text rounded-[22px] border border-black/[0.08] bg-black/[0.035] px-3.5 pb-2 pt-2.5 transition focus-within:border-black/20 focus-within:bg-white/85 dark:border-white/[0.09] dark:bg-white/[0.055] dark:focus-within:border-white/22 dark:focus-within:bg-white/[0.075]"
          >
            <textarea
              ref={urlInputRef}
              rows={1}
              value={urlInput}
              onChange={(e) => {
                handleUrlInputChange(e.target.value);
                autoGrowComposer();
              }}
              onKeyDown={handleComposerKeyDown}
              placeholder={
                composerMode === 'embed'
                  ? 'Paste YouTube URL or <iframe>…'
                  : 'Paste a link or YouTube URL…'
              }
              className="block max-h-[96px] w-full resize-none bg-transparent text-[13px] leading-relaxed text-[var(--ui-ink)] placeholder:text-[var(--ui-muted)] focus:outline-none focus:shadow-none"
            />

            {showTitleInput && (
              <div className="mt-1.5 border-t border-black/[0.06] pt-1.5 dark:border-white/[0.07]">
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="Custom title (optional)"
                  className="w-full bg-transparent text-xs text-[var(--ui-ink)] placeholder:text-[var(--ui-muted)]/80 focus:outline-none focus:shadow-none"
                />
              </div>
            )}

            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setManualMode(true);
                    setComposerMode('link');
                    setFormError(null);
                    urlInputRef.current?.focus();
                  }}
                  className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
                    composerMode === 'link'
                      ? 'bg-black/[0.09] text-black dark:bg-white/[0.15] dark:text-white'
                      : 'text-[var(--ui-muted)] hover:bg-black/[0.05] hover:text-[var(--ui-ink)] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Link2 size={12} />
                  <span>Link</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setManualMode(true);
                    setComposerMode('embed');
                    setFormError(null);
                    urlInputRef.current?.focus();
                  }}
                  className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
                    composerMode === 'embed'
                      ? 'bg-black/[0.09] text-black dark:bg-white/[0.15] dark:text-white'
                      : 'text-[var(--ui-muted)] hover:bg-black/[0.05] hover:text-[var(--ui-ink)] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <PlaySquare size={12} />
                  <span>Embed</span>
                </button>
                <button
                  type="button"
                  aria-pressed={showTitleInput}
                  onClick={() => setShowTitleInput((prev) => !prev)}
                  className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition cursor-pointer ${
                    showTitleInput || titleInput.trim()
                      ? 'bg-black/[0.09] text-black dark:bg-white/[0.15] dark:text-white'
                      : 'text-[var(--ui-muted)] hover:bg-black/[0.05] hover:text-[var(--ui-ink)] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Tag size={11} />
                  <span>Title</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={!urlInput.trim()}
                title={composerMode === 'embed' ? 'Add embed (Enter)' : 'Save link (Enter)'}
                aria-label={composerMode === 'embed' ? 'Add embed' : 'Save link'}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#18181b] text-white transition hover:opacity-90 active:scale-90 disabled:cursor-not-allowed disabled:opacity-25 dark:bg-white dark:text-black cursor-pointer"
              >
                <ArrowUp size={15} strokeWidth={2.2} />
              </button>
            </div>
          </div>
        </form>
      </aside>
    </>
  );
};
