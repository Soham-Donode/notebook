import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { BookOpen } from '../Common/Icons';

interface CreateNotebookDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (name: string) => void;
}

export function CreateNotebookDialog({ isOpen, onClose, onCreate }: CreateNotebookDialogProps) {
  if (!isOpen) return null;
  return <CreateNotebookForm onClose={onClose} onCreate={onCreate} />;
}

function CreateNotebookForm({ onClose, onCreate }: Omit<CreateNotebookDialogProps, 'isOpen'>) {
  const [name, setName] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    nameInput.current?.focus();
  }, []);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = name.trim();
    if (!title) return;
    onCreate(title);
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      className="app-sheet m-auto w-[min(25rem,calc(100%-2rem))] overflow-hidden rounded-2xl p-0 text-neutral-900 backdrop:bg-black/35 dark:text-neutral-100"
    >
      <form onSubmit={handleSubmit}>
        <div className="space-y-5 px-6 py-5">
          <header className="flex items-center gap-3">
            <span className="app-selected flex size-8 shrink-0 items-center justify-center rounded-md">
              <BookOpen size={16} aria-hidden="true" />
            </span>
            <h2 id={titleId} className="text-base font-semibold tracking-tight">New notebook</h2>
          </header>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-[var(--ui-muted)]">Name</span>
            <input
              ref={nameInput}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Untitled notebook"
              className="h-10 w-full rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 text-sm placeholder:text-neutral-500 dark:placeholder:text-neutral-400"
            />
          </label>
        </div>
        <footer className="grid grid-cols-2 gap-2 border-t border-[var(--ui-line)] px-6 py-4">
          <button type="button" onClick={() => dialog.current?.close()}
            className="app-control min-h-9 rounded-lg bg-[var(--ui-fill)] px-2 py-2 text-xs font-medium hover:bg-[var(--ui-press)]">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()}
            className="app-action min-h-9 rounded-lg px-2 py-2 text-xs font-semibold disabled:opacity-50">
            Create notebook
          </button>
        </footer>
      </form>
    </dialog>
  );
}
