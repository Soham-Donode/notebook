# Notebook features

This inventory covers the features currently implemented in Notebook. See the [README](README.md) for installation, development, and a short walkthrough.

## Notebook library

- Create, open, rename, search, and favorite notebooks. Filter the library by **Notebooks**, **Folders**, **Favorites**, or **Trash**.
- Organize notebooks in color-coded folders. Use **Add notebook** inside a folder or **Move to folder…** on a notebook. Deleting a folder keeps its notebooks in the library.
- Move a notebook to **Trash** and restore it later. **Delete permanently** removes the notebook’s saved data. Notebook and section deletion prompts identify the item by name.
- Choose **Export archive** in a notebook’s menu to make a portable `.notebook` file. Use **Import notebook** in the library to open it as a separate copy. Archives include sections, their groups, attachments, and saved resource links.
- Archive import validates canvas data and stages files before adding the notebook to the desktop library. Archives support up to **256 MiB** compressed or unpacked, with limits of **16 MiB** per metadata entry and **32 MiB** per attachment entry.

## Google Drive sync

- **Settings → Cloud Sync** connects a personal Drive account in the system browser on configured desktop builds. Review the first upload, download, or merge. Local editing works offline.
- Hover over the status dot beside **Settings** in the library to see the current Drive sync status.
- Sync sends notebook changes and new attachments, preserves stable IDs and retains conflicting versions for review. Trash and restore sync across devices while editor layout and canvas position stay local.
- In Cloud Sync, review the last sync and waiting changes, toggle automatic sync, or select **Sync now**. Account controls let you open Drive, pause synchronization, review conflicts, or disconnect. Follow the setup and recovery instructions for developer builds. [Google Drive sync](docs/google-drive-sync.md)

## Sections and workspace navigation

- Mix **Infinite Canvas**, **A4 Pages**, **Markdown**, and **Document** sections in one notebook. Create a section from the sidebar, the action palette, or `⌘N` in the workspace.
- Group sections in collapsible folders, including folders inside folders. Drag sections onto a folder (or between its rows) to file them, drag a folder onto another folder to nest it, and drop on the **Sections** header to return to the top level. Rename folders from their options menu. The folder dialog shows the destination when creating a folder or subfolder. Deleting a folder moves its contents up one level. Folder trees, collapsed state, and selection are preserved in `.notebook` archives.
- Use the notebook selector in the workspace sidebar to switch notebooks. Resize or hide the sidebar to make room for the editor.
- Press **⌘F** on macOS or **Ctrl+F** on Windows and Linux to find text in the active section. Find highlights the current occurrence and counts repeated matches. Use Enter or Shift+Enter to cycle through them, and Escape to close. In split view, Find stays in the active pane.
- Use the command palette to search notebook and section names, rich notes, document text and page numbers, shape labels, image and recording names, and live embeds. Filter by type, notebook or section. Results show the source path and highlight matching text. Select a result to focus the item. Type `>` to browse workspace actions.
- A local background index reuses extracted text from PDF pages and new Word and PowerPoint imports. Pages without text layers remain searchable by name and page number. Reimport older image-only Office documents to extract available text. Scans have no OCR.
- Favorite sections and favorite or pin text notes through their menus.

## Split-view editor

- Open multiple sections in tabs and nested horizontal or vertical splits. The selected tab flows into its canvas. Open sections from different notebooks, or open the same section twice to view different areas while editing the same content.
- Use **Open to the Right** or **Open Below** in a section or tab menu, or use the split shortcuts. Drag a tab between panes or to a pane edge to create a split. Drag within a tab bar to reorder tabs.
- Drag a divider to resize adjacent panes, or double-click it to make them equal. Cancel a tab or divider drag to keep the existing layout.
- Click or focus a pane to direct keyboard shortcuts, paste, and toolbar commands to it. Maximize, restore, cycle through, or close panes from the tab bar or action palette.
- Each pane keeps its own tabs, pan, zoom, scroll position, and selection. Open tabs, the split layout, and view positions are restored on restart. Undo and redo are shared by views of the same section.
- When multiple panes are visible, tools dock to the chosen workspace edge. Single-pane and maximized views use a floating toolbar.

## Infinite canvas

- Pan with two fingers, the **Hand** tool, Space-drag, or middle-button drag. Pinch or use the zoom controls to zoom. Reset the view to the canvas content or selection.
- Use **Select**, **Hand**, **Arrow**, and **Shapes** in the toolbar. Add notes and import files from the same toolbar. Use the active tab’s controls for **Format**, PDF export, **Page Settings**, **Reset View**, and **Clear Canvas**.
- Open the active pane’s top-right **More options** menu (⋯) and choose **Edit Toolbar…** to show or hide tools. In the same menu, set **Toolbar position** to **Top**, **Bottom**, **Left**, or **Right**. Both preferences are saved on this device.
- Select multiple objects with a marquee, Shift-click, or Shift-drag. Move, resize, duplicate, copy, paste, change stacking order, or delete canvas items.
- Group objects, including nested groups. Move, resize, align, distribute, or copy a group as a unit. Double-click a group or press Enter to work inside it. Use Command-click on macOS or Ctrl-click on Windows and Linux to select an individual object directly.
- Use **Page Settings** to show or hide the grid and preview the neutral, warm, and cool paper tones for the current section.
- Snap to nearby edges, centers, and spacing guides while moving or resizing. Optionally enable **Snap to grid**. Hold Option on macOS or Alt on Windows and Linux to bypass snapping.
- Align or distribute a selection from the canvas context menu or action palette. Undo and redo up to 50 in-memory steps per section.

## Live embeds and source references

- Right-click a source or selection and choose **Copy as Embed** or **Embed in Section…**. Hold Shift+Option (macOS) or Shift+Alt (Windows and Linux) and drag between split panes. Both Infinite Canvas and A4 Pages support live embeds.
- In a text note, type `/embed` or `![[` to pick a section and a source. Enter confirms each choice. A unique `![[Item label]]`, `![[Section#Item label]]` or element ID also resolves directly. The card replaces an empty draft or appears below a nonempty note.
- Embed notes with equations, tables and code, images, document pages, shapes, selected ink, connected groups, and recordings at the current playback time. The card follows source edits, moves and renames. Drag and resize it independently. Use the caption to jump back, **Edit Original** to work on the source, or **Make independent copy** to detach it.
- Select text on a locked page, or choose **Select page region** from its context menu and draw a rectangle. **Copy** puts text or an image on the clipboard. **Add to canvas** creates an independent note or image. **Create linked excerpt** and **Embed in another section…** keep a document and page citation that focuses and highlights the original area.
- **Used in … places** shows references to the selected item in Backlinks. Deleting referenced content asks for confirmation. Undo or restore the source to reconnect the card, or use **Locate Source**, **Relink** or **Remove**. Circular references and chains deeper than eight embeds stop with a recoverable warning.
- Copying or duplicating an embed preserves the original target, even when its source is also selected. Archive imports remap internal references and retain external source IDs. PDF exports flatten visible content and citations without editing controls.

## Canvas content

- **Notes.** Double-click the background or press `T`. Type `/` to insert headings, lists, checklists, quotes, tables, equations, code blocks, dividers, or internal links. Choose inline formatting in the editor and use **Format** to change the selected note’s font, size, bold style, or color.
- **Bidirectional links & Backlinks.** Type `[[` in any note (or use `/link`, the **Aa** Format menu, or `>` Command Palette) to link to any section across notebooks or drill down to a specific text block, shape, image, or PDF page, with optional `|custom label` syntax. Hover links for a live preview popover (with **Open**, **Split**, **Edit label**, **Remove link**, and broken-link indicators), copy deep `notebook://` links from section/tab/block context menus, and open the **Backlinks** panel from the top-right navbar to browse grouped incoming references and convert unlinked mentions into links.
- **Sticky notes.** Open **Sticky notes** in the toolbar to preview 12 stationery-inspired note styles (kraft pads, top/side spirals, lined & grid sheets, espresso dot cards, folded-corner stickies, and polaroid frames); click any preview to drop an editable sticky note onto the canvas.
- **Markdown, math, and code.** Paste Markdown, LaTeX, or multiline code into a note or onto the canvas. The editor renders formatting, KaTeX math, and syntax highlighting locally.
- **Connectors.** Draw straight (default), curved, or orthogonal arrows between points or attach them to objects. Attached ends follow their objects. Set arrowheads, line style, thickness, color, and an inline label. Copying connected items together preserves the connections within the copy.
- **Shapes.** Draw rectangles, circles/ovals, diamonds, triangles, pills, parallelograms, hexagons, stars, and callout bubbles from the Shapes tool (`R`, hold Shift for 1:1 proportions). Customize stroke color, width (including borderless), solid/dashed/dotted line style, corner radius, auto-tinted/transparent/solid fills, and centered inline labels (double-click or use the context menu).
- **Images.** Import an image or paste a screenshot. Move, resize, or lock it. Use the corner handles or context-menu presets to adjust rounding, and the context menu to set border width and color. Hold Shift while dragging a radius handle to snap in 4 px increments.
- **Audio notes.** Click the microphone in the canvas toolbar (or right-click the canvas and choose **Record audio note here**) to record a voice memo. A floating HUD shows a live waveform and timer; stop to drop a playable audio card on the canvas, or cancel to discard it. Audio cards drag, snap, group, and rename like other elements, with play/pause, waveform seeking, `1×`/`1.5×`/`2×` playback speed, and compact and full views selected from the card menu. Download saves the recording through a native save dialog on desktop; Delete removes the card and can be undone. Recordings live in the notebook folder's `audio` subfolder, travel inside `.notebook` archives, and print in A4 PDFs as a compact labelled placeholder.
- **Document pages.** Import PDF, `.docx`, or `.pptx` from **Import file**. Pages and slides become locked image-backed cards that can be unlocked for rearranging. PDF pages with an extracted text layer support selecting and copying text. Word and PowerPoint pages retain available text alongside their rendered images.
- **Import limits.** Documents stay with the section where the import began. Each document is limited to **128 MiB** and **1,000 pages or slides**. Save legacy `.doc` and `.ppt` files in a current Office format or as PDF first. Rendering can vary by file, especially for some generated PowerPoint decks.

## Drawing and handwriting

- Open **Drawing tools** in the canvas toolbar or press `P`. Draw on the Infinite Canvas or A4 sheets, including over notes, imported document pages, slides, and images.
- Choose **Pen**, **Fountain Pen**, **Ballpoint Pen**, **Pencil**, or a translucent **Highlighter**. Set color, thickness, and opacity with a live brush preview. Save up to 12 presets and reuse them across notebooks.
- Use **Stroke Eraser** to remove whole strokes or **Partial Eraser** to cut out just the area you cross. Circle ink with **Ink Lasso**, then drag to move it, pull the corner to resize it, or use the top handle to rotate it. Duplicate or delete the selection in the lasso controls.
- Turn on **Recognize shapes** in brush settings to straighten lines and clean up rectangles, circles, ovals, and arrows as you finish a stroke.
- Draw with a mouse, touch, or a stylus. Stylus pressure, tilt, and the eraser tip work where the device and webview report them. Once Notebook detects a pen, fingers pan and pinch to zoom while the pen writes. Notebook uses hardware palm filtering when available and ignores nearby or broad touch contacts around an active pen.
- Ink stays editable in the notebook and in shared `.notebook` archives. A completed drawing, erase, or lasso transform is one undo step. A4 PDFs keep ink as vectors. Infinite Canvas PDFs keep ink as vectors where the layer order allows it.

## Resources & embeds

- Click the bottom-right bookmark button to open **Resources & Embeds**. Save links and optional titles per notebook.
- Paste a YouTube video, Short, livestream, playlist, or supported iframe URL. The composer selects **Embed** for YouTube links and iframe snippets. Expand a saved embed to load its player, or choose **Watch on YouTube** to open the video or playlist in your browser.
- Pin links or embeds, collapse or expand players, and switch between standard and taller player heights. Drag the panel’s left edge to resize it.
- Drag a resource by its title onto the whiteboard or an A4 page to place a resource card. Open an embed’s player directly from its card. Drop a resource on a text note to insert a clickable link at the drop position.
- HTTPS embeds load in sandboxed frames. Saved web links open in the external browser.

## Ask AI

- Capture a region on the canvas or send the current selection to the **Ask AI** sidebar as an image. Ask follow-up questions in a thread and stop a response while it streams.
- Supply your own Gemini API key, choose a supported model, and set a response tone. Notebook sends the key in an authentication header and keeps it in memory for the session.
- Submitting a prompt sends the capture and conversation context to Google Gemini. Notebook stores the capture and thread locally. Reopen or remove threads from the sidebar, or disable Ask AI in Settings.

## Document Viewer sections

- Create a **Document** section from **New section** to open **PDF**, **Word (`.docx`)**, and **PowerPoint (`.pptx`)** files directly in a Preview-style viewer without converting them into canvas notes.
- Original unmodified files are stored in `~/Documents/Notebook/<notebook folder>/documents/<fileName>` on desktop (and in IndexedDB under `doc:<sectionId>` in browser dev mode). `.notebook` archives bundle and restore `documents/*` losslessly.
- **PDF viewer:** lazy HiDPI `pdfjs-dist` rendering, real selectable text layer, toggleable page thumbnails rail, page jump input, and **Fit Width** / zoom controls (`50%`–`300%`).
- **Word & PowerPoint viewer:** renders `.docx` via `docx-preview` and `.pptx` via `pptx-preview` straight from the original bytes with zoom scaling. PowerPoint decks scroll vertically as separated slides with a live slide counter and jump navigation.
- Use the top bar menu to **Download original…**, **Replace file…**, **Open in default app** (Preview / Word / PowerPoint on desktop), or **Reveal in Finder**.

## Markdown sections

- Create Notion-style **Markdown** sections alongside Infinite Canvas and A4 Pages from **New section**.
- Each Markdown note is stored strictly as a single pure `.md` file inside `~/Documents/Notebook/<notebook folder>/notes/<name>.md` on desktop (and cached in IndexedDB under `md:<sectionId>` in browser dev mode). Renaming a section renames the `.md` file when no collision exists; deleting a section removes the file. `.notebook` archives bundle and restore `notes/*.md` files.
- Powered by TipTap v3 and the official `@tiptap/markdown` bidirectional engine, supporting headings (H1–H6), rich text (bold, italic, underline, strikethrough, subscript, superscript, multicolor highlights, inline code), bullet/numbered/nested task lists, collapsible toggle blocks (`<details>`), GitHub/Obsidian callouts (`> [!NOTE]`, `[!TIP]`, `[!WARNING]`, `[!IMPORTANT]`, `[!CAUTION]`), syntax-highlighted code blocks with language picker and copy button, GFM tables with row/column controls, KaTeX inline/block math (`$` / `$$`), external images, and `[[` internal links with hover previews.
- Edit with the `/` slash command menu, selection bubble menu (including block turn-into), hover block drag handles (`+` / `⋮⋮` to reorder, duplicate, or delete), toggleable **Outline** table of contents, and **Rich / Split / Markdown** source view modes.
- Customize page width (**Normal** / **Wide**) and typography (**Sans** / **Serif** / **Mono**) in the sub-header or **Page Settings**. Use the `.md` file menu to copy raw Markdown, export/replace from a standalone `.md` file, reveal the file in Finder, or reload external edits from disk. **Export as PDF** renders the Markdown document cleanly to A4 or Letter PDF.

## A4 Pages sections

- Work on vertically stacked A4 sheets at **210 × 297 mm** in portrait or **297 × 210 mm** in landscape. Use the same notes, images, shapes, and connectors as in an infinite canvas.
- Choose **Blank**, **Ruled**, **Dotted**, **Grid**, or **Realistic** paper. Configure page numbers and override individual page orientation, paper style, or background in **Page Settings**.
- Insert, duplicate, delete, and reorder sheets with the **Pages** thumbnail rail and page controls. Undo and redo page changes in the section’s history.
- Use **Fit Width**, **Fit Page**, explicit zoom percentages, or pinch zoom. The editor highlights content extending beyond the page.
- Importing a PDF, Word document, or PowerPoint deck into an A4 section adds sheets for its pages or slides. PDF text remains selectable where extraction succeeds.

## PDF export

| Section type | Export behavior |
| --- | --- |
| Infinite Canvas | Fits the section’s content to the printable width and slices it into pages. Supports A4 or Letter, automatic or manual orientation, custom backgrounds, headings, and page numbers. |
| A4 Pages | Exports at physical A4 dimensions with each sheet’s orientation and paper settings. Choose all pages, the current page, or a range such as `1-3, 5`. The export uses vector drawing for supported content and embeds raster attachments. |

Infinite Canvas export supports up to 1,000 generated pages. The export dialog shows progress and supports cancellation. The desktop app uses a native save dialog. The browser preview downloads the generated file.

## Preferences and appearance

- Choose **Light**, **Dark**, or **System** appearance. Change the accent color in Light mode and toggle the paper-grain texture.
- Configure default grid visibility, grid snapping, new-note font size and bold style, and shortcuts for search, the library, and the sidebar. Customize the canvas grid and paper tone per section.
- Resize the workspace sidebar and Resources panel. Notebook respects reduced-motion preferences for transitions.

## Storage and platform behavior

- The desktop library lives in the **Notebook** folder inside the system’s **Documents** directory. Notebook metadata and attachments are stored per notebook. Library organization and the editor layout are saved in `workspace.json`.
- Notebook autosaves during editing and flushes buffered edits on normal desktop close. A failed save leaves the window open. If desktop storage can’t be read on startup, saving pauses and **Retry** checks access again. The native dev build also offers **Choose Notebook Folder**.
- Desktop archive and PDF exports are written to a temporary file before replacing the destination. Copied images and imported pages get independent attachment copies when pasted.
- The browser preview keeps metadata and attachments in browser storage on the current origin. Storage quotas and clearing site data affect retention. Native disk access and file dialogs require the desktop app.

## Keyboard shortcuts

The table uses **Mod** for Command on macOS and Ctrl on Windows and Linux. Search, library, and sidebar bindings are configurable.

| Action | Shortcut |
| --- | --- |
| Find in section | `Mod+F` |
| Workspace search / action palette | `Mod+K` / type `>` in the palette |
| Return to library | `Mod+J` |
| Toggle sidebar | `Mod+B` |
| App settings | `Mod+,` |
| New notebook in the library / new section in the editor | `Mod+N` |
| Split right / split down | `Mod+\` / `Mod+Shift+\` |
| Close active tab or split pane | `Mod+W` |
| Close the desktop window | `Mod+Shift+W` |
| Select / Hand / Arrow / Rectangle | `V` / `H` / `A` / `R` |
| Toggle drawing tools | `P` |
| Create a note | `T` or double-click empty space |
| Pan temporarily | Hold Space and drag |
| Flip a curved arrow while drawing | `A` |
| Ask AI about the current selection on the canvas | Option+A on macOS / Alt+A on Windows and Linux |
| Bypass snapping | Hold Option or Alt |
| Select all / duplicate | `Mod+A` / `Mod+D` |
| Group / ungroup | `Mod+G` / `Mod+Shift+G` |
| Enter a group / directly select one object within it | Enter / Mod-click |
| Undo / redo | `Mod+Z` / `Mod+Shift+Z` |
| Zoom in / out / reset or fit width on A4 | `Mod++` / `Mod+-` / `Mod+0` |
| Delete the selection | Delete or Backspace |
| Cancel the current action or exit note editing | Esc |
