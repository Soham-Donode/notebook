<div align="center">
  <img src="public/logo.png" alt="Notebook app icon" width="96">
  <h1>Notebook</h1>
  <p>A local-first desktop notebook with an infinite canvas and printable A4 pages.</p>
  <p>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GNU GPL v3.0"></a>
  </p>
  <p>
    <a href="#install">Install</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="features.md">Features</a> ·
    <a href="#development">Development</a> ·
    <a href="#contributing">Contributing</a>
  </p>
</div>

Notebook gives you room to lay out documents, write rich notes, and connect ideas spatially. Keep a research canvas and a printable summary in the same notebook, or work on both at once in a split view. Your notebooks are stored on your device and the core editor works offline without an account.

![Notebook showing a research canvas with connected notes beside an A4 field summary](docs/images/workspace.webp)

## What you can do

- **Work spatially.** Arrange notes, images, document pages, and shapes on an infinite canvas. Connect objects with arrows that follow them when they move.
- **Work side by side.** Open sections from the same notebook or different notebooks in tabs and nested splits. Each pane keeps its own zoom and position.
- **Write and annotate.** Use rich text, tables, checklists, LaTeX, and syntax-highlighted code. Import PDF, Word, or PowerPoint pages and annotate them in place.
- **Print or share.** Compose on A4 sheets with configurable paper styles, export a section as a PDF, or share an editable notebook as a portable `.notebook` archive.
- **Keep references in reach.** Search notes with the command palette, save links, and play supported YouTube embeds in the Resources sidebar. Ask AI is optional and uses your own Gemini API key.

See the [feature inventory](features.md) for controls, shortcuts, file limits, and format details.

## Install

Check [GitHub Releases](https://github.com/Soham-Donode/notebook/releases) for published installers. If there’s no release for your platform, [build from source](#build-installers).

| Platform | Installer targets |
| --- | --- |
| macOS | `.dmg` and zipped `.app`. The release workflow targets Apple silicon. Intel and universal builds can be built locally. |
| Windows | `-setup.exe` via NSIS. The release workflow targets x64. |
| Linux | `.deb` and `.AppImage`. The release workflow targets x86-64. |

Match the installer to your system architecture. For a macOS DMG, open the disk image and drag **Notebook** to **Applications**. If macOS shows a developer verification warning for a preview build, verify the source and checksum before deciding whether to open it. [Apple’s first-launch guidance](https://support.apple.com/en-us/102445)

When a download includes `SHA256SUMS.txt`, use it to check the installer. On macOS, run `shasum -a 256 <filename>` and compare the result with the matching entry.

## Quick start

1. Open **New notebook**. Double-click an empty area of the canvas or press `T` to start a note. Type `/` at the start of a line to browse formatting commands.
2. Use **Import file** in the vertical toolbar to bring in a PDF, `.docx`, `.pptx`, or image. Document pages start locked so you can annotate around them.
3. Create an **A4 Pages** section for a printable summary. In the section menu, choose **Open to the Right** or **Open Below** to work beside your original canvas.
4. Use the section toolbar’s PDF export control to make a PDF. To share the editable notebook, return to the library and choose **Export archive** from the notebook’s menu. Use **Import notebook** in the library to open an archive.

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Find in section | `⌘F` | `Ctrl+F` |
| Workspace search | `⌘K` | `Ctrl+K` |
| Return to the library | `⌘J` | `Ctrl+J` |
| New notebook or section | `⌘N` | `Ctrl+N` |
| Undo / redo | `⌘Z` / `⇧⌘Z` | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Pan temporarily | Hold Space and drag | Hold Space and drag |

## Live embeds and source references

Right-click a note, page, image, shape, recording, or selection and choose **Embed in Section…**. You can also choose **Copy as Embed** and paste where you want it. In split view, hold **Shift+Option** on macOS or **Shift+Alt** on Windows and Linux while dragging to another pane.

In a note, type `/embed` or `![[`, choose a section, then choose an item. A unique `![[Section#Item label]]` also works. The embed appears below your writing or takes the place of an empty draft. Resize the card independently, use its caption to visit the source, or choose **Make independent copy** to stop syncing.

For a diagram, right-click the page, choose **Select page region**, and drag a box. For a quotation, select text on a locked page. **Create linked excerpt** keeps a clickable citation, while **Add to canvas** makes an independent image or text note.

Use **⌘K** or **Ctrl+K** to search inside documents and their excerpts. Filter by content type, notebook, or section and select a match to jump to it. Text extraction runs locally. Scanned images need a text layer for full-text search.

A shared archive includes sources in that notebook. References to other notebooks work when the original source is available in the receiving workspace. Make independent copies before sharing if the recipient needs those sources offline.

## Google Drive sync

On desktop, open **Settings → Cloud Sync** to connect an account and review the first sync. Notebook saves to your local library and syncs through Google Drive when connected. See the setup, recovery, and two-device verification guide. [Google Drive sync](docs/google-drive-sync.md)

## Storage and privacy

Desktop Notebook saves to the **Notebook** folder in your system’s **Documents** directory. Each notebook has a folder with its metadata and attachments. `workspace.json` stores library organization and the split layout. Keep an independent copy of the Documents/Notebook folder with the app closed for a library-level backup. Use **Export archive** for a portable backup of an individual notebook.

The browser preview uses browser storage for metadata and attachments. It can retain notebooks across reloads on the same origin, subject to storage quotas and site-data settings. Use the desktop app to test native dialogs, clipboard access, and disk persistence.

**Ask AI** sends the chosen capture and conversation context directly to Google Gemini when you submit a prompt. Notebook keeps the API key in memory for the current session and stores your capture and conversation locally. You can disable Ask AI in Settings. Expanding a web embed connects to its provider.

## Development

Use Node.js **20.19 or newer**, Rust stable, and the desktop build dependencies for your operating system. The installer workflow uses Node.js 24. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```sh
git clone https://github.com/Soham-Donode/notebook.git
cd notebook
npm ci
npm run doctor
npm run tauri dev
```

For a browser-only preview, run `npm run dev` and open [localhost:1420](http://localhost:1420). The dev server uses a fixed port.

| Command | Purpose |
| --- | --- |
| `npm test` | Run the Node.js regression tests |
| `npm run typecheck` | Check TypeScript types |
| `npm run build` | Type-check and build the production frontend |
| `cargo test --manifest-path src-tauri/Cargo.toml --locked` | Run native Rust tests |

The editor uses **React, TypeScript, Vite, Tailwind CSS, Zustand, and TipTap**. **Tauri 2** integrates the desktop window, file system, save dialogs, and clipboard.

| Path | What lives here |
| --- | --- |
| [`src/components`](src/components/) | Library, canvas, A4 editor, workspace panes, and sidebars |
| [`src/store`](src/store/) and [`src/services`](src/services/) | Notebook state, persistence, and attachment storage |
| [`src/utils`](src/utils/) | Canvas geometry, layout, clipboard, document import, and export |
| [`src-tauri`](src-tauri/) | Native commands, app configuration, and capabilities |
| [`tests`](tests/) | Frontend and storage regression tests |

### Browser regression check

With Vite running at `http://127.0.0.1:1420`, run `node tests/liveEmbeds.browser.mjs`. The optional check uses Playwright, Chromium and Poppler’s `pdftoppm` on your PATH. Set `NOTEBOOK_PLAYWRIGHT` to the Playwright module path and `NOTEBOOK_CHROMIUM` to a browser executable if using external installations. The script uses a temporary browser profile, generates its own test content and checks the downloaded PDFs and notebook archive.

## Build installers

```sh
npm run build:current
```

Use `npm run build:macos`, `npm run build:windows`, or `npm run build:linux` to select a platform. The script copies installers to `builds/<platform>/` and writes `SHA256SUMS.txt`. See the [build guide](builds/README.md) for cross-compiling and universal macOS builds.

The [installer workflow](.github/workflows/build.yml) runs tests and uploads CI artifacts for the three platforms on version tags and manual runs. GitHub Releases is where to look for published downloads. For Developer ID signing and notarization, see [Tauri’s macOS signing guide](https://v2.tauri.app/distribute/sign/macos/). Regenerate the release checksum if you staple the final DMG after the build.

## Contributing

- Report bugs in [GitHub Issues](https://github.com/Soham-Donode/notebook/issues). Include your OS and architecture, the release version or commit, and steps to reproduce with sample data.
- For a pull request, describe the change and how you verified it. Run `npm test` and `npm run build`. Use the Tauri app for changes involving storage, native dialogs, or clipboard behavior.
- Update [features.md](features.md) when user-facing behavior changes. Prefer synthetic fixtures to personal notebook archives when sharing examples.

## License

Notebook is free software released under the **GNU General Public License, version 3.0 only** (`GPL-3.0-only`). You may copy, modify, and redistribute it under the terms of that license. See the full [GPL-3.0 license text](LICENSE) for the exact terms.

Notebook is distributed in the hope that it will be useful, but **without any warranty**; without even the implied warranty of merchantability or fitness for a particular purpose. See the GPL-3.0 for details.

Copyright © 2026 Soham Donode and Notebook contributors. See [NOTICE](NOTICE) for copyright and third-party attribution details.

Third-party components remain under their own licenses and are compatible with GPL-3.0-only. The bundled Inter font is distributed under the [SIL Open Font License 1.1](public/fonts/Inter-OFL.txt) and its copyright notice is preserved. Dependency license metadata is available in [`package-lock.json`](package-lock.json) and [`src-tauri/Cargo.lock`](src-tauri/Cargo.lock).
