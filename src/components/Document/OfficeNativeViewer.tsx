import { type FC, useEffect, useRef, useState } from 'react';
import type { DocumentFileFormat } from '../../types';

interface OfficeNativeViewerProps {
  blob: Blob;
  format: Exclude<DocumentFileFormat, 'pdf'>;
  zoom: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onMeta?: (info: { totalPages: number; currentPage: number }) => void;
  jumpToPageRef?: React.MutableRefObject<((page: number) => void) | null>;
}

export const OfficeNativeViewer: FC<OfficeNativeViewerProps> = ({
  blob,
  format,
  zoom,
  scrollRef,
  onMeta,
  jumpToPageRef,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const styleHostRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [slideCount, setSlideCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let pptxPreviewer: {
      preview: (b: ArrayBuffer) => Promise<unknown>;
      destroy: () => void;
      slideCount: number;
    } | null = null;

    const host = hostRef.current;
    const styleHost = styleHostRef.current;
    if (!host || !styleHost) return;

    host.innerHTML = '';
    styleHost.innerHTML = '';
    setLoading(true);
    setError(null);
    setSlideCount(0);
    onMeta?.({ totalPages: 0, currentPage: 1 });

    const run = async () => {
      try {
        const buffer = await blob.arrayBuffer();
        if (cancelled) return;

        if (format === 'docx') {
          const { renderAsync } = await import('docx-preview');
          if (cancelled) return;
          // Pass a dedicated styleHost — never document.head (docx-preview clears its innerHTML!)
          await renderAsync(buffer, host, styleHost, {
            className: 'docx',
            inWrapper: true,
            ignoreWidth: false,
            ignoreHeight: false,
            ignoreFonts: false,
            breakPages: true,
            renderHeaders: true,
            renderFooters: true,
            renderFootnotes: true,
            renderEndnotes: true,
            useBase64URL: true,
            renderAltChunks: false,
          });
        } else {
          const { init: initPptxPreview } = await import('pptx-preview');
          if (cancelled) return;
          // Omit height so pptx-preview flows all slides vertically instead of trapping them inside a 540px scroll box
          pptxPreviewer = initPptxPreview(host, {
            width: 960,
            mode: 'list',
          });
          await pptxPreviewer.preview(buffer);
          if (!cancelled) {
            const count = pptxPreviewer.slideCount || host.querySelectorAll('.pptx-preview-slide-wrapper').length;
            setSlideCount(count);
            onMeta?.({ totalPages: count, currentPage: 1 });
          }
        }

        if (!cancelled) setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : `Could not preview this ${format.toUpperCase()} file.`
          );
          setLoading(false);
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
      try {
        pptxPreviewer?.destroy();
      } catch {
        // ignore third-party teardown errors
      }
    };
  }, [blob, format, onMeta]);

  useEffect(() => {
    if (format !== 'pptx' || slideCount <= 0) {
      if (jumpToPageRef) jumpToPageRef.current = null;
      return;
    }

    const host = hostRef.current;
    const scroller = scrollRef.current;
    if (!host || !scroller) return;

    const getSlides = () =>
      Array.from(host.querySelectorAll<HTMLElement>('.pptx-preview-slide-wrapper'));

    if (jumpToPageRef) {
      jumpToPageRef.current = (page: number) => {
        const slides = getSlides();
        const target = slides[Math.max(0, Math.min(slides.length - 1, page - 1))];
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      };
    }

    let rafId = 0;
    const updateActiveSlide = () => {
      rafId = 0;
      const slides = getSlides();
      if (slides.length === 0) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const midY = scrollerRect.top + scrollerRect.height * 0.4;
      let activeIndex = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < slides.length; i++) {
        const rect = slides[i].getBoundingClientRect();
        if (rect.top <= midY && rect.bottom >= midY) {
          activeIndex = i;
          break;
        }
        const dist = Math.abs(rect.top + rect.height / 2 - midY);
        if (dist < bestDist) {
          bestDist = dist;
          activeIndex = i;
        }
      }
      onMeta?.({ totalPages: slides.length, currentPage: activeIndex + 1 });
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateActiveSlide);
    };

    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (jumpToPageRef) jumpToPageRef.current = null;
    };
  }, [format, jumpToPageRef, onMeta, scrollRef, slideCount]);

  return (
    <div
      ref={scrollRef}
      className="doc-scroll-stage relative flex-1 overflow-auto px-6 pb-20 pt-16"
    >
      {/* Dedicated style container for docx-preview */}
      <div ref={styleHostRef} className="hidden" />

      {loading && (
        <div className="flex h-full min-h-[240px] items-center justify-center text-xs text-[var(--ui-muted)]">
          Opening {format === 'docx' ? 'Word document' : 'PowerPoint presentation'}…
        </div>
      )}

      {error && (
        <div className="flex h-full min-h-[240px] items-center justify-center p-8 text-center">
          <div className="max-w-sm rounded-2xl border border-[var(--ui-line)] bg-[var(--ui-surface)] p-6">
            <p className="text-sm font-semibold text-[var(--ui-ink)]">
              Couldn’t render {format.toUpperCase()}
            </p>
            <p className="mt-1.5 text-xs text-[var(--ui-muted)]">{error}</p>
            <p className="mt-2 text-[11px] text-[var(--ui-muted)]">
              Your original file is stored untouched — use “Open Externally” or “Download Original”.
            </p>
          </div>
        </div>
      )}

      <div
        className={`doc-office-host mx-auto origin-top transition-transform duration-150 ${
          loading || error ? 'hidden' : 'block'
        }`}
        style={{ zoom: `${Math.round(zoom * 100)}%` }}
      >
        <div ref={hostRef} className={format === 'docx' ? 'doc-docx-view' : 'doc-pptx-view'} />
      </div>
    </div>
  );
};
