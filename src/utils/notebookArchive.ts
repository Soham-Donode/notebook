/**
 * Portable `.notebook` archives.
 *
 * A `.notebook` file is a ZIP of the same layout used on disk:
 *
 *   manifest.json          format/version + old image key -> archive path
 *   notebook.json          the Notebook object (local folder fields stripped)
 *   images/<safe-key>.jpg  raw image/PDF-page bytes
 *
 * Exporting never mutates local state. Importing regenerates every id and
 * image key so that two copies of the same archive can be deleted independently.
 */

import {
  strFromU8,
  strToU8,
  unzip,
  zip,
  type Unzipped,
  type Zippable,
} from 'fflate';
import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, stat } from '@tauri-apps/plugin-fs';
import { writeExportFile } from '../services/exportFile';
import { type CanvasElement, type Notebook, type NotebookResource, type Section, SCHEMA_VERSION } from '../types';
import { normalizeA4PageStyle } from './a4Pages';
import { remapInternalLinksInHtml } from './links';
import { cachePageImage, deleteCachedPageImage, getPageBlob } from '../store/imageStore';
import { useNotesStore } from '../store/useNotesStore';
import {
  findAvailableNotebookTarget,
  getNotebookFolderName,
  isTauriEnvironment,
  sanitizeFolderName,
  sanitizeKey,
  saveImportedNotebook,
} from '../services/storageService';
import { readMarkdownContent, writeMarkdownContent } from '../services/markdownStorage';
import { loadOriginalDocument, saveOriginalDocument } from '../services/documentStorage';
import { detectDocumentFormat, documentMimeType } from './documentFile';
import { isRecord, readCanvasElement } from './elementInput';
import { parseExternalUrl } from './resourceUrl';
import { clamp, MAX_ZOOM, MIN_ZOOM } from './canvasMath';
import { normalizeSectionGroupParents } from './sectionGroups';

const ARCHIVE_FORMAT = 'notebook';
const NOTEBOOK_ENTRY = 'notebook.json';
const MANIFEST_ENTRY = 'manifest.json';
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_METADATA_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 10_000;

interface NotebookArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  version: number;
  exportedAt: string;
  notebook: { id: string; name: string };
  /** Original image key -> path inside the archive. */
  images: Record<string, string>;
}

export interface NotebookExportResult {
  /** False when the user dismissed the save dialog. */
  saved: boolean;
  imageCount: number;
  missingImages: number;
  path?: string;
}

export interface NotebookImportResult {
  notebook: Notebook;
  folder: string | null;
  imageCount: number;
  missingImages: number;
}

import { isValidCrossPlatformSegment } from './platform';

function zipAsync(files: Zippable): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    zip(files, { level: 6 }, (error, data) => {
      if (error) reject(error);
      else resolve(data);
    });
  });
}

function unzipAsync(data: Uint8Array): Promise<Unzipped> {
  if (data.byteLength < 22) return Promise.reject(new Error('Incomplete archive'));
  ensureArchiveSize(data.byteLength);

  return new Promise((resolve, reject) => {
    let total = 0;
    let count = 0;
    let limitExceeded = false;
    const names = new Set<string>();
    const cancel = unzip(data, { filter: ({ name, originalSize, size, compression }) => {
      const path = normaliseArchivePath(name);
      const lower = path.toLowerCase();
      const baseName = path.split('/').pop() ?? '';
      const metadata = /^(?:[^/]+\/)?(?:notebook|manifest)\.json$/i.test(path);
      const image = /^(?:[^/]+\/)?images\/[\w.-]+$/i.test(path);
      const markdown = /^(?:[^/]+\/)?notes\/[^/]+\.md$/i.test(path);
      const docFile = /^(?:[^/]+\/)?documents\/[^/]+\.(?:pdf|docx|pptx)$/i.test(path);
      if (++count > MAX_ARCHIVE_ENTRIES) limitExceeded = true;
      if (
        limitExceeded ||
        (!metadata && !image && !markdown && !docFile) ||
        !isValidCrossPlatformSegment(baseName)
      ) {
        return false;
      }
      const bytes = Math.max(originalSize, size);
      total += bytes;
      const maxEntry = metadata || markdown ? MAX_METADATA_BYTES : docFile ? 200 * 1024 * 1024 : MAX_IMAGE_BYTES;
      if (names.has(lower) || (compression === 0 && originalSize !== size) ||
          bytes > maxEntry || total > MAX_ARCHIVE_BYTES) {
        limitExceeded = true;
        return false;
      }
      names.add(lower);
      return true;
    } }, (error, files) => {
      if (error) {
        reject(error);
        return;
      }
      // Verify actual decoded byte sizes (guards against forged ZIP headers / decompression bombs).
      let actualTotal = 0;
      for (const [entryName, entryBytes] of Object.entries(files)) {
        const path = normaliseArchivePath(entryName);
        const isMetaOrMd = /^(?:[^/]+\/)?(?:notebook|manifest)\.json$/i.test(path) || /^(?:[^/]+\/)?notes\/[^/]+\.md$/i.test(path);
        const isDoc = /^(?:[^/]+\/)?documents\/[^/]+\.(?:pdf|docx|pptx)$/i.test(path);
        const maxEntry = isMetaOrMd ? MAX_METADATA_BYTES : isDoc ? 200 * 1024 * 1024 : MAX_IMAGE_BYTES;
        actualTotal += entryBytes.byteLength;
        if (entryBytes.byteLength > maxEntry || actualTotal > MAX_ARCHIVE_BYTES) {
          reject(new Error('Archive exceeds import limits after decompression.'));
          return;
        }
      }
      resolve(files);
    });
    if (limitExceeded) {
      cancel();
      reject(new Error('Archive exceeds import limits or contains duplicate entries.'));
    }
  });
}

function ensureArchiveSize(bytes: number): void {
  if (bytes > MAX_ARCHIVE_BYTES) throw new Error('Notebook archives are limited to 256 MB.');
}

function safeMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function cloneNotebook(notebook: Notebook): Notebook {
  return JSON.parse(JSON.stringify(notebook)) as Notebook;
}

function collectImageKeys(notebook: Notebook): string[] {
  const keys = new Set<string>();
  for (const section of notebook.sections) {
    for (const element of section.elements) {
      if (
        (element.type === 'pdf-page' || element.type === 'image') &&
        typeof element.imageKey === 'string' &&
        element.imageKey
      ) {
        keys.add(element.imageKey);
      }
      if (element.type === 'pdf-page' && typeof element.textKey === 'string' && element.textKey) {
        keys.add(element.textKey);
      }
      if (element.type === 'audio' && typeof element.audioKey === 'string' && element.audioKey) {
        keys.add(element.audioKey);
      }
    }
  }
  return [...keys];
}

function createArchiveImagePath(key: string, used: Set<string>): string {
  const stem = sanitizeKey(key);
  const ext = key.startsWith('pdftext:')
    ? 'json'
    : key.startsWith('audio:m4a:')
      ? 'm4a'
      : key.startsWith('audio:webm:')
        ? 'webm'
        : 'jpg';
  let path = `images/${stem}.${ext}`;
  let suffix = 2;
  while (used.has(path)) {
    path = `images/${stem}-${suffix}.${ext}`;
    suffix += 1;
  }
  used.add(path);
  return path;
}

function normaliseArchivePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\//, '');
}

function findEntry(files: Unzipped, path: string): Uint8Array<ArrayBuffer> | undefined {
  const wanted = normaliseArchivePath(path);
  const exact = Object.prototype.hasOwnProperty.call(files, wanted) ? files[wanted] : undefined;
  if (exact) return exact;

  // Tolerate archives that wrap everything in a single top-level folder.
  const match = Object.keys(files).find((name) => {
    const normalised = normaliseArchivePath(name);
    return normalised === wanted || normalised.endsWith(`/${wanted}`);
  });
  return match ? files[match] : undefined;
}

function parseArchiveNotebook(files: Unzipped): Notebook {
  const bytes = findEntry(files, NOTEBOOK_ENTRY);
  if (!bytes) {
    throw new Error('This file is not a Notebook archive — notebook.json is missing.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(bytes));
  } catch {
    throw new Error('The notebook data inside this archive is not valid JSON.');
  }

  return normaliseImportedNotebook(parsed);
}

function normaliseImportedNotebook(value: unknown): Notebook {
  if (!isRecord(value)) {
    throw new Error('The notebook data inside this archive is incomplete.');
  }

  const rawSections = Array.isArray(value.sections) ? value.sections : [];
  const sectionGroups = normalizeSectionGroupParents(
    Array.isArray(value.sectionGroups) ? value.sectionGroups.filter(isRecord)
      .flatMap(({ id, name, collapsed, parentId }) => typeof id === 'string' && id && typeof name === 'string' && name.trim()
        ? [{
            id,
            name: name.trim(),
            collapsed: collapsed === true,
            ...(typeof parentId === 'string' && parentId && parentId !== id ? { parentId } : {}),
          }] : []) : []
  );
  const groupIds = new Set(sectionGroups.map((group) => group.id));
  const sections: Section[] = rawSections
    .filter(isRecord)
    .map((rawSection) => {
      const viewport = isRecord(rawSection.viewport) ? rawSection.viewport : {};
      const settings = isRecord(rawSection.settings) ? rawSection.settings : undefined;
      const isA4 = rawSection.kind === 'a4-pages';
      const isMarkdown = rawSection.kind === 'markdown';
      const isDocument = rawSection.kind === 'document';
      const rawMdConfig = isRecord(rawSection.markdownConfig) ? rawSection.markdownConfig : undefined;
      const rawDocConfig = isRecord(rawSection.documentConfig) ? rawSection.documentConfig : undefined;
      const rawA4Pages = Array.isArray(rawSection.a4Pages)
        ? rawSection.a4Pages
            .filter(isRecord)
            .map((p) => ({
              id: typeof p.id === 'string' && p.id ? p.id : crypto.randomUUID(),
              ...(typeof p.backgroundColor === 'string' && p.backgroundColor
                ? { backgroundColor: p.backgroundColor }
                : {}),
              ...(p.orientation === 'portrait' || p.orientation === 'landscape'
                ? { orientation: p.orientation as 'portrait' | 'landscape' }
                : {}),
              ...(typeof p.pageStyle === 'string'
                ? { pageStyle: normalizeA4PageStyle(p.pageStyle) }
                : {}),
            }))
        : undefined;
      const rawConfig = isRecord(rawSection.a4Config) ? rawSection.a4Config : undefined;
      const rawMargin = rawConfig && isRecord(rawConfig.marginMm) ? rawConfig.marginMm : undefined;
      const clampMm = (v: unknown, fb = 20) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(60, Math.round(v))) : fb;

      return {
        id: typeof rawSection.id === 'string' && rawSection.id ? rawSection.id : crypto.randomUUID(),
        ...(isA4
          ? { kind: 'a4-pages' as const }
          : isMarkdown
          ? { kind: 'markdown' as const }
          : isDocument
          ? { kind: 'document' as const }
          : {}),
        groupId: typeof rawSection.groupId === 'string' && groupIds.has(rawSection.groupId)
          ? rawSection.groupId : undefined,
        name:
          typeof rawSection.name === 'string' && rawSection.name.trim()
            ? rawSection.name
            : 'Untitled Section',
        viewport: {
          x: typeof viewport.x === 'number' && Number.isFinite(viewport.x) ? viewport.x : 0,
          y: typeof viewport.y === 'number' && Number.isFinite(viewport.y) ? viewport.y : 0,
          zoom:
            typeof viewport.zoom === 'number' && Number.isFinite(viewport.zoom) && viewport.zoom > 0
              ? clamp(viewport.zoom, MIN_ZOOM, MAX_ZOOM)
              : 1,
        },
        ...(isA4
          ? {
              a4Pages:
                rawA4Pages && rawA4Pages.length > 0 ? rawA4Pages : [{ id: crypto.randomUUID() }],
              a4Config: {
                orientation:
                  rawConfig?.orientation === 'landscape'
                    ? ('landscape' as const)
                    : ('portrait' as const),
                pageStyle: normalizeA4PageStyle(rawConfig?.pageStyle),
                marginMm: {
                  top: clampMm(rawMargin?.top),
                  right: clampMm(rawMargin?.right),
                  bottom: clampMm(rawMargin?.bottom),
                  left: clampMm(rawMargin?.left),
                },
                showPageNumbers: rawConfig?.showPageNumbers !== false,
                showMargins: rawConfig?.showMargins !== false,
                fitMode:
                  rawConfig?.fitMode === 'manual' ||
                  rawConfig?.fitMode === 'fit-page' ||
                  rawConfig?.fitMode === 'fit-width'
                    ? rawConfig.fitMode
                    : ('fit-width' as const),
              },
              scrollTop:
                typeof rawSection.scrollTop === 'number' && Number.isFinite(rawSection.scrollTop)
                  ? Math.max(0, rawSection.scrollTop)
                  : 0,
              ...(typeof rawSection.activePageId === 'string' && rawSection.activePageId
                ? { activePageId: rawSection.activePageId }
                : {}),
            }
          : isMarkdown
          ? {
              markdownConfig: {
                fileName:
                  typeof rawMdConfig?.fileName === 'string' &&
                  rawMdConfig.fileName.endsWith('.md') &&
                  !/[/\\:\u0000]/.test(rawMdConfig.fileName)
                    ? rawMdConfig.fileName
                    : `${sanitizeFolderName(
                        typeof rawSection.name === 'string' ? rawSection.name : 'Note'
                      )}.md`,
                ...(rawMdConfig?.pageWidth === 'wide' || rawMdConfig?.pageWidth === 'normal'
                  ? { pageWidth: rawMdConfig.pageWidth }
                  : {}),
                ...(rawMdConfig?.fontStyle === 'sans' ||
                rawMdConfig?.fontStyle === 'serif' ||
                rawMdConfig?.fontStyle === 'mono'
                  ? { fontStyle: rawMdConfig.fontStyle }
                  : {}),
                ...(typeof rawMdConfig?.showOutline === 'boolean'
                  ? { showOutline: rawMdConfig.showOutline }
                  : {}),
                ...(rawMdConfig?.viewMode === 'rich' ||
                rawMdConfig?.viewMode === 'source' ||
                rawMdConfig?.viewMode === 'split'
                  ? { viewMode: rawMdConfig.viewMode }
                  : {}),
              },
            }
          : isDocument &&
            rawDocConfig &&
            typeof rawDocConfig.fileName === 'string' &&
            /\.(?:pdf|docx|pptx)$/i.test(rawDocConfig.fileName) &&
            !/[/\\:\u0000]/.test(rawDocConfig.fileName)
          ? {
              documentConfig: {
                fileName: rawDocConfig.fileName,
                format:
                  detectDocumentFormat(rawDocConfig.fileName) ??
                  (rawDocConfig.format === 'docx' || rawDocConfig.format === 'pptx'
                    ? rawDocConfig.format
                    : 'pdf'),
                ...(typeof rawDocConfig.fileSize === 'number' && Number.isFinite(rawDocConfig.fileSize)
                  ? { fileSize: rawDocConfig.fileSize }
                  : {}),
                ...(typeof rawDocConfig.zoom === 'number' && Number.isFinite(rawDocConfig.zoom)
                  ? { zoom: clamp(rawDocConfig.zoom, 0.5, 3) }
                  : {}),
              },
            }
          : {}),
        settings: settings ? {
          grid: settings.grid === 'show' || settings.grid === 'hide' ? settings.grid : 'default',
          paper: settings.paper === 'warm' || settings.paper === 'cool' ? settings.paper : 'neutral',
        } : undefined,
        favorite: rawSection.favorite === true,
        elements: Array.isArray(rawSection.elements) ? rawSection.elements.map((value) => {
          const element = readCanvasElement(value);
          if (!element) throw new Error('The archive contains an invalid canvas item.');
          return element;
        }) : [],
      };
    });

  if (sections.length === 0) {
    sections.push({
      id: crypto.randomUUID(),
      name: 'New section',
      viewport: { x: 0, y: 0, zoom: 1 },
      elements: [],
    });
  }

  const resources: NotebookResource[] = Array.isArray(value.resources)
    ? value.resources.filter(isRecord).flatMap((item) => {
        const kind = item.kind === 'embed' ? 'embed' : item.kind === 'link' ? 'link' : null;
        const url = typeof item.url === 'string' ? parseExternalUrl(item.url)?.href : undefined;
        if (!kind || !url) return [];
        const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : url;
        return [{
          id: typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID(),
          kind,
          title,
          url,
          pinned: item.pinned === true,
          createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
        }];
      })
    : [];

  return {
    id: typeof value.id === 'string' && value.id ? value.id : crypto.randomUUID(),
    name:
      typeof value.name === 'string' && value.name.trim()
        ? value.name.trim()
        : 'Imported Notebook',
    createdAt:
      typeof value.createdAt === 'number' && Number.isFinite(value.createdAt)
        ? value.createdAt
        : Date.now(),
    updatedAt:
      typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
        ? value.updatedAt
        : Date.now(),
    favorite: value.favorite === true,
    sectionGroups,
    sections,
    ...(resources.length > 0 ? { resources } : {}),
  };
}

function parseManifest(files: Unzipped): NotebookArchiveManifest | null {
  const bytes = findEntry(files, MANIFEST_ENTRY);
  if (!bytes) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(bytes));
  } catch {
    throw new Error('The archive manifest is damaged.');
  }

  if (!isRecord(parsed)) {
    throw new Error('The archive manifest is damaged.');
  }

  if (parsed.format !== undefined && parsed.format !== ARCHIVE_FORMAT) {
    throw new Error('This ZIP is not a Notebook archive.');
  }

  const version = typeof parsed.version === 'number' ? parsed.version : SCHEMA_VERSION;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `This notebook was exported by a newer version of Notebook (format ${version}). Update the app to import it.`
    );
  }

  const images: Record<string, string> = Object.create(null);
  if (isRecord(parsed.images)) {
    for (const [key, path] of Object.entries(parsed.images)) {
      if (typeof path === 'string' && path) {
        images[key] = path;
      }
    }
  }

  return {
    format: ARCHIVE_FORMAT,
    version,
    exportedAt:
      typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date(0).toISOString(),
    notebook: isRecord(parsed.notebook)
      ? {
          id: typeof parsed.notebook.id === 'string' ? parsed.notebook.id : '',
          name: typeof parsed.notebook.name === 'string' ? parsed.notebook.name : '',
        }
      : { id: '', name: '' },
    images,
  };
}

function findArchiveImage(
  files: Unzipped,
  manifest: NotebookArchiveManifest | null,
  key: string
): Uint8Array<ArrayBuffer> | undefined {
  const manifestPath = manifest?.images[key];
  if (manifestPath) {
    const normalisedManifest = normaliseArchivePath(manifestPath);
    if (/^(?:[^/]+\/)?images\/[^/]+$/.test(normalisedManifest) && !normalisedManifest.includes('..')) {
      const fromManifest = findEntry(files, manifestPath);
      if (fromManifest) return fromManifest;
    }
  }

  const ext = key.startsWith('pdftext:')
    ? 'json'
    : key.startsWith('audio:m4a:')
      ? 'm4a'
      : key.startsWith('audio:webm:')
        ? 'webm'
        : 'jpg';
  const expected = `images/${sanitizeKey(key)}.${ext}`;
  const direct = findEntry(files, expected);
  if (direct) return direct;

  const stem = `images/${sanitizeKey(key)}.`;
  const match = Object.keys(files).find((name) => {
    const normalised = normaliseArchivePath(name).replace(/^[^/]+\//, '');
    return normalised.startsWith(stem) && !normalised.endsWith('/');
  });
  return match ? files[match] : undefined;
}

function newImageKey(oldKey: string): string {
  if (oldKey.startsWith('img:')) return `img:${crypto.randomUUID()}`;
  if (oldKey.startsWith('pdftext:')) return `pdftext:${crypto.randomUUID()}`;
  if (oldKey.startsWith('audio:m4a:')) return `audio:m4a:${crypto.randomUUID()}`;
  if (oldKey.startsWith('audio:webm:')) return `audio:webm:${crypto.randomUUID()}`;
  return `page:${crypto.randomUUID()}`;
}

export function regenerateNotebookIds(notebook: Notebook): {
  notebook: Notebook;
  imageKeyMap: Map<string, string>;
} {
  const importedId = crypto.randomUUID();
  const imageKeyMap = new Map<string, string>();
  const pdfIdMap = new Map<string, string>();
  const groupIdMap = new Map<string, string>();
  const elementGroupIdMap = new Map<string, string>();
  const sectionIdMap = new Map<string, string>();
  const globalElementIdMap = new Map<string, string>();
  for (const section of notebook.sections) {
    sectionIdMap.set(section.id, crypto.randomUUID());
    for (const element of section.elements) {
      if (element.id) {
        if (globalElementIdMap.has(element.id)) throw new Error('The archive contains duplicate canvas item IDs.');
        globalElementIdMap.set(element.id, crypto.randomUUID());
      }
    }
  }
  const sectionGroups = notebook.sectionGroups?.map((group) => {
    const id = crypto.randomUUID();
    groupIdMap.set(group.id, id);
    return { ...group, id };
  })?.map((group) => ({
    ...group,
    parentId: group.parentId ? groupIdMap.get(group.parentId) : undefined,
  }));

  const sections = notebook.sections.map((section) => {
    const elementIdMap = new Map<string, string>();
    for (const element of section.elements) {
      if (!element.id) continue;
      if (elementIdMap.has(element.id)) throw new Error('The archive contains duplicate canvas item IDs.');
      elementIdMap.set(element.id, globalElementIdMap.get(element.id) ?? crypto.randomUUID());
    }

    const pageIdMap = new Map<string, string>();
    const a4Pages = section.a4Pages?.map((p) => {
      const nextPageId = crypto.randomUUID();
      pageIdMap.set(p.id, nextPageId);
      return { ...p, id: nextPageId };
    });

    return {
      ...section,
      id: sectionIdMap.get(section.id) ?? crypto.randomUUID(),
      groupId: section.groupId ? groupIdMap.get(section.groupId) : undefined,
      ...(a4Pages ? { a4Pages } : {}),
      ...(section.activePageId && pageIdMap.has(section.activePageId)
        ? { activePageId: pageIdMap.get(section.activePageId) }
        : {}),
      elements: section.elements.map((element) => {
        const next = {
          ...element,
          id: elementIdMap.get(element.id) ?? crypto.randomUUID(),
        } as CanvasElement;

        if (next.type === 'text' && next.content) {
          next.content = remapInternalLinksInHtml(next.content, sectionIdMap, globalElementIdMap);
        }

        if (next.type === 'arrow') {
          if (next.startBinding) {
            const mappedTarget = elementIdMap.get(next.startBinding.elementId);
            next.startBinding = mappedTarget
              ? { ...next.startBinding, elementId: mappedTarget }
              : null;
          }
          if (next.endBinding) {
            const mappedTarget = elementIdMap.get(next.endBinding.elementId);
            next.endBinding = mappedTarget
              ? { ...next.endBinding, elementId: mappedTarget }
              : null;
          }
        }

        if (Array.isArray(next.groupIds) && next.groupIds.length > 0) {
          next.groupIds = next.groupIds.map((gid) => {
            let mapped = elementGroupIdMap.get(gid);
            if (!mapped) {
              mapped = crypto.randomUUID();
              elementGroupIdMap.set(gid, mapped);
            }
            return mapped;
          });
        }

        if (next.type === 'embed' && (next.source.notebookId === notebook.id ||
            next.source.elementIds.some(id => globalElementIdMap.has(id)))) {
          next.source = {
            ...next.source, notebookId: importedId,
            sectionId: sectionIdMap.get(next.source.sectionId) ?? next.source.sectionId,
            elementIds: next.source.elementIds.map((id) => globalElementIdMap.get(id) ?? id),
          };
        }

        if (next.type === 'audio') {
          if (typeof next.audioKey === 'string' && next.audioKey) {
            let mappedAudio = imageKeyMap.get(next.audioKey);
            if (!mappedAudio) {
              mappedAudio = newImageKey(next.audioKey);
              imageKeyMap.set(next.audioKey, mappedAudio);
            }
            next.audioKey = mappedAudio;
          }
        }

        if (next.type === 'pdf-page' || next.type === 'image') {
          if (typeof next.imageKey === 'string' && next.imageKey) {
            let mapped = imageKeyMap.get(next.imageKey);
            if (!mapped) {
              mapped = newImageKey(next.imageKey);
              imageKeyMap.set(next.imageKey, mapped);
            }
            next.imageKey = mapped;
          }

          if (next.type === 'pdf-page') {
            if (typeof next.textKey === 'string' && next.textKey) {
              let mappedText = imageKeyMap.get(next.textKey);
              if (!mappedText) {
                mappedText = newImageKey(next.textKey);
                imageKeyMap.set(next.textKey, mappedText);
              }
              next.textKey = mappedText;
            }

            const oldPdfId = typeof next.pdfId === 'string' ? next.pdfId : '';
            let mappedPdfId = pdfIdMap.get(oldPdfId);
            if (!mappedPdfId) {
              mappedPdfId = crypto.randomUUID();
              pdfIdMap.set(oldPdfId, mappedPdfId);
            }
            next.pdfId = mappedPdfId;
          }
        }

        return next;
      }),
    };
  });

  const resources = notebook.resources?.map((item) => ({
    ...item,
    id: crypto.randomUUID(),
  }));

  return {
    notebook: {
      ...notebook,
      id: importedId,
      sectionGroups,
      sections,
      ...(resources && resources.length > 0 ? { resources } : {}),
    },
    imageKeyMap,
  };
}

function downloadArchive(bytes: Uint8Array, filename: string) {
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Give the browser a moment to start the download before releasing the URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Packs a notebook into a `.notebook` ZIP. Opens the native save dialog in
 * Tauri and falls back to a browser download during `npm run dev`.
 */
export async function exportNotebookArchive(notebook: Notebook): Promise<NotebookExportResult> {
  const tauri = isTauriEnvironment();
  const filename = `${sanitizeFolderName(notebook.name)}.notebook`;

  // Ask where to save before packing, so cancelling does not cost any work.
  let targetPath: string | null = null;
  if (tauri) {
    const target = await save({
      title: 'Export notebook',
      defaultPath: filename,
      filters: [{ name: 'Notebook archive', extensions: ['notebook'] }],
    });
    if (!target) {
      return { saved: false, imageCount: 0, missingImages: 0 };
    }
    targetPath = target;
  }

  const exportedNotebook = cloneNotebook(notebook);
  delete exportedNotebook.folderName;
  delete exportedNotebook.folderPath;
  delete exportedNotebook.folderId;
  // Imported copies get fresh dates from the importer; exports keep their history.
  exportedNotebook.updatedAt = Date.now();

  const imageKeys = collectImageKeys(exportedNotebook);
  const usedPaths = new Set<string>();
  const imagePaths = new Map<string, string>();
  const files: Zippable = {};
  let missingImages = 0;
  let contentBytes = 0;

  for (const key of imageKeys) {
    const blob = await getPageBlob(key, notebook.id).catch(() => null);
    if (!blob) {
      missingImages += 1;
      continue;
    }

    if (blob.size > MAX_IMAGE_BYTES) throw new Error('An attachment exceeds the archive limit of 32 MiB.');
    contentBytes += blob.size;
    ensureArchiveSize(contentBytes);
    const path = createArchiveImagePath(key, usedPaths);
    imagePaths.set(key, path);
    files[path] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }

  // Pack single `.md` files for markdown sections.
  const sourceFolder = getNotebookFolderName(notebook);
  for (const section of exportedNotebook.sections) {
    if (section.kind !== 'markdown' || !section.markdownConfig?.fileName) continue;
    const mdContent = await readMarkdownContent(
      sourceFolder,
      section.id,
      section.markdownConfig.fileName
    ).catch(() => '');
    const encoded = strToU8(mdContent);
    if (encoded.byteLength > MAX_METADATA_BYTES) {
      throw new Error('A Markdown note exceeds the archive limit of 16 MiB.');
    }
    contentBytes += encoded.byteLength;
    ensureArchiveSize(contentBytes);
    files[`notes/${section.markdownConfig.fileName}`] = [encoded, { level: 6 }];
  }

  // Pack unmodified original PDF/DOCX/PPTX files for document viewer sections.
  for (const section of exportedNotebook.sections) {
    if (section.kind !== 'document' || !section.documentConfig?.fileName) continue;
    const docBlob = await loadOriginalDocument(
      sourceFolder,
      section.id,
      section.documentConfig.fileName,
      section.documentConfig.format
    ).catch(() => null);
    if (!docBlob) continue;
    contentBytes += docBlob.size;
    ensureArchiveSize(contentBytes);
    files[`documents/${section.documentConfig.fileName}`] = [
      new Uint8Array(await docBlob.arrayBuffer()),
      { level: 0 },
    ];
  }

  const manifest: NotebookArchiveManifest = {
    format: ARCHIVE_FORMAT,
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    notebook: { id: exportedNotebook.id, name: exportedNotebook.name },
    images: Object.fromEntries(imagePaths),
  };

  const metadataEntries = [
    [MANIFEST_ENTRY, strToU8(JSON.stringify(manifest, null, 2))],
    [NOTEBOOK_ENTRY, strToU8(JSON.stringify(exportedNotebook, null, 2))],
  ] as const;
  for (const [path, content] of metadataEntries) {
    if (content.byteLength > MAX_METADATA_BYTES) throw new Error('Notebook metadata exceeds the archive limit of 16 MiB.');
    contentBytes += content.byteLength;
    files[path] = [content, { level: 6 }];
  }
  ensureArchiveSize(contentBytes);
  if (Object.keys(files).length > MAX_ARCHIVE_ENTRIES) throw new Error('The notebook contains too many assets to archive.');
  const bytes = await zipAsync(files);
  ensureArchiveSize(bytes.byteLength);

  if (!tauri || !targetPath) {
    downloadArchive(bytes, filename);
    return {
      saved: true,
      imageCount: imagePaths.size,
      missingImages,
    };
  }

  await writeExportFile(targetPath, bytes);
  return {
    saved: true,
    imageCount: imagePaths.size,
    missingImages,
    path: targetPath,
  };
}

async function readArchiveForImport(
  source?: File | string | Uint8Array
): Promise<{ bytes: Uint8Array } | null> {
  if (source instanceof Uint8Array) {
    return { bytes: source };
  }

  if (typeof source === 'string') {
    return readNativeArchive(source);
  }

  if (typeof File !== 'undefined' && source instanceof File) {
    ensureArchiveSize(source.size);
    return { bytes: new Uint8Array(await source.arrayBuffer()) };
  }

  if (!isTauriEnvironment()) {
    throw new Error('Choose a .notebook file to import.');
  }

  const selected = await open({
    title: 'Import notebook',
    multiple: false,
    directory: false,
    filters: [{ name: 'Notebook archive', extensions: ['notebook'] }],
  });

  if (!selected || Array.isArray(selected)) return null;

  return readNativeArchive(selected);
}

async function readNativeArchive(path: string): Promise<{ bytes: Uint8Array }> {
  const info = await stat(path);
  if (!info.isFile) throw new Error('Choose a .notebook file to import.');
  ensureArchiveSize(info.size);
  return { bytes: await readFile(path) };
}

/**
 * Unpacks and imports a `.notebook` archive. In Tauri, opens the native file
 * picker when no source is supplied. Returns `null` when the picker is
 * dismissed. The notebook is written into its own folder under
 * ~/Documents/Notebook and is ready to be added to the store.
 */
export async function importNotebookArchive(
  source?: File | string | Uint8Array
): Promise<NotebookImportResult | null> {
  let archive: { bytes: Uint8Array } | null;
  try {
    archive = await readArchiveForImport(source);
  } catch (error) {
    throw new Error(`Could not open the archive: ${safeMessage(error)}`);
  }
  if (!archive) return null;

  let files: Unzipped;
  try {
    files = await unzipAsync(archive.bytes);
  } catch (error) {
    throw new Error(`Could not unpack the .notebook archive: ${safeMessage(error)}`);
  }

  const manifest = parseManifest(files);
  const notebookData = parseArchiveNotebook(files);
  const { notebook, imageKeyMap } = regenerateNotebookIds(notebookData);
  const { notebooks, trashedNotebooks } = useNotesStore.getState();
  const existingNotebooks = [...notebooks, ...trashedNotebooks];
  const target = await findAvailableNotebookTarget(notebookData.name, existingNotebooks);

  let missingImages = 0;
  const blobs = new Map<string, Blob>();

  for (const [oldKey, newKey] of imageKeyMap) {
    const bytes = findArchiveImage(files, manifest, oldKey);
    if (!bytes) {
      missingImages += 1;
      continue;
    }

    const mime = newKey.startsWith('pdftext:')
      ? 'application/json'
      : newKey.startsWith('audio:m4a:')
        ? 'audio/mp4'
        : newKey.startsWith('audio:webm:')
          ? 'audio/webm'
          : 'image/jpeg';
    const blob = new Blob([bytes], { type: mime });
    blobs.set(newKey, blob);
  }

  const tauri = isTauriEnvironment();
  const folder = tauri ? `${sanitizeFolderName(target.name)}-${notebook.id}` : target.folder;
  const importedNotebook: Notebook = {
    ...notebook,
    name: target.name,
    folderName: folder,
    createdAt: notebook.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  delete importedNotebook.folderPath;
  delete importedNotebook.trashedAt;
  delete importedNotebook.folderId;

  const markdownNotes = new Map<string, string>();
  const markdownBySectionId = new Map<string, { fileName: string; content: string }>();
  for (const section of importedNotebook.sections) {
    if (section.kind !== 'markdown' || !section.markdownConfig?.fileName) continue;
    const entry = findEntry(files, `notes/${section.markdownConfig.fileName}`);
    const content = entry ? strFromU8(entry) : '';
    markdownNotes.set(section.markdownConfig.fileName, content);
    markdownBySectionId.set(section.id, { fileName: section.markdownConfig.fileName, content });
  }

  const documentBlobs = new Map<string, Blob>();
  const documentBySectionId = new Map<string, { fileName: string; blob: Blob }>();
  for (const section of importedNotebook.sections) {
    if (section.kind !== 'document' || !section.documentConfig?.fileName) continue;
    const entry = findEntry(files, `documents/${section.documentConfig.fileName}`);
    if (!entry) continue;
    const docBlob = new Blob([entry], { type: documentMimeType(section.documentConfig.format) });
    documentBlobs.set(section.documentConfig.fileName, docBlob);
    documentBySectionId.set(section.id, { fileName: section.documentConfig.fileName, blob: docBlob });
  }

  const storedKeys: string[] = [];
  const storedMarkdown: Array<{ sectionId: string; fileName: string }> = [];
  const storedDocs: Array<{ sectionId: string; fileName: string }> = [];
  try {
    if (tauri) {
      await saveImportedNotebook(importedNotebook, blobs, markdownNotes, documentBlobs);
    } else {
      for (const [key, blob] of blobs) {
        await cachePageImage(key, blob);
        storedKeys.push(key);
      }
      for (const [secId, md] of markdownBySectionId) {
        const ok = await writeMarkdownContent(importedNotebook.id, folder, secId, md.fileName, md.content, 'import');
        if (!ok) throw new Error(`Could not import note "${md.fileName}".`);
        storedMarkdown.push({ sectionId: secId, fileName: md.fileName });
      }
      for (const [secId, doc] of documentBySectionId) {
        const ok = await saveOriginalDocument(importedNotebook.id, folder, secId, doc.fileName, doc.blob);
        if (!ok) throw new Error(`Could not import document "${doc.fileName}".`);
        storedDocs.push({ sectionId: secId, fileName: doc.fileName });
      }
    }
  } catch (error) {
    await Promise.allSettled([
      ...storedKeys.map(deleteCachedPageImage),
      ...storedMarkdown.map((m) =>
        import('../services/markdownStorage').then((mod) =>
          mod.deleteMarkdownContent(folder, m.sectionId, m.fileName, importedNotebook.id)
        )
      ),
      ...storedDocs.map((d) =>
        import('../services/documentStorage').then((mod) =>
          mod.deleteOriginalDocument(folder, d.sectionId, d.fileName, importedNotebook.id)
        )
      ),
    ]);
    throw new Error(`Import failed: ${safeMessage(error)}`);
  }

  return {
    notebook: importedNotebook,
    folder: tauri ? folder : null,
    imageCount: blobs.size,
    missingImages,
  };
}
