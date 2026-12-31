import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, User, StickyNote, Tag, FileText, ListTodo, CalendarClock, CornerDownLeft, Plus, LayoutDashboard, Settings } from 'lucide-react';
import { db, globalSearch, type SearchHit, type SearchKind } from '@/core';
import { Kbd } from '../components/ui';
import { cn } from '../lib';

export interface PaletteAction { id: string; label: string; icon: React.ElementType; hint?: string; run: () => void }

const KIND: Record<SearchKind, { icon: React.ElementType; label: string }> = {
  contact: { icon: User, label: 'Contatos' }, note: { icon: StickyNote, label: 'Anotações' }, tag: { icon: Tag, label: 'Tags' },
  template: { icon: FileText, label: 'Templates' }, task: { icon: ListTodo, label: 'Tarefas' }, scheduled: { icon: CalendarClock, label: 'Agendamentos' },
};

export function CommandPalette({ open, onClose, onSelect, actions }: { open: boolean; onClose: () => void; onSelect: (h: SearchHit) => void; actions: PaletteAction[] }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const data = useLiveQuery(async () => (open ? {
    contacts: await db.contacts.toArray(), notes: await db.notes.toArray(), tags: await db.tags.toArray(),
    templates: await db.templates.toArray(), tasks: await db.tasks.toArray(), scheduled: await db.scheduled.toArray(),
  } : null), [open]);

  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => inputRef.current?.focus(), 10); } }, [open]);

  const hits = useMemo(() => (data && q ? globalSearch(q, data) : []), [q, data]);
  const acts = useMemo(() => actions.filter((a) => !q || a.label.toLowerCase().includes(q.toLowerCase())), [actions, q]);
  type Row = { type: 'hit'; hit: SearchHit } | { type: 'act'; act: PaletteAction };
  const rows: Row[] = useMemo(() => [...hits.map((hit) => ({ type: 'hit' as const, hit })), ...acts.map((act) => ({ type: 'act' as const, act }))], [hits, acts]);
  useEffect(() => setIdx(0), [q]);

  const choose = (r?: Row) => {
    if (!r) return;
    onClose();
    if (r.type === 'hit') onSelect(r.hit); else r.act.run();
  };

  if (!open) return null;
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[55] flex items-start justify-center bg-black/50 p-4 pt-[12vh] backdrop-blur-[2px] animate-fade-in" onMouseDown={onClose}>
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-border bg-bg2 shadow-2xl animate-pop-in" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 text-muted" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar contatos, telefones, notas, tags, templates, tarefas…"
            className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/70"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, rows.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
              if (e.key === 'Enter') choose(rows[idx]);
              if (e.key === 'Escape') onClose();
            }} />
          <Kbd>Esc</Kbd>
        </div>
        <div className="max-h-[52vh] overflow-y-auto p-1.5">
          {q && hits.length === 0 && <p className="px-3 py-6 text-center text-xs text-muted">Nada encontrado para “{q}”.</p>}
          {rows.map((r, i) => {
            const group = r.type === 'hit' ? KIND[r.hit.kind].label : 'Ações';
            const header = group !== lastGroup ? ((lastGroup = group), true) : false;
            const Icon = r.type === 'hit' ? KIND[r.hit.kind].icon : r.act.icon;
            return (
              <div key={r.type === 'hit' ? r.hit.kind + r.hit.id : r.act.id}>
                {header && <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">{group}</p>}
                <button onMouseEnter={() => setIdx(i)} onClick={() => choose(r)} className={cn('flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left', i === idx && 'bg-card')}>
                  <Icon className="h-4 w-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{r.type === 'hit' ? r.hit.title : r.act.label}</span>
                    {r.type === 'hit' && r.hit.subtitle && <span className="block truncate text-[11px] text-muted">{r.hit.subtitle}</span>}
                  </span>
                  {r.type === 'act' && r.act.hint && <Kbd>{r.act.hint}</Kbd>}
                  {i === idx && <CornerDownLeft className="h-3.5 w-3.5 text-muted" />}
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> navegar</span>
          <span className="flex items-center gap-1"><Kbd>↵</Kbd> abrir</span>
          <span className="ml-auto flex items-center gap-1"><Kbd>Ctrl</Kbd><Kbd>K</Kbd></span>
        </div>
      </div>
    </div>
  );
}

export const paletteIcons = { Plus, LayoutDashboard, Settings, ListTodo, CalendarClock, FileText, User, Tag };
