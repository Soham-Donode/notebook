import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { resolveActiveSelection } from '../../utils/editorLayout';
import { navigateToInternalLink } from '../../utils/linkNavigation';
import type { SectionMatch } from '../../utils/workspaceSearch';
import { ArrowDown, ArrowUp, Search, X } from '../Common/Icons';

interface FindSession {
  paneId: string;
  tabId: string;
  sectionId: string;
  host: HTMLElement;
  query: string;
}

export function useSectionFind(paletteOpen: boolean) {
  const [session, setSession] = useState<FindSession>();
  const current = useNotesStore(state => {
    if (!session || !state.activeNotebookId) return false;
    const active = resolveActiveSelection(state.editorLayout);
    return active.activePaneId === session.paneId && active.activeTab?.id === session.tabId &&
      active.activeSectionId === session.sectionId;
  });
  useEffect(() => {
    if (!current || paletteOpen) setSession(undefined);
  }, [current,paletteOpen]);

  useEffect(() => {
    function open() {
      const { activePaneId,activeTab } = resolveActiveSelection(useNotesStore.getState().editorLayout);
      if (!activePaneId || !activeTab) return;
      const host = document.querySelector<HTMLElement>(`[data-pane-body="${CSS.escape(activePaneId)}"]`);
      if (!host) return;
      const input = host.querySelector<HTMLInputElement>('[data-section-find]');
      if (input) {
        input.focus();
        input.select();
        return;
      }
      const selection = window.getSelection();
      const query = selection && host.contains(selection.anchorNode) && host.contains(selection.focusNode)
        ? selection.toString().trim().replace(/\s+/g,' ').slice(0,500) : '';
      window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
      setSession({ paneId:activePaneId,tabId:activeTab.id,sectionId:activeTab.sectionId,host,query });
    }
    window.addEventListener('notebook-find-in-section', open);
    return () => window.removeEventListener('notebook-find-in-section', open);
  }, []);
  return {
    session: current && !paletteOpen ? session : undefined,
    setQuery: (query: string) => setSession(old => old && {...old,query}),
    close: () => setSession(undefined),
  };
}

interface SectionFindProps {
  session: FindSession;
  matches?: SectionMatch[];
  busy: boolean;
  setQuery: (query:string) => void;
  close: () => void;
}

export function SectionFind({session,matches,busy,setQuery,close}:SectionFindProps) {
  const {paneId,sectionId,host,query} = session;
  const input = useRef<HTMLInputElement>(null);
  const [index,setIndex] = useState(0);
  const elements = useNotesStore(s=>s.notebooks.find(b=>b.id===s.activeNotebookId)
    ?.sections.find(section=>section.id===sectionId)?.elements);
  // Canvas order is stable across worker updates and matches the reading order on A4.
  const {hits,total} = useMemo(() => {
    const counts = new Map(matches?.map(m=>[m.elementId,m.count]));
    let total=0;
    const hits = (elements ?? []).filter(el=>counts.has(el.id))
      .sort((a,b)=>a.y-b.y || a.x-b.x)
      .map(element=>{
        const start=total;
        total+=counts.get(element.id)!;
        return {element,start,end:total};
      });
    return {hits,total};
  }, [matches,elements]);
  const position = index < total ? index : 0;
  const hit = hits.find(h=>h.end>position);
  const element = hit?.element;
  const occurrence = position - (hit?.start ?? 0);
  const step = (direction:number) => {
    if (total) setIndex((position+direction+total)%total);
    input.current?.focus({preventScroll:true});
  };
  const dismiss = () => {
    close();
    host.querySelector<HTMLElement>('[data-canvas-container]')?.focus({preventScroll:true});
  };

  useEffect(()=>{
    input.current?.focus({preventScroll:true});
    input.current?.select();
  },[]);
  useEffect(()=>{
    if (!element) return;
    const abort = new AbortController();
    navigateToInternalLink(sectionId,element.id,{
      match:query,find:{paneId,occurrence,signal:abort.signal},
    });
    return ()=>abort.abort();
  },[sectionId,paneId,query,element,occurrence]);

  const action = 'app-control grid size-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-fill)] disabled:opacity-35';
  return createPortal(
    <div role="search" aria-label="Find in section"
      className="app-material no-drag absolute right-3 top-3 z-[100] flex w-[340px] max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-xl p-1.5 text-[var(--ui-ink)]"
      onKeyDown={e=>{
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key==='Escape') { e.preventDefault(); dismiss(); }
        else if ((e.key==='Enter' && e.target===input.current) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='g')) {
          e.preventDefault();
          step(e.shiftKey ? -1 : 1);
        }
      }}>
      <Search size={15} className="ml-1.5 shrink-0 text-[var(--ui-muted)]"/>
      <input ref={input} data-section-find aria-label="Find in section" placeholder="Find in section"
        spellCheck={false} autoComplete="off" value={query}
        onChange={e=>{setIndex(0); setQuery(e.target.value);}}
        className="min-w-0 flex-1 bg-transparent px-1 text-[13px] outline-none"/>
      <span role="status" aria-live="polite" className="shrink-0 px-1 text-[11px] tabular-nums text-[var(--ui-muted)]">
        {!query.trim() ? '' : total ? (position+1)+' of '+total : busy || !matches ? 'Searching…' : 'No matches'}
      </span>
      <button className={action} disabled={!total} title="Previous match (Shift+Enter)" aria-label="Previous match" onClick={()=>step(-1)}><ArrowUp size={15}/></button>
      <button className={action} disabled={!total} title="Next match (Enter)" aria-label="Next match" onClick={()=>step(1)}><ArrowDown size={15}/></button>
      <button className={action} title="Close (Esc)" aria-label="Close find" onClick={dismiss}><X size={14}/></button>
    </div>,host
  );
}
