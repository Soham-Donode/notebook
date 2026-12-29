import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { writeImage, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { Image as NativeImage } from '@tauri-apps/api/image';
import { isTauriEnvironment } from '../../services/storageService';
import type { PageRegion, PdfPageElement } from '../../types';
import { containedPage, makeEmbed, pageRegion, projectRegion } from '../../utils/embeds';
import {
  cropPage,
  makeIndependent,
  message,
  placeEmbed,
  positionEmbed,
  requestEmbed,
} from '../../utils/embedActions';
import { usePaneContext } from '../Workspace/PaneContext';
import { Copy, Link2, CornerUpRight, Plus } from '../Common/Icons';

interface Selection {
  region: PageRegion;
  quote?: string;
  x: number;
  y: number;
}

export function PageExcerpt({
  page,
  root,
}: {
  page: PdfPageElement;
  root: RefObject<HTMLDivElement | null>;
}) {
  const { paneId, notebookId, sectionId, tabId } = usePaneContext();
  const target = { paneId, notebookId, sectionId, tabId };
  const [drawing, setDrawing] = useState(false);
  const [draft, setDraft] = useState<PageRegion | null>(null);
  const [selection, setSelection] = useState<Selection>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const aspect = () => {
    const image = root.current?.querySelector('img');
    return image?.naturalHeight ? image.naturalWidth / image.naturalHeight : undefined;
  };
  const pageBounds = () => {
    const r = root.current!.getBoundingClientRect();
    const box = containedPage(r, aspect());
    return { left: box.x, top: box.y, width: box.width, height: box.height };
  };
  const close = () => {
    setDrawing(false);
    setDraft(null);
    setSelection(undefined);
    start.current = null;
  };
  useEffect(() => {
    const node = root.current!;
    const begin = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.id !== page.id || detail.paneId !== paneId) return;
      window.getSelection()?.removeAllRanges();
      setDrawing(true);
      message('Drag across the page to select a region. Esc cancels.');
    };
    const text = (e: MouseEvent) => {
      const sel = window.getSelection();
      if (!sel?.rangeCount || sel.isCollapsed || !sel.toString().trim()) return;
      const range = sel.getRangeAt(0);
      const layer = node.querySelector('.pdf-text-layer');
      if (!layer?.contains(range.commonAncestorContainer)) return;
      const box = range.getBoundingClientRect();
      const region = pageRegion(pageBounds(), box.left, box.top, box.right, box.bottom);
      if (!region) return;
      if (e.type === 'contextmenu') {
        e.preventDefault();
        e.stopPropagation();
      }
      setSelection({ region, quote: sel.toString(), x: e.clientX, y: e.clientY });
    };
    window.addEventListener('notebook-select-region', begin);
    node.addEventListener('mouseup', text);
    node.addEventListener('contextmenu', text);
    return () => {
      window.removeEventListener('notebook-select-region', begin);
      node.removeEventListener('mouseup', text);
      node.removeEventListener('contextmenu', text);
    };
  }, [page.id, paneId, root]);
  useEffect(() => {
    if (!drawing && !selection) return;
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (
        menu.current?.contains(event.target as Node) ||
        (drawing && root.current?.contains(event.target as Node))
      )
        return;
      close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('wheel', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('wheel', close);
    };
  }, [drawing, selection, root]);
  const act = async (action: 'copy' | 'link' | 'add' | 'send') => {
    if (!selection) return;
    close();
    const { region, quote } = selection;
    const card = makeEmbed(notebookId, sectionId, [page], { region, quote, pageAspect: aspect() });
    if (action === 'copy') {
      try {
        if (quote) {
          if (isTauriEnvironment()) await writeText(quote);
          else await navigator.clipboard.writeText(quote);
        } else {
          const image = cropPage(page, notebookId, region);
          if (isTauriEnvironment()) {
            const pixels = await createImageBitmap(await image);
            const canvas = document.createElement('canvas');
            try {
              canvas.width = pixels.width;
              canvas.height = pixels.height;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                pixels.close();
                throw new Error('Could not initialize image canvas');
              }
              ctx.drawImage(pixels, 0, 0);
              pixels.close();
              const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
              const native = await NativeImage.new(new Uint8Array(rgba.buffer), canvas.width, canvas.height);
              try {
                await writeImage(native);
              } finally {
                await native.close();
              }
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          } else await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
        }
        message('Copied selection');
      } catch {
        message('Could not copy the selection.');
      }
      return;
    }
    window.getSelection()?.removeAllRanges();
    if (action === 'send') return requestEmbed({ card });
    card.x = page.x + page.width + 20;
    card.y = page.y + page.height * region.y;
    if (action === 'add') {
      const placement = positionEmbed(card, target, card);
      if (placement) await makeIndependent(placement.next, target, false);
    } else placeEmbed(card, target, card);
  };
  const current = draft ?? selection?.region;
  const box = current && projectRegion(containedPage({ ...page, x: 0, y: 0 }, aspect()), current);
  return (
    <>
      {drawing && (
        <div
          className="absolute inset-0 z-30 cursor-crosshair touch-none"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (start.current)
              setDraft(pageRegion(pageBounds(), start.current.x, start.current.y, e.clientX, e.clientY));
          }}
          onPointerCancel={close}
          onPointerUp={(e) => {
            e.stopPropagation();
            const origin = start.current;
            if (!origin) return;
            const region = pageRegion(pageBounds(), origin.x, origin.y, e.clientX, e.clientY);
            close();
            if (region && Math.abs(origin.x - e.clientX) > 3 && Math.abs(origin.y - e.clientY) > 3)
              setSelection({ region, x: e.clientX, y: e.clientY });
          }}
        />
      )}
      {box && !selection?.quote && (
        <div
          className="pointer-events-none absolute z-40 border border-[var(--ui-accent)] bg-[var(--ui-selection)]"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      )}
      {selection &&
        createPortal(
          <div
            ref={menu}
            className="app-material excerpt-menu fixed z-[10005] w-56 rounded-xl p-1 text-xs text-[var(--ui-ink)] shadow-lg"
            style={{
              left: Math.max(8, Math.min(innerWidth - 232, selection.x)),
              top: Math.max(8, Math.min(innerHeight - 162, selection.y + 8)),
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button onClick={() => void act('copy')}>
              <Copy size={14} />
              Copy
            </button>
            <button onClick={() => void act('link')}>
              <Link2 size={14} />
              Create linked excerpt
            </button>
            <button onClick={() => void act('add')}>
              <Plus size={14} />
              Add to canvas
            </button>
            <button onClick={() => void act('send')}>
              <CornerUpRight size={14} />
              Embed in another section…
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
