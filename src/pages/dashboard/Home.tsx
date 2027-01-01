import { useMemo } from 'react';
import { Users, UserPlus, BadgeCheck, Handshake, Trophy, Clock, AlertTriangle, Send, Plus, ListTodo, CalendarClock, ArrowRight, Hourglass } from 'lucide-react';
import { computeStats, fmtMoney, fmtTime, fmtDateTime, relativeTime, CONTACT_STATUS } from '@/core';
import { Avatar, Badge, Button, Card, Empty, SectionTitle, Skeleton } from '@/ui/components/ui';
import { useContacts, useContactMap, useNow, useScheduled, useSettings, useTasks, useInteractions } from '@/ui/hooks/data';
import { ScheduledRow, TaskRow, Timeline } from '@/ui/features/contact-detail';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { AutoSendBanner } from './AutoSendBanner';
import { go, openContact } from './router';

export function Home({ onNewContact, onNewTask, onSchedule }: { onNewContact: () => void; onNewTask: () => void; onSchedule: () => void }) {
  const contacts = useContacts();
  const tasks = useTasks();
  const scheduled = useScheduled();
  const interactions = useInteractions(5);
  const settings = useSettings();
  const cmap = useContactMap();
  const now = useNow();
  const stats = useMemo(
    () => (contacts && tasks && scheduled ? computeStats({ contacts, tasks, scheduled, interactions: interactions ?? [] }, settings.staleDays) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contacts, tasks, scheduled, settings.staleDays, now],
  );
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';

  return (
    <div>
      <PageHeader title={`${greet}${settings.sellerName ? ', ' + settings.sellerName.split(' ')[0] : ''}`} subtitle={new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}>
        {settings.modules.agenda && <Button size="sm" onClick={onSchedule}><CalendarClock className="h-3.5 w-3.5" />Agendar</Button>}
        {settings.modules.tasks && <Button size="sm" onClick={onNewTask}><ListTodo className="h-3.5 w-3.5" />Tarefa</Button>}
        <Button size="sm" variant="primary" onClick={onNewContact}><Plus className="h-3.5 w-3.5" />Contato</Button>
      </PageHeader>

      <div className="space-y-4 p-4 md:space-y-6 md:p-6">
        {/* KPIs */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {!stats ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[84px]" />) : (
            <>
              <Kpi icon={Users} label="Total de contatos" value={stats.totalContacts} onClick={() => go('#/contacts')} />
              <Kpi icon={UserPlus} label="Novos (7 dias)" value={stats.newContacts} onClick={() => go('#/contacts?sort=createdAt')} />
              <Kpi icon={BadgeCheck} label="Clientes ativos" value={stats.activeClients} tone="green" onClick={() => go('#/contacts?status=won,post_sale')} />
              <Kpi icon={Handshake} label="Em negociação" value={stats.negotiating} sub={fmtMoney(stats.negotiatingValue)} tone="blue" onClick={() => go('#/contacts?status=interested,quote_sent,negotiation')} />
              {settings.modules.sales && <Kpi icon={Trophy} label="Vendas realizadas" value={stats.sales} tone="green" />}
              {settings.modules.tasks && <Kpi icon={Clock} label="Follow-ups pendentes" value={stats.pendingFollowUps} onClick={() => go('#/tasks')} />}
              {settings.modules.tasks && <Kpi icon={AlertTriangle} label="Follow-ups atrasados" value={stats.overdueFollowUps} tone={stats.overdueFollowUps ? 'red' : undefined} onClick={() => go('#/tasks?f=overdue')} />}
              {settings.modules.agenda && <Kpi icon={Send} label="Mensagens hoje" value={stats.todayMessages} tone="blue" onClick={() => go('#/agenda')} />}
            </>
          )}
        </div>

        {stats && (
          <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
            {/* Minha agenda de hoje */}
            <div className="space-y-6">
              <Card className="p-4">
                <SectionTitle action={settings.modules.agenda ? <Button size="sm" variant="ghost" onClick={() => go('#/agenda')}>Agenda <ArrowRight className="h-3 w-3" /></Button> : undefined}>Minha agenda de hoje</SectionTitle>
                {settings.modules.agenda && stats.readyMsgs.length > 0 && (
                  <div className="mb-4 space-y-1.5">
                    <AutoSendBanner compact />
                    <p className="text-xs font-medium text-success">Prontas para envio ({stats.readyMsgs.length})</p>
                    {stats.readyMsgs.map((m) => <ScheduledRow key={m.id} m={m} showContact contactName={cmap.get(m.contactId)?.name} />)}
                  </div>
                )}
                {settings.modules.tasks && stats.overdueTasks.length > 0 && (
                  <div className="mb-4 space-y-1.5">
                    <p className="text-xs font-medium text-danger">Tarefas vencidas ({stats.overdueTasks.length})</p>
                    {stats.overdueTasks.map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} onEdit={() => t.contactId && openContact(t.contactId)} />)}
                  </div>
                )}
                {settings.modules.tasks && <div className="mb-4 space-y-1.5">
                  <p className="text-xs font-medium text-muted">Tarefas de hoje ({stats.todayTasks.length})</p>
                  {stats.todayTasks.length === 0 ? <p className="text-xs text-muted/80">Nada para hoje.</p> : stats.todayTasks.map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} onEdit={() => t.contactId && openContact(t.contactId)} />)}
                </div>}
                {settings.modules.agenda && <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted">Mensagens agendadas hoje ({stats.todayMsgs.filter((m) => m.status === 'scheduled').length})</p>
                  {stats.todayMsgs.filter((m) => m.status === 'scheduled').map((m) => (
                    <button key={m.id} onClick={() => openContact(m.contactId)} className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-bg2 px-2.5 py-2 text-left hover:border-primary/40">
                      <span className="w-11 text-xs font-medium text-primary">{fmtTime(m.scheduledAt)}</span>
                      <span className="min-w-0 flex-1"><span className="block text-[13px]">{cmap.get(m.contactId)?.name}</span><span className="block truncate text-xs text-muted">{m.content}</span></span>
                    </button>
                  ))}
                </div>}
              </Card>

              {settings.modules.tasks && <Card className="p-4">
                <SectionTitle>Próximos compromissos</SectionTitle>
                {stats.upcomingTasks.length === 0 ? <Empty icon={ListTodo} title="Sem compromissos futuros" /> : (
                  <div className="space-y-1.5">{stats.upcomingTasks.map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} onEdit={() => t.contactId && openContact(t.contactId)} />)}</div>
                )}
              </Card>}
            </div>

            <div className="space-y-6">
              <Card className="p-4">
                <SectionTitle>Precisam de retorno</SectionTitle>
                {stats.needsReturn.length === 0 ? <p className="text-xs text-muted">Ninguém aguardando retorno hoje.</p> : (
                  <div className="space-y-0.5">{stats.needsReturn.slice(0, 6).map((c) => (
                    <ContactLine key={c.id} id={c.id} name={c.name} right={<span className={cn('text-[11px]', c.nextFollowUpAt! < new Date().toISOString() ? 'text-danger' : 'text-muted')}>{fmtDateTime(c.nextFollowUpAt)}</span>} sub={CONTACT_STATUS[c.status].label} />
                  ))}</div>
                )}
              </Card>
              <Card className="p-4">
                <SectionTitle action={<Badge tone="amber"><Hourglass className="h-3 w-3" />{settings.staleDays}+ dias</Badge>}>Sem contato há um tempo</SectionTitle>
                {stats.stale.length === 0 ? <p className="text-xs text-muted">Todos os contatos estão em dia. 👏</p> : (
                  <div className="space-y-0.5">{stats.stale.slice(0, 6).map((c) => (
                    <ContactLine key={c.id} id={c.id} name={c.name} sub={CONTACT_STATUS[c.status].label} right={<span className="text-[11px] text-warn">{relativeTime(c.lastInteractionAt ?? c.createdAt)}</span>} />
                  ))}</div>
                )}
              </Card>
              <Card className="p-4">
                <SectionTitle>Atividade recente</SectionTitle>
                <Timeline limit={8} showContact />
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, sub, tone, onClick }: { icon: React.ElementType; label: string; value: number; sub?: string; tone?: 'green' | 'blue' | 'red'; onClick?: () => void }) {
  const color = tone === 'green' ? 'text-success' : tone === 'blue' ? 'text-primary' : tone === 'red' ? 'text-danger' : 'text-muted';
  return (
    <Card onClick={onClick} className={cn('group p-3.5 transition-colors', onClick && 'cursor-pointer hover:border-muted/40')}>
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">{label}</span>
        <Icon className={cn('h-4 w-4', color)} />
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className={cn('text-2xl font-semibold tabular-nums tracking-tight', tone === 'red' && 'text-danger')}>{value}</span>
        {sub && <span className="text-xs text-muted">{sub}</span>}
      </div>
    </Card>
  );
}

function ContactLine({ id, name, sub, right }: { id: string; name: string; sub?: string; right?: React.ReactNode }) {
  return (
    <button onClick={() => openContact(id)} className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left hover:bg-bg2">
      <Avatar name={name} size={26} />
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{name}</span>{sub && <span className="block text-[11px] text-muted">{sub}</span>}</span>
      {right}
    </button>
  );
}
