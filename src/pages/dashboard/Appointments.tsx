import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck, Plus, RefreshCw, Loader2, AlertTriangle, Bell, BellOff, Send,
  Pencil, Trash2, CheckCircle2, XCircle, UserX, Clock, Search, Wrench, Phone, X,
  ChevronLeft, ChevronRight, Columns3, List,
} from 'lucide-react';
import {
  APPOINTMENT_LIMITS, DEFAULT_APPOINTMENT_REMINDER_TEXT, addDays, endOfDay, startOfDay, formatPhone,
  type Page, type RAppointment, type RAppointmentInput, type RAppointmentStatus,
  type RCatalogItem, type RContact, type OutboundStatus,
} from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Switch, Textarea, useFeedback } from '@/ui/components/ui';
import { useAuthUser, useWaState, waCall } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';

/** Chamada às rotas de dados da API (passa pelo service worker). */
const api = <T,>(op: string, args?: unknown) => waCall<T>('data', { op, args });

type PeriodMode = 'all' | 'day' | 'week' | 'month' | 'custom';
type ViewMode = 'kanban' | 'list';
type ReminderFilter = 'all' | 'pending' | 'sent' | 'failed' | 'none';

const COLUMNS: { status: RAppointmentStatus; label: string; color: string; final?: boolean }[] = [
  { status: 'scheduled', label: 'Agendado', color: '#3B82F6' },
  { status: 'confirmed', label: 'Confirmado', color: '#22C55E' },
  { status: 'completed', label: 'Concluído', color: '#64748B', final: true },
  { status: 'no_show', label: 'Não compareceu', color: '#F59E0B', final: true },
  { status: 'canceled', label: 'Cancelado', color: '#EF4444', final: true },
];

const STATUS_UI: Record<RAppointmentStatus, { label: string; tone: 'blue' | 'green' | 'neutral' | 'red' | 'amber' }> = {
  scheduled: { label: 'Agendado', tone: 'blue' },
  confirmed: { label: 'Confirmado', tone: 'green' },
  completed: { label: 'Concluído', tone: 'neutral' },
  canceled: { label: 'Cancelado', tone: 'red' },
  no_show: { label: 'Não compareceu', tone: 'amber' },
};

const REMINDER_STATUS_UI: Record<OutboundStatus, { label: string; tone: 'blue' | 'amber' | 'green' | 'red' | 'neutral' }> = {
  pending: { label: 'Lembrete pendente', tone: 'blue' },
  processing: { label: 'Enviando lembrete…', tone: 'amber' },
  sent: { label: 'Lembrete enviado', tone: 'green' },
  failed: { label: 'Falha no lembrete', tone: 'red' },
  canceled: { label: 'Lembrete cancelado', tone: 'neutral' },
};

const REMINDER_VARS = ['{{primeiro_nome}}', '{{nome}}', '{{servico}}', '{{data}}', '{{hora}}', '{{data_hora}}'];

/** Date -> valor para <input type="datetime-local"> no fuso local do computador. */
function toLocalInput(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Date -> YYYY-MM-DD local. */
function toDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function startOfWeek(d: Date): Date {
  const x = startOfDay(d);
  x.setDate(x.getDate() - x.getDay()); // domingo
  return x;
}

function fmtDateTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function fmtShortDate(d: Date): string {
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

function defaultStartsAt(): string {
  const d = new Date(Date.now() + 2 * 60 * 60_000);
  d.setMinutes(0, 0, 0);
  return toLocalInput(d);
}

function periodBounds(mode: PeriodMode, anchor: Date, customFrom: string, customTo: string): { from?: string; to?: string; label: string } {
  if (mode === 'all') return { label: 'Todas as datas' };
  if (mode === 'day') {
    const a = startOfDay(anchor);
    const b = endOfDay(anchor);
    const label = a.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    return { from: a.toISOString(), to: b.toISOString(), label };
  }
  if (mode === 'week') {
    const a = startOfWeek(anchor);
    const b = endOfDay(addDays(a, 6));
    return { from: a.toISOString(), to: b.toISOString(), label: `${fmtShortDate(a)} – ${fmtShortDate(b)}/${b.getFullYear()}` };
  }
  if (mode === 'month') {
    const a = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 0, 0, 0, 0);
    const b = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 23, 59, 59, 999);
    const raw = a.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return { from: a.toISOString(), to: b.toISOString(), label: raw[0].toUpperCase() + raw.slice(1) };
  }
  const from = customFrom ? startOfDay(parseDateKey(customFrom)).toISOString() : undefined;
  const to = customTo ? endOfDay(parseDateKey(customTo)).toISOString() : undefined;
  return { from, to, label: 'Período personalizado' };
}

function isActiveStatus(s: RAppointmentStatus) {
  return s === 'scheduled' || s === 'confirmed';
}

export function Appointments() {
  const me = useAuthUser();
  const wa = useWaState();
  const { run, confirm, toast } = useFeedback();

  const [items, setItems] = useState<RAppointment[] | null>(null);
  const [contacts, setContacts] = useState<RContact[]>([]);
  const [catalog, setCatalog] = useState<RCatalogItem[]>([]);
  const [view, setView] = useState<ViewMode>(() => (localStorage.getItem('apptView') === 'list' ? 'list' : 'kanban'));
  const [period, setPeriod] = useState<PeriodMode>('week');
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [customFrom, setCustomFrom] = useState<string>(() => toDateKey(new Date()));
  const [customTo, setCustomTo] = useState<string>(() => toDateKey(addDays(new Date(), 7)));
  const [reminderFilter, setReminderFilter] = useState<ReminderFilter>('all');
  const [query, setQuery] = useState('');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<RAppointment | 'new' | undefined>();
  const [dragId, setDragId] = useState<string | null>(null);
  const [overCol, setOverCol] = useState<RAppointmentStatus | null>(null);
  const [collapsed, setCollapsed] = useState<Set<RAppointmentStatus>>(() => new Set(['canceled']));

  useEffect(() => { localStorage.setItem('apptView', view); }, [view]);

  const bounds = useMemo(() => periodBounds(period, anchor, customFrom, customTo), [period, anchor, customFrom, customTo]);
  const canUse = !!me && me.role !== 'admin';

  const load = useCallback(async () => {
    setErr('');
    setLoading(true);
    try {
      const [appts, ct, cat] = await Promise.all([
        api<Page<RAppointment>>('listAppointments', {
          limit: 200,
          ...(bounds.from ? { from: bounds.from } : {}),
          ...(bounds.to ? { to: bounds.to } : {}),
        }),
        api<Page<RContact>>('listContacts', { limit: 200 }).catch(() => ({ items: [] as RContact[], total: 0, limit: 200, offset: 0 })),
        api<RCatalogItem[]>('listCatalog').catch(() => [] as RCatalogItem[]),
      ]);
      setItems(appts.items);
      setContacts(ct.items);
      setCatalog(cat);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [bounds.from, bounds.to]);

  useEffect(() => { if (canUse) void load(); }, [canUse, load]);

  const shiftPeriod = (dir: -1 | 1) => {
    setAnchor((cur) => {
      const next = new Date(cur);
      if (period === 'day') next.setDate(next.getDate() + dir);
      else if (period === 'week') next.setDate(next.getDate() + dir * 7);
      else if (period === 'month') next.setMonth(next.getMonth() + dir);
      return next;
    });
  };

  const list = items ?? [];
  const filtered = useMemo(() => {
    const t = query.trim().toLowerCase();
    const digits = t.replace(/\D/g, '');
    return list.filter((a) => {
      if (reminderFilter === 'sent' && a.reminder.status !== 'sent') return false;
      if (reminderFilter === 'pending' && a.reminder.status !== 'pending' && a.reminder.status !== 'processing') return false;
      if (reminderFilter === 'failed' && a.reminder.status !== 'failed') return false;
      if (reminderFilter === 'none' && a.reminder.enabled) return false;
      if (t) {
        const hay = `${a.contact_name} ${a.service_name} ${a.notes ?? ''}`.toLowerCase();
        const phoneOk = !!digits && a.contact_phone.replace(/\D/g, '').includes(digits);
        if (!hay.includes(t) && !phoneOk && !a.contact_phone.includes(t)) return false;
      }
      return true;
    });
  }, [list, query, reminderFilter]);

  const grouped = useMemo(() => {
    const map = new Map<RAppointmentStatus, RAppointment[]>(COLUMNS.map((c) => [c.status, []]));
    for (const a of filtered) map.get(a.status)?.push(a);
    for (const c of COLUMNS) {
      const arr = map.get(c.status)!;
      arr.sort((a, b) => (c.final ? b.starts_at.localeCompare(a.starts_at) : a.starts_at.localeCompare(b.starts_at)));
    }
    return map;
  }, [filtered]);

  const stats = useMemo(() => ({
    total: list.length,
    sent: list.filter((a) => a.reminder.status === 'sent').length,
    pending: list.filter((a) => a.reminder.status === 'pending' || a.reminder.status === 'processing').length,
    failed: list.filter((a) => a.reminder.status === 'failed').length,
  }), [list]);

  if (me === undefined) return null;
  if (!me) return <div className="p-6"><Empty icon={CalendarCheck} title="Entre na extensão" text="Os agendamentos ficam no servidor da sua empresa. Faça login para gerenciar." /></div>;
  if (me.role === 'admin') return <div className="p-6"><Empty icon={CalendarCheck} title="Sem acesso" text="O administrador não possui agenda de serviços. Entre com um usuário dono ou atendente." /></div>;

  const replace = (upd: RAppointment) => {
    setItems((cur) => {
      if (!cur) return [upd];
      const next = cur.filter((x) => x.id !== upd.id);
      const inRange = (!bounds.from || upd.starts_at >= bounds.from) && (!bounds.to || upd.starts_at <= bounds.to);
      if (inRange) next.push(upd);
      return next.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    });
  };

  const setStatus = async (a: RAppointment, status: RAppointmentStatus) => {
    if (a.status === status) return;
    if (!isActiveStatus(a.status)) {
      toast('Agendamentos concluídos, cancelados ou marcados como falta não podem ser reabertos.', 'error');
      return;
    }
    await run(async () => {
      replace(await api<RAppointment>('updateAppointmentStatus', { id: a.id, status }));
    }, `Status alterado para “${STATUS_UI[status].label}”`);
  };

  const cancel = async (a: RAppointment) => {
    if (!(await confirm({
      title: `Cancelar agendamento de “${a.service_name}”?`,
      text: a.reminder.status === 'pending' ? 'O lembrete pendente no WhatsApp também será cancelado.' : undefined,
      danger: true,
      confirmLabel: 'Cancelar agendamento',
    }))) return;
    await run(async () => {
      replace(await api<RAppointment>('cancelAppointment', { id: a.id }));
    }, 'Agendamento cancelado');
  };

  const sendReminderNow = async (a: RAppointment) => {
    if (!(await confirm({
      title: `Enviar lembrete agora para ${a.contact_name}?`,
      text: 'A mensagem entrará imediatamente na fila de envio da API do WhatsApp.',
      confirmLabel: 'Enviar agora',
    }))) return;
    await run(async () => {
      replace(await api<RAppointment>('sendAppointmentReminderNow', { id: a.id }));
    }, 'Lembrete enfileirado para envio imediato');
  };

  const remove = async (a: RAppointment) => {
    if (!(await confirm({
      title: `Excluir agendamento de “${a.service_name}”?`,
      text: 'Esta ação remove o registro e cancela o lembrete pendente, se houver.',
      danger: true,
      confirmLabel: 'Excluir',
    }))) return;
    await run(async () => {
      await api('deleteAppointment', { id: a.id });
      setItems((cur) => cur?.filter((x) => x.id !== a.id) ?? cur);
    }, 'Agendamento excluído');
  };

  const toggleCollapse = (s: RAppointmentStatus) => {
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(s)) next.delete(s); else next.add(s);
      return next;
    });
  };

  const connected = wa?.status?.status === 'connected';
  const draggingAppt = dragId ? list.find((x) => x.id === dragId) : undefined;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="Agendamentos"
        subtitle={`${stats.total} no período · ${stats.sent} lembrete(s) enviado(s) · ${stats.pending} na fila${stats.failed ? ` · ${stats.failed} falha(s)` : ''}`}
      >
        <div className="flex rounded-md border border-border bg-bg2 p-0.5 text-xs">
          <button
            onClick={() => setView('kanban')}
            className={cn('inline-flex items-center gap-1 rounded px-2 py-1', view === 'kanban' ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg')}
            title="Visualização em quadro Kanban"
          >
            <Columns3 className="h-3.5 w-3.5" />Kanban
          </button>
          <button
            onClick={() => setView('list')}
            className={cn('inline-flex items-center gap-1 rounded px-2 py-1', view === 'list' ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg')}
            title="Visualização em lista"
          >
            <List className="h-3.5 w-3.5" />Lista
          </button>
        </div>
        <Button size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />Atualizar
        </Button>
        <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
          <Plus className="h-3.5 w-3.5" />Novo agendamento
        </Button>
      </PageHeader>

      <div className="space-y-2.5 px-6 pt-3">
        {err && (
          <Card className="flex items-center gap-2 border-danger/30 p-3 text-xs text-danger">
            <AlertTriangle className="h-4 w-4 shrink-0" />{err}
          </Card>
        )}
        {wa && !connected && (
          <Card className="flex items-start gap-2 border-warn/30 p-2.5 text-xs">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
            <span>O WhatsApp da empresa não está conectado. Os agendamentos ficam salvos, mas os lembretes só saem quando o número estiver conectado (tela WhatsApp).</span>
          </Card>
        )}

        {/* Linha 1: Filtro de período (Dia, Semana, Mês, Período, Todos) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1">
            {([['day', 'Dia'], ['week', 'Semana'], ['month', 'Mês'], ['custom', 'Datas'], ['all', 'Todos']] as [PeriodMode, string][]).map(([k, l]) => (
              <button
                key={k}
                onClick={() => setPeriod(k)}
                className={cn('rounded-md px-2.5 py-1 text-xs', period === k ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg')}
              >
                {l}
              </button>
            ))}
          </div>

          {(period === 'day' || period === 'week' || period === 'month') && (
            <div className="flex items-center gap-1 rounded-md border border-border bg-bg2 px-1 py-0.5 text-xs">
              <Button size="icon-sm" variant="ghost" onClick={() => shiftPeriod(-1)} title="Anterior"><ChevronLeft className="h-3.5 w-3.5" /></Button>
              <span className="min-w-[130px] text-center font-medium capitalize">{bounds.label}</span>
              <Button size="icon-sm" variant="ghost" onClick={() => shiftPeriod(1)} title="Próximo"><ChevronRight className="h-3.5 w-3.5" /></Button>
              <button onClick={() => setAnchor(new Date())} className="rounded px-2 py-0.5 text-[11px] text-primary hover:bg-card">Hoje</button>
              {period === 'day' && (
                <input
                  type="date"
                  value={toDateKey(anchor)}
                  onChange={(e) => { if (e.target.value) setAnchor(parseDateKey(e.target.value)); }}
                  className="h-6 rounded border border-border bg-bg px-1.5 text-[11px]"
                />
              )}
            </div>
          )}

          {period === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted">De</span>
              <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-7 rounded-md border border-border bg-bg2 px-2 text-xs" />
              <span className="text-muted">até</span>
              <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-7 rounded-md border border-border bg-bg2 px-2 text-xs" />
            </div>
          )}

          <div className="relative ml-auto min-w-[200px] w-60">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted" />
            <Input className="pl-8" placeholder="Buscar cliente ou serviço" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>

        {/* Linha 2: Filtro rápido por status do lembrete automático */}
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="mr-1 text-[11px] text-muted">Lembrete:</span>
          {([
            ['all', 'Todos', stats.total],
            ['sent', 'Enviados', stats.sent],
            ['pending', 'Pendentes', stats.pending],
            ['failed', 'Com falha', stats.failed],
            ['none', 'Sem lembrete', list.filter((a) => !a.reminder.enabled).length],
          ] as [ReminderFilter, string, number][]).map(([k, l, count]) => (
            <button
              key={k}
              onClick={() => setReminderFilter(k)}
              className={cn(
                'rounded-md px-2 py-1',
                reminderFilter === k ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg',
                k === 'sent' && count > 0 && reminderFilter !== k && 'text-success',
                k === 'failed' && count > 0 && reminderFilter !== k && 'text-danger',
              )}
            >
              {l} <span className="text-muted">{count}</span>
            </button>
          ))}
        </div>
      </div>

      {!items ? (
        <div className="flex items-center justify-center py-16 text-xs text-muted">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Carregando agendamentos…
        </div>
      ) : view === 'kanban' ? (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-6 py-4">
          {COLUMNS.map((col) => {
            const colItems = grouped.get(col.status) ?? [];
            const isOver = overCol === col.status;
            const canDrop = !!draggingAppt && isActiveStatus(draggingAppt.status) && draggingAppt.status !== col.status;
            const dropProps = {
              onDragOver: (e: React.DragEvent) => {
                if (canDrop) { e.preventDefault(); setOverCol(col.status); }
              },
              onDragLeave: (e: React.DragEvent) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverCol(null);
              },
              onDrop: (e: React.DragEvent) => {
                e.preventDefault();
                const id = dragId;
                setDragId(null);
                setOverCol(null);
                if (!id) return;
                const a = list.find((x) => x.id === id);
                if (a) void setStatus(a, col.status);
              },
            };

            if (collapsed.has(col.status)) {
              return (
                <button
                  key={col.status}
                  {...dropProps}
                  onClick={() => toggleCollapse(col.status)}
                  className={cn(
                    'flex w-10 shrink-0 flex-col items-center gap-2 rounded-xl border py-3 text-[11px] text-muted hover:text-fg',
                    isOver ? 'border-primary/60 bg-primary/[.05]' : 'border-border',
                  )}
                  title={`${col.label} — clique para abrir`}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                  <span className="h-2 w-2 rounded-full" style={{ background: col.color }} />
                  <span className="[writing-mode:vertical-rl]">{col.label} {colItems.length}</span>
                </button>
              );
            }

            return (
              <section
                key={col.status}
                {...dropProps}
                className={cn(
                  'flex min-h-0 w-[290px] shrink-0 flex-col rounded-xl border bg-bg2/60 transition-colors',
                  isOver ? 'border-primary/60 bg-primary/[.05]' : 'border-border',
                )}
              >
                <header
                  className="flex items-center gap-2 rounded-t-xl border-t-2 px-3 py-2.5"
                  style={{ borderTopColor: col.color }}
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: col.color }} />
                  <span className="text-[13px] font-semibold">{col.label}</span>
                  <span className="text-xs text-muted">{colItems.length}</span>
                  <span className="ml-auto flex items-center gap-0.5">
                    {col.status === 'scheduled' && (
                      <Button size="icon-sm" variant="ghost" title="Novo agendamento" onClick={() => setEditing('new')}>
                        <Plus className="h-3.5 w-3.5" />
                      </Button>
                    )}
                    <Button size="icon-sm" variant="ghost" title="Recolher coluna" onClick={() => toggleCollapse(col.status)}>
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </Button>
                  </span>
                </header>

                <div className="min-h-[120px] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {colItems.length === 0 && (
                    <p className="rounded-lg border border-dashed border-border py-6 text-center text-[11px] text-muted">
                      {canDrop ? 'Solte aqui' : 'Nenhum agendamento'}
                    </p>
                  )}
                  {colItems.map((a) => (
                    <KanbanCard
                      key={a.id}
                      a={a}
                      dragging={dragId === a.id}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', a.id);
                        e.dataTransfer.effectAllowed = 'move';
                        setDragId(a.id);
                      }}
                      onDragEnd={() => { setDragId(null); setOverCol(null); }}
                      onSendNow={() => sendReminderNow(a)}
                      onEdit={() => setEditing(a)}
                      onRemove={() => remove(a)}
                      onStatus={(s) => setStatus(a, s)}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="max-w-5xl min-h-0 flex-1 space-y-2 overflow-y-auto px-6 py-4">
          {filtered.length === 0 ? (
            <Empty
              icon={CalendarCheck}
              title="Nenhum agendamento encontrado"
              text="Ajuste os filtros de período/lembrete ou crie um novo agendamento."
              action={<Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Novo agendamento</Button>}
            />
          ) : (
            filtered.map((a) => {
              const st = STATUS_UI[a.status];
              const remSt = a.reminder.status ? REMINDER_STATUS_UI[a.reminder.status] : null;
              const active = isActiveStatus(a.status);
              return (
                <Card key={a.id} className="p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{a.service_name}</span>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {remSt ? (
                          <Badge tone={remSt.tone}><Bell className="h-3 w-3" />{remSt.label}</Badge>
                        ) : (
                          <Badge tone="neutral"><BellOff className="h-3 w-3" />Sem lembrete</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                        <span className="inline-flex items-center gap-1 font-medium text-fg/90">
                          <Clock className="h-3.5 w-3.5 text-primary" />{fmtDateTime(a.starts_at)} ({a.duration_minutes} min)
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="h-3 w-3" />{a.contact_name} · {formatPhone(a.contact_phone)}
                        </span>
                      </div>
                      {a.notes && <p className="text-xs text-muted">{a.notes}</p>}
                      {a.reminder.enabled && <ReminderBox a={a} />}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button size="sm" title="Enviar lembrete imediatamente pela API" onClick={() => sendReminderNow(a)}>
                        <Send className="h-3.5 w-3.5" />Lembrar agora
                      </Button>
                      {a.status === 'scheduled' && (
                        <Button size="sm" variant="ghost" onClick={() => setStatus(a, 'confirmed')}>
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" />Confirmar
                        </Button>
                      )}
                      {active && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setStatus(a, 'completed')}>
                            <Wrench className="h-3.5 w-3.5" />Concluir
                          </Button>
                          <Button size="icon-sm" variant="ghost" title="Marcar como falta" onClick={() => setStatus(a, 'no_show')}>
                            <UserX className="h-3.5 w-3.5 text-warn" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" title="Editar / reagendar" onClick={() => setEditing(a)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon-sm" variant="ghost" title="Cancelar agendamento" onClick={() => cancel(a)}>
                            <XCircle className="h-3.5 w-3.5 text-danger" />
                          </Button>
                        </>
                      )}
                      <Button size="icon-sm" variant="ghost" title="Excluir" onClick={() => remove(a)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted hover:text-danger" />
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {editing && (
        <AppointmentModal
          appointment={editing === 'new' ? undefined : editing}
          contacts={contacts}
          catalog={catalog}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => { replace(saved); setEditing(undefined); }}
        />
      )}
    </div>
  );
}

function KanbanCard({
  a,
  dragging,
  onDragStart,
  onDragEnd,
  onSendNow,
  onEdit,
  onRemove,
  onStatus,
}: {
  a: RAppointment;
  dragging: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onSendNow: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onStatus: (s: RAppointmentStatus) => void;
}) {
  const active = isActiveStatus(a.status);
  const remSt = a.reminder.status ? REMINDER_STATUS_UI[a.reminder.status] : null;
  return (
    <article
      draggable={active}
      onDragStart={active ? onDragStart : undefined}
      onDragEnd={active ? onDragEnd : undefined}
      className={cn(
        'group rounded-lg border border-border bg-card p-3 transition-colors hover:border-muted/40',
        active && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-semibold leading-snug">{a.service_name}</p>
        <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
          {active && (
            <Button size="icon-sm" variant="ghost" title="Editar / reagendar" onClick={onEdit}>
              <Pencil className="h-3 w-3" />
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" title="Excluir" onClick={onRemove}>
            <Trash2 className="h-3 w-3 text-muted hover:text-danger" />
          </Button>
        </div>
      </div>

      <p className="mt-1 truncate text-xs text-fg/90">{a.contact_name}</p>
      <p className="text-[11px] text-muted">{formatPhone(a.contact_phone)}</p>

      <div className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-primary">
        <Clock className="h-3 w-3 shrink-0" />
        <span>{fmtDateTime(a.starts_at)} · {a.duration_minutes} min</span>
      </div>

      {a.notes && <p className="mt-1.5 line-clamp-2 text-[11px] text-muted">{a.notes}</p>}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {remSt ? (
          <Badge tone={remSt.tone}>
            <Bell className="h-3 w-3" />
            {a.reminder.status === 'sent' && a.reminder.sent_at
              ? `Enviado ${fmtDateTime(a.reminder.sent_at)}`
              : a.reminder.status === 'pending' && a.reminder.send_at
                ? `Previsto ${fmtDateTime(a.reminder.send_at)}`
                : remSt.label}
          </Badge>
        ) : (
          <Badge tone="neutral"><BellOff className="h-3 w-3" />Sem lembrete</Badge>
        )}
      </div>

      {a.reminder.error && <p className="mt-1.5 text-[11px] text-danger">Erro: {a.reminder.error}</p>}

      <div className="mt-2.5 flex items-center gap-1 border-t border-border/70 pt-2">
        <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" title="Disparar lembrete agora pela API" onClick={onSendNow}>
          <Send className="h-3 w-3" />Lembrar agora
        </Button>
        {a.status === 'scheduled' && (
          <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-[11px] text-success" onClick={() => onStatus('confirmed')}>
            <CheckCircle2 className="h-3 w-3" />Confirmar
          </Button>
        )}
        {a.status === 'confirmed' && (
          <Button size="sm" variant="ghost" className="ml-auto h-7 px-2 text-[11px]" onClick={() => onStatus('completed')}>
            <Wrench className="h-3 w-3" />Concluir
          </Button>
        )}
      </div>
    </article>
  );
}

function ReminderBox({ a }: { a: RAppointment }) {
  return (
    <div className="space-y-0.5 rounded-md border border-border/80 bg-bg2/60 px-2.5 py-1.5 text-[11px] text-muted">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
        {a.reminder.send_at && (
          <span>
            Disparo previsto: <b className="text-fg/90">{fmtDateTime(a.reminder.send_at)}</b>
            {a.reminder.minutes_before != null ? ` (${a.reminder.minutes_before} min antes)` : ''}
          </span>
        )}
        {a.reminder.sent_at && <span className="text-success">Enviado em {fmtDateTime(a.reminder.sent_at)}</span>}
      </div>
      {a.reminder.message && <p className="truncate italic">“{a.reminder.message}”</p>}
      {a.reminder.error && <p className="text-danger">Erro: {a.reminder.error}</p>}
    </div>
  );
}

function AppointmentModal({
  appointment,
  contacts,
  catalog,
  onClose,
  onSaved,
}: {
  appointment?: RAppointment;
  contacts: RContact[];
  catalog: RCatalogItem[];
  onClose: () => void;
  onSaved: (a: RAppointment) => void;
}) {
  const { run } = useFeedback();
  const [saving, setSaving] = useState(false);

  const [contactId, setContactId] = useState(appointment?.contact_id ?? '');
  const [selectedContact, setSelectedContact] = useState<RContact | undefined>(() =>
    appointment?.contact_id
      ? contacts.find((c) => c.id === appointment.contact_id) ?? {
          id: appointment.contact_id,
          name: appointment.contact_name,
          phone: appointment.contact_phone,
          source: 'manual',
          tags: [],
          created_at: '',
          updated_at: '',
        }
      : undefined,
  );
  const [catalogItemId, setCatalogItemId] = useState(appointment?.catalog_item_id ?? '');
  const [serviceName, setServiceName] = useState(appointment?.service_name ?? '');
  const [notes, setNotes] = useState(appointment?.notes ?? '');
  const [startsAt, setStartsAt] = useState(appointment ? toLocalInput(appointment.starts_at) : defaultStartsAt());
  const [duration, setDuration] = useState(String(appointment?.duration_minutes ?? APPOINTMENT_LIMITS.default_duration));

  const [remEnabled, setRemEnabled] = useState(appointment ? appointment.reminder.enabled : true);
  const [remMode, setRemMode] = useState<'before' | 'exact'>(
    appointment?.reminder.enabled && appointment.reminder.minutes_before == null && appointment.reminder.send_at ? 'exact' : 'before',
  );
  const [remMinutes, setRemMinutes] = useState(String(appointment?.reminder.minutes_before ?? 60));
  const [remSendAt, setRemSendAt] = useState(appointment?.reminder.send_at ? toLocalInput(appointment.reminder.send_at) : '');
  const [remText, setRemText] = useState(appointment?.reminder.message || DEFAULT_APPOINTMENT_REMINDER_TEXT);

  const sortedCatalog = useMemo(() => {
    return [...catalog].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'service' ? -1 : 1;
      return a.position - b.position;
    });
  }, [catalog]);

  const onSelectCatalog = (id: string) => {
    setCatalogItemId(id);
    const it = catalog.find((c) => c.id === id);
    if (it) setServiceName(it.name);
  };

  const insertVar = (v: string) => setRemText((cur) => `${cur}${cur && !cur.endsWith(' ') ? ' ' : ''}${v}`);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactId || !startsAt) return;
    const startDate = new Date(startsAt);
    if (Number.isNaN(startDate.getTime())) return;

    const input: RAppointmentInput = {
      contact_id: contactId,
      catalog_item_id: catalogItemId || undefined,
      service_name: serviceName.trim() || undefined,
      notes: notes.trim() || undefined,
      starts_at: startDate.toISOString(),
      duration_minutes: Math.max(APPOINTMENT_LIMITS.min_duration, Math.min(APPOINTMENT_LIMITS.max_duration, Number(duration) || APPOINTMENT_LIMITS.default_duration)),
      reminder: remEnabled
        ? {
            enabled: true,
            ...(remMode === 'before'
              ? { minutes_before: Math.max(0, Number(remMinutes) || 0) }
              : { send_at: remSendAt ? new Date(remSendAt).toISOString() : undefined }),
            text: remText.trim() || undefined,
          }
        : { enabled: false },
    };

    setSaving(true);
    try {
      await run(async () => {
        const saved = appointment
          ? await api<RAppointment>('updateAppointment', { ...input, id: appointment.id })
          : await api<RAppointment>('createAppointment', input);
        onSaved(saved);
      }, appointment ? 'Agendamento atualizado' : 'Agendamento criado');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={appointment ? 'Editar agendamento' : 'Novo agendamento de serviço'} width={640}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cliente *">
            <ContactPicker
              contacts={contacts}
              selected={selectedContact}
              onSelect={(c) => {
                setSelectedContact(c);
                setContactId(c?.id ?? '');
              }}
            />
          </Field>

          <Field label="Item do catálogo (opcional)">
            <Select value={catalogItemId} onChange={(e) => onSelectCatalog(e.target.value)}>
              <option value="">— Nenhum (digitar serviço) —</option>
              {sortedCatalog.map((it) => (
                <option key={it.id} value={it.id}>
                  [{it.kind === 'service' ? 'Serviço' : 'Produto'}] {it.name}{it.price_label ? ` — ${it.price_label}` : ''}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Serviço *">
          <Input
            required={!catalogItemId}
            maxLength={APPOINTMENT_LIMITS.service_name}
            value={serviceName}
            onChange={(e) => setServiceName(e.target.value)}
            placeholder="Ex.: Corte masculino, Manutenção, Consulta…"
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label="Data e hora do atendimento *">
            <Input required type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>

          <Field label="Duração (min)">
            <Input
              type="number"
              min={APPOINTMENT_LIMITS.min_duration}
              max={APPOINTMENT_LIMITS.max_duration}
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </Field>
        </div>

        <div className="-mt-2 flex flex-wrap gap-1.5">
          {[30, 45, 60, 90, 120].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setDuration(String(m))}
              className={cn('rounded border px-2 py-0.5 text-[11px]', Number(duration) === m ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted hover:text-fg')}
            >
              {m} min
            </button>
          ))}
        </div>

        <Field label="Observações (opcional)">
          <Textarea rows={2} maxLength={APPOINTMENT_LIMITS.notes} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Detalhes do atendimento, preferências, endereço…" />
        </Field>

        <div className="space-y-3 rounded-lg border border-border bg-bg2/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <Bell className="h-3.5 w-3.5 text-primary" />Lembrete automático no WhatsApp
              </p>
              <p className="text-[11px] text-muted">O backend envia automaticamente no horário configurado.</p>
            </div>
            <Switch checked={remEnabled} onChange={setRemEnabled} />
          </div>

          {remEnabled && (
            <>
              <div className="flex gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRemMode('before')}
                  className={cn('rounded-md border px-2.5 py-1', remMode === 'before' ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted hover:text-fg')}
                >
                  Antecedência
                </button>
                <button
                  type="button"
                  onClick={() => setRemMode('exact')}
                  className={cn('rounded-md border px-2.5 py-1', remMode === 'exact' ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted hover:text-fg')}
                >
                  Data e hora exatas
                </button>
              </div>

              {remMode === 'before' ? (
                <div className="space-y-2">
                  <Field label="Enviar quantos minutos antes?">
                    <Input type="number" min={0} max={APPOINTMENT_LIMITS.max_reminder_minutes} value={remMinutes} onChange={(e) => setRemMinutes(e.target.value)} />
                  </Field>
                  <div className="flex flex-wrap gap-1.5">
                    {[[15, '15 min'], [30, '30 min'], [60, '1 hora'], [120, '2 horas'], [1440, '1 dia'], [2880, '2 dias']].map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setRemMinutes(String(val))}
                        className={cn('rounded border px-2 py-0.5 text-[11px]', Number(remMinutes) === val ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted hover:text-fg')}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <Field label="Data e hora do disparo do lembrete *">
                  <Input required type="datetime-local" value={remSendAt} onChange={(e) => setRemSendAt(e.target.value)} />
                </Field>
              )}

              <Field label="Mensagem do lembrete">
                <Textarea rows={3} value={remText} onChange={(e) => setRemText(e.target.value)} placeholder={DEFAULT_APPOINTMENT_REMINDER_TEXT} />
              </Field>
              <div className="-mt-1.5 flex flex-wrap gap-1.5">
                {REMINDER_VARS.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insertVar(v)}
                    className="rounded border border-border bg-bg px-1.5 py-0.5 text-[10px] text-muted hover:border-primary/50 hover:text-fg"
                  >
                    + {v}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" variant="primary" disabled={saving || !contactId}>
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {appointment ? 'Salvar alterações' : 'Agendar serviço'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ContactPicker({
  contacts,
  selected,
  onSelect,
}: {
  contacts: RContact[];
  selected?: RContact;
  onSelect: (c: RContact | undefined) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<RContact[] | null>(null);
  const [searching, setSearching] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const term = query.trim();
    if (!open || term.length < 2) {
      setRemote(null);
      setSearching(false);
      return;
    }
    let alive = true;
    const digits = term.replace(/\D/g, '');
    const apiTerm = digits.length >= 3 && /^[+\d\s()-]+$/.test(term) ? digits : term;
    setSearching(true);
    const timer = setTimeout(() => {
      api<Page<RContact>>('listContacts', { search: apiTerm, limit: 20 })
        .then((res) => { if (alive) setRemote(res.items); })
        .catch(() => { if (alive) setRemote(null); })
        .finally(() => { if (alive) setSearching(false); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [query, open]);

  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    const digits = term.replace(/\D/g, '');
    const pool = remote ?? contacts;
    if (!term) return pool.slice(0, 30);
    return pool.filter((c) => {
      if (c.name.toLowerCase().includes(term)) return true;
      if (c.whatsapp_name?.toLowerCase().includes(term)) return true;
      if (c.push_name?.toLowerCase().includes(term)) return true;
      if (digits && c.phone.replace(/\D/g, '').includes(digits)) return true;
      return c.phone.includes(term);
    }).slice(0, 30);
  }, [contacts, remote, query]);

  if (selected && !open) {
    return (
      <div className="flex h-8 items-center gap-2 rounded-md border border-border bg-bg2 px-2.5 text-xs">
        <div className="min-w-0 flex-1 truncate">
          <span className="font-medium text-fg">{selected.name}</span>
          <span className="ml-1.5 text-muted">{formatPhone(selected.phone)}</span>
        </div>
        <button
          type="button"
          title="Trocar cliente"
          onClick={() => { setQuery(''); setOpen(true); }}
          className="text-muted hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div ref={boxRef} className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
      <Input
        autoFocus={open && !!selected}
        className="pl-8 pr-7"
        placeholder="Buscar por nome ou número…"
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { setOpen(false); e.stopPropagation(); }
        }}
      />
      {searching && <Loader2 className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted" />}
      {!searching && selected && (
        <button
          type="button"
          title="Manter cliente selecionado"
          onClick={() => { setOpen(false); setQuery(''); }}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-fg"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}

      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-56 overflow-y-auto rounded-md border border-border bg-card py-1 shadow-lg">
          {results.length === 0 ? (
            <div className="px-3 py-2 text-xs text-muted">
              {searching ? 'Buscando clientes…' : 'Nenhum cliente encontrado.'}
            </div>
          ) : (
            results.map((c) => {
              const isSelected = selected?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { onSelect(c); setQuery(''); setOpen(false); }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-bg2',
                    isSelected && 'bg-primary/10 text-primary',
                  )}
                >
                  <span className="truncate font-medium">{c.name}</span>
                  <span className="shrink-0 text-[11px] text-muted">{formatPhone(c.phone)}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
