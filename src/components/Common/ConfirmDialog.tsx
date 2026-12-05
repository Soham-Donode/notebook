import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  isDestructive?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({ isOpen, ...props }: ConfirmDialogProps) {
  return isOpen ? <Confirmation {...props} /> : null;
}

function Confirmation({
  title,
  message,
  confirmLabel = 'Delete',
  cancelLabel = 'Cancel',
  isDestructive = true,
  onConfirm,
  onCancel,
}: Omit<ConfirmDialogProps, 'isOpen'>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const messageId = useId();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      heading.current?.focus();
    }
  }, []);

  async function confirm() {
    if (pending) return;
    setPending(true);
    setError(false);
    try {
      await onConfirm();
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={messageId} onClose={onCancel}
      onCancel={(event) => { if (pending) event.preventDefault(); }}
      onClick={(event) => {
        if (!pending && event.target === event.currentTarget) event.currentTarget.close();
      }}
      className="app-sheet no-drag m-auto max-h-[calc(100%-2rem)] w-[min(24rem,calc(100%-2rem))] overflow-y-auto rounded-2xl p-0 text-[var(--ui-ink)] backdrop:bg-black/40">
      <div className="px-6 pt-5 pb-2">
        <div className="flex items-center gap-2.5">
          <Trash2 size={17} strokeWidth={1.8} aria-hidden="true"
            className={isDestructive ? 'shrink-0 text-red-700 dark:text-red-300' : 'shrink-0 text-[var(--ui-muted)]'} />
          <h2 ref={heading} id={titleId} tabIndex={-1}
            className="text-base font-semibold tracking-tight focus:outline-none">{title}</h2>
        </div>
        <p id={messageId} className="mt-2 text-[13px] leading-relaxed break-words text-[var(--ui-muted)]">
          {message}
        </p>
        {error && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">Couldn’t complete the action. Try again.</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 px-6 pt-3 pb-5">
        <button type="button" disabled={pending} onClick={() => dialog.current?.close()}
          className="app-control min-h-9 rounded-lg px-3.5 text-[13px] font-medium text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] disabled:opacity-50">
          {cancelLabel}
        </button>
        <button type="button" disabled={pending} onClick={() => void confirm()}
          className={`min-h-9 rounded-lg border px-3.5 text-[13px] font-semibold disabled:opacity-50 ${isDestructive
            ? 'border-red-600/25 bg-red-500/10 text-red-800 hover:bg-red-500/20 active:bg-red-500/30 dark:text-red-200'
            : 'border-[var(--ui-line)] bg-[var(--ui-fill)] hover:bg-[var(--ui-press)] active:bg-[var(--ui-selection)]'}`}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
