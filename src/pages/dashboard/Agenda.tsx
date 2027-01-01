import { useMemo, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Plus, ListTodo, Repeat } from 'lucide-react';
import { addDays, endOfDay, startOfDay, fmtTime, occurrencesUntil, recurrenceText, SCHEDULED_STATUS, type ScheduledMessage, type ScheduledStatus, type Task } from '@/core';
import { Button, Empty } from '@/ui/components/ui';
import { useContactMap, useScheduled, useTasks } from '@/ui/hooks/data';
import { ScheduledRow, TaskRow } from '@/ui/features/contact-detail';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { AutoSendBanner } from './AutoSendBanner';
import { GroupSchedules } from './GroupSchedules';
import { openContact } from './router';

type View = 'today' | 'tomorrow' | 'week' | 'month';

export function Agenda({ onNew }: { onNew: () => void }) {
  const msgs = useScheduled() ?? [];
  const tasks = useTasks() ?? [];
  const cmap = useContactMap();
  const [view, setView] = useState<View>('today');
  const [status, setStatus] = useState<ScheduledStatus | 'active' | 'all'>('active');
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const [day, setDay] = useState<Date | null>(null);

  const statusOk = (m: ScheduledMessage) => status === 'all' || (status === 'active' ? ['scheduled', 'sending', 'ready', 'awaiting_confirmation', 'paused'].includes(m.status) : m.status === status);
  const range = (): [Date, Date] => {
    const t = new Date();
    if (view === 'today') return [new Date(0), endOfDay(t)]; // inclui atrasadas
    if (view === 'tomorrow') return [startOfDay(addDays(t, 1)), endOfDay(addDays(t, 1))];
    return [startOfDay(t), endOfDay(addDays(t, 7))];
  };
  const inRange = (iso: string | undefined, [a, b]: [Date, Date]) => !!iso && iso >= a.toISOString() && iso <= b.toISOString();

  const listView = useMemo(() => {
    if (view === 'month') return null;
    const r = range();
    const ms = msgs.filter((m) => statusOk(m) && inRange(m.scheduledAt, r));
    const ts = tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && inRange(t.dueAt, r));
    const byDay = new Map<string, { msgs: ScheduledMessage[]; tasks: Task[] }>();
    const key = (iso: string) => { const d = new Date(iso); return iso < startOfDay().toISOString() ? 'Atrasados' : d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'short' }); };
    for (const m of ms.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))) { const k = key(m.scheduledAt); byDay.set(k, { msgs: [...(byDay.get(k)?.msgs ?? []), m], tasks: byDay.get(k)?.tasks ?? [] }); }
    for (const t of ts.sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))) { const k = key(t.dueAt!); byDay.set(k, { msgs: byDay.get(k)?.msgs ?? [], tasks: [...(byDay.get(k)?.tasks ?? []), t] }); }
    const entries = [...byDay.entries()];
    return entries.sort((a, b) => (a[0] === 'Atrasados' ? -1 : b[0] === 'Atrasados' ? 1 : 0));
  }, [msgs, tasks, view, status]);

  // calendário mensal
  const cells = useMemo(() => {
    const first = new Date(month);
    const start = addDays(first, -first.getDay());
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [month]);
  // próximas datas das repetições: ainda não existem na fila, aparecem só como previsão
  const upcoming = useMemo(() => {
    const byDay = new Map<string, { m: ScheduledMessage; at: string }[]>();
    if (view !== 'month' || (status !== 'active' && status !== 'all')) return byDay;
    const end = endOfDay(cells[cells.length - 1]);
    for (const m of msgs) {
      if (!m.recurrence || !['scheduled', 'sending', 'ready', 'awaiting_confirmation'].includes(m.status)) continue;
      for (const at of occurrencesUntil(m.recurrence, new Date(Math.max(Date.now(), new Date(m.scheduledAt).getTime())), end)) {
        const k = new Date(at).toDateString();
        byDay.set(k, [...(byDay.get(k) ?? []), { m, at }]);
      }
    }
    return byDay;
  }, [msgs, cells, view, status]);
  const dayItems = (d: Date) => {
    const a = startOfDay(d).toISOString(); const b = endOfDay(d).toISOString();
    return { msgs: msgs.filter((m) => statusOk(m) && m.scheduledAt >= a && m.scheduledAt <= b), tasks: tasks.filter((t) => t.status !== 'cancelled' && t.dueAt && t.dueAt >= a && t.dueAt <= b), next: upcoming.get(d.toDateString()) ?? [] };
  };

  return (
    <div>
      <PageHeader title="Agenda" subtitle="Mensagens agendadas e tarefas">
        <Button size="sm" variant="primary" onClick={onNew}><Plus className="h-3.5 w-3.5" />Agendar <span className="opacity-60">A</span></Button>
      </PageHeader>
      <div className="space-y-4 px-4 py-4 md:px-6">
        <AutoSendBanner />
        <div className="flex flex-wrap items-center gap-1">
          {([['today', 'Hoje'], ['tomorrow', 'Amanhã'], ['week', 'Próximos 7 dias'], ['month', 'Mês']] as [View, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setView(k)} className={cn('rounded-md px-2.5 py-1 text-xs', view === k ? 'bg-card font-medium' : 'text-muted hover:text-fg')}>{l}</button>
          ))}
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="ml-auto h-7 rounded-md border border-border bg-bg2 px-2 text-xs">
            <option value="active">Pendentes</option><option value="all">Todos os status</option>
            {Object.entries(SCHEDULED_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>

        {listView && (
          <div className="max-w-3xl space-y-5">
            {listView.length === 0 && <Empty icon={CalendarClock} title="Nada agendado neste período" action={<Button size="sm" onClick={onNew}>Agendar mensagem</Button>} />}
            {listView.map(([label, g]) => (
              <section key={label}>
                <h3 className={cn('mb-2 text-xs font-semibold capitalize', label === 'Atrasados' ? 'text-danger' : 'text-muted')}>{label}</h3>
                <div className="space-y-1.5">
                  {g.msgs.map((m) => <ScheduledRow key={m.id} m={m} showContact contactName={cmap.get(m.contactId)?.name} />)}
                  {g.tasks.map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} onEdit={() => t.contactId && openContact(t.contactId)} />)}
                </div>
              </section>
            ))}
          </div>
        )}

        <GroupSchedules />

        {view === 'month' && (
          <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
            <div className="rounded-xl border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-3 py-2">
                <Button size="icon-sm" variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="h-4 w-4" /></Button>
                <span className="text-sm font-medium">{(() => { const t = month.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); })()}</span>
                <Button size="icon-sm" variant="ghost" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="h-4 w-4" /></Button>
              </div>
              <div className="grid grid-cols-7 border-b border-border text-center text-[10px] uppercase tracking-wider text-muted">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => <div key={d} className="py-1.5">{d}</div>)}</div>
              <div className="grid grid-cols-7">
                {cells.map((d) => {
                  const it = dayItems(d);
                  const today = d.toDateString() === new Date().toDateString();
                  const other = d.getMonth() !== month.getMonth();
                  const selected = day?.toDateString() === d.toDateString();
                  return (
                    <button key={d.toISOString()} onClick={() => setDay(d)} className={cn('min-h-[78px] border-b border-r border-border/60 p-1.5 text-left align-top transition-colors hover:bg-bg2', other && 'opacity-40', selected && 'bg-primary/[.07]')}>
                      <span className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px]', today && 'bg-primary font-semibold text-white')}>{d.getDate()}</span>
                      <div className="mt-1 space-y-0.5">
                        {it.msgs.slice(0, 2).map((m) => <div key={m.id} className="truncate rounded bg-primary/15 px-1 text-[10px] text-primary">{fmtTime(m.scheduledAt)} {cmap.get(m.contactId)?.name.split(' ')[0]}</div>)}
                        {it.tasks.slice(0, 2).map((t) => <div key={t.id} className={cn('truncate rounded px-1 text-[10px]', t.status === 'done' ? 'bg-success/10 text-success line-through' : 'bg-warn/15 text-warn')}>{t.title}</div>)}
                        {it.next.slice(0, 2).map(({ m, at }) => <div key={m.id + at} title={`Previsto: ${recurrenceText(m.recurrence!)}`} className="flex items-center gap-0.5 truncate rounded border border-dashed border-primary/40 px-1 text-[10px] text-muted"><Repeat className="h-2.5 w-2.5 shrink-0" />{fmtTime(at)} {cmap.get(m.contactId)?.name.split(' ')[0]}</div>)}
                        {(() => { const hidden = [it.msgs, it.tasks, it.next].reduce((n, l) => n + Math.max(0, l.length - 2), 0); return hidden > 0 && <div className="text-[10px] text-muted">+{hidden}</div>; })()}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-muted">{day ? day.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'Selecione um dia'}</h3>
              {day && (() => { const it = dayItems(day); return it.msgs.length + it.tasks.length + it.next.length === 0 ? <Empty icon={ListTodo} title="Dia livre" /> : (
                <>{it.msgs.map((m) => <ScheduledRow key={m.id} m={m} showContact contactName={cmap.get(m.contactId)?.name} />)}{it.tasks.map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} />)}
                  {it.next.map(({ m, at }) => (
                    <div key={m.id + at} className="rounded-lg border border-dashed border-border p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted"><Repeat className="h-3 w-3" />Previsto<span className="truncate font-medium text-fg">{cmap.get(m.contactId)?.name}</span><span className="ml-auto">{fmtTime(at)}</span></div>
                      <p className="line-clamp-3 whitespace-pre-wrap text-[13px] text-muted">{m.content}</p>
                      <p className="mt-1 text-[11px] text-muted">{recurrenceText(m.recurrence!)}</p>
                    </div>
                  ))}</>
              ); })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
