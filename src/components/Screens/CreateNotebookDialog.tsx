import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { BookOpen } from 'lucide-react';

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
      className="m-auto w-[min(25rem,calc(100%-2rem))] overflow-hidden rounded-2xl border border-white/65 bg-[#faf9f6]/85 p-0 text-stone-950 shadow-[inset_0_1px_0_#fff7,0_24px_64px_#0005] backdrop-blur-2xl backdrop:bg-black/35 backdrop:backdrop-blur-[3px] dark:border-white/20 dark:bg-[#252a33]/78 dark:text-neutral-100 dark:shadow-[inset_0_1px_0_#fff1,0_24px_64px_#0008]"
    >
      <form onSubmit={handleSubmit}>
        <div className="space-y-5 px-6 py-5">
          <header className="flex items-center gap-3">
            <span className="relative flex h-11 w-9 shrink-0 items-center justify-center rounded-md border border-black/5 bg-[#e3eee6] text-[#376250] dark:bg-[#263d34] dark:text-[#bbe0cb]">
              <span className="absolute inset-y-0 left-1 w-px bg-current opacity-20" />
              <BookOpen size={16} aria-hidden="true" />
            </span>
            <h2 id={titleId} className="text-base font-semibold tracking-tight">New notebook</h2>
          </header>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium text-stone-700 dark:text-neutral-300">Name</span>
            <input
              ref={nameInput}
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Untitled notebook"
              className="h-10 w-full rounded-lg border border-black/15 bg-white/65 px-3 text-sm outline-none placeholder:text-stone-600 focus:border-[#47705b] focus:ring-2 focus:ring-[#47705b]/30 dark:border-white/20 dark:bg-black/25 dark:placeholder:text-neutral-400 dark:focus:border-[#a6cbb8] dark:focus:ring-[#a6cbb8]/30"
            />
          </label>
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-black/10 bg-white/20 px-6 py-3.5 dark:border-white/10 dark:bg-black/10">
          <button type="button" onClick={() => dialog.current?.close()}
            className="h-9 shrink-0 rounded-lg border border-black/10 bg-white/25 px-3 text-xs font-medium text-stone-700 hover:bg-white/65 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#47705b] dark:border-white/15 dark:bg-white/5 dark:text-neutral-200 dark:hover:bg-white/10 dark:focus-visible:outline-[#a6cbb8]">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim()}
            className="h-9 shrink-0 rounded-lg bg-[#25433b] px-3.5 text-xs font-semibold text-white hover:bg-[#32564b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#47705b] disabled:opacity-50 dark:bg-[#bce0cc] dark:text-[#142e25] dark:hover:bg-[#d1efde] dark:focus-visible:outline-[#a6cbb8]">
            Create notebook
          </button>
        </footer>
      </form>
    </dialog>
  );
}
