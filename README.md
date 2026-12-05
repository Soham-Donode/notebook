# Notebook

An infinite-canvas notebook for writing, collecting documents, and connecting ideas. Built with Tauri 2, React 19, TypeScript, Vite, Tailwind CSS, Zustand, and TipTap.

## Features

- Infinite canvas with notes, arrows, images, and imported document pages
- PDF, DOCX, and PPTX import
- Notebooks, sections, search, selection, and undo/redo
- Section-to-PDF export
- Light and dark themes
- Local-first storage with no account or cloud sync

## Requirements

- Node.js 20.19+
- Rust stable and the platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/)

## Develop

```bash
npm ci
npm run tauri dev
```

`npm run dev` starts a browser preview at <http://localhost:1420>. Native APIs and disk persistence are only available in the Tauri app; browser-mode data does not persist across reloads.

## Checks

```bash
npm test
npm run typecheck
npm run build
npm run doctor
```

## Build installers

```bash
npm run build:current
npm run build:macos
npm run build:windows
npm run build:linux
```

Builds are platform-dependent. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) and `npm run doctor` for required system libraries and optional cross-build tools. Artifacts are written to `builds/<platform>/`.

## Data

In the desktop app, notebooks are stored under `~/Documents/Notebook`. Metadata is saved as `notebook.json`; imported pages and images are stored in each notebook's `images/` folder.

## Project layout

- `src/` — React application and TypeScript logic
- `src-tauri/` — Tauri desktop shell
- `scripts/` — build, environment checks, and cleanup
- `public/` — static assets
