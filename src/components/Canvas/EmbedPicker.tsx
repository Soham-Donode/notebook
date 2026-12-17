import { useEffect, useRef, useState } from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { getElementLabelPreview } from '../../utils/links';
import { makeEmbed, resolveEmbed } from '../../utils/embeds';
import { placeEmbed, type PickerRequest } from '../../utils/embedActions';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { Layers, Link2, X } from '../Common/Icons';

export function EmbedPicker() {
  const [warning, setWarning] = useState<{ count: number; proceed: () => void | Promise<void> }>();
  useEffect(() => {
    const warn = (e: Event) => setWarning((e as CustomEvent).detail);
    window.addEventListener('notebook-confirm-references', warn);
    return () => window.removeEventListener('notebook-confirm-references', warn);
  }, []);
  const [request, setRequest] = useState<PickerRequest>();
  useEffect(() => {
    const open = (e: Event) => setRequest((e as CustomEvent<PickerRequest>).detail);
    window.addEventListener('notebook-embed-picker', open);
    return () => window.removeEventListener('notebook-embed-picker', open);
  }, []);
  if (warning)
    return (
      <ConfirmDialog
        isOpen
        title="Remove referenced content?"
        message={`Links or live embeds in ${warning.count} other item${warning.count === 1 ? '' : 's'} will lose their source.`}
        confirmLabel="Remove anyway"
        onCancel={() => setWarning(undefined)}
        onConfirm={async () => {
          await warning.proceed();
          setWarning(undefined);
        }}
      />
    );
  return request && <Picker {...request} close={() => setRequest(undefined)} />;
}

function Picker({ card, replaceAt, close }: PickerRequest & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(60);
  const [query, setQuery] = useState('');
  const books = useNotesStore((s) => s.notebooks);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const q = query.toLowerCase().trim();
  const choices = books
    .flatMap((book) =>
      book.sections.flatMap((section) => {
        const path = book.name + ' / ' + section.name;
        const target = { notebookId: book.id, sectionId: section.id };
        if (!replaceAt)
          return [
            {
              key: section.id,
              title: section.name,
              subtitle: book.name,
              run: () => placeEmbed(card, target),
            },
          ];
        return section.elements
          .filter((el) => el.id !== card.id)
          .map((el) => ({
            key: el.id,
            title: getElementLabelPreview(el),
            subtitle: path,
            run: () => {
              const source = makeEmbed(book.id, section.id, [el]).source;
              if (el.type === 'pdf-page' && card.source.region) {
                source.region = card.source.region;
                source.pageAspect = card.source.pageAspect;
                source.quote = card.source.quote;
              }
              if (el.type === 'audio' && card.source.seconds !== undefined) {
                source.seconds = Math.min(el.duration, card.source.seconds);
              }
              const result = resolveEmbed(books, { ...card, source });
              if (result.error) {
                setError(result.error);
                return false;
              }
              useNotesStore.getState().updateElement(card.id, { source }, true, replaceAt);
              return true;
            },
          }));
      })
    )
    .filter((item) => (item.title + ' ' + item.subtitle).toLowerCase().includes(q));
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}
      className="app-material m-auto w-[420px] max-w-[90vw] rounded-2xl p-3 text-[var(--ui-ink)] shadow-xl backdrop:bg-black/30"
    >
      <div className="mb-3 flex items-center justify-between px-2 text-sm font-semibold">
        {replaceAt ? 'Relink source' : 'Embed in section'}
        <button type="button" aria-label="Close" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <input
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(60);
          setError('');
        }}
        placeholder={replaceAt ? 'Find a note, page or recording…' : 'Find a notebook or section…'}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && choices[0]?.run()) close();
        }}
        className="mb-2 w-full rounded-lg bg-[var(--ui-fill)] px-3 py-2 text-sm outline-[var(--ui-accent)]"
      />
      {error && (
        <p role="alert" className="px-2 py-1 text-xs text-red-500">
          {error}
        </p>
      )}
      <div className="max-h-[45vh] overflow-y-auto">
        {!choices.length && <p className="p-4 text-center text-xs">No matches</p>}
        {choices.slice(0, limit).map((item) => (
          <button
            key={item.key}
            onClick={() => {
              if (item.run()) close();
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-[var(--ui-fill)] focus-visible:bg-[var(--ui-selection)]"
          >
            {replaceAt ? <Link2 size={15} /> : <Layers size={15} />}
            <span className="min-w-0">
              <span className="block truncate font-medium">{item.title}</span>
              <span className="block truncate text-[11px] text-[var(--ui-muted)]">{item.subtitle}</span>
            </span>
          </button>
        ))}
        {choices.length > limit && (
          <button
            className="w-full py-2 text-xs text-[var(--ui-accent)]"
            onClick={() => setLimit((n) => n + 60)}
          >
            Show more
          </button>
        )}
      </div>
    </dialog>
  );
}
