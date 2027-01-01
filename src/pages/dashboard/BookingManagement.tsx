import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3, Calendar, CalendarCheck, CalendarOff, CheckCircle2, Clock, Copy, ExternalLink, ImagePlus,
  Loader2, MessageCircle, Bell, Pencil, Plus, RefreshCw, RotateCw, Trash2, X, XCircle, AlertTriangle, Play,
} from 'lucide-react';
import {
  fmtDateTime, formatPhone, mediaUrl,
  type RAppointment, type RAppointmentDashboard, type RAppointmentStatus, type RAvailableSlot,
  type RBookingBlock, type RBookingProfessional, type RBookingReminderRule, type RBookingService, type RBookingServiceImage,
  type RBookingSettings, type RBusinessHour, type RTemplate,
} from '@/core';
import { openBookingUrl, publicBookingUrl } from '@/config';
import { Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, SectionTitle, Select, Switch, Textarea, useFeedback } from '@/ui/components/ui';
import { waCall } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';

const api = <T,>(op: string, args?: unknown) => waCall<T>('data', { op, args });

export const ALL_STATUS_META: Record<RAppointmentStatus, { label: string; color: string; tone: 'blue' | 'green' | 'amber' | 'neutral' | 'red' }> = {
  scheduled: { label: 'Pendente', color: '#3B82F6', tone: 'blue' },
  confirmed: { label: 'Confirmado', color: '#22C55E', tone: 'green' },
  in_progress: { label: 'Em atendimento', color: '#F59E0B', tone: 'amber' },
  completed: { label: 'Concluído', color: '#10B981', tone: 'green' },
  canceled: { label: 'Cancelado', color: '#64748B', tone: 'neutral' },
  no_show: { label: 'Não compareceu', color: '#EF4444', tone: 'red' },
};

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const fmtBRL = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function parsePriceBRL(raw: string): number | null | undefined {
  let s = raw.replace(/R\$|\s/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined;
  return Math.round(Number(s) * 100);
}

function toDateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function minutesLabel(min: number) {
  if (min % 1440 === 0) return `${min / 1440} dia(s) antes`;
  if (min % 60 === 0) return `${min / 60} hora(s) antes`;
  return `${min} min antes`;
}

// =========================================================================
// 1. VISUALIZAÇÕES DE CALENDÁRIO (DIA / SEMANA / MÊS)
// =========================================================================

export function BookingCalendarView({
  mode,
  anchor,
  items,
  slots,
  onSelectAppointment,
  onPickSlot,
}: {
  mode: 'day' | 'week' | 'month';
  anchor: Date;
  items: RAppointment[];
  slots: RAvailableSlot[];
  onSelectAppointment: (a: RAppointment) => void;
  onPickSlot: (startsAt: string) => void;
}) {
  if (mode === 'day') {
    const dayKey = toDateKey(anchor);
    const dayItems = items
      .filter((a) => toDateKey(new Date(a.starts_at)) === dayKey)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return (
      <div className="grid gap-4 px-4 py-4 md:px-6 lg:grid-cols-[1fr_290px]">
        <Card className="p-4">
          <SectionTitle>Compromissos de {anchor.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' })} ({dayItems.length})</SectionTitle>
          {dayItems.length === 0 ? (
            <Empty icon={Calendar} title="Nenhum agendamento neste dia" text="Clique em um horário disponível ao lado ou em “Novo agendamento”." />
          ) : (
            <div className="space-y-2">
              {dayItems.map((a) => {
                const st = ALL_STATUS_META[a.status];
                const start = new Date(a.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                const end = new Date(a.ends_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelectAppointment(a)}
                    className="flex w-full items-center gap-3 rounded-lg border border-border bg-bg2 p-3 text-left transition hover:border-primary/50"
                  >
                    <span className="h-10 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: a.service_color || st.color }} />
                    <div className="w-24 shrink-0 text-xs">
                      <p className="font-bold">{start}</p>
                      <p className="text-[11px] text-muted">até {end}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-xs font-semibold">{a.service_name}</p>
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {a.source === 'public' && <Badge tone="blue">Online</Badge>}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-muted">
                        {a.contact_name} · {formatPhone(a.contact_phone)}
                        {a.professional_name ? ` · ${a.professional_name}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="h-fit p-4">
          <SectionTitle>Horários livres ({slots.length})</SectionTitle>
          <p className="mb-2 text-[11px] text-muted">Clique em um horário disponível para agendar rapidamente.</p>
          {slots.length === 0 ? (
            <p className="text-xs text-muted">Sem horários livres para os filtros selecionados neste dia.</p>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              {slots.map((sl) => (
                <button
                  key={sl.starts_at}
                  type="button"
                  onClick={() => onPickSlot(sl.starts_at)}
                  className="rounded-md border border-success/30 bg-success/10 py-1.5 text-xs font-semibold text-success hover:bg-success/20"
                >
                  {sl.label}
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (mode === 'week') {
    const startOfWeek = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay());
    const days = Array.from({ length: 7 }, (_, i) => new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + i));
    const todayKey = toDateKey(new Date());
    return (
      <div className="grid gap-2 px-4 py-4 sm:grid-cols-2 md:grid-cols-7 md:px-6">
        {days.map((d) => {
          const key = toDateKey(d);
          const dayItems = items
            .filter((a) => toDateKey(new Date(a.starts_at)) === key)
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
          return (
            <div key={key} className={cn('flex min-h-[110px] flex-col rounded-xl border bg-bg2/60 p-2 md:min-h-[260px]', key === todayKey ? 'border-primary/60' : 'border-border')}>
              <div className="mb-2 flex items-center justify-between border-b border-border pb-1.5 text-xs">
                <span className="font-semibold capitalize">{d.toLocaleDateString('pt-BR', { weekday: 'short' })}</span>
                <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-bold', key === todayKey ? 'bg-primary text-white' : 'text-muted')}>{d.getDate()}</span>
              </div>
              <div className="space-y-1.5">
                {dayItems.length === 0 && <p className="py-4 text-center text-[11px] text-muted/60">Livre</p>}
                {dayItems.map((a) => {
                  const st = ALL_STATUS_META[a.status];
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => onSelectAppointment(a)}
                      className="w-full rounded-md border border-border bg-card p-2 text-left text-[11px] transition hover:border-primary/50"
                      style={{ borderLeftWidth: 3, borderLeftColor: a.service_color || st.color }}
                    >
                      <p className="font-bold">{new Date(a.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · {a.service_name}</p>
                      <p className="truncate text-muted">{a.contact_name}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  // Modo Mês
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = toDateKey(new Date());
  const cells: (Date | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => new Date(year, month, i + 1))];

  return (
    <div className="px-3 py-4 md:px-6">
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted sm:gap-1.5">
        {WEEKDAYS.map((w) => <div key={w} className="py-1">{w.slice(0, 3)}</div>)}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((d, idx) => {
          if (!d) return <div key={`e-${idx}`} className="min-h-[68px] rounded-lg border border-border/30 bg-bg2/20 sm:min-h-[96px]" />;
          const key = toDateKey(d);
          const dayItems = items.filter((a) => toDateKey(new Date(a.starts_at)) === key);
          return (
            <div key={key} className={cn('min-h-[68px] rounded-lg border bg-bg2/60 p-1 sm:min-h-[96px] sm:p-1.5', key === todayKey ? 'border-primary/60' : 'border-border')}>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className={cn('font-bold', key === todayKey ? 'text-primary' : 'text-muted')}>{d.getDate()}</span>
                {dayItems.length > 0 && <span className="text-[10px] text-muted">{dayItems.length}</span>}
              </div>
              <div className="space-y-1">
                {dayItems.slice(0, 3).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onSelectAppointment(a)}
                    className="block w-full truncate rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-white hover:opacity-90"
                    style={{ backgroundColor: a.service_color || ALL_STATUS_META[a.status].color }}
                    title={`${new Date(a.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} ${a.service_name} — ${a.contact_name}`}
                  >
                    {new Date(a.starts_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} {a.contact_name}
                  </button>
                ))}
                {dayItems.length > 3 && <p className="text-[10px] text-muted">+{dayItems.length - 3} mais</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =========================================================================
// 2. MODAL DE DETALHE (6 STATUS, HISTÓRICO E LOG DE NOTIFICAÇÕES COM RETRY)
// =========================================================================

export function AppointmentDetailModal({
  appointmentId,
  onClose,
  onEdit,
  onChanged,
}: {
  appointmentId: string;
  onClose: () => void;
  onEdit: (a: RAppointment) => void;
  onChanged: () => void;
}) {
  const { run } = useFeedback();
  const [appt, setAppt] = useState<RAppointment | null>(null);
  const [note, setNote] = useState('');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const a = await api<RAppointment>('getAppointment', { id: appointmentId });
    setAppt(a);
  }, [appointmentId]);

  useEffect(() => { void load(); }, [load]);

  const changeStatus = (status: RAppointmentStatus) => run(async () => {
    const upd = await api<RAppointment>('updateAppointmentStatus', { id: appointmentId, status, note: note.trim() || undefined });
    setAppt(upd);
    setNote('');
    onChanged();
  }, `Status alterado para ${ALL_STATUS_META[status].label}`);

  const retryNotif = (notificationId: string) => run(async () => {
    setRetryingId(notificationId);
    try {
      const upd = await api<RAppointment>('retryAppointmentNotification', { id: appointmentId, notification_id: notificationId });
      setAppt(upd);
      onChanged();
    } finally {
      setRetryingId(null);
    }
  }, 'Notificação colocada novamente na fila');

  const sendNow = () => run(async () => {
    const upd = await api<RAppointment>('sendAppointmentReminderNow', { id: appointmentId });
    setAppt(upd);
    onChanged();
  }, 'Lembrete colocado na fila para envio imediato');

  const st = appt ? ALL_STATUS_META[appt.status] : null;
  const active = appt && (appt.status === 'scheduled' || appt.status === 'confirmed' || appt.status === 'in_progress');

  return (
    <Modal open onClose={onClose} title={appt ? `${appt.service_name} — ${appt.contact_name}` : 'Carregando agendamento…'} width={720}>
      {!appt || !st ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>
      ) : (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg2 p-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: appt.service_color || st.color }} />
                <span className="text-sm font-bold">{appt.service_name}</span>
                <Badge tone={st.tone}>{st.label}</Badge>
                {appt.source === 'public' && <Badge tone="blue">Link público</Badge>}
              </div>
              <p className="text-muted">
                {appt.contact_name} · {formatPhone(appt.contact_phone)}
                {appt.professional_name ? ` · Profissional: ${appt.professional_name}` : ''}
              </p>
              <p className="font-medium">
                {fmtDateTime(appt.starts_at)} – {new Date(appt.ends_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                {' '}({appt.duration_minutes} min{appt.buffer_minutes ? ` + ${appt.buffer_minutes} min preparação` : ''})
                {appt.price_cents != null ? ` · ${fmtBRL(appt.price_cents)}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {active && <Button size="sm" variant="outline" onClick={() => onEdit(appt)}><Pencil className="h-3.5 w-3.5" />Reagendar</Button>}
              <Button size="sm" variant="outline" onClick={sendNow}><Bell className="h-3.5 w-3.5" />Lembrar agora</Button>
              <a
                href={`https://wa.me/${appt.contact_phone}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-success/40 bg-success/10 px-2.5 text-xs font-medium text-success hover:bg-success/20"
              >
                <MessageCircle className="h-3.5 w-3.5" />WhatsApp
              </a>
            </div>
          </div>

          {appt.notes && (
            <div className="rounded-lg border border-border p-3">
              <p className="mb-1 font-semibold text-muted">Observações</p>
              <p className="whitespace-pre-wrap">{appt.notes}</p>
            </div>
          )}

          {/* Alteração de status */}
          {active && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="font-semibold">Atualizar status</p>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Observação opcional para o histórico (ex.: chegou no horário, remarcou…)" />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {appt.status !== 'confirmed' && <Button size="sm" variant="outline" onClick={() => changeStatus('confirmed')}><CheckCircle2 className="h-3.5 w-3.5 text-success" />Confirmar</Button>}
                {appt.status !== 'in_progress' && <Button size="sm" variant="outline" onClick={() => changeStatus('in_progress')}><Play className="h-3.5 w-3.5 text-warn" />Em atendimento</Button>}
                <Button size="sm" variant="primary" onClick={() => changeStatus('completed')}><CheckCircle2 className="h-3.5 w-3.5" />Concluir</Button>
                <Button size="sm" variant="outline" onClick={() => changeStatus('no_show')}><AlertTriangle className="h-3.5 w-3.5 text-danger" />Não compareceu</Button>
                <Button size="sm" variant="ghost" className="text-danger" onClick={() => changeStatus('canceled')}><XCircle className="h-3.5 w-3.5" />Cancelar</Button>
              </div>
            </div>
          )}

          {/* Log de notificações WhatsApp + retry */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 font-semibold"><Bell className="h-3.5 w-3.5 text-primary" />Notificações WhatsApp ({appt.notifications?.length ?? 0})</p>
            {!appt.notifications?.length ? (
              <p className="text-muted">Nenhuma notificação automática vinculada ainda.</p>
            ) : (
              <div className="divide-y divide-border/60">
                {appt.notifications.map((n) => (
                  <div key={n.id} className="flex items-start justify-between gap-2 py-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{n.kind === 'confirmation' ? 'Confirmação' : n.kind === 'cancellation' ? 'Cancelamento' : n.minutes_before ? `Lembrete (${minutesLabel(n.minutes_before)})` : 'Lembrete'}</Badge>
                        <Badge tone={n.status === 'sent' ? 'green' : n.status === 'failed' ? 'red' : n.status === 'canceled' ? 'neutral' : 'amber'}>
                          {n.status === 'sent' ? 'Enviada' : n.status === 'failed' ? 'Falhou' : n.status === 'canceled' ? 'Cancelada' : 'Agendada'}
                        </Badge>
                        <span className="text-[11px] text-muted">
                          {n.sent_at ? `Enviada em ${fmtDateTime(n.sent_at)}` : n.send_at ? `Prevista: ${fmtDateTime(n.send_at)}` : ''}
                        </span>
                      </div>
                      {n.error && <p className="text-[11px] text-danger">Erro: {n.error}</p>}
                    </div>
                    {n.status === 'failed' && (
                      <Button size="sm" variant="outline" loading={retryingId === n.id} onClick={() => retryNotif(n.id)}>
                        <RotateCw className="h-3 w-3" />Reenviar
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Histórico de alterações */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 font-semibold"><Clock className="h-3.5 w-3.5 text-primary" />Histórico de alterações</p>
            {!appt.history?.length ? (
              <p className="text-muted">Sem registros de alteração.</p>
            ) : (
              <div className="divide-y divide-border/60">
                {appt.history.map((h) => (
                  <div key={h.id} className="flex items-start justify-between gap-2 py-1.5">
                    <div>
                      <span className="font-medium">{h.actor_name || 'Sistema'}</span>{' '}
                      <span className="font-mono text-[11px] text-primary">
                        {h.from_status ? `${h.from_status} → ${h.to_status}` : h.to_status}
                      </span>
                      {h.note && <p className="text-[11px] text-muted">{h.note}</p>}
                    </div>
                    <span className="shrink-0 text-[11px] text-muted">{fmtDateTime(h.created_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// =========================================================================
// 3. DASHBOARD DE AGENDAMENTOS
// =========================================================================

export function BookingDashboardPanel() {
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [data, setData] = useState<RAppointmentDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const now = new Date();
      const from = range === 'all' ? undefined : new Date(now.getTime() - (range === '7d' ? 7 : range === '30d' ? 30 : 90) * 86400_000).toISOString();
      setData(await api<RAppointmentDashboard>('appointmentDashboard', { from }));
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {([['7d', '7 dias'], ['30d', '30 dias'], ['90d', '90 dias'], ['all', 'Todo período']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setRange(k)} className={cn('rounded-md px-2.5 py-1 text-xs', range === k ? 'bg-card font-semibold text-fg' : 'text-muted hover:text-fg')}>{l}</button>
          ))}
        </div>
        <Button size="sm" variant="ghost" onClick={load}><RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />Atualizar</Button>
      </div>

      {!data ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando indicadores…</div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <KpiCard label="Hoje" value={String(data.today_count)} tone="text-primary" />
            <KpiCard label="Próximos" value={String(data.upcoming_count)} tone="text-fg" />
            <KpiCard label="Concluídos" value={String(data.completed_count)} tone="text-success" />
            <KpiCard label="Cancelados" value={String(data.canceled_count)} tone="text-muted" />
            <KpiCard label="Não compareceu" value={String(data.no_show_count)} tone="text-danger" />
            <KpiCard label="Comparecimento" value={`${data.attendance_rate.toFixed(1)}%`} tone="text-success" />
          </div>

          <Card className="p-4">
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
              <BarChart3 className="h-4 w-4 text-primary" />Agendamentos por serviço
            </h3>
            {data.by_service.length === 0 ? (
              <p className="text-xs text-muted">Nenhum agendamento no período selecionado.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-[11px] text-muted">
                    <tr><th className="py-2">Serviço</th><th className="py-2">Total</th><th className="py-2">Concluídos</th><th className="py-2 text-right">Faturamento (concluídos)</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.by_service.map((s) => (
                      <tr key={s.service_name}>
                        <td className="py-2 font-medium">{s.service_name}</td>
                        <td className="py-2">{s.count}</td>
                        <td className="py-2 text-success">{s.completed}</td>
                        <td className="py-2 text-right font-semibold">{s.revenue_cents > 0 ? fmtBRL(s.revenue_cents) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <Card className="p-3.5">
      <p className="text-[11px] text-muted">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone)}>{value}</p>
    </Card>
  );
}

// =========================================================================
// 4. GERENCIAMENTO DE SERVIÇOS
// =========================================================================

export function BookingServicesPanel({
  services,
  canEdit,
  onChanged,
}: {
  services: RBookingService[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { run, confirm } = useFeedback();
  const [editing, setEditing] = useState<RBookingService | 'new' | undefined>();

  const remove = async (s: RBookingService) => {
    if (!(await confirm({ title: `Excluir serviço “${s.name}”?`, danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => { await api('deleteBookingService', { id: s.id }); onChanged(); }, 'Serviço excluído');
  };

  const toggleActive = (s: RBookingService, active: boolean) => run(async () => {
    await api('updateBookingService', {
      id: s.id, name: s.name, description: s.description, duration_minutes: s.duration_minutes,
      buffer_minutes: s.buffer_minutes, price_cents: s.price_cents, color: s.color, active,
    });
    onChanged();
  }, active ? 'Serviço ativado' : 'Serviço desativado');

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-4 md:px-6">
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted">Cadastre os serviços com duração, tempo de preparação após o atendimento e cor na agenda.</p>
        {canEdit && <Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Novo serviço</Button>}
      </div>

      {services.length === 0 ? (
        <Empty
          icon={CalendarCheck}
          title="Nenhum serviço cadastrado"
          text="Ex.: Corte de cabelo (30 min), Barba (20 min), Corte + barba (50 min)."
          action={canEdit ? <Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Cadastrar primeiro serviço</Button> : undefined}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {services.map((s) => {
            const imgs = s.images ?? [];
            const thumb = imgs[0];
            return (
              <Card key={s.id} className={cn('p-4', !s.active && 'opacity-65')}>
                <div className="flex items-start gap-3">
                  {thumb ? (
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-border bg-bg2">
                      <img src={mediaUrl(thumb.url)} alt={thumb.alt_text || s.name} className="h-full w-full object-cover" />
                      {imgs.length > 1 && (
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 text-[10px] font-semibold text-white">
                          +{imgs.length - 1}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="mt-1 h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {thumb && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />}
                      <p className="text-[13px] font-semibold">{s.name}</p>
                      {s.price_label && <Badge tone="green">{s.price_label}</Badge>}
                      <Badge tone="neutral">{s.duration_minutes} min</Badge>
                      {s.buffer_minutes > 0 && <Badge tone="amber">+{s.buffer_minutes} min prep.</Badge>}
                    </div>
                    {s.description && <p className="mt-1 text-xs text-muted">{s.description}</p>}
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <Switch checked={s.active} onChange={(v) => toggleActive(s, v)} />
                      <Button size="icon-sm" variant="ghost" onClick={() => setEditing(s)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" onClick={() => remove(s)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editing && (
        <ServiceEditorModal
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
          onSaved={() => { setEditing(undefined); onChanged(); }}
          onImagesChanged={onChanged}
        />
      )}
    </div>
  );
}

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Falha ao ler imagem'));
    reader.readAsDataURL(file);
  });

function ServiceEditorModal({
  initial,
  onClose,
  onSaved,
  onImagesChanged,
}: {
  initial?: RBookingService;
  onClose: () => void;
  onSaved: () => void;
  onImagesChanged: () => void;
}) {
  const { run, toast } = useFeedback();
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [duration, setDuration] = useState(String(initial?.duration_minutes ?? 30));
  const [buffer, setBuffer] = useState(String(initial?.buffer_minutes ?? 0));
  const [price, setPrice] = useState(initial?.price_cents != null ? (initial.price_cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '');
  const [color, setColor] = useState(initial?.color ?? '#3B82F6');
  const [active, setActive] = useState(initial?.active ?? true);

  const [images, setImages] = useState<RBookingServiceImage[]>(initial?.images ?? []);
  const [pendingFiles, setPendingFiles] = useState<{ dataUrl: string; filename: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const totalPhotos = images.length + pendingFiles.length;
  const parsedPrice = parsePriceBRL(price);

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = Math.max(0, 8 - totalPhotos);
    if (remaining === 0) {
      toast('Limite de 8 fotos por serviço atingido.', 'error');
      return;
    }
    const chosen = Array.from(files).slice(0, remaining);
    for (const f of chosen) {
      if (f.size > 5 * 1024 * 1024) {
        toast(`"${f.name}" excede o limite de 5 MB.`, 'error');
        return;
      }
    }

    if (initial) {
      setUploading(true);
      try {
        await run(async () => {
          const added: RBookingServiceImage[] = [];
          for (const f of chosen) {
            const data_url = await fileToDataUrl(f);
            const img = await api<RBookingServiceImage>('uploadBookingServiceImage', {
              service_id: initial.id,
              data_url,
              filename: f.name,
            });
            added.push(img);
          }
          setImages((cur) => [...cur, ...added]);
          onImagesChanged();
        }, chosen.length > 1 ? `${chosen.length} fotos adicionadas` : 'Foto adicionada');
      } finally {
        setUploading(false);
      }
    } else {
      const queued: { dataUrl: string; filename: string }[] = [];
      for (const f of chosen) {
        queued.push({ dataUrl: await fileToDataUrl(f), filename: f.name });
      }
      setPendingFiles((cur) => [...cur, ...queued]);
    }
  };

  const removeSavedImage = (img: RBookingServiceImage) => {
    if (!initial) return;
    void run(async () => {
      await api('deleteBookingServiceImage', { service_id: initial.id, image_id: img.id });
      setImages((cur) => cur.filter((x) => x.id !== img.id));
      onImagesChanged();
    }, 'Foto removida');
  };

  const save = async () => {
    setSaving(true);
    try {
      await run(async () => {
        const payload = {
          name: name.trim(),
          description: description.trim(),
          duration_minutes: Math.max(5, Math.min(1440, Number(duration) || 30)),
          buffer_minutes: Math.max(0, Math.min(480, Number(buffer) || 0)),
          price_cents: parsedPrice ?? null,
          color,
          active,
        };
        if (initial) {
          await api('updateBookingService', { ...payload, id: initial.id });
        } else {
          const created = await api<RBookingService>('createBookingService', payload);
          for (const pf of pendingFiles) {
            await api<RBookingServiceImage>('uploadBookingServiceImage', {
              service_id: created.id,
              data_url: pf.dataUrl,
              filename: pf.filename,
            });
          }
        }
        onSaved();
      }, initial ? 'Serviço atualizado' : 'Serviço criado');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={initial ? 'Editar serviço' : 'Novo serviço de agendamento'} width={580}>
      <div className="space-y-3">
        <Field label="Nome do serviço *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Corte + barba" autoFocus /></Field>
        <Field label="Descrição"><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Detalhes exibidos para o cliente no link de agendamento…" /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Duração (min) *"><Input type="number" min={5} max={1440} value={duration} onChange={(e) => setDuration(e.target.value)} /></Field>
          <Field label="Preparação pós (min)" hint="Intervalo livre após"><Input type="number" min={0} max={480} value={buffer} onChange={(e) => setBuffer(e.target.value)} /></Field>
          <Field label="Preço (R$ opc.)" hint={parsedPrice === undefined ? 'Ex.: 45,00' : undefined}><Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="45,00" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cor na agenda">
            <div className="flex items-center gap-2">
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent" />
              <Input value={color} onChange={(e) => setColor(e.target.value)} />
            </div>
          </Field>
          <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
            <span>Serviço ativo</span>
            <Switch checked={active} onChange={setActive} />
          </div>
        </div>

        {/* Fotos do serviço */}
        <div className="space-y-2 rounded-lg border border-border bg-bg2/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold">Fotos do serviço ({totalPhotos}/8)</p>
              <p className="text-[11px] text-muted">Exibidas no link público para o cliente entender melhor o serviço antes de agendar.</p>
            </div>
            <label className={cn(
              'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium hover:border-primary/50',
              (uploading || totalPhotos >= 8) && 'pointer-events-none opacity-50',
            )}>
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5 text-primary" />}
              Adicionar fotos
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => { void handlePickFiles(e.target.files); e.target.value = ''; }}
              />
            </label>
          </div>

          {totalPhotos > 0 && (
            <div className="grid grid-cols-3 gap-2 pt-1 sm:grid-cols-4">
              {images.map((img, idx) => (
                <div key={img.id} className="group relative aspect-square overflow-hidden rounded-lg border border-border bg-bg">
                  <img src={mediaUrl(img.url)} alt={img.alt_text || name} className="h-full w-full object-cover" />
                  {idx === 0 && (
                    <span className="absolute left-1 top-1 rounded bg-primary/90 px-1.5 py-0.5 text-[9px] font-semibold text-white">Capa</span>
                  )}
                  <button
                    type="button"
                    onClick={() => removeSavedImage(img)}
                    title="Remover foto"
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white opacity-90 hover:bg-danger"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {pendingFiles.map((pf, idx) => (
                <div key={`${pf.filename}-${idx}`} className="group relative aspect-square overflow-hidden rounded-lg border border-dashed border-primary/50 bg-bg">
                  <img src={pf.dataUrl} alt={pf.filename} className="h-full w-full object-cover" />
                  {images.length === 0 && idx === 0 && (
                    <span className="absolute left-1 top-1 rounded bg-primary/90 px-1.5 py-0.5 text-[9px] font-semibold text-white">Capa</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setPendingFiles((cur) => cur.filter((_, i) => i !== idx))}
                    title="Remover foto"
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white opacity-90 hover:bg-danger"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={saving} disabled={!name.trim() || parsedPrice === undefined || uploading} onClick={save}>Salvar</Button>
        </div>
      </div>
    </Modal>
  );
}

// =========================================================================
// 5. DISPONIBILIDADE, LINK PÚBLICO, PROFISSIONAIS E BLOQUEIOS/FERIADOS
// =========================================================================

export function BookingAvailabilityPanel({
  settings,
  professionals,
  blocks,
  canEdit,
  onChanged,
}: {
  settings: RBookingSettings;
  professionals: RBookingProfessional[];
  blocks: RBookingBlock[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { run, confirm, toast } = useFeedback();
  const [form, setForm] = useState<RBookingSettings>(settings);
  const [editingProf, setEditingProf] = useState<RBookingProfessional | 'new' | undefined>();
  const [blockOpen, setBlockOpen] = useState(false);

  useEffect(() => { setForm(settings); }, [settings]);

  const pubUrl = publicBookingUrl(form.slug);
  const openUrl = openBookingUrl(form.slug);

  const saveSettings = () => run(async () => {
    await api('updateBookingSettings', form);
    onChanged();
  }, 'Configurações de disponibilidade salvas');

  const copyLink = async () => {
    if (!pubUrl) {
      toast('Configure VITE_STORE_URL para copiar o link público web.', 'error');
      return;
    }
    await navigator.clipboard.writeText(pubUrl);
    toast('Link de agendamento copiado!');
  };

  const removeProf = async (p: RBookingProfessional) => {
    if (!(await confirm({ title: `Excluir profissional “${p.name}”?`, danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => { await api('deleteBookingProfessional', { id: p.id }); onChanged(); }, 'Profissional excluído');
  };

  const removeBlock = (id: string) => run(async () => { await api('deleteBookingBlock', { id }); onChanged(); }, 'Bloqueio removido');

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Link Público & Regras Gerais */}
        <Card className="space-y-3 p-4">
          <SectionTitle action={<Switch checked={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} />}>
            Link público de agendamento
          </SectionTitle>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-mono text-primary">{pubUrl ?? `/agendar/${form.slug}`}</span>
            <Button size="sm" variant="outline" onClick={copyLink}><Copy className="h-3.5 w-3.5" />Copiar</Button>
            <a href={openUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-card">
              <ExternalLink className="h-3.5 w-3.5" />Abrir
            </a>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome exibido na página"><Input value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} disabled={!canEdit} /></Field>
            <Field label="Slug do link (/agendar/…)"><Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} disabled={!canEdit} /></Field>
          </div>
          <Field label="Descrição / orientações"><Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} disabled={!canEdit} /></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Antecedência mín. (min)"><Input type="number" min={0} value={form.min_advance_minutes} onChange={(e) => setForm({ ...form, min_advance_minutes: Number(e.target.value) || 0 })} disabled={!canEdit} /></Field>
            <Field label="Limite futuro (dias)"><Input type="number" min={1} max={365} value={form.max_advance_days} onChange={(e) => setForm({ ...form, max_advance_days: Number(e.target.value) || 60 })} disabled={!canEdit} /></Field>
            <Field label="Grade de horários (min)"><Input type="number" min={5} max={120} value={form.slot_interval_minutes} onChange={(e) => setForm({ ...form, slot_interval_minutes: Number(e.target.value) || 15 })} disabled={!canEdit} /></Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Fuso horário (IANA)"><Input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} disabled={!canEdit} /></Field>
            <Field label="Cor principal">
              <div className="flex items-center gap-2">
                <input type="color" value={form.theme_color} onChange={(e) => setForm({ ...form, theme_color: e.target.value })} disabled={!canEdit} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent" />
                <Input value={form.theme_color} onChange={(e) => setForm({ ...form, theme_color: e.target.value })} disabled={!canEdit} />
              </div>
            </Field>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
            <span>Confirmar agendamentos públicos automaticamente</span>
            <Switch checked={form.auto_confirm} onChange={(v) => setForm({ ...form, auto_confirm: v })} />
          </div>
          {canEdit && (
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={saveSettings}>Salvar configurações</Button>
            </div>
          )}
        </Card>

        {/* Horário de funcionamento e almoço */}
        <Card className="space-y-3 p-4">
          <SectionTitle>Horário de funcionamento e intervalos</SectionTitle>
          <p className="text-[11px] text-muted">Adicione 2 turnos no mesmo dia para criar pausa de almoço (ex.: 08:00–12:00 e 13:00–18:00).</p>
          <WeeklyHoursEditor
            hours={form.weekly_hours}
            disabled={!canEdit}
            onChange={(weekly_hours) => setForm({ ...form, weekly_hours })}
          />
          {canEdit && (
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={saveSettings}>Salvar horários</Button>
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Profissionais */}
        <Card className="space-y-3 p-4">
          <SectionTitle action={canEdit ? <Button size="sm" variant="primary" onClick={() => setEditingProf('new')}><Plus className="h-3.5 w-3.5" />Profissional</Button> : undefined}>
            Profissionais / Atendentes ({professionals.length})
          </SectionTitle>
          {professionals.length === 0 ? (
            <p className="text-xs text-muted">Nenhum profissional cadastrado (a agenda usa disponibilidade única da empresa).</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {professionals.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{p.name} {p.role_label && <span className="font-normal text-muted">· {p.role_label}</span>}</p>
                      <p className="text-[11px] text-muted">{p.use_company_hours ? 'Usa horário da empresa' : `Horário próprio (${p.weekly_hours.length} turnos)`} · {p.active ? 'Ativo' : 'Inativo'}</p>
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex gap-1">
                      <Button size="icon-sm" variant="ghost" onClick={() => setEditingProf(p)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" onClick={() => removeProf(p)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Bloqueios, Folgas e Feriados */}
        <Card className="space-y-3 p-4">
          <SectionTitle action={canEdit ? <Button size="sm" variant="outline" onClick={() => setBlockOpen(true)}><CalendarOff className="h-3.5 w-3.5" />Adicionar bloqueio</Button> : undefined}>
            Feriados, folgas e bloqueios ({blocks.length})
          </SectionTitle>
          {blocks.length === 0 ? (
            <p className="text-xs text-muted">Nenhum feriado, folga ou bloqueio manual cadastrado.</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {blocks.map((b) => {
                const prof = b.professional_id ? professionals.find((p) => p.id === b.professional_id) : null;
                return (
                  <div key={b.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <Badge tone={b.kind === 'holiday' ? 'red' : b.kind === 'day_off' ? 'amber' : 'neutral'}>
                          {b.kind === 'holiday' ? 'Feriado' : b.kind === 'day_off' ? 'Folga' : 'Bloqueio'}
                        </Badge>
                        <span className="truncate font-medium">{b.title || 'Período bloqueado'}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {fmtDateTime(b.starts_at)} até {fmtDateTime(b.ends_at)} · {prof ? prof.name : 'Toda a empresa'}
                      </p>
                    </div>
                    {canEdit && <Button size="icon-sm" variant="ghost" onClick={() => removeBlock(b.id)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {editingProf && (
        <ProfessionalEditorModal
          initial={editingProf === 'new' ? undefined : editingProf}
          onClose={() => setEditingProf(undefined)}
          onSaved={() => { setEditingProf(undefined); onChanged(); }}
        />
      )}
      {blockOpen && (
        <BlockEditorModal
          professionals={professionals}
          onClose={() => setBlockOpen(false)}
          onSaved={() => { setBlockOpen(false); onChanged(); }}
        />
      )}
    </div>
  );
}

function WeeklyHoursEditor({ hours, disabled, onChange }: { hours: RBusinessHour[]; disabled?: boolean; onChange: (h: RBusinessHour[]) => void }) {
  const byDay = (d: number) => hours.map((h, i) => ({ ...h, i })).filter((h) => h.weekday === d);
  const toggleDay = (d: number, on: boolean) =>
    onChange(on ? [...hours, { weekday: d, start: '08:00', end: '12:00' }, { weekday: d, start: '13:00', end: '18:00' }] : hours.filter((h) => h.weekday !== d));
  const set = (i: number, p: Partial<RBusinessHour>) => onChange(hours.map((h, j) => (j === i ? { ...h, ...p } : h)));

  return (
    <div className="space-y-1.5">
      {WEEKDAYS.map((label, d) => {
        const items = byDay(d);
        return (
          <div key={d} className="flex flex-wrap items-start gap-2 text-xs sm:flex-nowrap">
            <label className="flex w-24 shrink-0 items-center gap-1.5 pt-1">
              <Checkbox checked={items.length > 0} onChange={(v) => !disabled && toggleDay(d, v)} />
              {label}
            </label>
            <div className="flex-1 space-y-1">
              {items.length === 0 && <p className="pt-1 text-muted">Fechado</p>}
              {items.map((h) => (
                <div key={h.i} className="flex items-center gap-1">
                  <Input type="time" disabled={disabled} className="h-7 w-[92px]" value={h.start} onChange={(e) => set(h.i, { start: e.target.value })} />
                  <span className="text-muted">–</span>
                  <Input type="time" disabled={disabled} className="h-7 w-[92px]" value={h.end === '24:00' ? '23:59' : h.end} onChange={(e) => set(h.i, { end: e.target.value })} />
                  {!disabled && <Button size="icon-sm" variant="ghost" onClick={() => onChange(hours.filter((_, j) => j !== h.i))}><Trash2 className="h-3 w-3" /></Button>}
                </div>
              ))}
              {!disabled && items.length > 0 && items.length < 4 && (
                <button type="button" className="text-[11px] text-primary hover:underline" onClick={() => onChange([...hours, { weekday: d, start: '13:00', end: '18:00' }])}>
                  + turno
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ProfessionalEditorModal({ initial, onClose, onSaved }: { initial?: RBookingProfessional; onClose: () => void; onSaved: () => void }) {
  const { run } = useFeedback();
  const [name, setName] = useState(initial?.name ?? '');
  const [roleLabel, setRoleLabel] = useState(initial?.role_label ?? '');
  const [color, setColor] = useState(initial?.color ?? '#10B981');
  const [active, setActive] = useState(initial?.active ?? true);
  const [useCompanyHours, setUseCompanyHours] = useState(initial?.use_company_hours ?? true);
  const [hours, setHours] = useState<RBusinessHour[]>(initial?.weekly_hours ?? []);

  const save = () => run(async () => {
    const payload = { name: name.trim(), role_label: roleLabel.trim(), color, active, use_company_hours: useCompanyHours, weekly_hours: useCompanyHours ? [] : hours };
    if (initial) await api('updateBookingProfessional', { ...payload, id: initial.id });
    else await api('createBookingProfessional', payload);
    onSaved();
  }, initial ? 'Profissional atualizado' : 'Profissional cadastrado');

  return (
    <Modal open onClose={onClose} title={initial ? 'Editar profissional' : 'Novo profissional'} width={560}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Lucas Barber" autoFocus /></Field>
          <Field label="Especialidade / cargo"><Input value={roleLabel} onChange={(e) => setRoleLabel(e.target.value)} placeholder="Ex.: Barbeiro, Esteticista…" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cor na agenda">
            <div className="flex items-center gap-2">
              <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent" />
              <Input value={color} onChange={(e) => setColor(e.target.value)} />
            </div>
          </Field>
          <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
            <span>Ativo na agenda</span>
            <Switch checked={active} onChange={setActive} />
          </div>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
          <span>Usar horário padrão da empresa</span>
          <Switch checked={useCompanyHours} onChange={setUseCompanyHours} />
        </div>
        {!useCompanyHours && <WeeklyHoursEditor hours={hours} onChange={setHours} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={save}>Salvar</Button>
        </div>
      </div>
    </Modal>
  );
}

function BlockEditorModal({ professionals, onClose, onSaved }: { professionals: RBookingProfessional[]; onClose: () => void; onSaved: () => void }) {
  const { run } = useFeedback();
  const today = toDateKey(new Date());
  const [kind, setKind] = useState<'holiday' | 'day_off' | 'block'>('holiday');
  const [title, setTitle] = useState('');
  const [profId, setProfId] = useState('');
  const [allDay, setAllDay] = useState(true);
  const [startDate, setStartDate] = useState(today);
  const [startTime, setStartTime] = useState('08:00');
  const [endDate, setEndDate] = useState(today);
  const [endTime, setEndTime] = useState('18:00');

  const save = () => run(async () => {
    const starts_at = new Date(`${startDate}T${allDay ? '00:00' : startTime}:00`).toISOString();
    const ends_at = new Date(`${endDate}T${allDay ? '23:59' : endTime}:59`).toISOString();
    await api('createBookingBlock', {
      kind, title: title.trim(), professional_id: profId || null, starts_at, ends_at, all_day: allDay,
    });
    onSaved();
  }, 'Bloqueio adicionado');

  return (
    <Modal open onClose={onClose} title="Novo feriado, folga ou bloqueio" width={520}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tipo">
            <Select value={kind} onChange={(e) => setKind(e.target.value as 'holiday' | 'day_off' | 'block')}>
              <option value="holiday">Feriado</option>
              <option value="day_off">Dia de folga</option>
              <option value="block">Bloqueio manual</option>
            </Select>
          </Field>
          <Field label="Aplicar a">
            <Select value={profId} onChange={(e) => setProfId(e.target.value)}>
              <option value="">Toda a empresa</option>
              {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Descrição"><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Feriado nacional, Reunião interna…" /></Field>
        <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
          <span>Dia inteiro</span>
          <Switch checked={allDay} onChange={setAllDay} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Início">
            <div className="flex gap-1.5">
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              {!allDay && <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
            </div>
          </Field>
          <Field label="Fim">
            <div className="flex gap-1.5">
              <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              {!allDay && <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}
            </div>
          </Field>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>Salvar bloqueio</Button>
        </div>
      </div>
    </Modal>
  );
}

// =========================================================================
// 6. MENSAGENS AUTOMÁTICAS & MÚLTIPLOS LEMBRETES
// =========================================================================

export function BookingMessagesPanel({
  settings,
  reminders,
  templates,
  canEdit,
  onChanged,
}: {
  settings: RBookingSettings;
  reminders: RBookingReminderRule[];
  templates: RTemplate[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { run, confirm } = useFeedback();
  const [form, setForm] = useState<RBookingSettings>(settings);
  const [editingRule, setEditingRule] = useState<RBookingReminderRule | 'new' | undefined>();

  useEffect(() => { setForm(settings); }, [settings]);

  const saveMessages = () => run(async () => {
    await api('updateBookingSettings', form);
    onChanged();
  }, 'Mensagens automáticas salvas');

  const removeRule = async (r: RBookingReminderRule) => {
    if (!(await confirm({ title: `Excluir lembrete “${r.name}”?`, danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => { await api('deleteBookingReminder', { id: r.id }); onChanged(); }, 'Lembrete excluído');
  };

  const toggleRule = (r: RBookingReminderRule, active: boolean) => run(async () => {
    await api('updateBookingReminder', {
      id: r.id, name: r.name, minutes_before: r.minutes_before, message: r.message, template_id: r.template_id, active,
    });
    onChanged();
  }, active ? 'Lembrete ativado' : 'Lembrete desativado');

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <SectionTitle action={<Switch checked={form.confirmation_enabled} onChange={(v) => setForm({ ...form, confirmation_enabled: v })} />}>
            Confirmação do agendamento
          </SectionTitle>
          <p className="text-[11px] text-muted">Variáveis: {'{{nome}}, {{primeiro_nome}}, {{servico}}, {{data}}, {{horario}}, {{profissional}}'}</p>
          <Textarea rows={6} disabled={!canEdit} value={form.confirmation_message} onChange={(e) => setForm({ ...form, confirmation_message: e.target.value })} />
          <SectionTitle action={<Switch checked={form.cancellation_enabled} onChange={(v) => setForm({ ...form, cancellation_enabled: v })} />}>
            Aviso de cancelamento
          </SectionTitle>
          <Textarea rows={4} disabled={!canEdit} value={form.cancellation_message} onChange={(e) => setForm({ ...form, cancellation_message: e.target.value })} />
          {canEdit && (
            <div className="flex justify-end">
              <Button size="sm" variant="primary" onClick={saveMessages}>Salvar mensagens</Button>
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <SectionTitle action={canEdit ? <Button size="sm" variant="primary" onClick={() => setEditingRule('new')}><Plus className="h-3.5 w-3.5" />Novo lembrete</Button> : undefined}>
            Múltiplos lembretes automáticos ({reminders.length})
          </SectionTitle>
          <p className="text-[11px] text-muted">
            Configure quantos lembretes quiser (ex.: 24h antes, 12h antes, 2h antes, 30 min antes). Cada lembrete é enviado apenas uma vez via WhatsApp, mesmo se o servidor reiniciar.
          </p>
          {reminders.length === 0 ? (
            <Empty icon={Bell} title="Nenhum lembrete configurado" text="Crie regras como “24 horas antes” e “2 horas antes” para reduzir faltas." />
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {reminders.map((r) => (
                <div key={r.id} className={cn('flex items-start justify-between gap-2 px-3 py-2.5 text-xs', !r.active && 'opacity-65')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold">{r.name}</span>
                      <Badge tone="blue">{minutesLabel(r.minutes_before)}</Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted">{r.message || 'Usa template vinculado'}</p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <Switch checked={r.active} onChange={(v) => toggleRule(r, v)} />
                      <Button size="icon-sm" variant="ghost" onClick={() => setEditingRule(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                      <Button size="icon-sm" variant="ghost" onClick={() => removeRule(r)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {editingRule && (
        <ReminderRuleModal
          initial={editingRule === 'new' ? undefined : editingRule}
          templates={templates}
          onClose={() => setEditingRule(undefined)}
          onSaved={() => { setEditingRule(undefined); onChanged(); }}
        />
      )}
    </div>
  );
}

const REMINDER_PRESETS = [
  { label: '24 horas antes', min: 1440 },
  { label: '12 horas antes', min: 720 },
  { label: '2 horas antes', min: 120 },
  { label: '30 min antes', min: 30 },
];

function ReminderRuleModal({ initial, templates, onClose, onSaved }: { initial?: RBookingReminderRule; templates: RTemplate[]; onClose: () => void; onSaved: () => void }) {
  const { run } = useFeedback();
  const [name, setName] = useState(initial?.name ?? 'Lembrete 2 horas antes');
  const [minutesBefore, setMinutesBefore] = useState(String(initial?.minutes_before ?? 120));
  const [templateId, setTemplateId] = useState(initial?.template_id ?? '');
  const [message, setMessage] = useState(initial?.message ?? 'Olá, {{nome}}! Passando para lembrar que você tem um atendimento agendado.\n\nServiço: {{servico}}\nData: {{data}}\nHorário: {{horario}}\n\nEsperamos você!');
  const [active, setActive] = useState(initial?.active ?? true);

  const save = () => run(async () => {
    const payload = {
      name: name.trim(),
      minutes_before: Math.max(1, Number(minutesBefore) || 60),
      message: templateId ? '' : message.trim(),
      template_id: templateId || null,
      active,
    };
    if (initial) await api('updateBookingReminder', { ...payload, id: initial.id });
    else await api('createBookingReminder', payload);
    onSaved();
  }, initial ? 'Lembrete atualizado' : 'Lembrete criado');

  return (
    <Modal open onClose={onClose} title={initial ? 'Editar lembrete automático' : 'Novo lembrete automático'} width={560}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {REMINDER_PRESETS.map((p) => (
            <button key={p.min} type="button" onClick={() => { setName(`Lembrete ${p.label}`); setMinutesBefore(String(p.min)); }}
              className="rounded-md border border-border bg-bg2 px-2 py-1 text-[11px] hover:border-primary">
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome da regra *"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Antecedência (minutos) *"><Input type="number" min={1} max={43200} value={minutesBefore} onChange={(e) => setMinutesBefore(e.target.value)} /></Field>
        </div>
        <Field label="Usar template salvo (opcional)">
          <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Texto personalizado abaixo</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        {!templateId && (
          <Field label="Mensagem do lembrete" hint="Variáveis: {{nome}}, {{primeiro_nome}}, {{servico}}, {{data}}, {{horario}}, {{profissional}}">
            <Textarea rows={5} value={message} onChange={(e) => setMessage(e.target.value)} />
          </Field>
        )}
        <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
          <span>Regra ativa</span>
          <Switch checked={active} onChange={setActive} />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={save}>Salvar</Button>
        </div>
      </div>
    </Modal>
  );
}
