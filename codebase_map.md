# Codebase Map

> Quick-reference map of every file, major function, store, component, and event in **Notebook**.
> Keep this file updated whenever files, exported APIs, stores, or major functions are added, removed, or changed.

---

## Architecture & Data Flow Overview

- **Stack**: React 19 + Vite 8 + Tailwind v4 (`src/index.css`) + Zustand 5 + TipTap 3 + Motion, packaged with Tauri 2 (`src-tauri/`).
- **Entry & Shell**: `src/main.tsx` → `src/App.tsx`.
  - When `activeNotebookId` is `null`, renders `StartScreen` (library view).
  - When a notebook is active, renders `Sidebar`, `FloatingToolbar`, `Canvas` (`WorldLayer` → `CanvasElements`), `ResourceSidebar`, `AiSidebar` (if `aiEnabled`), plus modal dialogs (`CommandPalette`, `SettingsDialog`, `CreateNotebookDialog`, `PageSettingsDialog`, `PdfExportDialog`).
- **Coordinate Spaces**: Element geometry is stored in **canvas-space**; `Viewport` (`{ x, y, zoom }`) is per-section. Conversions live in `src/utils/canvasMath.ts`. `WorldLayer` applies `translate(viewport.x, viewport.y) scale(zoom)`. `useVisibleElements` culls offscreen elements with a 600 px margin.
- **Persistence**:
  - `localStorage`: `'notebook-v1'` (debounced backup via `useNotesStore`), `'notebook-settings'` (`useSettingsStore`), `'notebook-theme'` (`useThemeStore`), `'notebook-ai-v1'` (`useAiStore`, strips `apiKey`), `'notebook_last_opened_notebook'`, `'notebook_text_defaults'`, `'notebook_resource_sidebar_width'`, `'notebook_ai_sidebar_width'`.
  - IndexedDB (`idb-keyval`): keys `page:<uuid>:<n>`, `img:<uuid>`, `pdftext:<pdfId>:<n>`, `ai:<uuid>`. Managed via `src/store/imageStore.ts` with memoised object URLs (`urlCache`) and `collectGarbage()` on desktop startup.
  - Disk (Tauri `~/Documents/Notebook/`): authoritative on desktop startup (`hydrateFromDisk()`). `workspace.json` (folders, tags, expandedGroups) and `<folderName>/notebook.json` + `<folderName>/images/<sanitized-key>.(jpg|json)` via `src/services/storageService.ts` (350 ms debounced autosave, atomic write-then-rename).
- **Custom `window` Events**:
  - `'notebook-toast'` (`CustomEvent<string>`) — global toast notification (`App.tsx`)
  - `'notebook-open-command-palette'` — opens `CommandPalette` (`App.tsx`)
  - `'notebook-flip-arrow-draft'` — flips curvature of in-progress arrow draft (`Canvas.tsx`)
  - `'notebook-text-color'` (`CustomEvent<{ id?: string; color?: string }>`) — applies inline color in active TipTap editor (`TextCard.tsx`)
- **Dev Global**: `window.__notebook` exposes `{ notesStore, uiStore, aiStore, imageStore }` in `import.meta.env.DEV` (`src/main.tsx`).

---

## Google Drive sync

| File | Purpose |
| --- | --- |
| `src-tauri/src/sync/mod.rs` | Scoped native commands, single-flight coordination, retry scheduling metadata and staged applies |
| `src-tauri/src/sync/auth.rs` | PKCE and loopback authentication, system credential store and token refresh |
| `src-tauri/src/sync/provider.rs`, `google_drive.rs` | Provider contract, managed Drive records, Changes API and bounded transfers |
| `src-tauri/src/sync/model.rs`, `engine.rs` | Versioned revision envelopes, SHA-256 asset identities, initial preview, branch detection and conflicts |
| `src-tauri/src/sync/database.rs`, `local.rs` | Account-scoped SQLite state, canonical local snapshots and atomic commit |
| `src/services/syncService.ts`, `src/store/useSyncStore.ts` | IPC, successful local write notifications, debouncing, remote validation and editor coordination |
| `src/components/Sync/SyncSettings.tsx` | Account controls, library status, transfer progress and conflict review |

. [Google Drive sync guide](docs/google-drive-sync.md)

## Root & Configuration Files

| File | Purpose & Key Contents |
| :--- | :--- |
| `index.html` | HTML entry loading `/src/main.tsx`, favicon `/logo.png`, Google Font `Comic Neue`, `#root`. |
| `package.json` | Dependencies and npm scripts: `dev`, `typecheck`, `test` (`node --test tests/*.test.mjs`), `build`, `build:web`, `preview`, `tauri`, `doctor`, `build:current`, `build:macos`, `build:windows`, `build:linux`, `build:all`, `clean`. |
| `vite.config.ts` | Vite 8 config. Custom plugins: `renderPptxTextSafely()` (rewrites `pptx-preview` innerHTML sink to safe `textContent` via `<template>`), `restrictDevRequests()` (blocks cross-site dev requests & `/__open-in-editor`). Sets `optimizeDeps.include: ['pdfjs-dist']`, `exclude: ['pptx-preview']`, `build.target: 'esnext'`, port `1420`. |
| `tsconfig.json` | Strict TypeScript config (`ES2020`, `noUnusedLocals`, `noUnusedParameters`, `allowImportingTsExtensions`, `noEmit`). |
| `AGENTS.md` | Repository rules, build/architecture notes, and conventions. |
| `features.md` | User-facing feature inventory (keep updated when user-facing features change). |

---

## Build & Maintenance Scripts (`scripts/`)

| File | Major Functions & Behavior |
| :--- | :--- |
| `scripts/build.mjs` | Cross-platform production build runner (`parseArgs`, `checkBaseTools`, `checkNativeTools`, `checkRustTargets`, `checkWindowsCrossTools`, `checkDocker`, `buildMacos`, `buildWindows`, `buildLinux`, `copyArtifacts`, `writeChecksums`). Outputs to `builds/<platform>/` with `SHA256SUMS.txt`. Supports `--arch`, `--bundles`, `--quality` (fat LTO), `--ci`, `--dry-run`. |
| `scripts/clean.mjs` | Removes `dist/` and `builds/<platform>/` (recreating `.gitkeep`); `--target` also cleans `src-tauri/target`; `--all` also removes `node_modules`. |
| `scripts/doctor.mjs` | Checks Node 20.19+, npm, dependencies, Rust/Cargo, Tauri CLI, platform build tools, Rust targets, optional cross-compile tools (`cargo-xwin`, `makensis`, `llvm`, `docker`), and disk space. |

---

## Tauri Native Shell (`src-tauri/`)

| File | Purpose & Key Contents |
| :--- | :--- |
| `src-tauri/src/main.rs` | Desktop entrypoint calling `notebook_lib::run()`. |
| `src-tauri/src/lib.rs` | `run()`: initializes Tauri builder with `tauri_plugin_fs`, `tauri_plugin_dialog`, `tauri_plugin_opener`, and `tauri_plugin_clipboard_manager`. |
| `src-tauri/Cargo.toml` | Rust crate config; release profile uses `lto = "thin"` and `codegen-units = 16` for fast builds. |
| `src-tauri/tauri.conf.json` | App metadata (`com.notebook.desktop`), `titleBarStyle: "Overlay"`, CSP (`worker-src 'self' blob:`, `img-src 'self' data: blob: asset: http://asset.localhost`, `connect-src ... https://generativelanguage.googleapis.com`, `frame-src 'self' https:`), DMG layout (`dmg-background.png`). |
| `src-tauri/capabilities/default.json` | Grants `core:window:allow-destroy`, `opener:allow-open-url` (`http/https`), `clipboard-manager:allow-read-text`/`image`, `dialog:allow-open`/`save`, and `fs:*` scoped strictly to `$DOCUMENT/Notebook/**`. |

---

## Core Entry, Types, Hooks & Services (`src/`)

### `src/main.tsx`
- Top-level `Promise.withResolvers` polyfill (for WKWebView < 17.4).
- Attaches `window.__notebook` in dev mode.
- Mounts `<App />` inside `React.StrictMode`.

### `src/types.ts`
- `SCHEMA_VERSION = 5`, `DEFAULT_PAGE_SETTINGS`.
- Core types: `Notebook`, `NotebookResource`, `SectionGroup`, `FolderColor`, `WorkspaceFolder`, `WorkspaceTag`, `Section`, `PageSettings`, `Viewport`.
- Canvas element union `CanvasElement`: `BaseElement` (includes `groupIds?: string[]` from outermost to innermost), `TextElement` (`'text'`), `PdfPageElement` (`'pdf-page'`), `ImageElement` (`'image'`), `ArrowElement` (`'arrow'`), `RectElement` (`'rect'`).
- PDF text sidecar types: `PdfTextSpan`, `PdfPageTextLayer`.
- Tool/UI/AI types: `ToolMode`, `TextDefaults`, `ShapeDefaults`, `AiTone`, `AiSettings`, `AiMessage`, `AiThread`, `UiState` (includes `activeGroupId: string | null`).

### `src/App.tsx`
- `initializeNotebookStorage()` — singleton startup promise: calls `hydrateFromDisk()`, collects live asset keys (`imageKey`, `textKey`, AI `imageKey`), and runs `collectGarbage(liveKeys)` in Tauri.
- `App()` (default export):
  - Global keyboard shortcuts (`⌘,` Settings, `⌘N` new notebook/section, `⌘K` CommandPalette, `⌘J` library, `⌘B` sidebar).
  - Native right-click suppression outside `input`/`textarea`.
  - Tauri `onCloseRequested` handler calling `flushNotebookStorage()`.
  - `handleGoToLibrary()` — animated workspace exit before clearing `activeNotebookId`.
  - `showToast()` + `'notebook-toast'` listener.
  - `retryNotebookStorage()` & `chooseNotebookFolder()` (storage error recovery UI).
  - `handleDoubleClickCanvas()` — creates `TextElement` at canvas coords and enters edit mode.
  - `buildImageElement()`, `addImagesToCanvas()`, `importDocumentFile()`, `handleImportFiles()` — routes PDF/DOCX/PPTX/image imports with progress indicator and cleanup on failure (`discardAttachments()`).
  - Global `paste` listener — priority: (1) clipboard image, (2) `application/x-notebook-elements`, (3) external plain text / Markdown / LaTeX / code via `clipboardTextToNoteHtml()`, (4) fallback `uiStore.clipboardElements`.
  - `handleExportPdfClick()` — blurs active note editor and opens `PdfExportDialog`.

### `src/hooks/useVisibleElements.ts`
- `CULL_MARGIN = 600`.
- `getElementBounds(el)`, `filterVisibleElements(elements, viewport, width, height)`.
- `useVisibleElements()` — memoized hook with pan/zoom hysteresis (re-filters only when `elements` reference changes, pan delta > `CULL_MARGIN / 2`, or zoom delta > `0.05`).

### `src/lib/utils.ts`
- `cn(...inputs)` — `clsx` + `tailwind-merge` class combiner.

### `src/services/storageService.ts`
- `WorkspaceOrganization` (`{ folders, tags, expandedGroups }`).
- `isTauriEnvironment()`, `setMetadataWritesEnabled(enabled)`.
- `sanitizeFolderName(name)`, `getNotebookFolderName(notebook)`, `sanitizeKey(key)`.
- `findAvailableNotebookTarget(preferredName, existing)` — resolves name/folder collisions (`Name (2)`, etc.) checking both memory and disk.
- `initDocumentsStorage()`, `migrateLegacyStorageIfPresent()` (migrates legacy `notebooks.json` + `images/` to per-notebook folders).
- Serialized atomic write queue (`metadataWriteQueue` + `replaceDocumentFile()` write-temp-then-rename):
  - `saveNotebookToDisk(notebook)`, `saveNotebooksToDisk(notebooks)`, `setNotebookTrashed(notebook)`, `deleteNotebookFromDisk(notebook, { onlyIfTrashed })`.
  - `saveWorkspaceOrganization(data)`, `loadWorkspaceOrganization()`.
- `loadAllNotebooksFromDisk()` / `loadNotebooksFromDisk()` — deduplicated disk scan (`scanNotebooksFromDisk`) across `Notebook/*/notebook.json`.
- Asset disk mirroring: `saveImageToDisk(key, blob, folder, notebookId)`, `loadImageFromDisk(key, folder)`, `deleteImageFromDisk(key, folder)` (supports `.jpg` images and `.json` for `pdftext:` keys).

### `src/services/requestNotebookFolder.ts`
- `requestNotebookFolder()` — opens Tauri directory picker at `~/Documents/Notebook` to regain macOS folder permissions.

### `src/index.css`
- Tailwind v4 `@import "tailwindcss"`, `@font-face` (`Inter`), `@custom-variant dark`, `@theme` tokens.
- Light/dark CSS variables (`--color-canvas`, `--ui-surface`, `--ui-material`, `--paper-grain`, etc.) and `[data-paper="warm"|"cool"]` canvas themes.
- Component styles: `.app-material`, `.app-sheet`, `.compact-dialog`, `.folder-editor-dialog`, `.settings-dialog`, `.workspace-shell`, `.board-*` chrome/toolbar, `.resource-sidebar`, `.workspace-sidebar`, `.sidebar-*`, `.library-*`, `.pdf-text-layer`, `.note-card`, `.notebook-note` (TipTap typography, lowlight `.hljs-*` light & dark PDF themes, KaTeX math & popover, checklists, tables), `.ai-md` (AI chat Markdown + KaTeX).

---

## State Stores (`src/store/`)

### `src/store/useNotesStore.ts`
- Persisted Zustand store (`'notebook-v1'`, debounced `localStorage` backup + 350 ms debounced Tauri disk autosave subscription).
- Exports: `useNotesStore`, `flushNotebookStorage()`, `useActiveNotebook()`, `useActiveSection()`.
- Notebook & library actions: `createNotebook`, `deleteNotebook` (soft-trash), `restoreNotebook`, `permanentlyDeleteNotebook` (preserves shared image keys across other notebooks), `setActiveNotebook`, `renameNotebook`, `toggleFavorite`, `setNotebookFolder`, `setNotebooks`, `addNotebook`.
- Resource actions: `addResource`, `updateResource`, `removeResource`.
- Folder & org actions: `createFolder`, `updateFolder`, `deleteFolder`, `setExpandedGroup`.
- Section & group actions: `addSection` (supports `kind: 'canvas' | 'a4-pages'`), `renameSection`, `moveSection`, `createSectionGroup`, `updateSectionGroup`, `removeSectionGroup`, `setSectionGroup`, `deleteSection`, `setActiveSection`, `setPageSettings`, `navigateToSection`, `toggleSectionFavorite`, `toggleNoteFlag`.
- A4 Page actions (all undo-tracked except scroll persistence): `setSectionScrollState`, `setSectionFitMode`, `updateA4Config`, `updateA4PageMeta`, `insertA4Page`, `duplicateA4Page`, `deleteA4Page`, `reorderA4Page`, `importA4PagesWithElements`.
- Viewport actions: `setViewport`, `resetViewport`, `zoomIn`, `zoomOut`, `setZoomLevel`.
- Element & undo actions (50-step per-section in-memory stacks): `addElement`, `addElements`, `updateElement`, `updateElementsBatch`, `groupElements`, `ungroupElements`, `setElementsLocked`, `moveElement`, `moveElements`, `reconcileConnectors`, `deleteElement`, `deleteElements` (runs `normalizeSectionGroups` & `reconcileSectionConnectors`), `clearCanvas`, `commitUndoSnapshot(elementsSnapshot?)`, `undo`, `redo`.
- Startup: `hydrateFromDisk()`.

### `src/store/useUiStore.ts`
- Transient UI Zustand store (`useUiStore`), plus `MIN_RESOURCE_SIDEBAR_WIDTH`, `DEFAULT_RESOURCE_SIDEBAR_WIDTH`, `getMaxResourceSidebarWidth()`.
- Selection & editing: `selectedId`, `selectedIds`, `activeGroupId`, `editingId`, `setSelectedId`, `setSelectedIds`, `toggleSelectedId`, `clearSelection`, `setActiveGroupId`, `setEditingId`.
- Panels & import state: `isSidebarOpen`, `isAiSidebarOpen`, `isResourceSidebarOpen` (opening AI closes Resources and vice-versa), `resourceSidebarWidth` (persisted in `localStorage`), `isImporting`, `importProgress`.
- Tool, guides & clipboard: `activeTool` (`'select' | 'hand' | 'arrow' | 'rect' | 'ai-capture'`), `alignmentGuides`, `setAlignmentGuides`, `clearAlignmentGuides`, `connectorTargetPreview`, `setConnectorTargetPreview`, `clearConnectorTargetPreview`, `liveDragOffset`, `setLiveDragOffset`, `clearLiveDragOffset`, `clipboardElements`, `pasteCount`, `textDefaults` (persisted in `localStorage`), `shapeDefaults`, `resetUi`.

### `src/store/useSettingsStore.ts`
- Persisted Zustand store (`'notebook-settings'`).
- Constants/helpers: `defaultShortcuts`, `shortcutKeys`, `MIN_SIDEBAR_WIDTH`, `MAX_SIDEBAR_WIDTH`, `formatShortcut(key)`.
- State/actions: `showCanvasGrid`, `snapToGrid`, `showPaperGrain`, `fadeCanvasControls`, `aiEnabled`, `sidebarWidth`, `shortcuts`, plus setters (`setSnapToGrid`, etc.) & `resetShortcuts()`.

### `src/store/useThemeStore.ts`
- `useThemeStore` — manages `preference` (`'system' | 'light' | 'dark'`, persisted under `'notebook-theme'`) and resolved `theme` (`'light' | 'dark'`), toggles `document.documentElement.classList` `'dark'` and listens to OS `prefers-color-scheme`.

### `src/store/aiStore.ts`
- Persisted Zustand store (`'notebook-ai-v1'`, version 2; `apiKey` is intentionally **memory-only** and stripped on persist).
- Constants: `AI_SYSTEM_PROMPT`, `AI_TONE_PROMPTS` (`formal`, `friendly`, `genz`, `hinglish`).
- Actions: `saveSettings`, `setActiveThread`, `startThreadFromCapture(blob, width, height)`, `sendMessage(threadId, text)` (streams Gemini SSE via `streamGemini()`), `stopStreaming(threadId)`, `removeThread(threadId)`.
- Subscribes to `useSettingsStore` to abort active streams and close AI sidebar/tool when `aiEnabled` becomes `false`.

### `src/store/imageStore.ts`
- In-memory caches: `urlCache` (`Map<string, string>`), `textLayerCache` (`Map<string, PdfPageTextLayer>`).
- `putPageImage(key, blob, notebookId?)` — writes to disk (in Tauri) + caches in IDB.
- `cachePageImage(key, blob)` — IDB-only cache for archive imports.
- `getPageImageUrl(key)`, `getPageBlob(key)` — IDB first, falls back to `loadImageFromDisk()`.
- `putPageText(key, layer, notebookId?)`, `getPageText(key)` — PDF text layer JSON sidecars (`pdftext:*`).
- `putAiImage(key, blob)` — IDB-only storage for `ai:*` captures.
- `deleteCachedPageImage(key)`, `deletePageImage(key)`.
- `collectGarbage(liveKeys)`, `revokeAllCachedUrls()`.

---

## Utilities (`src/utils/`)

| File | Major Functions & Exports |
| :--- | :--- |
| `a4Import.ts` | `buildA4PagesForImportedDocument(section, importedPages)` — scales and maps imported PDF/DOCX/PPTX pages onto aspect-matching A4 sheets. |
| `a4Pages.ts` | `A4_PORTRAIT_WIDTH`, `A4_PORTRAIT_HEIGHT`, `A4_LANDSCAPE_WIDTH`, `A4_LANDSCAPE_HEIGHT`, `A4_PAGE_STYLE_OPTIONS`, `normalizeA4PageStyle`, `getSectionKind`, `getResolvedA4Config`, `getResolvedA4Pages`, `computeA4PageRects`, `getA4DocumentBounds`, `getElementPageIndex`, `checkElementBoundaries`, `insertA4PageOp`, `duplicateA4PageOp`, `deleteA4PageOp`, `reorderA4PageOp`, `updateA4OrientationOp`, `parsePageRangeInput`, `computeA4FitZoom`, `isDarkCanvasSurfaceForElement` — structured edge-to-edge A4 pagination geometry, paper styles (`blank`/`ruled`/`dotted`/`grid`/`realistic`), overflow checks, and undo-safe page operations. |
| `aiActions.ts` | `getElementsBBox(elements)`, `sendCanvasRegionToAI({ container, region, viewport, firstMessage })` — captures canvas region, opens thread & AI sidebar. |
| `aiClient.ts` | `listGeminiModels(apiKey)` (filters to `generateContent` + `flash-lite` models), `streamGemini(options)` (SSE streaming to `generativelanguage.googleapis.com` with 60 ms delta throttling), `loadImageBase64(imageKey, blob)` (LRU-4 base64 cache). |
| `bundle.ts` | Legacy unwired JSON/base64 export/import (`exportNotebookBundle`, `saveNotebookToDisk`, `importNotebookBundle`). Do not wire new UI to this. |
| `canvasAlignment.ts` | `getSnapThreshold`, `collectNeighborBoxes`, `computeDragSnap`, `computeResizeSnap`, `computePointSnap`, `createDragSnapSession`, `buildSelectionUnits`, `computeAlignUpdates`, `computeDistributeUpdates` — smart object edge/center/corner snapping, equal-spacing detection, grid fallback, and group-preserving align/distribute calculations. |
| `canvasGrouping.ts` | `measureElementBounds`, `measureElementsBox`, `getSelectableGroupId`, `resolveClickSelection`, `expandSelectionWithGroups`, `getSelectedGroupId`, `canGroupSelection`, `canUngroupSelection`, `normalizeSectionGroups`, `groupElementsInList`, `ungroupElementsInList`, `remapClonedGroupIds`, `computeGroupResizeUpdates`, `getParentGroupId`, `getGroupAncestorChain`, `getGroupMemberElements`. |
| `canvasMath.ts` | `MIN_ZOOM` (0.25), `MAX_ZOOM` (3.0), `GRID_BASE_SPACING` (28), `clamp`, `getCanvasWorkArea()`, `getCanvasCenter(viewport)`, `screenToCanvas()`, `canvasToScreen()`, `calculateCursorZoom()`, `calculateTargetZoom()`, `getDotGridStyle(viewport)`. |
| `captureRegion.ts` | `captureCanvasRegion(container, region, viewport)` — rasterizes `#infinite-canvas-container` via `html2canvas-pro` (hiding `[data-ai-capture-hide]`), crops to region, caps long edge at 1600 px JPEG. |
| `clipboard.ts` | `hasClipboardContent()`, `pasteFromClipboard(placement)` — unified system/in-app paste using Tauri native clipboard (`readImage`, `readText`) + Web Clipboard API (`application/x-notebook-elements`, `text/plain`). |
| `codeHighlight.ts` | `lowlight` (common languages), `resolveHighlightLanguage`, `detectCodeLanguage`, `looksLikeRawCode`, `highlightCodeElementsInDom(root)` (offline `<pre><code>` highlighting for PDF export). |
| `color.ts` | `DEFAULT_STROKE_LIGHT`, `DEFAULT_STROKE_DARK`, `isDarkColor(color)`, `resolveShapeColor(color, isDark)`, `withAlpha(color, alpha)`. |
| `connectorGeometry.ts` | `ARROW_HEAD_LEN`, `ARROW_HEAD_WIDTH`, `isConnectableElement`, `getElementPorts`, `resolveBindingPoint`, `findConnectorSnapTarget`, `computeConnectorGeometry`, `reconcileSectionConnectors`, `shouldArrowRigidTranslate`, `getStrokeDashStyle` — shared connector routing (`curved`/`straight`/`orthogonal`), port & perimeter attachment snapping, dash patterns, arrowhead heads, label positioning, and live connector reconciliation. |
| `documentProcessor.ts` | `processDocxFile(...)` (dynamic `docx-preview`), `processPptxFile(...)` (dynamic `pptx-preview`), `getDocumentExtension(fileName)`. Validates ZIP bounds via `fflate`, rasterizes pages with `html2canvas-pro` & `pageSizing.ts`. |
| `elementActions.ts` | `getSelectedElements`, `getElementBounds`, `rememberCopiedPlainText`, `isCopiedPlainText`, `copyElements`, `insertElementsAt`, `insertElementsNear`, `pasteClipboardNear`, `pasteClipboardAt`, `duplicateElements` (remaps cloned `groupIds` & connector bindings), `removeElements`, `bringElementsToFront`, `sendElementsToBack`, `selectElementAtScope`, `toggleElementSelectionAtScope`, `prepareDragSelectionForElement`, `applyLiveDragTransforms`, `clearLiveDragTransforms`, `groupSelection`, `ungroupSelection`, `enterGroupFromElement`, `alignSelection`, `distributeSelection`. |
| `elementInput.ts` | `isRecord`, `readCanvasElement(value)` (validates & sanitizes imported/clipboard elements, including `groupIds` & connector routing/style/bindings/labels), `parseClipboardElements(raw)`. |
| `exportA4Pdf.ts` | `exportA4SectionToPdf(section, notebookName, options)` — physical-mm WYSIWYG vector & selectable-text A4 PDF exporter (`jsPDF` native paths/text/tables/list markers/arrows/paper patterns/invisible imported PDF text layer), supporting single page, custom page ranges, and mixed portrait/landscape sheets. |
| `exportPdf.ts` | `PdfExportCancelled`, `exportSectionToPdf(elements, notebookName, sectionName, options)` — measures text notes offscreen, plans bounding-box horizontal strip layout (`planLayout`, `planSheet`), builds per-page DOM clones (`buildPageElement`), rasterizes via `html2canvas-pro` at 200 dpi, composites crisp vector connectors (`drawArrow` via `computeConnectorGeometry`, including curved/straight/orthogonal paths, dashed/dotted strokes, and label pills) on canvas, packs into `jsPDF`, saves via Tauri dialog or browser download. |
| `fuzzySearch.ts` | `fuzzyMatch(pattern, text)`, `searchAndRankItems(items, query)` — ranks current notebook sections first, highlights match indices. |
| `markdownNote.ts` | `normalizeLatexDelimiters`, `markdownToNoteHtml` (unified + remark-parse + remark-gfm + remark-math + remark-rehype), `looksLikeMarkdownOrLatex`, `isCodeEditorClipboardHtml`, `cleanRichPastedHtml` (preserves KaTeX `<annotation>`), `clipboardTextToNoteHtml`. |
| `noteHtml.ts` | `sanitizedNoteContent(html)` — DOMPurify whitelist for note HTML, `language-*` code classes, math attributes, and safe inline CSS styles. |
| `notebookArchive.ts` | `exportNotebookArchive(notebook)` & `importNotebookArchive(source?)` — `.notebook` ZIP packing/unpacking via `fflate` (`manifest.json`, `notebook.json`, `images/*`), strict size/entry limits (256 MiB archive / 16 MiB metadata / 32 MiB image), ID/key/groupId regeneration (`regenerateNotebookIds`), collision-safe target lookup. |
| `pageSizing.ts` | `PAGE_CARD_WIDTH` (800), `MIN_PAGE_ASPECT` (0.55), `MAX_PAGE_ASPECT` (1.65), `PAGE_IMAGE_WIDTH` (1600), `PAGE_IMAGE_MAX_HEIGHT` (2600), `normalizePageSize()`, `getPageRasterScale()`. |
| `pdfProcessor.ts` | `processPdfFile(file, viewport, containerRect, savePage, onProgress?, saveText?)` — configures `pdfjs-dist` worker, renders JPEG pages, and extracts `PdfPageTextLayer` spans (`extractPdfPageTextLayer`). |
| `plainText.ts` | `plainTextToHtml(text)` — escapes HTML and wraps lines in `<p>` tags. |
| `resourceUrl.ts` | `parseExternalUrl`, `normalizeResourceLink`, `normalizeEmbedUrl` (YouTube watch/short/live/playlist/`<iframe>` normalization), `formatResourceHost`, `openExternalResourceUrl`. |
| `sectionGroups.ts` | `moveSectionToGroup(sections, groups, sectionId, target)`, `groupSections(sections, groups)`. |
| `workspaceSearch.ts` | `buildWorkspaceIndex(notebooks, activeNotebookId)` — flattens notebooks, sections, notes (with math text extraction), and documents into `SearchItem[]` (WeakMap-cached). |

---

## UI Components (`src/components/`)

### Canvas (`src/components/Canvas/`)
| File | Components / Exports & Behavior |
| :--- | :--- |
| `A4Workspace.tsx` | `A4Workspace` — vertically scrollable A4 Pages editor reusing `<CanvasElements />`, rendering full-bleed centered A4 paper sheets with `<A4PagePattern />`, shadows, optional page footers, hover page controls, "+ Add Page" bar, page overflow indicators, fit-width/fit-page zooming, scroll persistence, marquee, and connector/shape drafting. |
| `A4PagePattern.tsx` | `A4PagePattern` & `A4PaperStyleThumbnail` — vector SVG page overlays and miniature picker thumbnails for `blank`, `ruled`, `dotted`, `grid`, and tactile warm cotton `realistic` paper (organic `feTurbulence` grain + soft edge shading + sepia rules). |
| `A4PageThumbnailRail.tsx` | `A4PageThumbnailRail` — collapsible bottom-left thumbnail navigator showing miniature page previews (with paper pattern indicators), active page indicator, smooth scroll jump, drag-and-drop page reordering, duplicate/delete actions, and quick Add Page. |
| `Canvas.tsx` | `Canvas` — `#infinite-canvas-container`. Handles trackpad/wheel pan & cursor zoom, macOS WebKit `gesture*` pinch zoom, Space/middle/Hand-tool panning, marquee box selection (with `Shift`-add & group expansion), connector hover-port snapping & curved/straight/orthogonal drafting previews (`commitArrow`), rectangles (`commitRect`), and AI region captures, `handleAskSelection`, keyboard shortcuts (`V/H/A/R/T`, `⌥A`, `⌘G/⇧⌘G`, `Enter` group drill-in, `⌘Z/⇧⌘Z`, `⌘+/⌘-/⌘0`, `⌘A`, `⌘D`, `Delete`, `Esc`), and right-click `CanvasContextMenu`. |
| `WorldLayer.tsx` | `WorldLayer` (memo) — `#canvas-world-layer` applying `translate(viewport.x, viewport.y) scale(zoom)`. |
| `CanvasElements.tsx` | `CanvasElements` (memo) — renders culled elements from `useVisibleElements()` to `TextCard`, `PdfPageCard`, `ImageCard`, `ArrowCard`, `RectCard`, plus `ConnectorHandlesOverlay`, `AlignmentGuidesOverlay`, and `GroupSelectionOverlay`. |
| `ConnectorHandlesOverlay.tsx` | `ConnectorHandlesOverlay` — renders zoom-compensated bounding highlight and 4 cardinal perimeter ports on hovered/targeted connectable elements from `useUiStore.connectorTargetPreview`. |
| `AlignmentGuidesOverlay.tsx` | `AlignmentGuidesOverlay` — renders zoom-compensated smart alignment lines, edge/corner `×` markers, and numeric spacing pills from `useUiStore.alignmentGuides`. |
| `GroupSelectionOverlay.tsx` | `GroupSelectionOverlay` — renders active group scope outline & breadcrumb (`Canvas > Group`), unified group/multi-selection bounding box, 8 zoom-compensated snap-enabled resize handles (live `computeGroupResizeUpdates` + `computeResizeSnap` + single undo snapshot), and unified floating action bar (`Group`/`Ungroup`/Align & Distribute popover/`ElementQuickActions`). |
| `CanvasContextMenu.tsx` | `CanvasContextMenu` — element & empty-canvas right-click menu: copy selected PDF text, Ask AI, Edit/Favorite/Pin note, Connector label/routing/line style/detach controls, Cut/Copy/Paste/Duplicate, Group/Ungroup/Enter/Exit group, Align (6 modes) & Distribute Horizontal/Vertical, Bring to Front/Send to Back, Lock/Unlock, Delete, Select All, New Note, Reset View. |
| `ElementQuickActions.tsx` | `ElementQuickActions` — floating quick-action bar (Copy, Paste, Duplicate, optional Lock/Unlock, Delete) honoring multi-selection. |
| `TextCard.tsx` | `TextCard` (memo) — TipTap editor (`StarterKit`, `CodeBlockLowlight`, `TableKit`, `InlineMath`, `BlockMath`, `TextStyleKit`, `TaskList`, `TaskItem`, `Placeholder`) with inline `/` slash-command trigger (`SlashCommandMenu`). Supports Markdown/LaTeX/code paste handling, debounced store sync (`CONTENT_COMMIT_DELAY = 140 ms`), single-undo-per-session snapshotting, snap-enabled width-only & corner font-scale resizing, 120fps CSS-transform multi-drag with smart alignment snapping, auto-cleanup of untouched empty notes, and white A4 print-ink contrast. |
| `SlashCommandMenu.tsx` | `SlashCommandMenu`, `SLASH_COMMAND_ITEMS`, `filterSlashCommands` — portal-mounted floating `/` command palette anchored to live TipTap caret coordinates for blocks (`H1–H3`, lists, checklist, quote, code block, LaTeX math, table, divider) and inline styles (`Bold`, `Italic`, `Underline`, `Strikethrough`, `Inline Code`, `Clear Formatting`). |
| `MathExtension.ts` | `InlineMath`, `BlockMath` TipTap atom nodes with `$...$`/`$$...$$` `InputRule`s, KaTeX rendering, and `openMathEditPopover()` inline editor. |
| `PdfPageCard.tsx` | `PdfPageCard` (memo) — renders imported PDF/DOCX/PPTX page image, optional selectable `.pdf-text-layer` when locked, lock/unlock, aspect-preserving snap-enabled SW/SE resize, snap-enabled drag move, and double-click on locked page to create a note. |
| `ImageCard.tsx` | `ImageCard` (memo) — renders image attachment from `imageStore`, lock/unlock, 4-corner aspect-preserving snap-enabled resize, snap-enabled drag move, double-click locked to create note. |
| `ArrowCard.tsx` | `ArrowCard` (memo) — renders curved, straight, and orthogonal SVG connectors with live bound-endpoint tracking, snap-enabled object attachment & point snapping on start/end handles, curvature/elbow leg handle, solid/dashed/dotted stroke styles, `none`/`start`/`end`/`both` arrowheads, colors, inline text labels, detach control, and compact style/routing popovers. |
| `RectCard.tsx` | `RectCard` (memo) — renders rounded annotation rectangle with 8-handle snap-enabled live resize (Shift preserves aspect ratio) and snap-enabled multi-drag. |

### Layout (`src/components/Layout/`)
| File | Components / Exports & Behavior |
| :--- | :--- |
| `Sidebar.tsx` | `Sidebar` — floating workspace sidebar: Back to Library, custom `LiquidGlassSelect` notebook switcher dropdown (with inline rename/delete/new), Search palette button, section folders (`sectionGroups`), drag-and-drop section reordering/grouping, inline section rename, section options dialog, Favorites & Pinned notes section, compact-width scrim & escape handling. |
| `SidebarResizeHandle.tsx` | `SidebarResizeHandle` — pointer & keyboard (`ArrowLeft`/`ArrowRight`/`Home`/`End`) resize handle updating `--workspace-sidebar-width` and `useSettingsStore.sidebarWidth`. |
| `FloatingToolbar.tsx` | `FloatingToolbar` — top-left collapsed-sidebar pill (open sidebar, back, section title), top-right actions pill (zoom %, `Aa` format popover for font/size/bold/color, PDF export button, overflow menu for Page Settings/Theme/Export/Reset/Clear), right-edge vertical tool rail (`Hand`, `Select`, `New note`, `Arrow`, `Rect`, `Import`), and empty-board hint. |

### Screens & Dialogs (`src/components/Screens/`)
| File | Components / Exports & Behavior |
| :--- | :--- |
| `StartScreen.tsx` | `StartScreen` — library dashboard with sidebar filters (`Notebooks`, `Folders`, `Favorites`, `Trash`), search, `HoverBorderGradient` "New notebook" CTA, `.notebook` import/export, color-coded folder grid & drag-to-folder assignment, multi-select "Add notebooks" picker, notebook rename/move/trash/restore/permanent delete. |
| `CreateNotebookDialog.tsx` | `CreateNotebookDialog` — modal `<dialog>` for creating a new notebook. |
| `CreateSectionDialog.tsx` | `CreateSectionDialog` — modal `<dialog>` for creating a new section with name input, illustrated **Infinite Canvas** vs **A4 Pages** workspace selector cards (`⌘N` / Sidebar `+`), **Portrait** / **Landscape** toggle, and a 5-option miniature-preview A4 paper style picker. |
| `FolderIcon.tsx` | `FolderIcon`, `FOLDER_COLOR_PALETTE`, `FOLDER_COLORS` (`blue`, `purple`, `green`, `pink`, `amber`). |
| `PageSettingsDialog.tsx` | `PageSettingsDialog` — per-section canvas grid & paper tone for Infinite Canvas, or orientation, visual paper-style preview pickers, page numbers, and active page color/style/orientation overrides for A4 Pages. |
| `PdfExportDialog.tsx` | `PdfExportDialog` — modal driving `exportSectionToPdf()` for Infinite Canvas or `exportA4SectionToPdf()` (All / Current / Custom range + page number toggle) for A4 Pages. |
| `SettingsDialog.tsx` | `SettingsDialog` — App Settings modal: appearance tiles (`System`/`Light`/`Dark`), Paper grain toggle, workspace grid, snap-to-grid, & fading controls toggles, new-note font size/bold defaults, configurable shortcuts, and Ask AI toggle. |

### Sidebars, Palette & Common (`src/components/`)
| File | Components / Exports & Behavior |
| :--- | :--- |
| `AiSidebar/AiSidebar.tsx` | `AiSidebar`, `CaptureHint` — resizable floating right AI panel (and minimized bottom-right launcher button) switching between `AiSettings`, empty capture prompt, and unified `AiChatFeed` + `AiComposer`. |
| `AiSidebar/AiSettings.tsx` | `AiSettings` — two-step session API key verification (`listGeminiModels`) and model selection. |
| `AiSidebar/AiThreadCard.tsx` | `AiChatFeed`, `AiThreadCard` (legacy), `AiThreadRow` (legacy) — renders capture thumbnails, `MessageBubble` with `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex`, external link handling, and streaming cursor/dots. |
| `AiSidebar/AiComposer.tsx` | `AiComposer` — bottom chat composer with model dropdown, tone selector (`Formal`, `Friendly`, `Gen Z`, `Hinglish`), auto-growing textarea, send/stop buttons. |
| `ResourceSidebar/ResourceSidebar.tsx` | `ResourceSidebar` — resizable floating right panel (up to 48% viewport width, double-click toggle) with bottom pill composer (auto-detecting links vs YouTube/`<iframe>` embeds, optional title), pinned/saved groups, collapsible sandboxed HTTPS `<iframe>` players with 16:9 / tall height toggle. |
| `CommandPalette/CommandPalette.tsx` | `CommandPalette` — `⌘K` fuzzy workspace switcher (`buildWorkspaceIndex` + `searchAndRankItems`) and `>` command mode (`Open settings`, `Return to library`, `Toggle sidebar`, `Reset canvas view`, Group/Ungroup, Snap to grid toggle, 6 Align + 2 Distribute commands, and Connector routing/style/detach commands). |
| `Common/ConfirmDialog.tsx` | `ConfirmDialog` — accessible `<dialog>` confirmation prompt with async pending/error states. |
| `Common/Icons.tsx` | Centralized app icon registry wrapping `@hugeicons/react` and free `@hugeicons/core-free-icons` icons with consistent sizing and `1.75` stroke weight. |
| `Common/LiquidGlassSelect.tsx` | `LiquidGlassSelect` — custom dependency-free Apple-style liquid glass select component featuring concentric rounded optics, Fresnel rim gradients, sliding glass highlight pill, full keyboard navigation, and inline slot accessories. |
| `Common/PreferencesDialog.tsx` | `PreferencesDialog`, `preferenceControl` — shared modal `<dialog>` shell used by Settings, Section options, Folder editors, and Page settings. |
| `ui/hover-border-gradient.tsx` | `HoverBorderGradient` — animated rotating border gradient button used on `StartScreen`. |

---

## Tests (`tests/`)

Run with `npm test` (`node --test tests/*.test.mjs`). Tests transpile individual TypeScript modules on the fly with `typescript` and inject mocks.

| File | What It Tests |
| :--- | :--- |
| `tests/a4Pages.test.mjs` | `a4Pages.ts` + `a4Import.ts`: backward-compatible section defaults, centered portrait/landscape A4 geometry, printable margin vs page overflow checks, undo-safe insert/duplicate/reorder/delete page operations, page range parser, PDF-to-A4 page fitting, and dark-mode light-paper contrast detection. |
| `tests/aiStorage.test.mjs` | `aiStore.ts`: strips legacy persisted `apiKey` on migration and keeps new `apiKey` strictly in memory. |
| `tests/canvasAlignment.test.mjs` | `canvasAlignment.ts`: zoom-aware snap threshold, edge/center/corner snapping, `Option`/`Alt` disable & grid fallback, equal spacing detection, resize & point snapping, drag snap session caching, and group-preserving align/distribute updates. |
| `tests/canvasGrouping.test.mjs` | `canvasGrouping.ts`: grouping, nested groups, ungrouping, click/marquee scope resolution, normalization, clone ID remapping, and proportional/edge group resizing. |
| `tests/connectorGeometry.test.mjs` | `connectorGeometry.ts`: cardinal port & perimeter attachment snapping, `Alt` bypass, curved/straight/orthogonal routing & dash styles, binding reconciliation on move/resize/delete, and rigid vs stretched drag detection. |
| `tests/notebookArchive.test.mjs` | `notebookArchive.ts` + `elementInput.ts` + `resourceUrl.ts`: rejects truncated ZIPs and oversized metadata; validates resources, clamps zoom, and regenerates notebook/element/image/group/connector binding IDs. |
| `tests/plainText.test.mjs` | `plainText.ts`: HTML entity escaping and paragraph line-break conversion. |
| `tests/sectionGroups.test.mjs` | `sectionGroups.ts`: grouping ungrouped/orphan sections, reordering within/across groups, and ignoring stale targets. |
| `tests/storage.test.mjs` | `storageService.ts`: folder name sanitization, snapshot deduplication, deletion/attachment race safety, atomic rename failure recovery, serialized writes, trash/restore persistence, and `workspace.json` persistence. |
