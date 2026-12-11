# Notebook features

This document describes features currently implemented in the application.

## Notebook library

- Create, open, rename, and search notebooks. Opening a notebook smoothly dissociates the library sidebar and list before reassociating into the opened notebook workspace (and reverses symmetrically when returning to the library), respecting reduced motion preferences.
- The New notebook dialog has equal-width Cancel and Create notebook buttons. Text fields use a subtle focus treatment throughout the app.
- Filter the library by **Notebooks**, **Folders**, **Favorites**, or **Trash**.
- Open the **Folders** tab in the library sidebar to browse a grid of color-coded folder cards (with last-updated timestamps). Click any folder card to view its grouped notebooks, use **Add notebook** inside a folder to select and add existing notebooks (or create a new one), create, rename, recolor, or delete folders (deleting a folder keeps its notebooks ungrouped), or assign notebooks via **Move to folder…** in a notebook’s options menu. Folder membership is persisted with the workspace.
- Favorite notebooks. In Trash, restore a notebook or choose **Delete permanently** to remove its saved data.
- Moving a notebook to Trash or permanently deleting a notebook or section opens a confirmation that highlights the affected name.
- Notebook rows use a spacious list layout with larger titles and warm brown book covers with a darker spine and visible paper edges.
- Export a notebook to a portable `.notebook` archive or import an archive from the library sidebar.
- Archives include notebook sections and embedded images/document pages. Imports create independent copies with regenerated IDs and handle name collisions.
- Archive imports validate canvas items and stage files before publishing a notebook to the desktop library. Imports and exports share a 256 MiB size limit, with lower limits for individual metadata and image entries.
- The library has an inset left sidebar with rounded controls and a marker on the selected view. Search and the **New notebook** button (with an animated rotating border gradient and blue hover highlight) sit at the top, import and library filters below, and Settings at the bottom. Notebook rows show the section count and last update, with favorites and archive actions alongside.
- If the desktop app can’t read its library at startup, saving stays paused and **Retry** runs the storage check again. In the native dev app, **Choose Notebook Folder** lets you request access to your existing Documents/Notebook library through the system folder picker.

## Sections and workspace navigation

- Create sections with a compact **New section** dialog (`⌘N`, sidebar `+`, or `>` command palette) offering two workspace types: **Infinite Canvas** (default unbounded board) and **A4 Pages** (structured 210 × 297 mm sheets). Notebooks can freely mix both section types, each showing a distinct sidebar icon and keeping its own zoom, scroll, and navigation state. Sections created without a custom name are called **New section**.
- Organize sections into folders within a notebook. Folders appear above ungrouped sections in creation order, oldest first. Use **New section folder** above the list, then drag a section onto a folder header or between its rows. Drop a section on the **Sections** header or beside an ungrouped row to take it out of a folder. Choose **Ungroup** in a folder’s options to move all its sections into the ungrouped list. Membership and expanded state are saved with the notebook and included in archives.
- Remember whether individual section folders are expanded.
- Sections inside a folder are indented beneath its heading.
- Create, rename, or ungroup section folders in a focused **New folder** / **Edit folder** dialog with a labeled name field (**Untitled folder** default when creating) and **Cancel**, **Create folder** / **Save changes**, and **Ungroup** actions.
- Switch notebooks from the full-width selector at the top of the workspace sidebar. The dropdown sizes to its notebook list when space allows. Sections appear in folder and creation order, with the selected section highlighted. The sidebar floats above the canvas, with the grid visible around the panel. Opening and closing it animates the panel and toolbar together, without moving canvas content. Drag the right edge to resize the panel up to 300 px. The width is remembered. At compact widths, click outside the panel to dismiss it.
- Search notebooks, sections, notes, and imported pages in the workspace palette using fuzzy matching.
- Use `>` in the palette to find actions such as opening settings, returning to the library, toggling the sidebar, resetting the canvas view, and splitting, focusing, maximizing/restoring, or closing editor panes.
- Configure shortcuts for workspace search, returning to the library, and toggling the sidebar.
- Favorite notebooks (filtered in the library **Favorites** view) and mark favorite sections or pinned/favorite text notes.

## Split-view editor

- Open multiple sections simultaneously in any horizontal, vertical, or nested split layout using a recursive split-tree architecture, including sections from different notebooks or the same section open in multiple panes.
- Use **Open to the Right** or **Open Below** from the section options / right-click context menu in the sidebar, the split buttons in each pane’s compact tab bar, tab context menus, `>` command palette actions, or `⌘\` / `⇧⌘\`.
- Drag a section tab toward the left, right, top, bottom, or center of any pane to split or move it into that pane, reorder tabs directly within a tab bar, or drag a pane’s empty tab-bar space to rearrange panes across the layout.
- Drag any split divider to resize adjacent panes, or double-click to make them equal. Cancelled tab and divider drags preserve the existing layout.
- Each pane maintains its own tab bar, zoom percentage selector (including **Fit Width** / **Fit Page** on A4 Pages), canvas viewport/pan/scroll state, element selection, and active group scope, while section undo/redo history stays per section and document edits remain synchronized live across all panes displaying the same section.
- Click or focus any pane to route keyboard shortcuts, toolbars, paste, imports, exports, and editing commands to the active pane, and use the compact tab bar buttons (or double-click empty tab bar space / command palette) to close, maximize, restore, or cycle panes.
- Both Infinite Canvas and A4 Pages sections work interchangeably in any split pane. The full split tree, open tabs, active tab/pane, and per-pane viewport/scroll state persist across restarts (`~/Documents/Notebook/workspace.json` on desktop and `localStorage` in dev mode).

## Infinite canvas

- Pan and zoom a canvas independently in each section. Zoom is anchored to the pointer; trackpad pinch, two-finger scrolling, space-drag, middle-drag, and the Hand tool are supported. Floating canvas controls remain visible while panning or zooming.
- Reset the view to the canvas content or selected element.
- Use Select, Hand, Arrow, and Rectangle tools.
- Create notes and attach files from the vertical floating toolbar on the right edge of the canvas. The Ask AI panel opens beside it. The sidebar toggle and Back to Library controls stay directly inside the top-left section navbar alongside its tabs even when the floating sidebar is open, while per-pane zoom, split controls, **Aa** formatting, PDF export, and More options (Page Settings, Light/Dark mode, Reset View, Clear Canvas) live cleanly on the right side of the active pane’s navbar.
- Drag a marquee to select multiple elements; use `Shift`-click or `Shift`-drag to add or toggle items in the selection.
- Group and ungroup canvas elements (`⌘G` / `⇧⌘G`, context menu, floating selection bar, or `>` command palette), including nested groups. Selected groups show a subtle bounding box and can be moved, resized proportionally or along edges, duplicated, copied, and deleted together while preserving relative positions. Double-click or press `Enter` (or `⌘`-click for direct leaf access) to edit individual items inside a group without ungrouping, and press `Esc` or click the scope breadcrumb to exit. Group relationships persist with the notebook and regenerate clean IDs when duplicated or imported from `.notebook` archives.
- Move, resize, duplicate, copy, paste, lock, unlock, and delete canvas elements. Multi-selection operations are supported where applicable.
- Smart alignment guides and snapping while dragging or resizing objects and arrow endpoints: snap to neighboring edges, centers, and corners with zoom-aware thresholds, see equal-spacing badges when matching or centering gaps between items, optionally enable **Snap to grid** under **App Settings → Workspace** (or the `>` command palette), and hold `⌥` (`Alt`) to bypass snapping temporarily.
- Align (`Left`, `Center`, `Right`, `Top`, `Middle`, `Bottom`) and distribute (`Horizontal`, `Vertical`, with 3+ items) multi-selected objects or groups as intact units from the floating selection bar, context menu, or `>` command palette, recorded as a single undo step.
- Change element stacking order and access actions from the canvas context menu.
- Clear the active section's canvas.
- Undo and redo canvas changes, with up to 50 in-memory history steps per section.
- Show or hide the dot grid globally or override it per section. Choose neutral, warm, or cool paper tones per section.

## Canvas content

- **Text notes:** create notes by double-clicking empty canvas or pressing `T`. Type `/` anywhere at the start of a line or after whitespace to open the inline slash command menu (`Heading 1–3`, `Bullet List`, `Numbered List`, `Checklist`, `Quote`, `Code Block`, `LaTeX Math`, `Table`, `Divider`, `Bold`, `Italic`, `Underline`, `Strikethrough`, `Inline Code`, and `Clear Formatting`), or use keyboard/Markdown shortcuts directly (`$...$` / `$$...$$`, `#`, `-`, `1.`, `[]`, `>`, `` ``` ``). New notes use Comic Sans MS by default and render dark print ink over light A4 pages even in Dark Mode.
- **Direct Markdown, LaTeX & code pasting:** paste Markdown, LaTeX equations (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\begin{...}`), or raw multi-line code directly into a note (or onto the canvas) to automatically render headings, lists, checklists, tables, KaTeX math, and offline syntax-highlighted code blocks. Both canvas notes and PDF exports render syntax highlighting offline.
- Resize notes by width or scale their size and text together. Set default font size and bold styling for new notes.
- **Arrows & Connectors:** draw curved, straight, or orthogonal elbow connectors between points or attached directly to canvas objects (notes, rectangles, images, and PDF pages). Hovering over an object with the Arrow tool (or dragging an arrow endpoint handle) reveals perimeter connection ports and edge attachment zones; hold `⌥` (`Alt`) to bypass attachment. Attached connectors automatically follow connected objects as you move, resize, align, distribute, or type inside auto-sized notes, and stay intact across duplication, copy/paste, save/reload, `.notebook` archives, and PDF export. Drag an endpoint away or click **Detach** (or delete a connected object) to detach cleanly, customize arrowheads (`end`, `start`, `both`, `none`), line style (`solid`, `dashed`, `dotted`), thickness, and color, or double-click / click **Text** to add an inline connector label.
- **Rectangles:** draw rounded annotation rectangles and resize them.
- **Images:** import image files or paste images/screenshots from the clipboard. Imported and pasted images start unlocked so you can move or resize them right away, or lock/unlock single or multi-selected items from the context menu. Drag any of the 4 inner corner-radius dots when an image is selected to round its corners live (hold Shift to snap to 4 px increments), or configure corner radius presets and image border width/color from the right-click menu.
- **Document pages:** import PDF, DOCX, or PPTX files. Each page or slide starts locked in place by default; select and copy text directly from locked imported PDFs (`⌘C` or right-click **Copy selected text**), unlock pages to move or resize them, or marquee/`Shift`-select multiple pages and images to lock or unlock them in bulk.
- Attachments stay with the section where the import started. Document imports support files up to 128 MiB and 1,000 pages or slides per file.
- Legacy `.doc` and `.ppt` files are not supported; save them as `.docx`/`.pptx` or PDF first.
- Copy and paste canvas elements within Notebook, including multi-element selections. Pasting external plain text creates a note.

## Resources & embeds

- Open the floating **Resources** sidebar from the bottom-right bookmark button; it slides in smoothly over the workspace below the top navbar matching the primary sidebar theme without shifting panes or the top navigation bar, moves the vertical canvas toolbar to the left edge, and pushes the AI launcher left beside the panel.
- Use the bottom pill composer to save external resource links or embed YouTube links, Shorts, Playlists, or `<iframe>` URLs (auto-detected on paste, with **Link** / **Embed** and optional **Title** chips) so videos play inline inside the sidebar.
- Pin and unpin resources to keep key references and videos at the top of the sidebar, collapse or expand embedded players, and switch embeds between 16:9 and taller heights.
- Saved embeds start collapsed. Expanding an HTTPS embed loads it in a sandbox. HTTP links open in the external browser.
- Drag the left edge of the sidebar to resize it up to nearly half the viewport width (48%), or double-click the resize handle to toggle between default and wide widths.

## Ask AI

- Capture a rectangular canvas region or send the current selection as an image to the Ask AI sidebar.
- Ask questions about captured content in a threaded conversation; responses stream as they are generated and can be stopped.
- Configure the Gemini API key, model, and response tone (formal, friendly, Gen Z, or Hinglish).
- Gemini requests send the key in an authentication header. Enter the key once per app session. Remote images in generated Markdown appear as alt text, and links open in the external browser.
- Reopen saved capture threads and remove a capture with its conversation.
- Enable or disable Ask AI in app settings.

## A4 Pages sections

- Work on vertically stacked, physically scaled A4 sheets (210 × 297 mm in portrait or 297 × 210 mm in landscape) centered horizontally on a subtle background surround. Printable pages default to crisp white (or warm `#faf6ed` cotton for Realistic paper) even in dark mode, automatically using print ink contrast.
- Choose **Portrait** (`210 × 297 mm`) or **Landscape** (`297 × 210 mm`) orientation and a paper style with live miniature sheet previews when creating an A4 Pages section, or customize them anytime globally and per-page under **Page Settings**: **Blank**, **Ruled** (lined loose-leaf with margin rule), **Dotted** (5 mm dot matrix), **Grid** (5 mm / 25 mm engineering graph), or **Realistic** (warm tactile cotton grain with soft edge shading and sepia rules). Page thumbnails reflect each sheet's paper style, and PDF exports preserve the vector rulings and grid patterns cleanly.
- Configure default orientation (Portrait / Landscape), paper style, optional page numbers, and per-page orientation, paper style, or background color overrides under **Page Settings**. All areas of each sheet are printable with no artificial margins.
- Insert blank pages, duplicate existing pages, delete pages, and reorder pages using per-page hover controls, the bottom **Add Page** button, or the collapsible **Pages** thumbnail navigator at bottom-left. All page operations participate cleanly in section-level Undo/Redo (`⌘Z` / `⇧⌘Z`).
- Reuse every canvas element type inside A4 pages—rich-text notes, equations, tables, images, imported PDFs, shapes, grouping, snapping, and connectors—while dragging or copying elements freely across pages and highlighting elements extending outside paper edges.
- Switch between **Fit Width**, **Fit Page**, and explicit zoom percentages from the toolbar zoom selector, pinch-zoom, or `⌘0`.
- Importing PDF, Word, or PowerPoint files in an A4 Pages section automatically creates matching A4 sheets sized cleanly to each page's orientation and aspect ratio while preserving selectable text and locking pages for easy annotation.

## PDF export

- **Infinite Canvas sections:** Export the active section as a multi-page PDF with A4 or Letter paper, automatic/portrait/landscape orientation, custom background color, optional headings, and page numbers.
- **A4 Pages sections:** True WYSIWYG vector & selectable-text export at physical A4 dimensions (`210 × 297 mm` / `297 × 210 mm`), matching object geometry, typography, formatting, connectors, imported PDF text layers, paper style patterns (`ruled`, `dotted`, `grid`, `realistic`), and per-page backgrounds/orientations 1:1 while excluding editor backgrounds, margin guides, page gaps, and selection chrome. Export all pages, the active page, or a custom page range (e.g. `1-3, 5`).
- PDF export supports up to 1,000 pages, shows live progress with cancel support, uses native save dialogs on macOS, and downloads directly in browser dev mode.

## Preferences and appearance

- Choose light, dark, or system appearance. Light mode uses soft paper gray and a fine grain on the canvas and library background, with a customizable **Accent color** (presets and custom hex picker under **App Settings → Appearance**) applied to buttons, switches, active selections, tab indicators, and focus highlights across Light mode. Dark mode uses solid graphite surfaces, cooler charcoal panels, and muted slate selections across both the workspace and library dashboard.
- Turn the light mode texture on or off under **App Settings → Appearance → Paper grain**. It is on by default.
- Notebook uses system typography, translucent toolbars and menus, crisp white dialogs in Light mode, and deep frosted obsidian dialogs in Dark mode. It reduces motion or translucency when the corresponding system preference is available.
- Set the default canvas grid visibility, grid snapping, new-note font size and bold style, and configurable library/search/sidebar shortcuts.
- App Settings shows visual previews for System, Light, and Dark appearance above the workspace, new note, keyboard shortcut, and Ask AI preferences. The settings stack on narrow windows.
- Customize text and shape colors using toolbar presets or a custom color.
- Set per-section grid visibility and paper tone, independently of global defaults.

## Storage and platform behavior

- The desktop app stores notebook metadata and images locally under `~/Documents/Notebook`; it does not require an account or cloud service.
- Notebook metadata autosaves during continuous input. Normal desktop window close and Quit flush pending note edits and leave the window open if saving fails. The app restores the last-opened notebook, split layout, tabs, and viewports.
- Notebook archives and PDF exports are staged before replacing desktop files. Canvas and A4 clipboard copies retain connector bindings between copied items and save their own image attachments.
- Browser preview keeps notebooks in local browser storage across reloads. Browser storage quotas and site-data clearing affect retention. Native file access and dialogs are available in the Tauri desktop app.

## Keyboard shortcuts

Shortcuts below use Command on macOS and Ctrl on Windows/Linux unless noted.

| Action | Shortcut |
| :-- | :-- |
| Workspace search / command palette | `⌘K` |
| Return to library | `⌘J` |
| Toggle sidebar | `⌘B` |
| Toggle app settings | `⌘,` |
| Open New notebook in the library / add a section in a notebook | `⌘N` |
| Split active editor pane right / down | `⌘\` / `⇧⌘\` |
| Close active tab or split pane | `⌘W` |
| Close application window | `⇧⌘W` |
| Select / Hand / Arrow / Rectangle tool | `V` / `H` / `A` / `R` |
| Create note | `T` or double-click empty canvas |
| Pan temporarily | Hold Space and drag |
| Flip arrow curve while drawing | `A` |
| Ask AI about selection | `⌥A` on macOS |
| Bypass alignment snapping | Hold `⌥` / `Alt` while dragging or resizing |
| Select all / duplicate selection | `⌘A` / `⌘D` |
| Group / ungroup selection | `⌘G` / `⇧⌘G` |
| Enter selected group / direct-select leaf item | `Enter` (or double-click) / `⌘`-click |
| Undo / redo | `⌘Z` / `⇧⌘Z` |
| Zoom in / out / reset | `⌘+` / `⌘−` / `⌘0` |
| Delete selection | `Delete` or `Backspace` |
| Cancel current action / exit note editing | `Esc` |
