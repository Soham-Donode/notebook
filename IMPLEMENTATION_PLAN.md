# Implementation plan

This is a multi-release program, not a completed feature checklist. Keep existing
notebook files compatible, and ship each phase only after native-app verification.

1. **Data safety (P0):** distinguish empty disk scans from read failures; prevent
   concurrent and out-of-order saves; use atomic writes and recovery copies;
   prevent folder collisions on creation and migration; surface save errors;
   test deletion, startup, shutdown, migration, and interrupted writes. Do not
   run image garbage collection after an incomplete disk scan.
2. **Regression infrastructure (P0):** add store, storage, archive, clipboard,
   undo and import/export tests; native end-to-end fixtures and visual snapshots.
   Establish linting and CI gates without touching user data.
3. **Desktop foundations (P1):** accessible dialogs and keyboard handling,
   persistent settings, live system appearance, resizable panels and shortcut
   configuration. Audit all existing screens in light and dark modes.
4. **Editor and organization (P1):** complete rich text and slash commands;
   introduce folders, tags, favorites, trash and duplication using versioned
   migrations and archive compatibility tests.
5. **Canvas and media (P2):** connectors, grouping, alignment, snapping,
   layering, minimap, attachments and image editing; maintain one undo step
   per gesture and profile large canvases.
6. **Documents and discovery (P2):** retain searchable source documents, then
   implement PDF annotations and global indexing; improve import/export
   diagnostics and previews.
7. **Multitasking and reliability (P2):** tabs, splits, restored sessions,
   version history and backups, with explicit retention and recovery tests.
8. **Release validation:** verify all platforms, shortcuts, persistence, crash
   recovery, import/export and screenshots; build signed production packages.

No freehand drawing or handwriting is planned. Avoid placeholder controls.
