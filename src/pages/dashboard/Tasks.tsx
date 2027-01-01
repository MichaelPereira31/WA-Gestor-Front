import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, CalendarClock, AlertTriangle, MessageCircle, Trash2, ChevronDown, ChevronRight, GripVertical, MoreHorizontal, Pencil, ArrowLeft, ArrowRight, Minimize2, Check } from 'lucide-react';
import {
  endOfDay, startOfDay, fmtDateTime, fmtBRL, PAYMENT_METHOD, updateTask, deleteTask, restoreTask, normalizeText, PRIORITY, messaging, saveSettings, uid, db,
  type Task, type TaskStatus, type Priority, type TaskColumn,
} from '@/core';
import { Avatar, Badge, Button, Input, useFeedback } from '@/ui/components/ui';
import { useContactMap, useSettings, useTasks } from '@/ui/hooks/data';
import { TaskFormModal } from '@/ui/features/forms';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { openContact } from './router';
import { tombstone } from '@/core';

type F = 'all' | 'today' | 'overdue' | 'upcoming' | 'nodate';
const FILTERS: [F, string][] = [['all', 'Todas'], ['today', 'Hoje'], ['overdue', 'Atrasadas'], ['upcoming', 'Próximas'], ['nodate', 'Sem data']];
const KIND_LABEL: Record<TaskStatus, string> = { pending: 'A fazer', in_progress: 'Em andamento', done: 'Concluída', cancelled: 'Cancelada' };
const KIND_HINT: Record<TaskStatus, string> = {
  pending: 'tarefa aberta, ainda não iniciada', in_progress: 'tarefa aberta, em andamento', done: 'tarefa concluída (registra no histórico)', cancelled: 'tarefa cancelada',
};
const COLORS = ['#64748B', '#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B', '#22C55E', '#14B8A6', '#EF4444'];
const PRIO_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const DONE_LIMIT = 30;

/** Em qual coluna a tarefa aparece: a dela (se o tipo bate com o status); senão a 1ª coluna do mesmo tipo; senão a 1ª coluna aberta/fechada. */
function placeTask(t: Task, cols: TaskColumn[]): string | null {
  const own = t.columnId ? cols.find((c) => c.id === t.columnId) : undefined;
  if (own && own.status === t.status) return own.id;
  const same = cols.find((c) => c.status === t.status);
  if (same) return same.id;
  const open = t.status === 'pending' || t.status === 'in_progress';
  return cols.find((c) => (open ? c.status === 'pending' || c.status === 'in_progress' : c.status === 'done'))?.id ?? null;
}

export function TasksPage({ onNew: _onNew }: { onNew: () => void }) {
  const tasks = useTasks() ?? [];
  const settings = useSettings();
  const cols = settings.taskColumns;
  const cmap = useContactMap();
  const { run, toast, confirm } = useFeedback();
  const initial = (new URLSearchParams(location.hash.split('?')[1]).get('f') as F) || 'all';
  const [f, setF] = useState<F>(FILTERS.some(([k]) => k === initial) ? initial : 'all');
  const [q, setQ] = useState('');
  const [prio, setPrio] = useState<Priority | ''>('');
  const [edit, setEdit] = useState<Task | undefined>();
  const [creating, setCreating] = useState<TaskColumn | null>(null);
  const [drag, setDrag] = useState<{ kind: 'task' | 'col'; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);

  const saveCols = (next: TaskColumn[]) => saveSettings({ taskColumns: next.map((c) => { const old=cols.find((x)=>x.id===c.id);const changed=!old||old.name!==c.name||old.color!==c.color||old.status!==c.status||cols.indexOf(old)!==next.indexOf(c);return changed?{...c,dirty:1}:c; }) });

  const now = new Date().toISOString();
  const sod = startOfDay().toISOString();
  const eod = endOfDay().toISOString();
  const due: Record<F, (t: Task) => boolean> = {
    all: () => true,
    today: (t) => !!t.dueAt && t.dueAt >= sod && t.dueAt <= eod,
    overdue: (t) => !!t.dueAt && t.dueAt < now,
    upcoming: (t) => !!t.dueAt && t.dueAt > eod,
    nodate: (t) => !t.dueAt,
  };
  const isOpen = (t: Task) => t.status === 'pending' || t.status === 'in_progress';
  const filtered = useMemo(() => tasks.filter((t) => {
    if (f !== 'all' && (!isOpen(t) || !due[f](t))) return t.status === 'done' && f === 'today' && (t.completedAt ?? '') >= sod;
    if (prio && t.priority !== prio) return false;
    if (q) {
      const c = t.contactId ? cmap.get(t.contactId) : undefined;
      if (!normalizeText(`${t.title} ${t.description ?? ''} ${t.category ?? ''} ${c?.name ?? ''} ${c?.phone ?? ''}`).includes(normalizeText(q))) return false;
    }
    return true;
  }), [tasks, f, q, prio, cmap]);

  const grouped = useMemo(() => {
    const g = new Map<string, Task[]>(cols.map((c) => [c.id, []]));
    let hidden = 0;
    for (const t of filtered) { const id = placeTask(t, cols); if (id) g.get(id)!.push(t); else hidden++; }
    for (const c of cols) {
      const l = g.get(c.id)!;
      if (c.status === 'done' || c.status === 'cancelled') l.sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt));
      else l.sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9') || PRIO_ORDER[a.priority] - PRIO_ORDER[b.priority]);
    }
    return { g, hidden };
  }, [filtered, cols]);
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, tasks.filter((t) => isOpen(t) && due[k](t)).length])) as Record<F, number>;

  // ---------- ações de tarefas ----------
  const moveTask = async (id: string, col: TaskColumn) => {
    const t = tasks.find((x) => x.id === id);
    if (!t || (placeTask(t, cols) === col.id)) return;
    await run(() => updateTask(id, { status: col.status, columnId: col.id }), col.status === 'done' && t.status !== 'done' ? 'Tarefa concluída' : undefined);
  };
  const removeTask = async (t: Task) => { const old = await deleteTask(t.id); if (old) toast('Tarefa excluída', 'success', { label: 'Desfazer', run: () => restoreTask(old) }); };

  // ---------- ações de colunas ----------
  const addColumn = async () => {
    const c: TaskColumn = { id: `col-${uid()}`, name: 'Nova coluna', color: COLORS[(cols.length + 2) % COLORS.length], status: 'in_progress' };
    // entra antes da 1ª coluna de concluídas/canceladas, para ficar no meio do fluxo
    const at = cols.findIndex((x) => x.status === 'done' || x.status === 'cancelled');
    const next = [...cols]; next.splice(at < 0 ? next.length : at, 0, c);
    await saveCols(next);
    setRenaming(c.id);
  };
  const patchCol = (id: string, p: Partial<TaskColumn>) => saveCols(cols.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const moveCol = (id: string, delta: number) => {
    const i = cols.findIndex((c) => c.id === id); const j = i + delta;
    if (i < 0 || j < 0 || j >= cols.length) return;
    const next = [...cols]; [next[i], next[j]] = [next[j], next[i]]; void saveCols(next);
  };
  const dropColBefore = (dragId: string, targetId: string) => {
    if (dragId === targetId) return;
    const next = cols.filter((c) => c.id !== dragId);
    const i = next.findIndex((c) => c.id === targetId);
    next.splice(i < 0 ? next.length : i, 0, cols.find((c) => c.id === dragId)!);
    void saveCols(next);
  };
  const changeKind = async (c: TaskColumn, status: TaskStatus) => {
    if (c.status === status) return;
    const rest = cols.filter((x) => x.id !== c.id);
    if ((c.status === 'pending' || c.status === 'done') && !rest.some((x) => x.status === c.status)) {
      toast(`O quadro precisa de pelo menos uma coluna do tipo “${KIND_LABEL[c.status]}”.`, 'error'); return;
    }
    const inside = grouped.g.get(c.id) ?? [];
    if (inside.length && !(await confirm({ title: `Mudar o tipo de “${c.name}”?`, text: `As ${inside.length} tarefa(s) desta coluna passam a ficar como “${KIND_LABEL[status]}”.`, confirmLabel: 'Mudar' }))) return;
    await patchCol(c.id, { status });
    for (const t of inside) await updateTask(t.id, { status, columnId: c.id });
  };
  const removeCol = async (c: TaskColumn) => {
    const rest = cols.filter((x) => x.id !== c.id);
    if ((c.status === 'pending' || c.status === 'done') && !rest.some((x) => x.status === c.status)) {
      toast(`Não dá para excluir: o quadro precisa de pelo menos uma coluna do tipo “${KIND_LABEL[c.status]}”.`, 'error'); return;
    }
    const inside = grouped.g.get(c.id) ?? [];
    const dest = rest.find((x) => x.status === c.status) ?? rest.find((x) => x.status === 'pending')!;
    if (!(await confirm({ title: `Excluir a coluna “${c.name}”?`, text: inside.length ? `As ${inside.length} tarefa(s) dela vão para “${dest.name}”. Nenhuma tarefa é apagada.` : 'A coluna está vazia.', danger: true, confirmLabel: 'Excluir coluna' }))) return;
    if(c.remoteId)await tombstone('task_column',[c]);
    await saveCols(rest);
    for (const t of await db.tasks.filter((x) => x.columnId === c.id).toArray()) await updateTask(t.id, { columnId: dest.id, status: dest.status === c.status ? t.status : dest.status });
  };

  const dropOn = (e: React.DragEvent, col: TaskColumn) => {
    e.preventDefault();
    const d = drag; setDrag(null); setOver(null);
    if (!d) return;
    if (d.kind === 'task') void moveTask(d.id, col);
    else dropColBefore(d.id, col.id);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader title="Tarefas e lembretes" subtitle={`${counts.all} abertas · ${counts.overdue} atrasadas · arraste os cartões entre as colunas e as colunas pelo título`}>
        <Button size="sm" onClick={addColumn}><Plus className="h-3.5 w-3.5" />Nova coluna</Button>
        <Button size="sm" variant="primary" onClick={() => setCreating(cols.find((c) => c.status === 'pending') ?? cols[0])}><Plus className="h-3.5 w-3.5" />Nova tarefa <span className="opacity-60">T</span></Button>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3 md:px-6 md:pt-4">
        <div className="relative w-full sm:w-60"><Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" /><Input className="pl-8" placeholder="Buscar tarefa ou contato" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setF(k)} className={cn('rounded-md px-2.5 py-1 text-xs', f === k ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg', k === 'overdue' && counts.overdue > 0 && f !== k && 'text-danger')}>
              {l} <span className="text-muted">{counts[k]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1 text-xs sm:ml-auto">
          {(['', 'high', 'medium', 'low'] as const).map((p) => (
            <button key={p || 'all'} onClick={() => setPrio(p)} className={cn('rounded-md px-2 py-1', prio === p ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg')}>{p ? PRIORITY[p].label : 'Todas as prioridades'}</button>
          ))}
        </div>
      </div>
      {grouped.hidden > 0 && <p className="px-4 pt-2 text-[11px] text-muted md:px-6">{grouped.hidden} tarefa(s) cancelada(s) sem coluna do tipo “Cancelada” — crie uma para vê-las.</p>}

      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 py-4 md:px-6">
        {cols.map((col, idx) => {
          const all = grouped.g.get(col.id) ?? [];
          const isOver = over === col.id;
          const dropProps = {
            onDragOver: (e: React.DragEvent) => { if (drag) { e.preventDefault(); setOver(col.id); } },
            onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
            onDrop: (e: React.DragEvent) => dropOn(e, col),
          };
          if (col.collapsed) return (
            <button key={col.id} {...dropProps} onClick={() => patchCol(col.id, { collapsed: false })}
              draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', col.id); setDrag({ kind: 'col', id: col.id }); }} onDragEnd={() => { setDrag(null); setOver(null); }}
              className={cn('flex w-10 shrink-0 flex-col items-center gap-2 rounded-xl border py-3 text-[11px] text-muted hover:text-fg', isOver ? 'border-primary/60 bg-primary/[.05]' : 'border-border')}
              title={`${col.name} — clique para abrir`}>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="h-2 w-2 rounded-full" style={{ background: col.color }} />
              <span className="[writing-mode:vertical-rl]">{col.name} {all.length}</span>
            </button>
          );
          const limited = col.status === 'done' && !showAllDone.has(col.id) ? all.slice(0, DONE_LIMIT) : all;
          return (
            <section key={col.id} {...dropProps} data-col={col.name}
              className={cn('flex min-h-0 w-[84vw] max-w-[300px] shrink-0 flex-col rounded-xl border bg-bg2/60 transition-colors sm:w-[300px]',
                isOver ? (drag?.kind === 'col' ? 'border-l-4 border-l-primary border-border' : 'border-primary/60 bg-primary/[.05]') : 'border-border',
                drag?.kind === 'col' && drag.id === col.id && 'opacity-40')}>
              <header draggable={renaming !== col.id}
                onDragStart={(e) => { e.dataTransfer.setData('text/plain', col.id); e.dataTransfer.effectAllowed = 'move'; setDrag({ kind: 'col', id: col.id }); }}
                onDragEnd={() => { setDrag(null); setOver(null); }}
                className="group/h flex cursor-grab items-center gap-2 rounded-t-xl border-t-2 px-3 py-2.5 active:cursor-grabbing" style={{ borderTopColor: col.color }}>
                <GripVertical className="h-3.5 w-3.5 shrink-0 text-muted/40 group-hover/h:text-muted" />
                {renaming === col.id
                  ? <RenameInput value={col.name} onDone={(v) => { setRenaming(null); if (v.trim() && v.trim() !== col.name) void patchCol(col.id, { name: v.trim().slice(0, 40) }); }} />
                  : <span className="min-w-0 truncate text-[13px] font-semibold" onDoubleClick={() => setRenaming(col.id)} title="Clique duas vezes para renomear">{col.name}</span>}
                <span className="text-xs text-muted">{all.length}</span>
                <span className="ml-auto flex items-center">
                  <Button size="icon-sm" variant="ghost" title={`Nova tarefa em “${col.name}”`} onClick={() => setCreating(col)}><Plus className="h-3.5 w-3.5" /></Button>
                  <ColumnMenu col={col} first={idx === 0} last={idx === cols.length - 1}
                    onRename={() => setRenaming(col.id)} onKind={(s) => changeKind(col, s)} onColor={(color) => patchCol(col.id, { color })}
                    onMove={(d) => moveCol(col.id, d)} onCollapse={() => patchCol(col.id, { collapsed: true })} onDelete={() => removeCol(col)} />
                </span>
              </header>
              <div className="min-h-[120px] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                {limited.length === 0 && <p className="rounded-lg border border-dashed border-border py-6 text-center text-[11px] text-muted">{drag?.kind === 'task' ? 'Solte aqui' : 'Nenhuma tarefa'}</p>}
                {limited.map((t) => (
                  <TaskCard key={t.id} t={t} cols={cols} colId={col.id} contact={t.contactId ? cmap.get(t.contactId) : undefined} dragging={drag?.id === t.id}
                    onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move'; setDrag({ kind: 'task', id: t.id }); }}
                    onDragEnd={() => { setDrag(null); setOver(null); }}
                    onEdit={() => setEdit(t)} onRemove={() => removeTask(t)} onMove={(c) => moveTask(t.id, c)} />
                ))}
                {col.status === 'done' && all.length > DONE_LIMIT && (
                  <button className="w-full py-1 text-[11px] text-muted hover:text-fg" onClick={() => setShowAllDone((s) => { const n = new Set(s); n.has(col.id) ? n.delete(col.id) : n.add(col.id); return n; })}>
                    {showAllDone.has(col.id) ? 'Mostrar só as mais recentes' : `Ver todas (${all.length})`}
                  </button>
                )}
              </div>
            </section>
          );
        })}
        <button onClick={addColumn} className="flex h-12 w-[220px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs text-muted hover:border-primary/50 hover:text-fg">
          <Plus className="h-3.5 w-3.5" />Adicionar coluna
        </button>
      </div>
      <TaskFormModal open={!!edit} onClose={() => setEdit(undefined)} task={edit} />
      <TaskFormModal open={!!creating} onClose={() => setCreating(null)} defaultStatus={creating?.status} columnId={creating?.id} />
    </div>
  );
}

function RenameInput({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <input ref={ref} value={v} maxLength={40} onChange={(e) => setV(e.target.value)} onBlur={() => onDone(v)}
      onKeyDown={(e) => { if (e.key === 'Enter') onDone(v); if (e.key === 'Escape') onDone(value); }}
      className="min-w-0 flex-1 rounded border border-primary/60 bg-bg px-1.5 py-0.5 text-[13px] font-semibold outline-none" aria-label="Nome da coluna" />
  );
}

function ColumnMenu({ col, first, last, onRename, onKind, onColor, onMove, onCollapse, onDelete }: {
  col: TaskColumn; first: boolean; last: boolean; onRename: () => void; onKind: (s: TaskStatus) => void; onColor: (c: string) => void;
  onMove: (d: number) => void; onCollapse: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const item = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-card disabled:opacity-40';
  const act = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div className="relative" ref={ref}>
      <Button size="icon-sm" variant="ghost" title="Opções da coluna" onClick={() => setOpen(!open)}><MoreHorizontal className="h-3.5 w-3.5" /></Button>
      {open && (
        <div className="absolute right-0 top-7 z-20 w-60 rounded-lg border border-border bg-bg2 p-1 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
          <button className={item} onClick={act(onRename)}><Pencil className="h-3.5 w-3.5" />Renomear</button>
          <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Tipo — a tarefa que entra fica…</p>
          {(Object.keys(KIND_LABEL) as TaskStatus[]).map((s) => (
            <button key={s} className={item} onClick={act(() => onKind(s))} title={KIND_HINT[s]}>
              <span className="w-3.5">{col.status === s && <Check className="h-3.5 w-3.5 text-primary" />}</span>{KIND_LABEL[s]}
            </button>
          ))}
          <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-muted">Cor</p>
          <div className="flex flex-wrap gap-1.5 px-2 pb-2">
            {COLORS.map((c) => <button key={c} onClick={act(() => onColor(c))} className={cn('h-5 w-5 rounded-full border-2', col.color === c ? 'border-fg' : 'border-transparent')} style={{ background: c }} aria-label={`Cor ${c}`} />)}
          </div>
          <div className="my-1 border-t border-border" />
          <button className={item} disabled={first} onClick={act(() => onMove(-1))}><ArrowLeft className="h-3.5 w-3.5" />Mover para a esquerda</button>
          <button className={item} disabled={last} onClick={act(() => onMove(1))}><ArrowRight className="h-3.5 w-3.5" />Mover para a direita</button>
          <button className={item} onClick={act(onCollapse)}><Minimize2 className="h-3.5 w-3.5" />Recolher coluna</button>
          <div className="my-1 border-t border-border" />
          <button className={cn(item, 'text-danger')} onClick={act(onDelete)}><Trash2 className="h-3.5 w-3.5" />Excluir coluna</button>
        </div>
      )}
    </div>
  );
}

function TaskCard({ t, cols, colId, contact, dragging, onDragStart, onDragEnd, onEdit, onRemove, onMove }: {
  t: Task; cols: TaskColumn[]; colId: string; contact?: { id: string; name: string; phone: string }; dragging: boolean;
  onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; onEdit: () => void; onRemove: () => void; onMove: (c: TaskColumn) => void;
}) {
  const [menu, setMenu] = useState(false);
  const open = t.status === 'pending' || t.status === 'in_progress';
  const overdue = open && !!t.dueAt && t.dueAt < new Date().toISOString();
  const today = open && !!t.dueAt && !overdue && t.dueAt <= endOfDay().toISOString();
  const firstOf = (s: TaskStatus) => cols.find((c) => c.status === s);
  const doneCol = firstOf('done');
  return (
    <article draggable onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onEdit}
      className={cn('group cursor-pointer rounded-lg border bg-card p-2.5 shadow-sm transition-all hover:border-muted/40 animate-fade-in',
        overdue ? 'border-danger/40' : 'border-border', dragging && 'opacity-40', !open && 'opacity-75')}>
      <div className="flex items-start gap-1.5">
        <GripVertical className="mt-0.5 h-3.5 w-3.5 shrink-0 cursor-grab text-muted/50 group-hover:text-muted" />
        <p className={cn('min-w-0 flex-1 text-[13px] font-medium leading-snug', t.status === 'done' && 'text-muted line-through')}>{t.title}</p>
        <Badge tone={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Badge>
      </div>
      {t.description && <p className="mt-1 line-clamp-2 pl-5 text-[11px] text-muted">{t.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 pl-5 text-[11px]">
        <span className={cn('flex items-center gap-1', overdue ? 'font-medium text-danger' : today ? 'text-warn' : 'text-muted')}>
          {overdue ? <AlertTriangle className="h-3 w-3" /> : <CalendarClock className="h-3 w-3" />}
          {t.dueAt ? fmtDateTime(t.dueAt) : 'Sem data'}{overdue && ' · atrasada'}
        </span>
        {t.value != null && <span className={cn('font-semibold tabular-nums', t.status === 'done' ? 'text-success' : 'text-fg')} title={t.paymentMethod ? PAYMENT_METHOD[t.paymentMethod] : 'Forma de pagamento não informada'}>{fmtBRL(t.value)}</span>}
        {t.category && <span className="rounded bg-bg2 px-1.5 py-px text-muted">{t.category}</span>}
        {contact && (
          <button className="flex min-w-0 items-center gap-1 text-muted hover:text-fg" onClick={(e) => { e.stopPropagation(); openContact(contact.id); }} title="Abrir contato">
            <Avatar name={contact.name} size={14} /><span className="truncate">{contact.name}</span>
          </button>
        )}
      </div>
      <div className={cn('mt-1.5 items-center gap-1 pl-5', menu ? 'flex' : 'hidden group-hover:flex')} onClick={(e) => e.stopPropagation()}>
        {t.status !== 'done' && doneCol && <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] text-success" onClick={() => onMove(doneCol)}>Concluir</Button>}
        {(t.status === 'done' || t.status === 'cancelled') && firstOf('pending') && <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" onClick={() => onMove(firstOf('pending')!)}>Reabrir</Button>}
        {contact && <Button size="icon-sm" variant="ghost" title="Abrir conversa no WhatsApp" onClick={() => messaging.send({ contact: contact as never, text: '' })}><MessageCircle className="h-3.5 w-3.5" /></Button>}
        <div className="relative ml-auto">
          <Button size="icon-sm" variant="ghost" title="Mover para…" onClick={() => setMenu(!menu)}><ChevronDown className="h-3.5 w-3.5" /></Button>
          {menu && (
            <div className="absolute right-0 top-7 z-10 w-44 rounded-lg border border-border bg-bg2 p-1 shadow-xl" onMouseLeave={() => setMenu(false)}>
              {cols.filter((c) => c.id !== colId).map((c) => (
                <button key={c.id} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-card" onClick={() => { setMenu(false); onMove(c); }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: c.color }} />{c.name}
                </button>
              ))}
            </div>
          )}
        </div>
        <Button size="icon-sm" variant="ghost" className="text-danger" title="Excluir" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></Button>
      </div>
    </article>
  );
}
