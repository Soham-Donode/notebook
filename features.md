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
- Archive imports validate canvas items and cap compressed and unpacked archive data at 256 MiB. Individual metadata and image entries have lower size limits.
- The library has an inset left sidebar with rounded controls and a marker on the selected view. Search and the **New notebook** button (with an animated rotating border gradient and blue hover highlight) sit at the top, import and library filters below, and Settings at the bottom. Notebook rows show the section count and last update, with favorites and archive actions alongside.
- If the desktop app can’t read its library at startup, saving stays paused and **Retry** runs the storage check again. In the native dev app, **Choose Notebook Folder** lets you request access to your existing Documents/Notebook library through the system folder picker.

## Sections and workspace navigation

- Create, rename, reorder, and delete sections within a notebook.
- Sections created without a custom name are called **New section**.
- Organize sections into folders within a notebook. Folders appear above ungrouped sections in creation order, oldest first. Use **New section folder** above the list, then drag a section onto a folder header or between its rows. Drop a section on the **Sections** header or beside an ungrouped row to take it out of a folder. Choose **Ungroup** in a folder’s options to move all its sections into the ungrouped list. Membership and expanded state are saved with the notebook and included in archives.
- Remember whether Favorites and individual section folders are expanded.
- Sections inside a folder are indented beneath its heading.
- Create, rename, or ungroup section folders in a focused **New folder** / **Edit folder** dialog with a labeled name field (**Untitled folder** default when creating) and **Cancel**, **Create folder** / **Save changes**, and **Ungroup** actions.
- Switch notebooks from the full-width selector at the top of the workspace sidebar. The dropdown sizes to its notebook list when space allows. Sections appear above Favorites, with the selected section highlighted. The sidebar floats above the canvas, with the grid visible around the panel. Opening and closing it animates the panel and toolbar together, without moving canvas content. Drag the right edge to resize the panel up to 300 px. The width is remembered. At compact widths, click outside the panel to dismiss it.
- Search notebooks, sections, notes, and imported pages in the workspace palette using fuzzy matching.
- Use `>` in the palette to find actions such as opening settings, returning to the library, toggling the sidebar, and resetting the canvas view.
- Configure shortcuts for workspace search, returning to the library, and toggling the sidebar.
- Favorite notebooks, sections, and text notes; pin text notes for quick access from the Favorites area.

## Infinite canvas

- Pan and zoom a canvas independently in each section. Zoom is anchored to the pointer; trackpad pinch, two-finger scrolling, space-drag, middle-drag, and the Hand tool are supported.
- By default, floating canvas controls fade while dragging to pan, scrolling, or pinching, and return after 0.6 seconds of inactivity. Toggle this under **App Settings → Workspace**.
- Reset the view to the canvas content or selected element.
- Use Select, Hand, Arrow, and Rectangle tools.
- Create notes and attach files from the vertical floating toolbar on the right edge of the canvas. The Ask AI panel opens beside it. Canvas content stays visible between control groups up to the top edge. When the workspace sidebar is closed, the section name shares a compact pill with the sidebar and back buttons, and the zoom percentage selector appears in the compact top-right pill. Use **Aa** for font, size, bold, and color controls. Reset View is available in More options.
- Drag a marquee to select multiple elements; use `Shift`-click or `Shift`-drag to add or toggle items in the selection.
- Group and ungroup canvas elements (`⌘G` / `⇧⌘G`, context menu, floating selection bar, or `>` command palette), including nested groups. Selected groups show a subtle bounding box and can be moved, resized proportionally or along edges, duplicated, copied, and deleted together while preserving relative positions. Double-click or press `Enter` (or `⌘`-click for direct leaf access) to edit individual items inside a group without ungrouping, and press `Esc` or click the scope breadcrumb to exit. Group relationships persist with the notebook and regenerate clean IDs when duplicated or imported from `.notebook` archives.
- Move, resize, duplicate, copy, paste, lock, unlock, and delete canvas elements. Multi-selection operations are supported where applicable.
- Change element stacking order and access actions from the canvas context menu.
- Clear the active section's canvas.
- Undo and redo canvas changes, with up to 50 in-memory history steps per section.
- Show or hide the dot grid globally or override it per section. Choose neutral, warm, or cool paper tones per section.

## Canvas content

- **Text notes:** create notes by double-clicking empty canvas or pressing `T`. New notes use the system font by default and show a solid editing surface with contextual formatting. Edit rich text with bold, italic, underline, strikethrough, inline code, syntax-highlighted code blocks, inline & display LaTeX math (`$...$` / `$$...$$` or `Σ`), headings, bullet and numbered lists, checklists, tables, blockquotes, and clear formatting.
- **Direct Markdown, LaTeX & code pasting:** paste Markdown, LaTeX equations (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\begin{...}`), or raw multi-line code directly into a note (or onto the canvas) to automatically render headings, lists, checklists, tables, KaTeX math, and offline syntax-highlighted code blocks. Both canvas notes and PDF exports render syntax highlighting offline.
- Resize notes by width or scale their size and text together. Set default font size and bold styling for new notes.
- **Arrows:** draw curved arrows between points, adjust endpoints and curvature, flip the curve while drawing, and configure arrowhead position.
- **Rectangles:** draw rounded annotation rectangles and resize them.
- **Images:** import image files or paste images/screenshots from the clipboard. Imported and pasted images start locked in place by default; unlock to move or resize them, or select multiple items to lock and unlock them together.
- **Document pages:** import PDF, DOCX, or PPTX files. Each page or slide starts locked in place by default; select and copy text directly from locked imported PDFs (`⌘C` or right-click **Copy selected text**), unlock pages to move or resize them, or marquee/`Shift`-select multiple pages and images to lock or unlock them in bulk.
- Attachments stay with the section where the import started. Document imports support files up to 128 MiB and 1,000 pages or slides per file.
- Legacy `.doc` and `.ppt` files are not supported; save them as `.docx`/`.pptx` or PDF first.
- Copy and paste canvas elements within Notebook, including multi-element selections. Pasting external plain text creates a note.

## Resources & embeds

- Open the floating **Resources** sidebar from the bottom-right bookmark button; it slides in smoothly from the right edge, moves the vertical canvas toolbar to the left edge, pushes the AI launcher left beside the panel, and hides the top-right actions pill while open.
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

## PDF export

- Export the active section as a multi-page PDF, with A4 or Letter paper and automatic, portrait, or landscape orientation.
- PDF export preserves note formatting and supports up to 1,000 pages.
- Choose a preset or custom page background.
- Optionally include notebook/section headings and page numbers.
- Review progress and cancel an export while it is rendering.
- In the desktop app, choose a save location with the native dialog; browser development downloads the PDF.

## Preferences and appearance

- Choose light, dark, or system appearance. Light mode uses soft paper gray and a fine grain on the canvas and library background. Dark mode uses solid graphite surfaces, cooler charcoal panels, and muted slate selections, while the library dashboard displays a subtly blurred full-viewport starry background with a translucent blurred sidebar and transparent notebook list.
- Turn the light mode texture on or off under **App Settings → Appearance → Paper grain**. It is on by default.
- Notebook uses system typography, translucent toolbars and menus, crisp white dialogs in Light mode, and deep frosted obsidian dialogs in Dark mode. It reduces motion or translucency when the corresponding system preference is available.
- Set the default canvas grid visibility, new-note font size and bold style, and configurable library/search/sidebar shortcuts.
- App Settings shows visual previews for System, Light, and Dark appearance above the workspace, new note, keyboard shortcut, and Ask AI preferences. The settings stack on narrow windows.
- Customize text and shape colors using toolbar presets or a custom color.
- Set per-section grid visibility and paper tone, independently of global defaults.

## Storage and platform behavior

- The desktop app stores notebook metadata and images locally under `~/Documents/Notebook`; it does not require an account or cloud service.
- Notebook metadata is autosaved, and the app restores the last-opened notebook and section.
- Notebook content and image assets are bundled in portable `.notebook` archives.
- Browser preview uses browser storage and does not provide native file access, dialogs, or reliable persistence across reloads. Use the Tauri desktop app to verify those behaviors.

## Keyboard shortcuts

Shortcuts below use Command on macOS and Ctrl on Windows/Linux unless noted.

| Action | Shortcut |
| :-- | :-- |
| Workspace search / command palette | `⌘K` |
| Return to library | `⌘J` |
| Toggle sidebar | `⌘B` |
| Toggle app settings | `⌘,` |
| Open New notebook in the library / add a section in a notebook | `⌘N` |
| Select / Hand / Arrow / Rectangle tool | `V` / `H` / `A` / `R` |
| Create note | `T` or double-click empty canvas |
| Pan temporarily | Hold Space and drag |
| Flip arrow curve while drawing | `A` |
| Ask AI about selection | `⌥A` on macOS |
| Select all / duplicate selection | `⌘A` / `⌘D` |
| Group / ungroup selection | `⌘G` / `⇧⌘G` |
| Enter selected group / direct-select leaf item | `Enter` (or double-click) / `⌘`-click |
| Undo / redo | `⌘Z` / `⇧⌘Z` |
| Zoom in / out / reset | `⌘+` / `⌘−` / `⌘0` |
| Delete selection | `Delete` or `Backspace` |
| Cancel current action / exit note editing | `Esc` |
