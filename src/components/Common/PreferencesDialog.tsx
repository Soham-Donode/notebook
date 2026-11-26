import { useEffect, useId, useRef, type ReactNode } from 'react';

export const preferenceControl = 'rounded-lg border border-black/10 bg-gray-100 px-2.5 py-1.5 dark:border-white/15 dark:bg-white/10';

export function PreferencesDialog({ title, subtitle, onClose, children }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose}
      className="m-auto max-h-[calc(100%-3rem)] w-[min(32rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-black/10 bg-white p-0 text-sm text-gray-900 shadow-2xl backdrop:bg-black/45 dark:border-white/15 dark:bg-[#242424] dark:text-gray-100">
      <header className="flex items-center justify-between gap-4 border-b border-black/10 px-5 py-4 dark:border-white/10">
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold">{title}</h2>
          {subtitle && <p className="mt-0.5 truncate text-xs text-gray-600 dark:text-gray-400">{subtitle}</p>}
        </div>
        <form method="dialog">
          <button className={`${preferenceControl} font-medium`}>Done</button>
        </form>
      </header>
      <div className="space-y-5 px-5 py-4">{children}</div>
    </dialog>
  );
}
