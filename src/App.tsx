import { useRef, useEffect, useState, useCallback, type ChangeEvent } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { flushNotebookStorage, useNotesStore } from './store/useNotesStore';
import { useUiStore } from './store/useUiStore';
import { useSettingsStore } from './store/useSettingsStore';
import { collectGarbage, deleteCachedPageImage, putPageImage, putPageText } from './store/imageStore';
import { deleteImageFromDisk, getNotebookFolderName, isTauriEnvironment } from './services/storageService';
import { StartScreen } from './components/Screens/StartScreen';
import { CreateNotebookDialog } from './components/Screens/CreateNotebookDialog';
import { CreateSectionDialog } from './components/Screens/CreateSectionDialog';
import { PdfExportDialog } from './components/Screens/PdfExportDialog';
import { SettingsDialog } from './components/Screens/SettingsDialog';
import { PageSettingsDialog } from './components/Screens/PageSettingsDialog';
import { Sidebar } from './components/Layout/Sidebar';
import { Canvas } from './components/Canvas/Canvas';
import { A4Workspace } from './components/Canvas/A4Workspace';
import { FloatingToolbar } from './components/Layout/FloatingToolbar';
import { CanvasElements } from './components/Canvas/CanvasElements';
import { buildA4PagesForImportedDocument } from './utils/a4Import';
import { getDocumentExtension, processDocxFile, processPptxFile } from './utils/documentProcessor';
import { insertElementsAt, isCopiedPlainText } from './utils/elementActions';
import { CanvasElement, ImageElement, PdfPageTextLayer, TextElement } from './types';
import { CommandPalette } from './components/CommandPalette/CommandPalette';
import { AiSidebar } from './components/AiSidebar/AiSidebar';
import { ResourceSidebar } from './components/ResourceSidebar/ResourceSidebar';
import { useAiStore } from './store/aiStore';
import { getCanvasCenter, getCanvasWorkArea } from './utils/canvasMath';
import { clipboardTextToNoteHtml } from './utils/markdownNote';
import { parseClipboardElements } from './utils/elementInput';
import { remapClonedGroupIds } from './utils/canvasGrouping';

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
  const fadeCanvasControls = useSettingsStore((state) => state.fadeCanvasControls);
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
  const setSelectedIds = useUiStore((state) => state.setSelectedIds);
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
  const [isPdfDialogOpen, setIsPdfDialogOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [pageSettingsId, setPageSettingsId] = useState<string | null>(null);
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

  useEffect(() => () => {
    if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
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
      if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey ||
          e.metaKey === e.ctrlKey) return;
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
      closing = true;
      try {
        if (!(await flushNotebookStorage())) event.preventDefault();
      } catch (error) {
        event.preventDefault();
        console.error('Could not save before closing:', error);
      } finally {
        closing = false;
      }
    });
    unlisten.catch(console.error);
    return () => { void unlisten.then((stop) => stop()).catch(console.error); };
  }, [storageStatus]);

  // Double click empty canvas creates new TextElement at canvas position (§8.1, §9.1)
  const handleDoubleClickCanvas = (canvasX: number, canvasY: number) => {
    if (!activeNotebookId || !activeSectionId) return;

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

    addElement(newTextElement);
    setSelectedId(newTextElement.id);
    setEditingId(newTextElement.id);
  };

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

  // Places one or more image files at the centre of the visible canvas
  const addImagesToCanvas = async (files: File[]) => {
    if (!activeNotebook || !activeSection || files.length === 0) return;
    const target = { notebookId: activeNotebook.id, sectionId: activeSection.id };

    const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(activeSection.viewport);

    const elements: ImageElement[] = [];
    for (let i = 0; i < files.length; i++) {
      try {
        elements.push(await buildImageElement(files[i], { x: canvasCenterX, y: canvasCenterY, index: i, notebookId: target.notebookId }));
      } catch (err) {
        console.error('Failed to load image attachment:', err);
        showToast(`Could not load image: ${files[i].name}`);
      }
    }

    // Batch add — single store update + single undo snapshot
    if (elements.length > 0 && !addElements(elements, target)) {
      await discardAttachments(elements.map(({ imageKey }) => imageKey), getNotebookFolderName(activeNotebook));
    }
  };

  // Process one document file (PDF, DOCX or PPTX)
  const importDocumentFile = async (file: File) => {
    if (!activeNotebook || !activeSection) return;
    const target = { notebookId: activeNotebook.id, sectionId: activeSection.id };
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
      await putPageImage(key, blob, target.notebookId);
      savedKeys.push(key);
    };
    const saveText = async (key: string, layer: PdfPageTextLayer) => {
      await putPageText(key, layer, target.notebookId);
      savedKeys.push(key);
    };
    try {
      const { left, width, height } = getCanvasWorkArea();
      const viewport = activeSection.viewport;
      const geometry = {
        viewport: { ...viewport, x: viewport.x - left },
        containerRect: { width, height },
      };
      const onProgress = (done: number, total: number) => {
        setImportProgress({ done, total });
      };

      let pages;
      if (extension === 'docx') {
        pages = await processDocxFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress);
      } else if (extension === 'pptx') {
        pages = await processPptxFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress);
      } else {
        const { processPdfFile } = await import('./utils/pdfProcessor');
        pages = await processPdfFile(file, geometry.viewport, geometry.containerRect, savePage, onProgress, saveText);
      }

      if (activeSection.kind === 'a4-pages') {
        const { nextPages, placedElements } = buildA4PagesForImportedDocument(activeSection, pages);
        if (!useNotesStore.getState().importA4PagesWithElements(target, nextPages, placedElements)) {
          await discardAttachments(savedKeys, getNotebookFolderName(activeNotebook));
          showToast('The original notebook section is no longer available.');
        }
      } else {
        // Batch add — single store update + single undo snapshot
        if (!addElements(pages, target)) {
          await discardAttachments(savedKeys, getNotebookFolderName(activeNotebook));
          showToast('The original notebook section is no longer available.');
        }
      }
    } catch (err) {
      await discardAttachments(savedKeys, getNotebookFolderName(activeNotebook));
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
    if (files.length === 0 || !activeSection || useUiStore.getState().isImporting) return;

    setIsImporting(true);
    try {
      const images = files.filter((file) => file.type.startsWith('image/'));
      const documents = files.filter((file) => !file.type.startsWith('image/'));
      if (images.length > 0) await addImagesToCanvas(images);
      for (const file of documents) await importDocumentFile(file);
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
        Boolean(target?.closest('.ProseMirror')) ||
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.isContentEditable ||
        Boolean(activeEl?.closest('.ProseMirror'));

      // If user is actively typing inside an input or text editor, let standard paste proceed
      if (isInput) return;
      if (!activeNotebook || !activeSection) return;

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
        const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(activeSection.viewport);

        try {
          const newImageElement = await buildImageElement(imageFile, {
            x: canvasCenterX,
            y: canvasCenterY,
            notebookId: activeNotebook.id,
            maxWidth: 500,
          });
          if (!addElements([newImageElement], { notebookId: activeNotebook.id, sectionId: activeSection.id })) {
            await discardAttachments([newImageElement.imageKey], getNotebookFolderName(activeNotebook));
            return;
          }
          const current = useNotesStore.getState();
          if (current.activeNotebookId === activeNotebook.id && current.activeSectionId === activeSection.id) {
            setSelectedId(newImageElement.id);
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

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const el of parsed) {
              if (el.type === 'arrow') {
                minX = Math.min(minX, el.startX, el.endX);
                minY = Math.min(minY, el.startY, el.endY);
                maxX = Math.max(maxX, el.startX, el.endX);
                maxY = Math.max(maxY, el.startY, el.endY);
              } else {
                minX = Math.min(minX, el.x);
                minY = Math.min(minY, el.y);
                maxX = Math.max(maxX, el.x + (el.width || 0));
                maxY = Math.max(maxY, el.y + (el.height || 0));
              }
            }
            const groupCenterX = (minX + maxX) / 2;
            const groupCenterY = (minY + maxY) / 2;

            const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(activeSection.viewport);

            let dx = 32;
            let dy = 32;
            const dist = Math.hypot(canvasCenterX - groupCenterX, canvasCenterY - groupCenterY);
            if (dist > 350) {
              dx = Math.round(canvasCenterX - groupCenterX);
              dy = Math.round(canvasCenterY - groupCenterY);
            }

            const maxZ = activeSection.elements.reduce((m, el) => Math.max(m, el.zIndex), 100);
            const groupPrepared = remapClonedGroupIds(parsed, { stripOrphanGroups: true });

            const newElements: CanvasElement[] = groupPrepared.map((el, idx) => {
              const newId = crypto.randomUUID();
              const newZ = maxZ + 1 + idx;
              if (el.type === 'arrow') {
                return {
                  ...el,
                  id: newId,
                  startX: el.startX + dx,
                  startY: el.startY + dy,
                  endX: el.endX + dx,
                  endY: el.endY + dy,
                  x: el.x + dx,
                  y: el.y + dy,
                  zIndex: newZ,
                };
              }
              return {
                ...el,
                id: newId,
                x: el.x + dx,
                y: el.y + dy,
                zIndex: newZ,
              };
            });

            addElements(newElements);
            if (newElements.length === 1) {
              setSelectedId(newElements[0].id);
            } else {
              setSelectedIds(newElements.map((item) => item.id));
            }
            showToast(`Pasted ${newElements.length} item${newElements.length > 1 ? 's' : ''}`);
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
        const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(activeSection.viewport);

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

        addElement(newTextElement);
        setSelectedId(newTextElement.id);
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
          const { x: canvasCenterX, y: canvasCenterY } = getCanvasCenter(activeSection.viewport);
          insertElementsAt(fallback, canvasCenterX, canvasCenterY);
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [activeNotebookId, activeSection, addElement, addElements, setSelectedId, setSelectedIds]);

  // Export current section to PDF
  const handleExportPdfClick = () => {
    if (!activeNotebook || !activeSection) return;
    if (activeSection.kind !== 'a4-pages' && activeSection.elements.length === 0) {
      showToast('Nothing to export — add a note or import a page first.');
      return;
    }
    // Leaving the editor flushes TipTap's buffered keystrokes into the store,
    // so the PDF always contains the very last character that was typed.
    setEditingId(null);
    setIsPdfDialogOpen(true);
  };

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
                Saving is paused until Notebook can read your library in Documents/Notebook.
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

      {/* Global Command + K Search & Quick Switcher Palette */}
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
          onCreate={(name, kind, a4Options) =>
            useNotesStore.getState().addSection(activeNotebook.id, name, {
              kind,
              pageStyle: a4Options?.pageStyle,
              orientation: a4Options?.orientation,
            })
          }
        />
      )}
      {activeNotebook && activeSection && pageSettingsId === activeSection.id && (
        <PageSettingsDialog
          section={activeSection}
          notebookId={activeNotebook.id}
          onChange={(settings) => useNotesStore.getState().setPageSettings(activeNotebook.id, activeSection.id, settings)}
          onClose={() => setPageSettingsId(null)}
        />
      )}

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
                data-fade-canvas-controls={fadeCanvasControls}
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
                <div className="fixed top-0 left-0 right-0 native-drag-strip drag-region z-50 pointer-events-none" />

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
                  <motion.div
                    id="canvas-work-area"
                    className="board-controls"
                    initial={reduceMotion ? false : { opacity: 0, y: -8 }}
                    animate={
                      isLeavingWorkspace
                        ? reduceMotion
                          ? { opacity: 0 }
                          : { opacity: 0, y: -6 }
                        : { opacity: 1, y: 0, transitionEnd: { transform: 'none' } }
                    }
                    transition={
                      isLeavingWorkspace
                        ? { duration: reduceMotion ? 0.12 : 0.15, ease: [0.32, 0, 0.67, 0] }
                        : reduceMotion
                          ? { duration: 0.16 }
                          : { type: 'spring', bounce: 0, duration: 0.4, delay: 0.16 }
                    }
                  >
                    <FloatingToolbar
                      onGoToLibrary={handleGoToLibrary}
                      onNewNote={() => {
                        if (!activeSection) return;
                        const { x, y } = getCanvasCenter(activeSection.viewport);
                        handleDoubleClickCanvas(x - 160, y - 24);
                      }}
                      onPageSettingsClick={activeSection ? () => setPageSettingsId(activeSection.id) : undefined}
                      onAddDocumentClick={handleImportClick}
                      onExportPdfClick={handleExportPdfClick}
                    />

                    {isImporting && importProgress && (
                      <div className="absolute bottom-8 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/10 bg-gray-900/90 px-5 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur-xl animate-slide-up dark:bg-[#1E1E1E]/95 dark:text-gray-100">
                        <span className="w-2 h-2 shrink-0 animate-ping rounded-full bg-white" />
                        <span>
                          {importProgress.done > 0
                            ? `Importing page ${importProgress.done} of ${importProgress.total}…`
                            : 'Importing document…'}
                        </span>
                      </div>
                    )}
                  </motion.div>

                  {/* Section Workspace */}
                  {activeSection?.kind === 'a4-pages' ? (
                    <A4Workspace
                      key={activeSection.id}
                      onDoubleClickCanvas={handleDoubleClickCanvas}
                      onPageSettingsClick={() => setPageSettingsId(activeSection.id)}
                    >
                      <CanvasElements onDoubleClickCanvas={handleDoubleClickCanvas} />
                    </A4Workspace>
                  ) : (
                    <Canvas onDoubleClickCanvas={handleDoubleClickCanvas}>
                      <CanvasElements onDoubleClickCanvas={handleDoubleClickCanvas} />
                    </Canvas>
                  )}
                </motion.main>

                {/* Export section as PDF */}
                {activeSection && (
                  <PdfExportDialog
                    isOpen={isPdfDialogOpen}
                    onClose={() => setIsPdfDialogOpen(false)}
                    section={activeSection}
                    elements={activeSection.elements}
                    notebookName={activeNotebook.name}
                    sectionName={activeSection.name}
                    onExported={(pages) =>
                      showToast(`Exported ${pages} page${pages === 1 ? '' : 's'} to PDF`)
                    }
                  />
                )}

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
