import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Check, FilePlus2 } from '../Common/Icons';
import type { A4Orientation, A4PageStyle, SectionKind } from '../../types';
import { A4_PAGE_STYLE_OPTIONS } from '../../utils/a4Pages';
import { A4PaperStyleThumbnail } from '../Canvas/A4PagePattern';

interface CreateSectionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (
    name: string,
    kind: SectionKind,
    options?: { pageStyle?: A4PageStyle; orientation?: A4Orientation }
  ) => void;
}

export function CreateSectionDialog({ isOpen, onClose, onCreate }: CreateSectionDialogProps) {
  if (!isOpen) return null;
  return <CreateSectionForm onClose={onClose} onCreate={onCreate} />;
}

function InfiniteCanvasIllustration({ selected }: { selected: boolean }) {
  return (
    <svg
      viewBox="0 0 148 84"
      className="w-full h-[84px] rounded-md border border-black/[0.06] dark:border-white/[0.08] bg-[#f6f6f5] dark:bg-[#1a1d23]"
      aria-hidden="true"
    >
      <defs>
        <pattern
          id="canvas-dots-preview"
          x="0"
          y="0"
          width="10"
          height="10"
          patternUnits="userSpaceOnUse"
        >
          <circle
            cx="5"
            cy="5"
            r="0.7"
            className="fill-neutral-400/55 dark:fill-neutral-500/45"
          />
        </pattern>
      </defs>
      <rect width="148" height="84" fill="url(#canvas-dots-preview)" />

      {/* Left freeform card */}
      <rect
        x="18"
        y="16"
        width="44"
        height="30"
        rx="4"
        className="fill-white dark:fill-[#272b34] stroke-black/15 dark:stroke-white/15"
        strokeWidth="1"
      />
      <line
        x1="24"
        y1="25"
        x2="52"
        y2="25"
        className="stroke-neutral-400 dark:stroke-neutral-500"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <line
        x1="24"
        y1="32"
        x2="45"
        y2="32"
        className="stroke-neutral-300 dark:stroke-neutral-600"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Right lower card */}
      <rect
        x="86"
        y="40"
        width="44"
        height="28"
        rx="4"
        className="fill-white dark:fill-[#272b34] stroke-black/15 dark:stroke-white/15"
        strokeWidth="1"
      />
      <line
        x1="92"
        y1="49"
        x2="120"
        y2="49"
        className="stroke-neutral-400 dark:stroke-neutral-500"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <line
        x1="92"
        y1="56"
        x2="112"
        y2="56"
        className="stroke-neutral-300 dark:stroke-neutral-600"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Subtle curved connector */}
      <path
        d="M 62 30 Q 82 22 86 52"
        fill="none"
        className={
          selected
            ? 'stroke-neutral-700 dark:stroke-neutral-200'
            : 'stroke-neutral-400 dark:stroke-neutral-500'
        }
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <polygon
        points="86,54 83.2,49.4 88.2,49.8"
        className={
          selected
            ? 'fill-neutral-700 dark:fill-neutral-200'
            : 'fill-neutral-400 dark:fill-neutral-500'
        }
      />
    </svg>
  );
}

function A4PagesIllustration({ selected }: { selected: boolean }) {
  return (
    <svg
      viewBox="0 0 148 84"
      className="w-full h-[84px] rounded-md border border-black/[0.06] dark:border-white/[0.08] bg-[#efefee] dark:bg-[#16191f]"
      aria-hidden="true"
    >
      {/* Page 1 */}
      <rect
        x="48"
        y="8"
        width="52"
        height="68"
        rx="2"
        fill="#ffffff"
        className={selected ? 'stroke-neutral-500/50' : 'stroke-black/15'}
        strokeWidth="1"
      />
      {/* Subtle printable margin frame */}
      <rect
        x="54"
        y="14"
        width="40"
        height="56"
        fill="none"
        stroke="rgba(0,0,0,0.09)"
        strokeDasharray="2 1.5"
        strokeWidth="0.7"
      />
      {/* Page heading & body lines */}
      <line
        x1="58"
        y1="21"
        x2="84"
        y2="21"
        stroke="#27272a"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <line
        x1="58"
        y1="28"
        x2="89"
        y2="28"
        stroke="#a1a1aa"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <line
        x1="58"
        y1="33"
        x2="86"
        y2="33"
        stroke="#d4d4d8"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <rect
        x="58"
        y="40"
        width="32"
        height="16"
        rx="1.5"
        fill="#f4f4f5"
        stroke="#e4e4e7"
        strokeWidth="0.8"
      />
      {/* Footer page index */}
      <line
        x1="71"
        y1="66"
        x2="77"
        y2="66"
        stroke="#a1a1aa"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CreateSectionForm({ onClose, onCreate }: Omit<CreateSectionDialogProps, 'isOpen'>) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SectionKind>('canvas');
  const [orientation, setOrientation] = useState<A4Orientation>('portrait');
  const [pageStyle, setPageStyle] = useState<A4PageStyle>('blank');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
    nameInputRef.current?.focus();
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onCreate(
      name.trim() || 'New section',
      kind,
      kind === 'a4-pages' ? { pageStyle, orientation } : undefined
    );
    onClose();
  }

  function handleRadioKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.key === 'ArrowRight' ||
      event.key === 'ArrowDown' ||
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowUp'
    ) {
      event.preventDefault();
      setKind((prev) => (prev === 'canvas' ? 'a4-pages' : 'canvas'));
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="app-sheet m-auto w-[min(27.5rem,calc(100%-2rem))] overflow-hidden rounded-2xl p-0 text-neutral-900 backdrop:bg-black/35 dark:text-neutral-100"
    >
      <form onSubmit={handleSubmit}>
        <div className="space-y-4 px-5 py-5">
          <header className="flex items-center gap-3">
            <span className="app-selected flex size-8 shrink-0 items-center justify-center rounded-lg">
              <FilePlus2 size={16} aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-base font-semibold tracking-tight leading-tight">
                New section
              </h2>
              <p className="text-[11px] text-[var(--ui-muted)]">
                Choose an infinite board or paginated A4 sheets
              </p>
            </div>
          </header>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--ui-muted)]">Name</span>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="New section"
              className="h-9 w-full rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 text-sm placeholder:text-neutral-500 dark:placeholder:text-neutral-400 focus:border-neutral-400 dark:focus:border-neutral-500 focus:outline-none"
            />
          </label>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[var(--ui-muted)]">
              Workspace type
            </span>
            <div
              role="radiogroup"
              aria-label="Section workspace type"
              onKeyDown={handleRadioKeyDown}
              className="grid grid-cols-2 gap-2.5"
            >
              {(
                [
                  {
                    id: 'canvas' as const,
                    title: 'Infinite Canvas',
                    desc: 'Freeform spatial board',
                  },
                  {
                    id: 'a4-pages' as const,
                    title: 'A4 Pages',
                    desc: '210 × 297 mm sheets',
                  },
                ] as const
              ).map((option) => {
                const selected = kind === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setKind(option.id)}
                    className={`group relative flex flex-col gap-2 rounded-xl border p-2.5 text-left transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 ${
                      selected
                        ? 'border-neutral-800 dark:border-neutral-200 bg-black/[0.03] dark:bg-white/[0.05] shadow-xs'
                        : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25 hover:bg-black/[0.015] dark:hover:bg-white/[0.025]'
                    }`}
                  >
                    {option.id === 'canvas' ? (
                      <InfiniteCanvasIllustration selected={selected} />
                    ) : (
                      <A4PagesIllustration selected={selected} />
                    )}

                    <div className="flex items-start justify-between gap-1.5 px-0.5">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold leading-tight text-neutral-900 dark:text-neutral-100">
                          {option.title}
                        </div>
                        <div className="text-[10.5px] text-[var(--ui-muted)] mt-0.5 leading-snug">
                          {option.desc}
                        </div>
                      </div>
                      <span
                        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition ${
                          selected
                            ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black'
                            : 'border-black/20 dark:border-white/20 bg-transparent'
                        }`}
                      >
                        {selected && <Check size={10} strokeWidth={3} />}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {kind === 'a4-pages' && (
            <div className="space-y-3">
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[var(--ui-muted)]">
                  Orientation
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'portrait' as const, label: 'Portrait', size: '210 × 297 mm' },
                      { id: 'landscape' as const, label: 'Landscape', size: '297 × 210 mm' },
                    ] as const
                  ).map((opt) => {
                    const selected = orientation === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setOrientation(opt.id)}
                        className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition cursor-pointer ${
                          selected
                            ? 'border-neutral-800 dark:border-neutral-200 bg-black/[0.04] dark:bg-white/[0.08] shadow-xs'
                            : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25 hover:bg-black/[0.015] dark:hover:bg-white/[0.025]'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`shrink-0 rounded-[2px] border transition ${
                            opt.id === 'portrait' ? 'w-3.5 h-5' : 'w-5 h-3.5'
                          } ${
                            selected
                              ? 'border-neutral-900 bg-white dark:border-neutral-100 dark:bg-neutral-200'
                              : 'border-neutral-400 dark:border-neutral-500 bg-white/70 dark:bg-white/10'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium leading-tight text-neutral-900 dark:text-neutral-100">
                            {opt.label}
                          </div>
                          <div className="text-[10px] text-[var(--ui-muted)] leading-tight mt-0.5">
                            {opt.size}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-[var(--ui-muted)]">
                  Paper style
                </span>
                <div className="grid grid-cols-5 gap-1.5">
                  {A4_PAGE_STYLE_OPTIONS.map((opt) => {
                    const selected = pageStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPageStyle(opt.id)}
                        className={`group flex flex-col items-center gap-1.5 rounded-lg border px-1.5 py-2 text-center transition cursor-pointer ${
                          selected
                            ? 'border-neutral-800 dark:border-neutral-200 bg-black/[0.04] dark:bg-white/[0.08] shadow-xs'
                            : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25 hover:bg-black/[0.015] dark:hover:bg-white/[0.025]'
                        }`}
                        title={opt.description}
                      >
                        <div className="flex h-12 w-full items-center justify-center">
                          <A4PaperStyleThumbnail
                            styleId={opt.id}
                            orientation={orientation}
                            className={`${
                              orientation === 'landscape' ? 'w-12 h-9' : 'w-9 h-12'
                            } shrink-0 transition-transform group-hover:scale-[1.03]`}
                          />
                        </div>
                        <span className="text-[11px] font-medium leading-tight text-neutral-900 dark:text-neutral-100 truncate max-w-full">
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <footer className="grid grid-cols-2 gap-2 border-t border-[var(--ui-line)] px-5 py-3.5">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="app-control min-h-9 rounded-lg bg-[var(--ui-fill)] px-2 py-2 text-xs font-medium hover:bg-[var(--ui-press)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="app-action min-h-9 rounded-lg px-2 py-2 text-xs font-semibold cursor-pointer"
          >
            Create section
          </button>
        </footer>
      </form>
    </dialog>
  );
}
