import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import { Check, FilePlus2 } from '../Common/Icons';
import type { A4Orientation, A4PageStyle, SectionKind } from '../../types';
import { A4_PAGE_STYLE_OPTIONS } from '../../utils/a4Pages';
import { stripDocumentExtension } from '../../utils/documentFile';
import { A4PaperStyleThumbnail } from '../Canvas/A4PagePattern';

interface CreateSectionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (
    name: string,
    kind: SectionKind,
    options?: { pageStyle?: A4PageStyle; orientation?: A4Orientation; documentFile?: File }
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
      className="w-full h-[66px] rounded-[7px] border border-black/[0.06] dark:border-white/[0.08] bg-[#f6f6f5] dark:bg-[#1a1d23]"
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
      className="w-full h-[66px] rounded-[7px] border border-black/[0.06] dark:border-white/[0.08] bg-[#efefee] dark:bg-[#16191f]"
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

function MarkdownDocIllustration({ selected }: { selected: boolean }) {
  return (
    <svg
      viewBox="0 0 148 84"
      className="w-full h-[66px] rounded-[7px] border border-black/[0.06] dark:border-white/[0.08] bg-[#f6f6f5] dark:bg-[#16191f]"
      aria-hidden="true"
    >
      {/* Document page */}
      <rect
        x="26"
        y="8"
        width="96"
        height="68"
        rx="5"
        className={`fill-white dark:fill-[#22262e] ${
          selected ? 'stroke-neutral-500/60 dark:stroke-neutral-400/55' : 'stroke-black/12 dark:stroke-white/12'
        }`}
        strokeWidth="1"
      />
      {/* H1 title bar */}
      <line
        x1="37"
        y1="21"
        x2="80"
        y2="21"
        className="stroke-neutral-800 dark:stroke-neutral-100"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {/* .md badge */}
      <rect
        x="93"
        y="15.5"
        width="18"
        height="10.5"
        rx="2.5"
        className={
          selected
            ? 'fill-neutral-900 dark:fill-white'
            : 'fill-neutral-200 dark:fill-white/12'
        }
      />
      <text
        x="102"
        y="22.8"
        textAnchor="middle"
        fontSize="5.8"
        fontWeight="700"
        fontFamily="ui-monospace, SFMono-Regular, monospace"
        className={
          selected
            ? 'fill-white dark:fill-neutral-900'
            : 'fill-neutral-600 dark:fill-neutral-300'
        }
      >
        MD
      </text>
      {/* Paragraph line */}
      <line
        x1="37"
        y1="31"
        x2="110"
        y2="31"
        className="stroke-neutral-400/80 dark:stroke-neutral-500"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Checklist row 1 (Notion square checked) */}
      <rect
        x="37"
        y="39"
        width="6"
        height="6"
        rx="1.2"
        className={selected ? 'fill-[#2383e2]' : 'fill-neutral-400 dark:fill-neutral-500'}
      />
      <path
        d="M38.6 42.1l1 1 2-2.2"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line
        x1="47.5"
        y1="42"
        x2="88"
        y2="42"
        className="stroke-neutral-400 dark:stroke-neutral-400"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Checklist row 2 (Notion square unchecked) */}
      <rect
        x="37"
        y="49.5"
        width="6"
        height="6"
        rx="1.2"
        className="fill-none stroke-neutral-400 dark:stroke-neutral-400"
        strokeWidth="1"
      />
      <line
        x1="47.5"
        y1="52.5"
        x2="78"
        y2="52.5"
        className="stroke-neutral-300 dark:stroke-neutral-500"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      {/* Subtle callout bar */}
      <rect
        x="37"
        y="61"
        width="74"
        height="8.5"
        rx="2"
        className="fill-black/[0.04] dark:fill-white/[0.055]"
      />
      <rect
        x="37"
        y="61"
        width="2"
        height="8.5"
        rx="1"
        className={
          selected
            ? 'fill-neutral-700 dark:fill-neutral-300'
            : 'fill-neutral-400 dark:fill-neutral-500'
        }
      />
      <line
        x1="43.5"
        y1="65.2"
        x2="86"
        y2="65.2"
        className="stroke-neutral-400/75 dark:stroke-neutral-500/80"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
    </svg>
  );
}

function DocumentViewerIllustration({ selected }: { selected: boolean }) {
  return (
    <svg
      viewBox="0 0 148 84"
      className="w-full h-[66px] rounded-[7px] border border-black/[0.06] dark:border-white/[0.08] bg-[#f6f6f5] dark:bg-[#16191f]"
      aria-hidden="true"
    >
      {/* Back PPTX sheet */}
      <rect
        x="76"
        y="16"
        width="44"
        height="54"
        rx="4"
        transform="rotate(7 98 43)"
        className="fill-orange-500/15 dark:fill-orange-400/15 stroke-orange-500/45 dark:stroke-orange-400/45"
        strokeWidth="0.9"
      />
      {/* Back DOCX sheet */}
      <rect
        x="28"
        y="16"
        width="44"
        height="54"
        rx="4"
        transform="rotate(-7 50 43)"
        className="fill-blue-500/15 dark:fill-blue-400/15 stroke-blue-500/45 dark:stroke-blue-400/45"
        strokeWidth="0.9"
      />
      {/* Front PDF sheet */}
      <rect
        x="48"
        y="10"
        width="52"
        height="64"
        rx="4.5"
        className={`fill-white dark:fill-[#252932] ${
          selected ? 'stroke-neutral-500/70 dark:stroke-neutral-300/60' : 'stroke-black/15 dark:stroke-white/15'
        }`}
        strokeWidth="1"
      />
      {/* PDF ribbon */}
      <rect
        x="55"
        y="18"
        width="20"
        height="9"
        rx="2.5"
        className="fill-red-500/85 dark:fill-red-400/90"
      />
      <text
        x="65"
        y="24.5"
        textAnchor="middle"
        fontSize="5.4"
        fontWeight="700"
        fontFamily="ui-monospace, SFMono-Regular, monospace"
        fill="#ffffff"
      >
        PDF
      </text>
      {/* Document body lines */}
      <line x1="55" y1="35" x2="92" y2="35" className="stroke-neutral-400 dark:stroke-neutral-400" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="55" y1="42" x2="88" y2="42" className="stroke-neutral-300 dark:stroke-neutral-500" strokeWidth="1.3" strokeLinecap="round" />
      <line x1="55" y1="49" x2="93" y2="49" className="stroke-neutral-300 dark:stroke-neutral-500" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="55" y="55.5" width="38" height="11" rx="2" className="fill-black/[0.04] dark:fill-white/[0.06]" />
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
  const docInputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
    nameInputRef.current?.focus();
  }, []);

  function handleDocPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    onCreate(name.trim() || stripDocumentExtension(file.name), 'document', {
      documentFile: file,
    });
    onClose();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onCreate(
      name.trim() || (kind === 'markdown' ? 'Untitled Note' : 'New section'),
      kind,
      kind === 'a4-pages' ? { pageStyle, orientation } : undefined
    );
    onClose();
  }

  function handleRadioKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const order: SectionKind[] = ['canvas', 'a4-pages', 'markdown', 'document'];
    const current = order.indexOf(kind);
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = order[(current + 1) % order.length];
      if (next !== 'document') setKind(next);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = order[(current - 1 + order.length) % order.length];
      if (next !== 'document') setKind(next);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      className="app-sheet m-auto w-[min(28.5rem,calc(100%-2rem))] overflow-hidden rounded-2xl p-0 text-neutral-900 backdrop:bg-black/40 dark:text-neutral-100"
    >
      <form onSubmit={handleSubmit}>
        <div className="space-y-4 px-5 pb-4 pt-5">
          <header className="flex items-center gap-3">
            <span className="app-selected flex size-8 shrink-0 items-center justify-center rounded-[10px]">
              <FilePlus2 size={15.5} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em] leading-tight">
                New section
              </h2>
              <p className="mt-0.5 text-[11.5px] text-[var(--ui-muted)] leading-snug">
                Canvas, A4 sheets, Markdown, or an original file
              </p>
            </div>
          </header>

          <label className="block">
            <span className="mb-1.5 block text-[11.5px] font-medium text-[var(--ui-muted)]">Name</span>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="New section"
              className="h-9 w-full rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 text-[13px] placeholder:text-neutral-500 dark:placeholder:text-neutral-400 focus:border-[var(--ui-accent)]/70 focus:outline-none focus:ring-2 focus:ring-[var(--ui-accent)]/15 transition"
            />
          </label>

          <div>
            <span className="mb-1.5 block text-[11.5px] font-medium text-[var(--ui-muted)]">
              Type
            </span>
            <div
              role="radiogroup"
              aria-label="Section workspace type"
              onKeyDown={handleRadioKeyDown}
              className="grid grid-cols-2 gap-2"
            >
              {(
                [
                  {
                    id: 'canvas' as const,
                    title: 'Canvas',
                    desc: 'Freeform spatial board',
                  },
                  {
                    id: 'a4-pages' as const,
                    title: 'A4 Pages',
                    desc: '210 × 297 mm sheets',
                  },
                  {
                    id: 'markdown' as const,
                    title: 'Markdown',
                    desc: 'Single .md document',
                  },
                  {
                    id: 'document' as const,
                    title: 'Document',
                    desc: 'PDF, Word, PPTX as-is',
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
                    onClick={() => {
                      if (option.id === 'document') {
                        docInputRef.current?.click();
                        return;
                      }
                      setKind(option.id);
                    }}
                    className={`group relative flex flex-col gap-2 rounded-xl border p-1.5 pb-2 text-left transition active:scale-[0.98] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400 ${
                      selected
                        ? 'border-neutral-800 dark:border-white/75 bg-black/[0.03] dark:bg-white/[0.06] shadow-xs'
                        : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25 hover:bg-black/[0.015] dark:hover:bg-white/[0.025]'
                    }`}
                  >
                    <div className="relative w-full">
                      {option.id === 'canvas' ? (
                        <InfiniteCanvasIllustration selected={selected} />
                      ) : option.id === 'a4-pages' ? (
                        <A4PagesIllustration selected={selected} />
                      ) : option.id === 'markdown' ? (
                        <MarkdownDocIllustration selected={selected} />
                      ) : (
                        <DocumentViewerIllustration selected={selected} />
                      )}
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 flex size-[16px] items-center justify-center rounded-full bg-neutral-900 text-white shadow-sm dark:bg-white dark:text-neutral-900"
                        >
                          <Check size={9.5} strokeWidth={3} />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 px-1">
                      <div className="truncate text-[12px] font-semibold leading-tight tracking-[-0.01em] text-neutral-900 dark:text-neutral-100">
                        {option.title}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] leading-snug text-[var(--ui-muted)]">
                        {option.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            onChange={handleDocPicked}
            className="hidden"
          />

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

        <footer className="flex items-center justify-end gap-2 border-t border-[var(--ui-line)] px-5 py-3">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="app-control h-8 rounded-[9px] px-3.5 text-[12px] font-medium hover:bg-[var(--ui-fill)] active:scale-[0.97] transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="app-action h-8 rounded-[9px] px-4 text-[12px] font-semibold active:scale-[0.97] transition cursor-pointer"
          >
            Create section
          </button>
        </footer>
      </form>
    </dialog>
  );
}
