# Progress

## Completed in this pass

- Installed locked dependencies and verified the frontend production build.
- Started the Vite dev server on port 1420.
- Prevented browser startup from replacing persisted notebook metadata with an
  empty native disk scan; removed the second startup hydration.
- Escaped plain-text clipboard content before inserting it as editor HTML.
- Added focused automated tests for clipboard text conversion.
- Corrected the README's PDF page-break description.
- Native startup now stops on a failed or partial notebook scan, blocks metadata
  writes and skips image garbage collection instead of accepting incomplete data.
- The workspace waits for startup hydration; concurrent startup scans share one
  operation. Legacy migration refuses folder collisions and propagates image
  copy failures instead of deleting the legacy file after an incomplete copy.
- Tauri compiled and launched in development mode; the process was terminated
  by the command timeout. Native interaction and persistence remain unverified.
- New notebooks use stable unique disk folders; scanned notebooks retain their
  actual directory on rename. Metadata saves are queued and reject an existing
  file belonging to another notebook.
- Added mocked filesystem regression tests for save ordering, collision refusal,
  and invalid metadata scans. `npm test` and `npm run build` pass.
- Notebook deletion is ordered after pending metadata writes and blocks stale
  later snapshots. It checks the on-disk notebook ID before deleting, retains
  the notebook in the UI on failure, and leaves shared image cache entries for
  garbage collection. Two mocked regression tests cover deletion ordering and
  mismatched folder ownership.
- Same-directory atomic replacement protects the last saved metadata and image
  files from failed updates. Mocked tests cover failed replacement and retry.
- Notebook Trash and Favorites are persisted. Trash keeps notebook assets and
  restores the same notebook, with browser reload and filesystem-mock coverage.
- The library has larger compact notebook cards, a unified gradient and original
  toolbar layout. Favorites and Trash leave the content area empty when empty.
  The create dialog uses a native frosted modal with matching notebook-cover
  styling and a trailing action row.
- App Settings controls System/Light/Dark appearance, note typography defaults,
  default grid visibility, three remappable shortcuts, and whether Ask AI is
  available. Disabling Ask hides its entry points and aborts active requests.
  Page Settings controls grid overrides and paper tone per section.
- Bundled Inter is used for UI only. PDF, rasterization and archive libraries
  load on demand; the main frontend chunk fell from about 2.4 MB to 1.3 MB
  uncompressed.
- Workspace search covers notebook and section names, note text, and imported
  page/image names. Typing `>` opens the action list.
- Inspected cmux browser captures of the library, canvas, settings, search and
  Trash. Browser smoke checks exercised settings after reload, page isolation,
  search navigation, canvas undo/redo, Favorites and Trash restoration.
  Browser checks also exercised new-notebook keyboard interactions, PDF
  import/export, and export/re-import of a `.notebook` archive.
- Development Tauri launched on macOS. Native production packaging was checked
  during validation. Subsequent design edits are being reviewed in dev mode.

## Audit findings / release blockers

- Shutdown cannot await autosave yet. Power-loss durability, automated recovery,
  native fault-injection, retention and version history remain outstanding.
- Section deletion is permanent. Existing notebook folders with colliding
  identities need manual recovery.
- Imported PDFs are raster images, not selectable/searchable or annotatable
  source documents. Undo is limited to canvas elements within a section.
- Storage and backup settings, tabs, split view and other items in the full
  checklist remain outstanding.
- Automated coverage is only a starting point, not a persistence or UI suite.

## Still required

Complete all phases in `IMPLEMENTATION_PLAN.md`, including a comprehensive
audit, native persistence and interaction verification, screenshots of every
major interface, linting, regression coverage and cross-platform builds.
Do not consider the app production-ready based on this pass.
