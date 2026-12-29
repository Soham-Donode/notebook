import {
  type FC,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

type PdfDoc = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>;

interface PdfPageViewProps {
  doc: PdfDoc;
  pageNumber: number;
  targetWidth: number;
  baseAspect: number;
  onVisible?: (pageNumber: number, ratio: number) => void;
}

const PdfPageView: FC<PdfPageViewProps> = ({ doc, pageNumber, targetWidth, baseAspect, onVisible }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(pageNumber <= 3);
  const renderTaskRef = useRef<{ cancel?: () => void } | null>(null);
  const textTaskRef = useRef<{ cancel?: () => void } | null>(null);

  const height = Math.round(targetWidth * baseAspect);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          // Evict distant off-screen page canvases to keep RAM bounded on large PDFs.
          setNear(entry.isIntersecting);
          onVisible?.(pageNumber, entry.intersectionRatio);
        }
      },
      { rootMargin: '1200px 0px', threshold: [0, 0.25, 0.5, 0.75, 1] }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [pageNumber, onVisible]);

  useEffect(() => {
    const canvasEl = canvasRef.current;
    const textEl = textLayerRef.current;
    if (!near || targetWidth <= 0) {
      if (canvasEl) {
        canvasEl.width = 0;
        canvasEl.height = 0;
      }
      if (textEl) textEl.innerHTML = '';
      return;
    }
    let cancelled = false;
    let renderedPage: { cleanup?: () => void } | null = null;

    const render = async () => {
      try {
        const page = await doc.getPage(pageNumber);
        renderedPage = page;
        if (cancelled) return;

        const unscaled = page.getViewport({ scale: 1 });
        const scale = targetWidth / unscaled.width;
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = Math.round(viewport.width * dpr);
          canvas.height = Math.round(viewport.height * dpr);
          canvas.style.width = `${Math.round(viewport.width)}px`;
          canvas.style.height = `${Math.round(viewport.height)}px`;

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            renderTaskRef.current?.cancel?.();
            const task = page.render({ canvasContext: ctx, viewport, canvas });
            renderTaskRef.current = task;
            await task.promise;
          }
        }

        if (cancelled) return;
        const textContainer = textLayerRef.current;
        if (textContainer) {
          textContainer.innerHTML = '';
          textContainer.style.setProperty('--scale-factor', String(scale));
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textTaskRef.current?.cancel?.();
          const textLayer = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport,
          });
          textTaskRef.current = textLayer;
          await textLayer.render();
        }
        page.cleanup?.();
      } catch {
        // Ignore cancelled render tasks during rapid zoom/scroll
      }
    };

    void render();
    return () => {
      cancelled = true;
      try {
        renderTaskRef.current?.cancel?.();
      } catch {
        // ignore
      }
      try {
        textTaskRef.current?.cancel?.();
      } catch {
        // ignore
      }
      try {
        renderedPage?.cleanup?.();
      } catch {
        // ignore
      }
    };
  }, [doc, near, pageNumber, targetWidth]);

  return (
    <div
      ref={wrapRef}
      data-pdf-page={pageNumber}
      style={{ width: `${Math.round(targetWidth)}px`, height: `${height}px` }}
      className="doc-pdf-page relative mx-auto shrink-0 overflow-hidden bg-white"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div ref={textLayerRef} className="doc-pdf-text-layer textLayer" />
    </div>
  );
};

interface PdfThumbnailProps {
  doc: PdfDoc;
  pageNumber: number;
  baseAspect: number;
  active: boolean;
  onJump: (pageNumber: number) => void;
}

const PdfThumbnail: FC<PdfThumbnailProps> = ({ doc, pageNumber, baseAspect, active, onJump }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(pageNumber <= 12);

  const thumbWidth = 116;
  const thumbHeight = Math.max(40, Math.round(thumbWidth * baseAspect));

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: '250px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let renderTask: { cancel?: () => void } | null = null;
    let renderedPage: { cleanup?: () => void } | null = null;
    void doc.getPage(pageNumber).then(async (page) => {
      renderedPage = page;
      if (cancelled || !ref.current) return;
      const unscaled = page.getViewport({ scale: 1 });
      const scale = thumbWidth / unscaled.width;
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = ref.current;
      canvas.width = Math.round(viewport.width * dpr);
      canvas.height = Math.round(viewport.height * dpr);
      canvas.style.width = `${Math.round(viewport.width)}px`;
      canvas.style.height = `${Math.round(viewport.height)}px`;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = page.render({ canvasContext: ctx, viewport, canvas });
        renderTask = task;
        await task.promise.catch(() => undefined);
      }
      page.cleanup?.();
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel?.();
      } catch {
        // ignore
      }
      try {
        renderedPage?.cleanup?.();
      } catch {
        // ignore
      }
    };
  }, [doc, pageNumber, visible]);

  return (
    <button
      ref={wrapRef}
      type="button"
      onClick={() => onJump(pageNumber)}
      className="doc-thumb-btn"
      data-active={active ? 'true' : undefined}
    >
      <div
        className="doc-thumb-frame"
        style={{ width: `${thumbWidth}px`, height: `${thumbHeight}px` }}
      >
        <canvas ref={ref} className="block bg-white" />
      </div>
      <span className="doc-thumb-num">{pageNumber}</span>
    </button>
  );
};

interface PdfNativeViewerProps {
  blob: Blob;
  zoom: number;
  fitWidth: boolean;
  showThumbnails: boolean;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onMeta: (info: { totalPages: number; currentPage: number }) => void;
  jumpToPageRef: React.MutableRefObject<((page: number) => void) | null>;
}

export const PdfNativeViewer: FC<PdfNativeViewerProps> = ({
  blob,
  zoom,
  fitWidth,
  showThumbnails,
  scrollRef,
  onMeta,
  jumpToPageRef,
}) => {
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [pageSizes, setPageSizes] = useState<Array<{ width: number; aspect: number }>>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState(820);
  const ratiosRef = useRef<Map<number, number>>(new Map());

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    setError(null);
    setDoc(null);
    setPageSizes([]);
    setCurrentPage(1);
    ratiosRef.current.clear();

    void blob.arrayBuffer().then(async (buffer) => {
      if (cancelled) return;
      try {
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        const first = await pdf.getPage(1);
        const firstVp = first.getViewport({ scale: 1 });
        const fallback = { width: firstVp.width, aspect: firstVp.height / firstVp.width };
        const sizes = new Array(pdf.numPages).fill(fallback);
        setDoc(pdf);
        setPageSizes(sizes);
        onMeta({ totalPages: pdf.numPages, currentPage: 1 });

        // Lazily refine individual page dimensions for mixed portrait/landscape PDFs
        for (let i = 2; i <= Math.min(pdf.numPages, 200); i++) {
          const p = await pdf.getPage(i);
          if (cancelled) {
            p.cleanup?.();
            return;
          }
          const vp = p.getViewport({ scale: 1 });
          sizes[i - 1] = { width: vp.width, aspect: vp.height / vp.width };
          p.cleanup?.();
        }
        if (!cancelled) setPageSizes([...sizes]);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not open this PDF file.');
        }
      }
    });

    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [blob, onMeta]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setContainerWidth(Math.max(320, el.clientWidth - 64));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);

  const jumpToPage = useCallback(
    (page: number) => {
      if (!doc || !scrollRef.current) return;
      const clamped = Math.max(1, Math.min(doc.numPages, page));
      const target = scrollRef.current.querySelector<HTMLElement>(
        `[data-pdf-page="${clamped}"]`
      );
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setCurrentPage(clamped);
        onMeta({ totalPages: doc.numPages, currentPage: clamped });
      }
    },
    [doc, onMeta, scrollRef]
  );

  useEffect(() => {
    jumpToPageRef.current = jumpToPage;
    return () => {
      jumpToPageRef.current = null;
    };
  }, [jumpToPage, jumpToPageRef]);

  const handleVisible = useCallback(
    (pageNumber: number, ratio: number) => {
      ratiosRef.current.set(pageNumber, ratio);
      let bestPage = pageNumber;
      let bestRatio = -1;
      for (const [p, r] of ratiosRef.current) {
        if (r > bestRatio) {
          bestRatio = r;
          bestPage = p;
        }
      }
      if (bestRatio > 0.15 && doc) {
        setCurrentPage((prev) => {
          if (prev !== bestPage) onMeta({ totalPages: doc.numPages, currentPage: bestPage });
          return bestPage;
        });
      }
    },
    [doc, onMeta]
  );

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div className="max-w-sm rounded-2xl border border-[var(--ui-line)] bg-[var(--ui-surface)] p-6">
          <p className="text-sm font-semibold text-[var(--ui-ink)]">Couldn’t render PDF</p>
          <p className="mt-1.5 text-xs text-[var(--ui-muted)]">{error}</p>
        </div>
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[var(--ui-muted)]">
        Opening PDF…
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      <AnimatePresence initial={false}>
        {showThumbnails && (
          <motion.aside
            initial={{ opacity: 0, width: 0 }}
            animate={{ opacity: 1, width: 156 }}
            exit={{ opacity: 0, width: 0 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
            aria-label="Page thumbnails"
            className="doc-thumb-rail flex h-full shrink-0 flex-col overflow-hidden"
          >
            <div className="flex-1 w-[156px] overflow-y-auto px-3 pb-8 pt-16 space-y-3 scrollbar-none">
              {pageSizes.map((size, idx) => (
                <PdfThumbnail
                  key={idx + 1}
                  doc={doc}
                  pageNumber={idx + 1}
                  baseAspect={size.aspect}
                  active={currentPage === idx + 1}
                  onJump={jumpToPage}
                />
              ))}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <div
        ref={scrollRef}
        className="doc-scroll-stage flex-1 overflow-y-auto overflow-x-auto px-6 pb-20 pt-16"
      >
        <div className="flex flex-col items-center gap-5">
          {pageSizes.map((size, idx) => {
            const computedWidth = fitWidth
              ? Math.min(980, Math.max(360, containerWidth))
              : Math.max(240, size.width * zoom * 1.25);
            return (
              <PdfPageView
                key={idx + 1}
                doc={doc}
                pageNumber={idx + 1}
                targetWidth={computedWidth}
                baseAspect={size.aspect}
                onVisible={handleVisible}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
