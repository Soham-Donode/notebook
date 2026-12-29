import { useRef, useEffect, useState, useCallback, type ChangeEvent } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { flushNotebookStorage, notebookFileOperationInProgress, type StoreSectionTarget, useNotesStore } from './store/useNotesStore';
import { useUiStore } from './store/useUiStore';
import { useSettingsStore } from './store/useSettingsStore';
import { collectGarbage, deleteCachedPageImage, putAudioBlob, putPageImage, putPageText } from './store/imageStore';
import { deleteImageFromDisk, getNotebookFolderName, isTauriEnvironment } from './services/storageService';
import { isMacPlatform, isWindowsPlatform } from './utils/platform';
import { StartScreen } from './components/Screens/StartScreen';
import {
  AudioNoteRecorderHost,
  type AudioNoteRecorderController,
} from './components/AudioNoteRecorder';
import type { AudioNoteDraft } from './hooks/useAudioNoteRecorder';
import { CreateNotebookDialog } from './components/Screens/CreateNotebookDialog';
import { CreateSectionDialog } from './components/Screens/CreateSectionDialog';
import { PdfExportDialog } from './components/Screens/PdfExportDialog';
import { SettingsDialog } from './components/Screens/SettingsDialog';
import { PageSettingsDialog } from './components/Screens/PageSettingsDialog';
import { Sidebar } from './components/Layout/Sidebar';
import { DrawingToolbar } from './components/Layout/DrawingToolbar';
import { FloatingToolbar } from './components/Layout/FloatingToolbar';
import { EditorWorkspace } from './components/Workspace/EditorWorkspace';
import { findLeaf, getAllLeaves, resolveActiveSelection } from './utils/editorLayout';
import { buildA4PagesForImportedDocument } from './utils/a4Import';
import { getDocumentExtension, processDocxFile, processPptxFile } from './utils/documentProcessor';
import { insertElementsAt, isCopiedPlainText, pasteElementsCentered } from './utils/elementActions';
import { ImageElement, AudioElement, PdfPageTextLayer, TextElement } from './types';
import { EmbedPicker } from './components/Canvas/EmbedPicker';
import { CommandPalette } from './components/CommandPalette/CommandPalette';
import { BacklinksPanel } from './components/Backlinks/BacklinksPanel';
import { AiSidebar } from './components/AiSidebar/AiSidebar';
import { ResourceSidebar } from './components/ResourceSidebar/ResourceSidebar';
import { useDriveSync } from './store/useSyncStore';
import { useAiStore } from './store/aiStore';
import { getCanvasCenter, getCanvasWorkArea } from './utils/canvasMath';
import { audioKeyFor, defaultAudioNoteName } from './utils/audio';
import { computeA4PageRects, getResolvedA4Config, getResolvedA4Pages } from './utils/a4Pages';
import { clipboardTextToNoteHtml } from './utils/markdownNote';
import { parseClipboardElements } from './utils/elementInput';

let startup: Promise<boolean> | undefined;

function initializeNotebookStorage(): Promise<boolean> {
  startup ??= (async () => {
    if (!(await useNotesStore.getState().hydrateFromDisk())) return false;
    // Another browser tab can have assets staged in IndexedDB before its
    // localStorage backup is committed. Only collect on desktop startup.
    if (!isTauriEnvironment()) return true;

    const { notebooks, trashedNotebooks } = useNotesStore.getState();
    const liveKeys = new Set<string>();
    for (const notebook of [...notebooks, ...trashedNotebooks]) {
      for (const section of notebook.sections) {
        for (const element of section.elements) {
          if ((element.type === 'pdf-page' || element.type === 'image') && element.imageKey) {
            liveKeys.add(element.imageKey);
          }
          if (element.type === 'pdf-page' && element.textKey) {
            liveKeys.add(element.textKey);
          }
          if (element.type === 'audio' && element.audioKey) {
            liveKeys.add(element.audioKey);
          }
        }
      }
    }
    for (const thread of useAiStore.getState().threads) {
      if (thread.imageKey) liveKeys.add(thread.imageKey);
    }
    await collectGarbage(liveKeys).catch(console.error);
    return true;
  })().catch((error) => {
    console.error('Error initializing notebook storage:', error);
    return false;
  }).then((ready) => {
    if (!ready) startup = undefined;
    return ready;
  });
  return startup;
}

export default function App() {
  const activeNotebookId = useNotesStore((state) => state.activeNotebookId);
  const activeSectionId = useNotesStore((state) => state.activeSectionId);
  const aiEnabled = useSettingsStore((state) => state.aiEnabled);
  const showPaperGrain = useSettingsStore((state) => state.showPaperGrain);
  const sidebarWidth = useSettingsStore((state) => state.sidebarWidth);
  const notebooks = useNotesStore((state) => state.notebooks);

  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute('data-paper-grain-off', !showPaperGrain);
    return () => root.removeAttribute('data-paper-grain-off');
  }, [showPaperGrain]);

  const activeNotebook = notebooks.find((nb) => nb.id === activeNotebookId);
  const activeSection = activeNotebook?.sections.find((s) => s.id === activeSectionId);

  const addElement = useNotesStore((state) => state.addElement);
  const addElements = useNotesStore((state) => state.addElements);
  const createNotebook = useNotesStore((state) => state.createNotebook);
  const setActiveNotebook = useNotesStore((state) => state.setActiveNotebook);

  const setEditingId = useUiStore((state) => state.setEditingId);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const isSidebarOpen = useUiStore((state) => state.isSidebarOpen);
  const isResourceSidebarOpen = useUiStore((state) => state.isResourceSidebarOpen);
  const resourceSidebarWidth = useUiStore((state) => state.resourceSidebarWidth);
  const isImporting = useUiStore((state) => state.isImporting);
  const importProgress = useUiStore((state) => state.importProgress);
  const setIsImporting = useUiStore((state) => state.setIsImporting);
  const setImportProgress = useUiStore((state) => state.setImportProgress);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isCreateSectionOpen, setIsCreateSectionOpen] = useState(false);
  const [createFolderId, setCreateFolderId] = useState<string | null>(null);
  const [pdfExportTarget, setPdfExportTarget] = useState<{
    notebookId: string;
    sectionId: string;
  } | null>(null);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [pageSettingsTarget, setPageSettingsTarget] = useState<{
    notebookId: string;
    sectionId: string;
  } | null>(null);
  const [storageStatus, setStorageStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [storageRecoveryMessage, setStorageRecoveryMessage] = useState<string | null>(null);
  const [choosingNotebookFolder, setChoosingNotebookFolder] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isLeavingWorkspace, setIsLeavingWorkspace] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduceMotion = useReducedMotion();

  const handleGoToLibrary = useCallback(() => {
    if (!useNotesStore.getState().activeNotebookId) return;
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    setIsLeavingWorkspace(true);
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 120 : 190;
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setActiveNotebook(null);
      setIsLeavingWorkspace(false);
    }, delay);
  }, [setActiveNotebook]);

  const handleGoToLibraryRef = useRef(handleGoToLibrary);
  handleGoToLibraryRef.current = handleGoToLibrary;

  useEffect(() => {
    if (activeNotebookId && leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setIsLeavingWorkspace(false);
  }, [activeNotebookId]);

  useEffect(() => {
    document.documentElement.dataset.platform = isMacPlatform()
      ? 'macos'
      : isWindowsPlatform()
      ? 'windows'
      : 'linux';
  }, []);

  useEffect(() => () => {
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 4000);
  }, []);

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  useEffect(() => {
    const onToast = (e: Event) => {
      const customEv = e as CustomEvent<string>;
      if (customEv.detail) {
        showToastRef.current(customEv.detail);
      }
    };
    window.addEventListener('notebook-toast', onToast);
    return () => window.removeEventListener('notebook-toast', onToast);
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.metaKey === e.ctrlKey) {
        return;
      }
      if (e.code === 'KeyW') {
        if (e.shiftKey) {
          e.preventDefault();
          useUiStore.getState().setEditingId(null);
          if (isTauriEnvironment()) {
            void getCurrentWindow().close().catch(console.error);
          }
          return;
        }
        if (document.querySelector('dialog[open]')) return;
        const state = useNotesStore.getState();
        if (!state.activeNotebookId) return;
        e.preventDefault();
        const selection = resolveActiveSelection(state.editorLayout);
        if (selection.activePaneId && selection.activeTab) {
          const leaves = getAllLeaves(state.editorLayout.root);
          const leaf = findLeaf(state.editorLayout.root, selection.activePaneId);
          if ((leaf?.tabs.length ?? 0) > 1 || leaves.length > 1) {
            useUiStore.getState().setEditingId(null, selection.activePaneId);
            state.closeTab(selection.activePaneId, selection.activeTab.id);
          }
        }
        return;
      }
      if (e.code === 'Backslash' && !document.querySelector('dialog[open]')) {
        const state = useNotesStore.getState();
        const selection = resolveActiveSelection(state.editorLayout);
        if (selection.activeNotebookId && selection.activeSectionId) {
          e.preventDefault();
          state.openSectionInSplit(
            selection.activeNotebookId,
            selection.activeSectionId,
            e.shiftKey ? 'bottom' : 'right'
          );
          return;
        }
      }
      if (e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === ',') {
        const openSettings = document.querySelector<HTMLDialogElement>('dialog.settings-dialog[open]');
        if (openSettings) {
          e.preventDefault();
          openSettings.close();
          return;
        }
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        setIsCommandPaletteOpen(false);
        setIsSettingsOpen(true);
        return;
      }
      if (document.querySelector('dialog[open]')) return;
      const { shortcuts } = useSettingsStore.getState();
      if (key === 'n' && storageStatus === 'ready') {
        e.preventDefault();
        setIsCommandPaletteOpen(false);
        const { activeNotebookId, notebooks } = useNotesStore.getState();
        if (activeNotebookId && notebooks.some((notebook) => notebook.id === activeNotebookId)) {
          setIsCreateSectionOpen(true);
        } else {
          setIsCreateModalOpen(true);
        }
        return;
      }
      if (key === 'f' && storageStatus === 'ready' && useNotesStore.getState().activeNotebookId) {
        e.preventDefault();
        e.stopPropagation();
        setIsCommandPaletteOpen(false);
        window.dispatchEvent(new Event('notebook-find-in-section'));
        return;
      }
      if (key === shortcuts.search) {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target?.isContentEditable || target?.closest?.('input, textarea, select, .ProseMirror') ||
          useUiStore.getState().editingId || !useNotesStore.getState().activeNotebookId) return;
      if (key === shortcuts.library) {
        e.preventDefault();
        handleGoToLibraryRef.current();
      } else if (key === shortcuts.sidebar) {
        e.preventDefault();
        useUiStore.getState().toggleSidebar();
      }
    };

    const handleOpenCommandPalette = () => {
      setIsCommandPaletteOpen(true);
    };
    const handleOpenNewSection = () => {
      if (useNotesStore.getState().activeNotebookId) {
        setIsCreateSectionOpen(true);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown, true);
    window.addEventListener('notebook-open-command-palette', handleOpenCommandPalette);
    window.addEventListener('notebook-open-new-section', handleOpenNewSection);

    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown, true);
      window.removeEventListener('notebook-open-command-palette', handleOpenCommandPalette);
      window.removeEventListener('notebook-open-new-section', handleOpenNewSection);
    };
  }, [storageStatus]);

  // Suppress the WebView's native right-click menu (Reload / Inspect Element)
  // everywhere except plain text inputs, where the native text menu is useful.
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea')) return;
      e.preventDefault();
    };
    document.addEventListener('contextmenu', handleContextMenu);
    return () => document.removeEventListener('contextmenu', handleContextMenu);
  }, []);

  useEffect(() => {
    let cancelled = false;
    initializeNotebookStorage().then((ready) => {
      if (!cancelled) setStorageStatus(ready ? 'ready' : 'error');
    });
    return () => { cancelled = true; };
  }, []);

  const retryNotebookStorage = async () => {
    setStorageRecoveryMessage(null);
    setStorageStatus('loading');
    const ready = await initializeNotebookStorage();
    setStorageStatus(ready ? 'ready' : 'error');
    return ready;
  };

  const chooseNotebookFolder = async () => {
    setChoosingNotebookFolder(true);
    setStorageRecoveryMessage(null);
    try {
      const { requestNotebookFolder } = await import('./services/requestNotebookFolder');
      const result = await requestNotebookFolder();
      if (result === 'wrong-folder') {
        setStorageRecoveryMessage('Select the Notebook folder inside Documents.');
      } else if (result === 'selected' && !(await retryNotebookStorage())) {
        setStorageRecoveryMessage('Notebook still can’t read its storage. Check Documents access for the app that launched Notebook, then retry.');
      }
    } catch (error) {
      console.error('Could not request notebook folder access:', error);
      setStorageRecoveryMessage('Could not open the folder picker. Check Documents access, then retry.');
    } finally {
      setChoosingNotebookFolder(false);
    }
  };

  // Tauri waits for the close handler before destroying the window.
  useEffect(() => {
    if (!isTauriEnvironment() || storageStatus !== 'ready') return;
    let closing = false;
    const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
      if (closing) {
        event.preventDefault();
        return;
      }
      if (useUiStore.getState().isImporting || notebookFileOperationInProgress()) {
        event.preventDefault();
        showToast('Wait for the current notebook operation to finish before closing.');
        return;
      }
      closing = true;
      try {
        if (!(await flushNotebookStorage())) event.preventDefault();
      } catch (error) {
        event.preventDefault();
        console.error('Could not save before closing:', error);
        showToast('Could not finish saving. Try closing again after checking storage access.');
      } finally {
        closing = false;
      }
    });
    unlisten.catch(console.error);
    return () => { void unlisten.then((stop) => stop()).catch(console.error); };
  }, [storageStatus, showToast]);

  // Keep ~/Documents/Notebook folders in sync when added or removed externally (e.g. Finder).
  useEffect(() => {
    if (!isTauriEnvironment() || storageStatus !== 'ready') return;
    const syncFolders = () => {
      if (useUiStore.getState().isImporting || notebookFileOperationInProgress()) return;
      void useNotesStore.getState().syncDiskFolders();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') syncFolders();
    };
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') syncFolders();
    }, 2000);
    window.addEventListener('focus', syncFolders);
    window.addEventListener('notebook-disk-sync-needed', syncFolders);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncFolders);
      window.removeEventListener('notebook-disk-sync-needed', syncFolders);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [storageStatus]);

  // Clear macOS traffic-light clearance in native fullscreen and restore it in windowed mode.
  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let active = true;
    const win = getCurrentWindow();
    const syncFullscreen = () => {
      win.isFullscreen().then((fullscreen) => {
        if (!active) return;
        if (fullscreen) document.documentElement.dataset.nativeFullscreen = 'true';
        else delete document.documentElement.dataset.nativeFullscreen;
      }).catch(() => {});
    };
    syncFullscreen();
    window.addEventListener('resize', syncFullscreen);
    const unlisten = win.onResized(syncFullscreen);
    unlisten.catch(() => {});
    return () => {
      active = false;
      window.removeEventListener('resize', syncFullscreen);
      void unlisten.then((stop) => stop()).catch(() => {});
      delete document.documentElement.dataset.nativeFullscreen;
    };
  }, []);

  const getActivePaneTarget = useCallback((): {
    target: StoreSectionTarget;
    notebook: NonNullable<typeof activeNotebook>;
    section: NonNullable<typeof activeSection>;
    viewport: NonNullable<typeof activeSection>['viewport'];
    paneId: string;
  } | null => {
    const state = useNotesStore.getState();
    const sel = resolveActiveSelection(state.editorLayout);
    const nb = state.notebooks.find((item) => item.id === sel.activeNotebookId);
    const sec = nb?.sections.find((item) => item.id === sel.activeSectionId);
    if (!nb || !sec || !sel.activePaneId) return null;
    return {
      target: {
        paneId: sel.activePaneId,
        tabId: sel.activeTab?.id,
        notebookId: nb.id,
        sectionId: sec.id,
      },
      notebook: nb,
      section: sec,
      viewport: sel.activeTab?.viewport ?? sec.viewport,
      paneId: sel.activePaneId,
    };
  }, []);

  // Double click empty canvas creates new TextElement at canvas position (§8.1, §9.1)
  const handleDoubleClickCanvas = useCallback(
    (canvasX: number, canvasY: number, explicitTarget?: StoreSectionTarget) => {
      const resolved = explicitTarget
        ? explicitTarget
        : getActivePaneTarget()?.target;
      if (!resolved?.notebookId || !resolved.sectionId) return;

      const { textDefaults } = useUiStore.getState();
      const newTextElement: TextElement = {
        id: crypto.randomUUID(),
        type: 'text',
        x: canvasX,
        y: canvasY,
        width: 320,
        height: null,
        content: '<p></p>',
        fontFamily: textDefaults.fontFamily,
        fontSize: textDefaults.fontSize,
        color: textDefaults.color || undefined,
        isBold: textDefaults.isBold,
        zIndex: 1000,
      };

      addElement(newTextElement, resolved);
      setSelectedId(newTextElement.id, resolved.paneId);
      setEditingId(newTextElement.id, resolved.paneId);
    },
    [addElement, getActivePaneTarget, setEditingId, setSelectedId]
  );

  // Trigger the shared import file picker (documents + images)
  const handleImportClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  /** Stores an image in IndexedDB and builds a canvas element centred on (x, y). */
  const buildImageElement = async (
    file: File,
    options: { x: number; y: number; notebookId: string; index?: number; maxWidth?: number }
  ): Promise<ImageElement> => {
    const { x, y, index = 0, maxWidth = 480 } = options;

    const imageKey = `img:${crypto.randomUUID()}`;

    // Measure natural dimensions
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error(`Could not decode ${file.name}`));
        img.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }

    const naturalWidth = img.naturalWidth || 400;
    const naturalHeight = img.naturalHeight || 300;
    const baseWidth = Math.min(maxWidth, naturalWidth);
    const baseHeight = Math.max(1, Math.round(baseWidth * (naturalHeight / naturalWidth)));
    await putPageImage(imageKey, file, options.notebookId);

    // Stagger multiple files slightly
    const offset = index * 24;

    return {
      id: crypto.randomUUID(),
      type: 'image',
      name: file.name,
      x: Math.round(x - baseWidth / 2 + offset),
      y: Math.round(y - baseHeight / 2 + offset),
      width: baseWidth,
      height: baseHeight,
      imageKey,
      isLocked: false,
      zIndex: 100 + index,
    };
  };

  const discardAttachments = async (keys: string[], folder: string) => {
    await Promise.allSettled(keys.flatMap((key) => [
      deleteCachedPageImage(key),
      deleteImageFromDisk(key, folder),
    ]));
  };

  const handleAudioNoteComplete = useCallback(
    async (draft: AudioNoteDraft) => {
      const { target } = draft;
      const state = useNotesStore.getState();
      const notebook =
        state.notebooks.find((nb) => nb.id === target.notebookId) ??
        state.trashedNotebooks.find((nb) => nb.id === target.notebookId);
      const section = notebook?.sections.find((sec) => sec.id === target.sectionId);
      if (!notebook || !section) {
        showToast('That notebook section closed before the recording finished.');
        return;
      }

      const width = 328;
      const height = 124;
      let x = Math.round(target.x - width / 2);
      let y = Math.round(target.y - height / 2);

      if (section.kind === 'a4-pages') {
        const rects = computeA4PageRects(getResolvedA4Pages(section), getResolvedA4Config(section));
        const page = rects.find(
          (rect) =>
            target.x >= rect.x &&
            target.x <= rect.x + rect.width &&
            target.y >= rect.y &&
            target.y <= rect.y + rect.height
        );
        if (page) {
          x = Math.round(Math.min(Math.max(x, page.x + 24), page.x + page.width - width - 24));
          y = Math.round(Math.min(Math.max(y, page.y + 24), page.y + page.height - height - 24));
        }
      }

      const audioKey = audioKeyFor(draft.mimeType);
      try {
        await putAudioBlob(audioKey, draft.blob, notebook.id);
      } catch (error) {
        console.error('Could not save the audio note:', error);
        showToast('Could not save the audio note.');
        return;
      }

      const element: AudioElement = {
        id: crypto.randomUUID(),
        type: 'audio',
        x,
        y,
        width,
        height,
        viewMode: 'full',
        name: defaultAudioNoteName(),
        audioKey,
        duration: Math.max(0.1, draft.duration),
        peaks: draft.peaks,
        createdAt: Date.now(),
        zIndex: 1000,
      };

      const stillThere = useNotesStore
        .getState()
        .notebooks.some((nb) => nb.sections.some((sec) => sec.id === target.sectionId));
      if (!stillThere) {
        await discardAttachments([audioKey], getNotebookFolderName(notebook));
        showToast('That notebook section closed before the recording finished.');
        return;
      }

      addElement(element, target);
      setSelectedId(element.id, target.paneId);
      showToast('Audio note added');
    },
    [addElement, setSelectedId, showToast]
  );

  const audioRecorderRef = useRef<AudioNoteRecorderController | null>(null);

  const startAudioNote = useCallback(
    (x?: number, y?: number, target?: StoreSectionTarget) => {
      let resolved = target;
      let pointX = x;
      let pointY = y;

      if (!resolved || pointX === undefined || pointY === undefined) {
        const ctx = getActivePaneTarget();
        if (!ctx) {
          showToast('Open a notebook section first.');
          return;
        }
        resolved = ctx.target;
        if (pointX === undefined || pointY === undefined) {
          const center = getCanvasCenter(ctx.viewport, ctx.paneId);
          pointX = center.x;
          pointY = center.y;
        }
      }

      if (!resolved.notebookId || !resolved.sectionId) return;
      void audioRecorderRef.current?.start({
        notebookId: resolved.notebookId,
        sectionId: resolved.sectionId,
        paneId: resolved.paneId,
        tabId: resolved.tabId,
        x: pointX,
        y: pointY,
      });
    },
    [getActivePaneTarget, showToast]
  );

  const startAudioNoteRef = useRef(startAudioNote);
  startAudioNoteRef.current = startAudioNote;

  useEffect(() => {
    const onRecordAudio = (event: Event) => {
      const detail = (event as CustomEvent<{ x: number; y: number; target?: StoreSectionTarget }>).detail;
      startAudioNoteRef.current(detail?.x, detail?.y, detail?.target);
    };
    window.addEventListener('notebook-record-audio', onRecordAudio);
    return () => window.removeEventListener('notebook-record-audio', onRecordAudio);
  }, []);

  // Places one or more image files at the centre of the active pane's canvas
  const addImagesToCanvas = async (files: File[], activeCtx: NonNullable<ReturnType<typeof getActivePaneTarget>>) => {
    if (files.length === 0) return;
    const { target, notebook, viewport, paneId } = activeCtx;

    const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(viewport, paneId);

    const elements: ImageElement[] = [];
    for (let i = 0; i < files.length; i++) {
      try {
        elements.push(await buildImageElement(files[i], { x: canvasCenterX, y: canvasCenterY, index: i, notebookId: notebook.id }));
      } catch (err) {
        console.error('Failed to load image attachment:', err);
        showToast(`Could not load image: ${files[i].name}`);
      }
    }

    // Batch add — single store update + single undo snapshot
    if (elements.length > 0 && !addElements(elements, target)) {
      await discardAttachments(elements.map(({ imageKey }) => imageKey), getNotebookFolderName(notebook));
    }
  };

  // Process one document file (PDF, DOCX or PPTX)
  const importDocumentFile = async (file: File, activeCtx: NonNullable<ReturnType<typeof getActivePaneTarget>>) => {
    const { target, notebook, section, viewport, paneId } = activeCtx;
    const extension = getDocumentExtension(file.name);
    if (extension === 'doc' || extension === 'ppt') {
      showToast(`Legacy .${extension} files aren't supported. Save as .${extension}x or PDF first.`);
      return;
    }
    if (extension !== 'pdf' && extension !== 'docx' && extension !== 'pptx') {
      showToast('Unsupported file type. Choose a PDF, DOCX or PPTX file.');
      return;
    }

    if (file.size > 128 * 1024 * 1024) {
      showToast('Documents are limited to 128 MB per file.');
      return;
    }
    setImportProgress({ done: 0, total: 1 });

    const savedKeys: string[] = [];
    const savePage = async (key: string, blob: Blob) => {
      await putPageImage(key, blob, notebook.id);
      savedKeys.push(key);
    };
    const saveText = async (key: string, layer: PdfPageTextLayer) => {
      await putPageText(key, layer, notebook.id);
      savedKeys.push(key);
    };
    try {
      const { left, width, height } = getCanvasWorkArea(paneId);
      const geometry = {
        viewport: { ...viewport, x: viewport.x - left },
        containerRect: { width, height },
      };
      const onProgress = (done: number, total: number) => {
        setImportProgress({ done, total });
      };

      let pages;
      if (extension === 'docx') {
        pages = await processDocxFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress, saveText);
      } else if (extension === 'pptx') {
        pages = await processPptxFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress, saveText);
      } else {
        const { processPdfFile } = await import('./utils/pdfProcessor');
        pages = await processPdfFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress, saveText);
      }

      const currentSection = useNotesStore.getState().notebooks
        .find((item) => item.id === notebook.id)?.sections.find((item) => item.id === section.id);
      let added = false;
      if (currentSection?.kind === 'a4-pages') {
        const { nextPages, placedElements } = buildA4PagesForImportedDocument(currentSection, pages);
        added = useNotesStore.getState().importA4PagesWithElements({ notebookId: notebook.id, sectionId: section.id }, nextPages, placedElements);
      } else if (currentSection) {
        added = addElements(pages, target);
      }
      if (!added) {
        await discardAttachments(savedKeys, getNotebookFolderName(notebook));
        showToast('The original notebook section is no longer available.');
      }
    } catch (err) {
      await discardAttachments(savedKeys, getNotebookFolderName(notebook));
      console.error('Failed to import document:', err);
      const label = extension === 'pptx' ? 'PowerPoint' : extension === 'docx' ? 'Word' : 'PDF';
      showToast(`Could not import ${label} file. Please check the file format.`);
    } finally {
      setImportProgress(null);
    }
  };

  // Single entry point for the Import button: routes documents and images
  const handleImportFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    const activeCtx = getActivePaneTarget();
    if (files.length === 0 || !activeCtx || useUiStore.getState().isImporting) return;

    setIsImporting(true);
    try {
      const images = files.filter((file) => file.type.startsWith('image/'));
      const documents = files.filter((file) => !file.type.startsWith('image/'));
      if (images.length > 0) await addImagesToCanvas(images, activeCtx);
      for (const file of documents) await importDocumentFile(file, activeCtx);
    } finally {
      setIsImporting(false);
    }
  };

  // Global Clipboard Paste Handler (Priority 1: Screenshot/Image, Priority 2: Canvas Elements, Priority 3: Plain text)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable ||
        Boolean(target?.closest?.('select, .ProseMirror')) ||
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.isContentEditable ||
        Boolean(activeEl?.closest('.ProseMirror'));

      // If user is actively typing inside an input or text editor, let standard paste proceed
      if (e.defaultPrevented || isInput || document.querySelector('dialog[open]')) return;
      const activeCtx = getActivePaneTarget();
      if (!activeCtx) return;
      const { target: paneTarget, notebook: targetNotebook, section: targetSection, viewport: targetViewport, paneId: targetPaneId } = activeCtx;

      const clipboardData = e.clipboardData;
      if (!clipboardData) return;

      // 1. Check for image files in clipboard (e.g. screenshots taken via Cmd+Shift+4)
      let imageFile: File | null = null;
      const items = clipboardData.items;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          imageFile = items[i].getAsFile();
          break;
        }
      }

      if (!imageFile && clipboardData.files.length > 0) {
        for (let i = 0; i < clipboardData.files.length; i++) {
          if (clipboardData.files[i].type.startsWith('image/')) {
            imageFile = clipboardData.files[i];
            break;
          }
        }
      }

      if (imageFile) {
        e.preventDefault();
        const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(targetViewport, targetPaneId);

        try {
          const newImageElement = await buildImageElement(imageFile, {
            x: canvasCenterX,
            y: canvasCenterY,
            notebookId: targetNotebook.id,
            maxWidth: 500,
          });
          if (!addElements([newImageElement], paneTarget)) {
            await discardAttachments([newImageElement.imageKey], getNotebookFolderName(targetNotebook));
            return;
          }
          const current = resolveActiveSelection(useNotesStore.getState().editorLayout);
          if (current.activeNotebookId === targetNotebook.id && current.activeSectionId === targetSection.id && current.activePaneId) {
            setSelectedId(newImageElement.id, current.activePaneId);
          }
          showToast('Pasted image from clipboard');
        } catch (err) {
          console.error('Failed to paste image from clipboard:', err);
          showToast('Could not paste image');
        }
        return;
      }

      // 2. Check for copied in-app canvas elements
      const rawElements = clipboardData.getData('application/x-notebook-elements');
      if (rawElements) {
        try {
          const parsed = parseClipboardElements(rawElements);
          if (parsed) {
            e.preventDefault();

            const center = getCanvasCenter(targetViewport, targetPaneId);
            await pasteElementsCentered(parsed, center.x, center.y, paneTarget);
            return;
          }
        } catch (err) {
          console.warn('Failed to parse application/x-notebook-elements:', err);
        }
      }

      // 3. Check for plain text in clipboard (from other apps or browsers)
      const pastedText = clipboardData.getData('text/plain');
      if (
        pastedText &&
        pastedText.trim() &&
        !pastedText.startsWith('[Notebook Elements') &&
        !isCopiedPlainText(pastedText)
      ) {
        e.preventDefault();
        const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(targetViewport, targetPaneId);

        const { html: paragraphs, isRich } = clipboardTextToNoteHtml(pastedText);
        const initialWidth = isRich ? 460 : 340;

        const { textDefaults } = useUiStore.getState();
        const newTextElement: TextElement = {
          id: crypto.randomUUID(),
          type: 'text',
          x: Math.round(canvasCenterX - initialWidth / 2),
          y: Math.round(canvasCenterY - 30),
          width: initialWidth,
          height: null,
          content: paragraphs || '<p></p>',
          fontFamily: textDefaults.fontFamily,
          fontSize: textDefaults.fontSize,
          color: textDefaults.color || undefined,
          isBold: textDefaults.isBold,
          zIndex: 1000,
        };

        addElement(newTextElement, paneTarget);
        setSelectedId(newTextElement.id, targetPaneId);
        showToast('Pasted text note');
        return;
      }

      // 4. Fallback to the in-app clipboard snapshot. Some WebView / clipboard
      // manager combinations only keep our "[Notebook Elements …]" marker and
      // drop the custom MIME payload; paste the most recent in-app copy instead.
      if (pastedText && (pastedText.startsWith('[Notebook Elements') || isCopiedPlainText(pastedText))) {
        const fallback = useUiStore.getState().clipboardElements;
        if (fallback && fallback.length > 0) {
          e.preventDefault();
          const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(targetViewport, targetPaneId);
          await insertElementsAt(fallback, canvasCenterX, canvasCenterY, paneTarget);
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [addElement, addElements, getActivePaneTarget, setSelectedId]);

  // Export target pane's section to PDF
  const handleExportPdfClick = (explicitNotebookId?: string, explicitSectionId?: string) => {
    const state = useNotesStore.getState();
    let targetNb = explicitNotebookId
      ? state.notebooks.find((n) => n.id === explicitNotebookId)
      : undefined;
    let targetSec =
      targetNb && explicitSectionId
        ? targetNb.sections.find((s) => s.id === explicitSectionId)
        : undefined;

    if (!targetNb || !targetSec) {
      const activeCtx = getActivePaneTarget();
      if (!activeCtx) return;
      targetNb = activeCtx.notebook;
      targetSec = activeCtx.section;
      setEditingId(null, activeCtx.paneId);
    } else {
      const activePaneId = resolveActiveSelection(state.editorLayout).activePaneId;
      if (activePaneId) setEditingId(null, activePaneId);
    }

    if (targetSec.kind !== 'a4-pages' && targetSec.elements.length === 0) {
      showToast('Nothing to export — add a note or import a page first.');
      return;
    }
    setPdfExportTarget({ notebookId: targetNb.id, sectionId: targetSec.id });
  };

  useDriveSync(storageStatus === 'ready');

  if (storageStatus !== 'ready') {
    return (
      <main className="w-full h-full flex items-center justify-center bg-canvas text-gray-900 dark:text-gray-100 p-8">
        <div className="max-w-lg text-center" role={storageStatus === 'error' ? 'alert' : 'status'}>
          <h1 className="text-lg font-semibold">
            {storageStatus === 'loading' ? 'Opening notebooks…' : 'Unable to open notebook storage'}
          </h1>
          {storageStatus === 'error' && (
            <>
              <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">
                {isTauriEnvironment()
                  ? 'Saving is paused until Notebook can read your library in Documents/Notebook.'
                  : 'Saving is paused because Notebook could not read this browser’s stored library.'}
              </p>
              {storageRecoveryMessage && (
                <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{storageRecoveryMessage}</p>
              )}
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                {import.meta.env.DEV && isTauriEnvironment() && (
                  <button type="button" className="app-action rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
                    disabled={choosingNotebookFolder} onClick={() => void chooseNotebookFolder()}>
                    Choose Notebook Folder
                  </button>
                )}
                <button type="button" className="app-control rounded-lg border border-[var(--ui-line)] px-4 py-2 text-sm font-medium disabled:opacity-50"
                  disabled={choosingNotebookFolder} onClick={() => void retryNotebookStorage()}>
                  Retry
                </button>
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <>
      {/* Global In-app Notification Toast */}
      {toastMessage && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[9999] px-5 py-2.5 rounded-2xl bg-gray-900/90 dark:bg-[#1E1E1E]/95 text-white dark:text-gray-100 text-xs font-medium backdrop-blur-xl shadow-2xl border border-white/15 dark:border-white/10 pointer-events-none flex items-center gap-2 animate-slide-up">
          <span>{toastMessage}</span>
        </div>
      )}

      <AudioNoteRecorderHost
        controllerRef={audioRecorderRef}
        onComplete={handleAudioNoteComplete}
      />

      {/* Global Command + K Search & Quick Switcher Palette */}
      <EmbedPicker />
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSettingsClick={() => setIsSettingsOpen(true)}
        onGoToLibrary={handleGoToLibrary}
      />
      {isSettingsOpen && <SettingsDialog onClose={() => setIsSettingsOpen(false)} />}
      <CreateNotebookDialog
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          setCreateFolderId(null);
        }}
        onCreate={(name) => createNotebook(name, createFolderId)}
      />
      {activeNotebook && (
        <CreateSectionDialog
          isOpen={isCreateSectionOpen}
          onClose={() => setIsCreateSectionOpen(false)}
          onCreate={(name, kind, options) => {
            if (kind === 'document' && options?.documentFile) {
              const file = options.documentFile;
              const targetNotebookId = activeNotebook.id;
              void Promise.all([
                import('./utils/documentFile'),
                import('./services/documentStorage'),
              ]).then(async ([{ detectDocumentFormat, buildDocumentFileName }, { saveOriginalDocument, MAX_VIEWER_DOCUMENT_BYTES }]) => {
                const format = detectDocumentFormat(file.name);
                if (!format) {
                  showToast('Choose a .pdf, .docx, or .pptx file.');
                  return;
                }
                if (file.size > MAX_VIEWER_DOCUMENT_BYTES) {
                  showToast('Documents are limited to 200 MB.');
                  return;
                }
                const freshNotebook = useNotesStore.getState().notebooks.find((n) => n.id === targetNotebookId);
                if (!freshNotebook) return;
                const created = useNotesStore.getState().addSection(freshNotebook.id, name, {
                  kind,
                  pageStyle: options?.pageStyle,
                  orientation: options?.orientation,
                });
                const existing = new Set(
                  freshNotebook.sections
                    .map((s) => s.documentConfig?.fileName)
                    .filter((f): f is string => Boolean(f))
                );
                const fileName = buildDocumentFileName(file.name, existing);
                const ok = await saveOriginalDocument(
                  freshNotebook.id,
                  getNotebookFolderName(freshNotebook),
                  created.id,
                  fileName,
                  file
                );
                if (ok) {
                  useNotesStore.getState().updateDocumentConfig(freshNotebook.id, created.id, {
                    fileName,
                    format,
                    fileSize: file.size,
                    zoom: 1,
                  });
                } else {
                  showToast('Could not save the document file.');
                }
              }).catch((err) => {
                showToast(err instanceof Error ? err.message : 'Could not import document.');
              });
              return;
            }
            useNotesStore.getState().addSection(activeNotebook.id, name, {
              kind,
              pageStyle: options?.pageStyle,
              orientation: options?.orientation,
            });
          }}
        />
      )}
      {(() => {
        if (!pageSettingsTarget) return null;
        const psNotebook = notebooks.find((n) => n.id === pageSettingsTarget.notebookId);
        const psSection = psNotebook?.sections.find((s) => s.id === pageSettingsTarget.sectionId);
        if (!psNotebook || !psSection) return null;
        return (
          <PageSettingsDialog
            section={psSection}
            notebookId={psNotebook.id}
            onChange={(settings) =>
              useNotesStore.getState().setPageSettings(psNotebook.id, psSection.id, settings)
            }
            onClose={() => setPageSettingsTarget(null)}
          />
        );
      })()}

      {/* Smooth dissociate/reassociate transition between Library and opened Notebook */}
      <MotionConfig reducedMotion="user">
        <div className="relative h-full w-full overflow-hidden bg-[var(--color-canvas)]">
          <AnimatePresence initial={false} mode="sync">
            {!activeNotebookId || !activeNotebook ? (
              <StartScreen
                key="library"
                onSettingsClick={() => setIsSettingsOpen(true)}
                onNewNotebookClick={(folderId) => {
                  setCreateFolderId(folderId ?? null);
                  setIsCreateModalOpen(true);
                }}
              />
            ) : (
              <motion.div
                key="workspace"
                className={`workspace-shell ${isTauriEnvironment() ? 'native-window' : ''}`}
                data-sidebar-open={isSidebarOpen}
                data-resource-sidebar-open={isResourceSidebarOpen}
                style={{
                  ['--workspace-sidebar-width' as string]: `${sidebarWidth}px`,
                  ['--resource-sidebar-width' as string]: `${resourceSidebarWidth}px`,
                  position: 'absolute',
                  inset: 0,
                }}
                initial={{ opacity: 0 }}
                animate={{
                  opacity: isLeavingWorkspace ? 0 : 1,
                  zIndex: isLeavingWorkspace ? 10 : 20,
                  pointerEvents: isLeavingWorkspace ? 'none' : 'auto',
                  transition: {
                    duration: reduceMotion ? 0.16 : isLeavingWorkspace ? 0.19 : 0.28,
                    delay: reduceMotion ? 0 : isLeavingWorkspace ? 0.03 : 0.09,
                    ease: [0.22, 1, 0.36, 1],
                  },
                }}
                exit={{ opacity: 0, zIndex: 10, pointerEvents: 'none', transition: { duration: 0.12 } }}
              >
                {/* Titlebar drag region for macOS Overlay */}
                <div className="fixed top-0 left-0 right-0 native-drag-strip drag-region z-50 pointer-events-none" data-tauri-drag-region />

                {/* Hidden import input — documents and images */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.doc,.docx,.ppt,.pptx,image/*,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                  multiple
                  onChange={handleImportFiles}
                  className="hidden"
                />

                {/* Sidebar */}
                <Sidebar
                  isExiting={isLeavingWorkspace}
                  onNewNotebookClick={() => setIsCreateModalOpen(true)}
                  onNewSectionClick={() => setIsCreateSectionOpen(true)}
                  onGoToStartScreen={handleGoToLibrary}
                />

                <motion.main
                  className="board-area @container relative h-full min-w-0 flex-1 overflow-hidden"
                  initial={reduceMotion ? false : { opacity: 0, scale: 0.96, filter: 'blur(8px)' }}
                  animate={
                    isLeavingWorkspace
                      ? reduceMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.965, filter: 'blur(7px)' }
                      : {
                          opacity: 1,
                          scale: 1,
                          filter: 'blur(0px)',
                          transitionEnd: { filter: 'none', transform: 'none' },
                        }
                  }
                  transition={
                    isLeavingWorkspace
                      ? { duration: reduceMotion ? 0.14 : 0.18, ease: [0.32, 0, 0.67, 0] }
                      : reduceMotion
                        ? { duration: 0.16 }
                        : {
                            scale: { type: 'spring', bounce: 0, duration: 0.46, delay: 0.11 },
                            opacity: { duration: 0.3, delay: 0.11, ease: [0.22, 1, 0.36, 1] },
                            filter: { duration: 0.32, delay: 0.11, ease: [0.22, 1, 0.36, 1] },
                          }
                  }
                >
                  <EditorWorkspace
                    renderTools={(docked) => (
                      <motion.div
                        className="board-tool-groups"
                        initial={reduceMotion ? false : { opacity: 0, y: docked ? 0 : -8 }}
                        animate={{
                          opacity: isLeavingWorkspace ? 0 : 1,
                          y: isLeavingWorkspace && !reduceMotion && !docked ? -6 : 0,
                          transitionEnd: { transform: 'none' },
                        }}
                        transition={
                          isLeavingWorkspace
                            ? { duration: reduceMotion ? 0.12 : 0.15, ease: [0.32, 0, 0.67, 0] }
                            : reduceMotion
                            ? { duration: 0.16 }
                            : { type: 'spring', bounce: 0, duration: 0.4, delay: 0.16 }
                        }
                      >
                        <FloatingToolbar
                          docked={docked}
                          onRecordAudio={() => startAudioNote()}
                          onNewNote={() => {
                            const activeCtx = getActivePaneTarget();
                            if (!activeCtx) return;
                            const { x, y } = getCanvasCenter(activeCtx.viewport, activeCtx.paneId);
                            handleDoubleClickCanvas(x - 160, y - 24, activeCtx.target);
                          }}
                          onInsertStickyNote={(preset) => {
                            const activeCtx = getActivePaneTarget();
                            if (!activeCtx) return;
                            const { x, y } = getCanvasCenter(activeCtx.viewport, activeCtx.paneId);
                            const { textDefaults } = useUiStore.getState();
                            const stickyEl: TextElement = {
                              id: crypto.randomUUID(),
                              type: 'text',
                              x: Math.round(x - preset.defaultWidth / 2),
                              y: Math.round(y - preset.minHeight / 2),
                              width: preset.defaultWidth,
                              height: null,
                              content: '<p></p>',
                              fontFamily: textDefaults.fontFamily,
                              fontSize: textDefaults.fontSize,
                              isBold: textDefaults.isBold,
                              stickyStyle: preset.id,
                              zIndex: 1000,
                            };
                            addElement(stickyEl, activeCtx.target);
                            setSelectedId(stickyEl.id, activeCtx.paneId);
                            setEditingId(stickyEl.id, activeCtx.paneId);
                          }}
                          onAddDocumentClick={handleImportClick}
                        />
                        <DrawingToolbar docked={docked} />
                      </motion.div>
                    )}
                    onDoubleClickCanvas={handleDoubleClickCanvas}
                    onPageSettingsClick={(nbId, secId) =>
                      setPageSettingsTarget({ notebookId: nbId, sectionId: secId })
                    }
                    onExportPdfClick={handleExportPdfClick}
                    onGoToLibrary={handleGoToLibrary}
                  />

                  <BacklinksPanel />

                  {isImporting && importProgress && (
                    <div className="board-import-progress">
                      <div role="status" className="flex items-center gap-3 rounded-full border border-white/10 bg-gray-900/90 px-5 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur-xl animate-slide-up dark:bg-[#1E1E1E]/95 dark:text-gray-100">
                        <span className="size-2 shrink-0 animate-ping rounded-full bg-white" />
                        <span>
                          {importProgress.done > 0
                            ? `Importing page ${importProgress.done} of ${importProgress.total}…`
                            : 'Importing document…'}
                        </span>
                      </div>
                    </div>
                  )}
                </motion.main>

                {/* Export section as PDF */}
                {(() => {
                  if (!pdfExportTarget) return null;
                  const exportNotebook = notebooks.find((n) => n.id === pdfExportTarget.notebookId);
                  const exportSection = exportNotebook?.sections.find(
                    (s) => s.id === pdfExportTarget.sectionId
                  );
                  if (!exportNotebook || !exportSection) return null;
                  return (
                    <PdfExportDialog
                      isOpen
                      onClose={() => setPdfExportTarget(null)}
                      section={exportSection}
                      elements={exportSection.elements}
                      notebookName={exportNotebook.name}
                      sectionName={exportSection.name}
                      onExported={(pages) =>
                        showToast(`Exported ${pages} page${pages === 1 ? '' : 's'} to PDF`)
                      }
                    />
                  );
                })()}

                {/* Floating Resources & Embeds sidebar (right) */}
                <ResourceSidebar />

                {/* Floating AI sidebar (right) — panel or minimized circular icon */}
                {aiEnabled && <AiSidebar />}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </MotionConfig>
    </>
  );
}
