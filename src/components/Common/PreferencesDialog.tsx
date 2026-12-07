import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';

export const preferenceControl = 'app-control rounded-md border border-[var(--ui-line)] bg-[var(--ui-fill)] px-2.5 py-1.5';

export function PreferencesDialog({ title, subtitle, icon, compact = false, className = '', initialFocusRef, onClose, children }: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  compact?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) {
      element.showModal();
      initialFocusRef?.current?.focus();
    }
  }, [initialFocusRef]);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose}
      className={`app-sheet m-auto max-h-[calc(100%-3rem)] overflow-y-auto p-0 text-sm text-neutral-900 backdrop:bg-black/35 dark:text-neutral-100 ${
        compact ? 'compact-dialog' : 'w-[min(32rem,calc(100%-2rem))] rounded-xl'
      } ${className}`}>
      <header className={compact ? 'compact-dialog-header' : 'flex items-center justify-between gap-4 border-b border-black/10 px-5 py-4 dark:border-white/10'}>
        <div className={compact ? 'compact-dialog-heading' : 'min-w-0'}>
          {icon && <span className="compact-dialog-icon" aria-hidden="true">{icon}</span>}
          <div className="min-w-0">
            <h2 id={titleId} className="text-[length:var(--dialog-title-size,1rem)] leading-6 font-semibold" tabIndex={compact ? -1 : undefined}
              autoFocus={compact && !initialFocusRef}>{title}</h2>
            {subtitle && (
              <p className={compact
                ? 'compact-dialog-subtitle'
                : 'mt-0.5 truncate text-xs text-gray-600 dark:text-gray-400'}>
                {subtitle}
              </p>
            )}
          </div>
        </div>
        <form method="dialog">
          {compact ? <button className="compact-dialog-close app-control" aria-label="Close dialog"><X size={16} /></button> :
            <button className={`${preferenceControl} font-medium`}>Done</button>}
        </form>
      </header>
      <div className={compact ? 'compact-dialog-content' : 'space-y-5 px-5 py-4'}>{children}</div>
    </dialog>
  );
}
