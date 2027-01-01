import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Pin, PinOff, Pencil, Trash2, MessageCircle, CalendarClock, FileText, MoreHorizontal, Plus, CheckCircle2, Circle, History,
  Phone, Building2, Mail, Tag as TagIcon, Clock, Ban, StickyNote, ListTodo, Send, Activity, Pause, Play, X, Check, ShieldOff, Sparkles,
  Inbox, Loader2, RefreshCw, Repeat, SkipForward, ShoppingBag, CalendarCheck,
} from 'lucide-react';
import {
  db, CONTACT_STATUS, NOTE_TYPES, PRIORITY, SCHEDULED_STATUS, TASK_STATUS,
  autoSendSkipReason, addNote, editNote, deleteNote, toggleNotePin, updateContact, addTagToContacts, removeTagFromContacts, deleteContacts, restoreContacts,
  updateTask, deleteTask, restoreTask, cancelScheduled, skipOccurrence, recurrenceText, pauseScheduled, resumeScheduled, confirmSent, touchContact,
  formatPhone, fmtDateTime, fmtMoney, relativeTime, whatsappUrl, messaging,
  type Contact, type ContactStatus, type Note, type NoteType, type Task, type ScheduledMessage, type InteractionType, type Page, type RInbound, type ROrder, type RAppointment, type RAppointmentStatus,
} from '@/core';
import { Avatar, Badge, Button, DemoBadge, Empty, Menu, Select, Textarea, useFeedback } from '../components/ui';
import { ContactFormModal, ScheduleModal, TagPicker, TaskFormModal, UseTemplateModal } from './forms';
import { AiAnalyzeModal } from './ai';
import { cn } from '../lib';
import { waCall } from './waapi';
import { useSettings } from '../hooks/data';

type TabKey = 'notes' | 'tasks' | 'appointments' | 'orders' | 'messages' | 'inbound' | 'timeline';

export function ContactDetail({ contactId, compact, onClose, onDeleted }: { contactId: string; compact?: boolean; onClose?: () => void; onDeleted?: () => void }) {
  const contact = useLiveQuery(() => db.contacts.get(contactId), [contactId]);
  const appSettings = useSettings();
  const [tab, setTab] = useState<TabKey>('notes');
  const [editing, setEditing] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const [sched, setSched] = useState<{ open: boolean; text?: string; templateId?: string }>({ open: false });
  const [taskOpen, setTaskOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const { run, confirm, toast } = useFeedback();
  const counts = useLiveQuery(async () => ({
    notes: await db.notes.where('contactId').equals(contactId).count(),
    tasks: await db.tasks.where('contactId').equals(contactId).filter((t) => t.status === 'pending' || t.status === 'in_progress').count(),
    messages: await db.scheduled.where('contactId').equals(contactId).filter((m) => ['scheduled', 'sending', 'ready', 'awaiting_confirmation', 'paused'].includes(m.status)).count(),
  }), [contactId]);

  if (contact === undefined) return <div className="p-6 text-xs text-muted">Carregando…</div>;
  if (!contact) return <Empty icon={X} title="Contato não encontrado" />;

  const optedOut = contact.consentStatus === 'opted_out' || contact.blocked;
  const remove = async () => {
    if (!(await confirm({ title: `Excluir ${contact.name}?`, text: 'Notas, tarefas, agendamentos e histórico deste contato também serão removidos.', confirmLabel: 'Excluir', danger: true }))) return;
    const snap = await deleteContacts([contact.id]);
    onDeleted?.();
    toast('Contato excluído', 'success', { label: 'Desfazer', run: () => restoreContacts(snap) });
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className={cn('border-b border-border', compact ? 'p-3' : 'p-4 sm:p-5')}>
        <div className="flex items-start gap-3">
          <Avatar name={contact.name} src={contact.avatarUrl} size={compact ? 36 : 44} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className={cn('truncate font-semibold', compact ? 'text-sm' : 'text-base')}>{contact.name}</h2>
              {contact.isDemo && <DemoBadge />}
            </div>
            <a href={whatsappUrl(contact.phone)} onClick={(e) => { e.preventDefault(); messaging.send({ contact, text: '' }); }} className="text-xs text-muted hover:text-success">{formatPhone(contact.phone)}</a>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Menu trigger={<Button variant="ghost" size="icon-sm"><MoreHorizontal className="h-4 w-4" /></Button>} items={[
              { label: 'Analisar com IA', icon: Sparkles, onClick: () => setAiOpen(true) },
              { label: 'Editar contato', icon: Pencil, onClick: () => setEditing(true) },
              { label: 'Registrar interação', icon: Activity, onClick: () => run(() => touchContact(contact.id), 'Interação registrada') },
              { label: contact.consentStatus === 'opted_out' ? 'Remover opt-out' : 'Marcar “não contatar”', icon: ShieldOff, onClick: () => run(() => updateContact(contact.id, { consentStatus: contact.consentStatus === 'opted_out' ? 'unknown' : 'opted_out' }), 'Preferência de contato atualizada') },
              { label: contact.blocked ? 'Desbloquear' : 'Bloquear contato', icon: Ban, onClick: () => run(() => updateContact(contact.id, { blocked: !contact.blocked }), contact.blocked ? 'Desbloqueado' : 'Bloqueado') },
              { label: 'Excluir', icon: Trash2, danger: true, onClick: remove },
            ]} />
            {onClose && (
              <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Fechar ficha">
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Select value={contact.status} onChange={(e) => run(() => updateContact(contact.id, { status: e.target.value as ContactStatus }), 'Status atualizado')} className="h-7 w-auto text-xs">
            {Object.entries(CONTACT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
          {contact.consentStatus === 'opted_out' && <Badge tone="red"><Ban className="h-3 w-3" />Não contatar</Badge>}
          {contact.blocked && <Badge tone="red">Bloqueado</Badge>}
          {contact.potentialValue != null && <Badge tone="green">{fmtMoney(contact.potentialValue)}</Badge>}
        </div>

        <div className="mt-3"><TagPicker value={contact.tagIds} onAdd={(id) => addTagToContacts([contact.id], id)} onRemove={(id) => removeTagFromContacts([contact.id], id)} /></div>

        <div className="mt-3 grid grid-cols-4 gap-1.5">
          <ActionBtn icon={MessageCircle} label="Conversa" disabled={optedOut} onClick={() => messaging.send({ contact, text: '' })} />
          <ActionBtn icon={FileText} label="Template" disabled={optedOut} onClick={() => setTplOpen(true)} />
          <ActionBtn icon={CalendarClock} label="Agendar" disabled={optedOut} onClick={() => setSched({ open: true })} />
          <ActionBtn icon={ListTodo} label="Tarefa" onClick={() => setTaskOpen(true)} />
        </div>

        {!compact && (
          <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
            <Info icon={Building2} label="Empresa" value={contact.company} />
            <Info icon={Mail} label="E-mail" value={contact.email} />
            <Info icon={TagIcon} label="Origem" value={contact.source} />
            <Info icon={Phone} label="Responsável" value={contact.owner} />
            <Info icon={Clock} label="Último contato" value={relativeTime(contact.lastInteractionAt)} />
            <Info icon={CalendarClock} label="Próximo contato" value={contact.nextFollowUpAt ? fmtDateTime(contact.nextFollowUpAt) : undefined} warn={!!contact.nextFollowUpAt && contact.nextFollowUpAt < new Date().toISOString()} />
            {contact.category && <Info icon={TagIcon} label="Categoria" value={contact.category} />}
            <Info icon={Clock} label="Cadastro" value={fmtDateTime(contact.createdAt)} />
          </div>
        )}
        {!compact && contact.observations && <p className="mt-3 whitespace-pre-wrap rounded-md bg-bg px-2.5 py-2 text-xs text-muted">{contact.observations}</p>}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-border px-3">
        {([
          ['notes', 'Notas', counts?.notes],
          ['tasks', 'Tarefas', counts?.tasks],
          ...(appSettings.modules.appointments ? [['appointments', 'Agendamentos', undefined] as const] : []),
          ...(appSettings.modules.orders ? [['orders', 'Pedidos', undefined] as const] : []),
          ['messages', 'Mensagens', counts?.messages],
          ['inbound', 'Recebidas', undefined],
          ['timeline', 'Timeline', undefined],
        ] as const).map(([k, l, n]) => (
          <button key={k} onClick={() => setTab(k)} className={cn('relative shrink-0 px-2.5 py-2 text-xs font-medium transition-colors', tab === k ? 'text-fg' : 'text-muted hover:text-fg')}>
            {l}{n ? <span className="ml-1 text-muted">{n}</span> : null}
            {tab === k && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded bg-primary" />}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {tab === 'notes' && <NotesPanel contact={contact} />}
        {tab === 'tasks' && <ContactTasks contactId={contact.id} onNew={() => setTaskOpen(true)} />}
        {tab === 'appointments' && <ContactAppointments contact={contact} />}
        {tab === 'orders' && <ContactOrders contact={contact} />}
        {tab === 'messages' && <ContactMessages contactId={contact.id} onNew={() => setSched({ open: true })} />}
        {tab === 'inbound' && <InboundMessages contact={contact} />}
        {tab === 'timeline' && <Timeline contactId={contact.id} />}
      </div>

      <ContactFormModal open={editing} onClose={() => setEditing(false)} contact={contact} />
      <UseTemplateModal open={tplOpen} onClose={() => setTplOpen(false)} contact={contact} onSchedule={(text, templateId) => setSched({ open: true, text, templateId })} />
      <ScheduleModal open={sched.open} onClose={() => setSched({ open: false })} contactId={contact.id} initialText={sched.text} templateId={sched.templateId} />
      <TaskFormModal open={taskOpen} onClose={() => setTaskOpen(false)} contactId={contact.id} />
      <AiAnalyzeModal open={aiOpen} onClose={() => setAiOpen(false)} contactId={contact.id} onSchedule={(text) => setSched({ open: true, text })} />
    </div>
  );
}

function ActionBtn({ icon: Icon, label, onClick, disabled }: { icon: React.ElementType; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="focus-ring flex flex-col items-center gap-1 rounded-lg border border-border bg-card py-2 text-[11px] text-muted transition-colors hover:border-primary/40 hover:text-fg disabled:opacity-40">
      <Icon className="h-4 w-4" />{label}
    </button>
  );
}
function Info({ icon: Icon, label, value, warn }: { icon: React.ElementType; label: string; value?: string; warn?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
      <span className="text-muted">{label}</span>
      <span className={cn('ml-auto truncate', warn && 'text-danger')}>{value || '—'}</span>
    </div>
  );
}

// ===================== Notas =====================

export function NoteComposer({ contactId, autoFocus, onSaved }: { contactId: string; autoFocus?: boolean; onSaved?: () => void }) {
  const [text, setText] = useState('');
  const [type, setType] = useState<NoteType>('conversation');
  const [pinned, setPinned] = useState(false);
  const { run } = useFeedback();
  const save = async () => {
    if (!text.trim()) return;
    const ok = await run(() => addNote(contactId, text, type, pinned), 'Anotação salva');
    if (ok) { setText(''); setPinned(false); onSaved?.(); }
  };
  return (
    <div className="rounded-lg border border-border bg-bg2 focus-within:border-primary/50">
      <Textarea autoFocus={autoFocus} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva uma anotação…  (Ctrl+Enter salva)" rows={2}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === 'Enter' && save()} className="border-0 bg-transparent focus:border-0" />
      <div className="flex items-center gap-1.5 border-t border-border px-2 py-1.5">
        <Select value={type} onChange={(e) => setType(e.target.value as NoteType)} className="h-7 w-auto border-0 bg-transparent text-xs">
          {Object.entries(NOTE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Button size="icon-sm" variant="ghost" onClick={() => setPinned(!pinned)} title="Fixar" className={pinned ? 'text-warn' : ''}><Pin className="h-3.5 w-3.5" /></Button>
        <Button size="sm" variant="primary" className="ml-auto" onClick={save} disabled={!text.trim()}>Salvar</Button>
      </div>
    </div>
  );
}

export function NotesPanel({ contact, limit }: { contact: Contact; limit?: number }) {
  const notes = useLiveQuery(() => db.notes.where('contactId').equals(contact.id).toArray(), [contact.id]);
  const [filter, setFilter] = useState<NoteType | ''>('');
  const sorted = useMemo(() => (notes ?? []).filter((n) => !filter || n.type === filter).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt)), [notes, filter]);
  return (
    <div className="flex flex-col gap-3">
      <NoteComposer contactId={contact.id} />
      {(notes?.length ?? 0) > 3 && (
        <div className="flex flex-wrap gap-1">
          <FilterPill active={!filter} onClick={() => setFilter('')}>Todas</FilterPill>
          {[...new Set(notes!.map((n) => n.type))].map((t) => <FilterPill key={t} active={filter === t} onClick={() => setFilter(t)}>{NOTE_TYPES[t].label}</FilterPill>)}
        </div>
      )}
      {sorted.length === 0 && <Empty icon={StickyNote} title="Sem anotações" text="Registre preferências, pedidos, orçamentos e pendências deste contato." />}
      {sorted.slice(0, limit).map((n) => <NoteItem key={n.id} note={n} />)}
    </div>
  );
}
const FilterPill = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button onClick={onClick} className={cn('rounded-full border px-2 py-0.5 text-[11px]', active ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border text-muted hover:text-fg')}>{children}</button>
);

function NoteItem({ note }: { note: Note }) {
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(note.content);
  const [type, setType] = useState(note.type);
  const [hist, setHist] = useState(false);
  const { run, toast } = useFeedback();
  const save = async () => { if (await run(() => editNote(note.id, { content: text, type }), 'Anotação atualizada')) setEdit(false); };
  const remove = async () => {
    const n = await deleteNote(note.id);
    if (n) toast('Anotação excluída', 'success', { label: 'Desfazer', run: () => db.notes.put(n) });
  };
  return (
    <div className={cn('group rounded-lg border bg-card p-2.5 animate-fade-in', note.pinned ? 'border-warn/40' : 'border-border')}>
      <div className="mb-1 flex items-center gap-1.5">
        <Badge tone={NOTE_TYPES[note.type].tone}>{NOTE_TYPES[note.type].label}</Badge>
        {note.pinned && <Pin className="h-3 w-3 fill-warn text-warn" />}
        <span className="ml-auto text-[11px] text-muted" title={new Date(note.createdAt).toLocaleString('pt-BR')}>{fmtDateTime(note.createdAt)}{note.history.length > 0 && ' · editada'}</span>
        <div className="flex opacity-0 transition-opacity group-hover:opacity-100">
          <Button size="icon-sm" variant="ghost" title={note.pinned ? 'Desafixar' : 'Fixar'} onClick={() => toggleNotePin(note.id)}>{note.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}</Button>
          <Button size="icon-sm" variant="ghost" title="Editar" onClick={() => { setText(note.content); setType(note.type); setEdit(true); }}><Pencil className="h-3.5 w-3.5" /></Button>
          {note.history.length > 0 && <Button size="icon-sm" variant="ghost" title="Histórico" onClick={() => setHist(!hist)}><History className="h-3.5 w-3.5" /></Button>}
          <Button size="icon-sm" variant="ghost" title="Excluir" onClick={remove}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      </div>
      {edit ? (
        <div className="flex flex-col gap-2">
          <Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={3} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(false); }} />
          <div className="flex gap-1.5">
            <Select value={type} onChange={(e) => setType(e.target.value as NoteType)} className="h-7 w-auto text-xs">{Object.entries(NOTE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEdit(false)}>Cancelar</Button>
            <Button size="sm" variant="primary" onClick={save}>Salvar</Button>
          </div>
        </div>
      ) : <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{note.content}</p>}
      {hist && (
        <div className="mt-2 space-y-1.5 border-t border-border pt-2">
          {[...note.history].reverse().map((h, i) => (
            <div key={i} className="text-xs text-muted"><span className="text-[10px]">{fmtDateTime(h.editedAt)} · {NOTE_TYPES[h.type].label}</span><p className="line-through decoration-muted/40">{h.content}</p></div>
          ))}
        </div>
      )}
    </div>
  );
}

// ===================== Tarefas / Mensagens do contato =====================

export function TaskRow({ task, contactName, onEdit, showContact }: { task: Task; contactName?: string; onEdit?: () => void; showContact?: boolean }) {
  const { run, toast } = useFeedback();
  const done = task.status === 'done';
  const overdue = !done && task.status !== 'cancelled' && task.dueAt && task.dueAt < new Date().toISOString();
  const remove = async () => { const t = await deleteTask(task.id); if (t) toast('Tarefa excluída', 'success', { label: 'Desfazer', run: () => restoreTask(t) }); };
  return (
    <div className="group flex items-center gap-2.5 rounded-lg border border-border bg-card px-2.5 py-2 animate-fade-in">
      <button onClick={() => run(() => updateTask(task.id, { status: done ? 'pending' : 'done' }), done ? undefined : 'Tarefa concluída')} className="text-muted hover:text-success" title={done ? 'Reabrir' : 'Concluir'}>
        {done ? <CheckCircle2 className="h-4 w-4 text-success" /> : <Circle className="h-4 w-4" />}
      </button>
      <div className="min-w-0 flex-1 cursor-pointer" onClick={onEdit}>
        <p className={cn('truncate text-[13px]', done && 'text-muted line-through')}>{task.title}</p>
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          {showContact && contactName && <span className="truncate">{contactName} ·</span>}
          <span className={cn(overdue && 'font-medium text-danger')}>{task.dueAt ? fmtDateTime(task.dueAt) : 'Sem data'}{overdue && ' · atrasada'}</span>
        </p>
      </div>
      {task.status === 'in_progress' && <Badge tone="blue">{TASK_STATUS.in_progress.label}</Badge>}
      <Badge tone={PRIORITY[task.priority].tone}>{PRIORITY[task.priority].label}</Badge>
      <Button size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={remove}><Trash2 className="h-3.5 w-3.5" /></Button>
    </div>
  );
}

function ContactTasks({ contactId, onNew }: { contactId: string; onNew: () => void }) {
  const tasks = useLiveQuery(() => db.tasks.where('contactId').equals(contactId).toArray(), [contactId]) ?? [];
  const [edit, setEdit] = useState<Task | undefined>();
  const sorted = [...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (a.dueAt ?? '').localeCompare(b.dueAt ?? ''));
  return (
    <div className="flex flex-col gap-1.5">
      <Button size="sm" variant="outline" className="self-start" onClick={onNew}><Plus className="h-3.5 w-3.5" />Nova tarefa</Button>
      {sorted.length === 0 && <Empty icon={ListTodo} title="Nenhuma tarefa" />}
      {sorted.map((t) => <TaskRow key={t.id} task={t} onEdit={() => setEdit(t)} />)}
      <TaskFormModal open={!!edit} onClose={() => setEdit(undefined)} task={edit} />
    </div>
  );
}

export function ScheduledRow({ m, contactName, showContact }: { m: ScheduledMessage; contactName?: string; showContact?: boolean }) {
  const { run, confirm } = useFeedback();
  const settings = useSettings();
  const contact = useLiveQuery(() => db.contacts.get(m.contactId), [m.contactId]);
  const skip = !m.remoteId && !settings.waApi.enabled && (m.status === 'ready' || m.status === 'scheduled') && contact !== undefined ? autoSendSkipReason(m, contact, settings) : null;
  const [edit, setEdit] = useState(false);
  const st = SCHEDULED_STATUS[m.status];
  const active = ['scheduled', 'ready', 'awaiting_confirmation', 'paused'].includes(m.status);
  const overdue = m.status === 'scheduled' && !m.remoteId && m.scheduledAt < new Date().toISOString();
  return (
    <div className={cn('rounded-lg border bg-card p-2.5 animate-fade-in', m.status === 'ready' ? 'border-success/40' : 'border-border')}>
      <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted">
        <Badge tone={st.tone}>{st.label}</Badge>
        {showContact && <span className="truncate font-medium text-fg">{contactName}</span>}
        <span className={cn('ml-auto', overdue && 'text-danger')}>{fmtDateTime(m.scheduledAt)}</span>
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap text-[13px]">{m.content}</p>
      {m.recurrence && <p className="mt-1 flex items-center gap-1 text-[11px] text-muted"><Repeat className="h-3 w-3" />{recurrenceText(m.recurrence)}</p>}
      {m.failureReason && <p className="mt-1 text-[11px] text-danger">{m.failureReason}</p>}
      {m.remoteId && m.remoteStatus === 'pending' && <p className="mt-1 text-[11px] text-primary">☁ Na fila do servidor — sai no horário mesmo com o navegador fechado</p>}
      {m.status === 'sending' && <p className="mt-1 text-[11px] text-primary">{m.remoteId ? 'O servidor está enviando…' : 'Enviando pela API…'}</p>}
      {!m.remoteId && m.dirty === 1 && settings.waApi.enabled && (m.status === 'scheduled' || m.status === 'ready') && !m.autoWaitReason && <p className="mt-1 text-[11px] text-muted">Enviando para a fila do servidor…</p>}
      {m.status === 'sent' && m.deliveryStatus && <p className={cn('mt-1 text-[11px]', m.deliveryStatus === 'read' ? 'text-sky-500' : m.deliveryStatus === 'failed' ? 'text-danger' : 'text-muted')}>✓ Aceita pelo WhatsApp da empresa (API)</p>}
      {skip && <p className="mt-1 text-[11px] text-warn">{skip}</p>}
      {!skip && (m.status === 'ready' || m.status === 'scheduled') && !m.remoteId && m.autoWaitReason && <p className="mt-1 text-[11px] text-warn">Aguardando: {m.autoWaitReason}</p>}
      {m.status === 'sent' && m.sentAt && (() => {
        const late = Math.round((new Date(m.sentAt).getTime() - new Date(m.scheduledAt).getTime()) / 60_000);
        return <p className={cn('mt-1 text-[11px]', late > 5 ? 'text-warn' : 'text-muted')}>{m.remoteId ? 'Enviada pelo servidor' : m.autoSent ? 'Enviada automaticamente' : 'Enviada'} às {new Date(m.sentAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}{late >= 1 ? ` · ${late < 60 ? `${late} min` : `${Math.floor(late / 60)} h ${late % 60} min`} após o horário` : ' · no horário'}{(m.attempts ?? 0) > 1 ? ` · ${m.attempts} tentativas` : ''}</p>;
      })()}
      {active && (
        <div className="mt-2 flex flex-wrap gap-1">
          {(m.status === 'ready' || m.status === 'scheduled') && <Button size="sm" variant={m.status === 'ready' ? 'primary' : 'outline'} disabled={!settings.waApi.enabled} title={settings.waApi.enabled ? undefined : 'Entre com um usuário dono ou atendente para enviar'} onClick={() => run(async () => {
            const r = await waCall<{ result: string; reason?: string }>('sendScheduledNow', { id: m.id });
            if (r.result !== 'sent') throw new Error(r.reason ?? 'Não enviada.');
          }, 'Enviada pela sua API')}><Send className="h-3 w-3" />Enviar agora</Button>}
          {m.status === 'awaiting_confirmation' && <Button size="sm" variant="primary" onClick={() => run(() => confirmSent(m.id), 'Marcada como enviada')}><Check className="h-3 w-3" />Marcar como enviada</Button>}
          {m.status === 'paused'
            ? <Button size="sm" variant="ghost" onClick={() => run(() => resumeScheduled(m.id), 'Retomada')}><Play className="h-3 w-3" />Retomar</Button>
            : m.status !== 'awaiting_confirmation' && <Button size="sm" variant="ghost" onClick={() => run(() => pauseScheduled(m.id), 'Pausada')}><Pause className="h-3 w-3" />Pausar</Button>}
          <Button size="sm" variant="ghost" onClick={() => setEdit(true)}><CalendarClock className="h-3 w-3" />Reagendar</Button>
          {m.recurrence && <Button size="sm" variant="ghost" title="Não envia desta vez e passa para a próxima data" onClick={() => run(() => skipOccurrence(m.id), 'Passou para a próxima data')}><SkipForward className="h-3 w-3" />Pular esta</Button>}
          <Button size="sm" variant="ghost" className="text-danger" onClick={async () => (await confirm({ title: m.recurrence ? 'Cancelar este envio e encerrar a repetição?' : 'Cancelar agendamento?', confirmLabel: m.recurrence ? 'Encerrar repetição' : 'Cancelar agendamento', danger: true })) && run(() => cancelScheduled(m.id), 'Agendamento cancelado')}><X className="h-3 w-3" />Cancelar</Button>
        </div>
      )}
      <ScheduleModal open={edit} onClose={() => setEdit(false)} existing={m} />
    </div>
  );
}

function ContactMessages({ contactId, onNew }: { contactId: string; onNew: () => void }) {
  const msgs = useLiveQuery(() => db.scheduled.where('contactId').equals(contactId).toArray(), [contactId]) ?? [];
  const sorted = [...msgs].sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
  return (
    <div className="flex flex-col gap-1.5">
      <Button size="sm" variant="outline" className="self-start" onClick={onNew}><Plus className="h-3.5 w-3.5" />Agendar mensagem</Button>
      {sorted.length === 0 && <Empty icon={Send} title="Nenhuma mensagem agendada" />}
      {sorted.map((m) => <ScheduledRow key={m.id} m={m} />)}
    </div>
  );
}

const INBOUND_TYPE: Record<RInbound['type'], string> = {
  text: '', image: '📷 Imagem', video: '🎥 Vídeo', audio: '🎤 Áudio', document: '📄 Documento', sticker: 'Figurinha', location: '📍 Localização', contact: '👤 Contato',
};

/** Mensagens que o contato mandou para o WhatsApp da empresa (gravadas pelo servidor). */
function InboundMessages({ contact }: { contact: Contact }) {
  const [page, setPage] = useState<Page<RInbound> | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const load = async () => {
    if (!contact.remoteId) return;
    setLoading(true); setErr('');
    try { setPage(await waCall<Page<RInbound>>('data', { op: 'listInbound', args: { contact_id: contact.remoteId, limit: 50 } })); }
    catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [contact.remoteId]);

  if (!contact.remoteId) return <Empty icon={Inbox} title="Contato ainda não está no servidor" text="Entre na extensão e sincronize: as mensagens recebidas aparecem aqui depois que o contato existir no servidor." />;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <p className="flex-1 text-[11px] text-muted">Recebidas pelo WhatsApp da empresa (só conversas individuais; mídias mostram o tipo e a legenda).</p>
        <Button size="icon-sm" variant="ghost" title="Atualizar" onClick={load} disabled={loading}>{loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}</Button>
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
      {page && page.items.length === 0 && <Empty icon={Inbox} title="Nenhuma mensagem recebida" />}
      {page?.items.map((m) => (
        <div key={m.id} className="rounded-lg border border-border bg-card px-2.5 py-2 text-xs">
          <div className="mb-0.5 flex items-center gap-1.5 text-[11px] text-muted">
            {INBOUND_TYPE[m.type] && <span>{INBOUND_TYPE[m.type]}</span>}
            <span className="ml-auto" title={fmtDateTime(m.received_at)}>{relativeTime(m.received_at)}</span>
          </div>
          {m.text ? <p className="whitespace-pre-wrap break-words">{m.text}</p> : <p className="text-muted">(sem texto)</p>}
        </div>
      ))}
      {page && page.total > page.items.length && <p className="text-center text-[11px] text-muted">Mostrando as {page.items.length} mais recentes de {page.total}.</p>}
    </div>
  );
}

// ===================== Timeline =====================

const TL_ICON: Partial<Record<InteractionType, React.ElementType>> = {
  note_added: StickyNote, note_edited: Pencil, status_changed: Activity, sale: CheckCircle2, task_created: ListTodo, task_done: CheckCircle2,
  message_scheduled: CalendarClock, message_sent: Send, message_cancelled: X, tag_added: TagIcon, tag_removed: TagIcon, opt_out: Ban, contact_created: Plus, manual_interaction: MessageCircle,
};
const TL_COLOR: Partial<Record<InteractionType, string>> = { sale: 'text-success', task_done: 'text-success', message_sent: 'text-success', opt_out: 'text-danger', status_changed: 'text-primary', message_scheduled: 'text-primary' };

export function Timeline({ contactId, limit = 100, showContact }: { contactId?: string; limit?: number; showContact?: boolean }) {
  const items = useLiveQuery(
    () => (contactId ? db.interactions.where('contactId').equals(contactId).toArray().then((a) => a.sort((x, y) => y.createdAt.localeCompare(x.createdAt)).slice(0, limit)) : db.interactions.orderBy('createdAt').reverse().limit(limit).toArray()),
    [contactId, limit],
  );
  const contacts = useLiveQuery(() => (showContact ? db.contacts.toArray() : Promise.resolve([] as Contact[])), [showContact]);
  const names = useMemo(() => new Map((contacts ?? []).map((c) => [c.id, c.name])), [contacts]);
  if (!items) return null;
  if (items.length === 0) return <Empty icon={Activity} title="Sem atividade ainda" />;
  return (
    <ol className="relative ml-2 border-l border-border">
      {items.map((it) => {
        const Icon = TL_ICON[it.type] ?? Activity;
        return (
          <li key={it.id} className="mb-3 ml-4 animate-fade-in">
            <span className="absolute -left-[9px] flex h-[18px] w-[18px] items-center justify-center rounded-full border border-border bg-bg2"><Icon className={cn('h-2.5 w-2.5 text-muted', TL_COLOR[it.type])} /></span>
            <p className="text-[13px] leading-snug">{showContact && names.get(it.contactId) && <span className="font-medium">{names.get(it.contactId)} · </span>}<span className="text-fg/90">{it.description}</span></p>
            <p className="text-[11px] text-muted">{relativeTime(it.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}

// ===================== Pedidos do Contato =====================

function ContactOrders({ contact }: { contact: Contact }) {
  const [orders, setOrders] = useState<ROrder[] | null>(null);
  const [err, setErr] = useState('');

  const load = () => {
    setErr('');
    const args = contact.remoteId
      ? { contact_id: contact.remoteId, limit: 25 }
      : { search: contact.phone, limit: 25 };
    waCall<Page<ROrder>>('data', { op: 'listOrders', args })
      .then((res) => setOrders(res.items))
      .catch((e) => setErr((e as Error).message));
  };

  useEffect(() => { load(); }, [contact.id, contact.remoteId, contact.phone]);

  if (err) return <p className="text-xs text-danger">{err}</p>;
  if (orders === null) return <div className="flex items-center gap-2 py-6 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Carregando pedidos…</div>;
  if (orders.length === 0) return <Empty icon={ShoppingBag} title="Sem pedidos ainda" text="Os pedidos feitos por este cliente no Catálogo Digital aparecem aqui." />;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span>{orders.length} pedido(s)</span>
        <button type="button" onClick={load} className="inline-flex items-center gap-1 hover:text-fg"><RefreshCw className="h-3 w-3" />Atualizar</button>
      </div>
      {orders.map((o) => (
        <div key={o.id} className="rounded-lg border border-border bg-bg2 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-bold text-primary">{o.code}</span>
            <Badge tone={o.status === 'canceled' ? 'red' : o.status === 'delivered' ? 'green' : 'blue'}>{o.status_label}</Badge>
          </div>
          <p className="mt-1 text-muted">{o.items.map((i) => `${i.quantity}x ${i.product_name}`).join(', ')}</p>
          <div className="mt-1.5 flex items-center justify-between text-[11px]">
            <span className="text-muted">{fmtDateTime(o.created_at)}</span>
            <span className="font-semibold text-fg">{o.total_label} · {o.payment_status_label}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ===================== Agendamentos do Contato =====================

const APPT_STATUS_LABEL: Record<RAppointmentStatus, { label: string; tone: 'blue' | 'green' | 'amber' | 'neutral' | 'red' }> = {
  scheduled: { label: 'Pendente', tone: 'blue' },
  confirmed: { label: 'Confirmado', tone: 'green' },
  in_progress: { label: 'Em atendimento', tone: 'amber' },
  completed: { label: 'Concluído', tone: 'green' },
  canceled: { label: 'Cancelado', tone: 'neutral' },
  no_show: { label: 'Não compareceu', tone: 'red' },
};

function ContactAppointments({ contact }: { contact: Contact }) {
  const [items, setItems] = useState<RAppointment[] | null>(null);
  const [err, setErr] = useState('');

  const load = () => {
    setErr('');
    const digits = contact.phone.replace(/\D/g, '');
    const args = contact.remoteId ? { contact_id: contact.remoteId, limit: 50 } : { limit: 100 };
    waCall<Page<RAppointment>>('data', { op: 'listAppointments', args })
      .then((res) => {
        const list = contact.remoteId
          ? res.items
          : res.items.filter((a) => digits && a.contact_phone.replace(/\D/g, '').endsWith(digits.slice(-9)));
        setItems([...list].sort((a, b) => b.starts_at.localeCompare(a.starts_at)));
      })
      .catch((e) => setErr((e as Error).message));
  };

  useEffect(() => { load(); }, [contact.id, contact.remoteId, contact.phone]);

  const openNewAppointment = () => {
    const q = new URLSearchParams();
    if (contact.remoteId) q.set('contact', contact.remoteId);
    if (contact.name) q.set('name', contact.name);
    if (contact.phone) q.set('phone', contact.phone);
    window.location.hash = `#/appointments?${q.toString()}`;
  };

  const completed = (items ?? []).filter((a) => a.status === 'completed');
  const activeCount = (items ?? []).filter((a) => a.status !== 'canceled').length;
  const lastVisit = completed[0] ?? (items ?? []).find((a) => a.starts_at < new Date().toISOString() && a.status !== 'canceled');

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="primary" onClick={openNewAppointment}>
          <Plus className="h-3.5 w-3.5" />Novo agendamento
        </Button>
        <button type="button" onClick={load} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-fg">
          <RefreshCw className="h-3 w-3" />Atualizar
        </button>
      </div>

      {err && <p className="text-xs text-danger">{err}</p>}
      {items === null ? (
        <div className="flex items-center gap-2 py-6 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Carregando agendamentos…</div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg border border-border bg-bg2 p-2 text-center">
              <p className="text-[10px] text-muted">Atendimentos</p>
              <p className="text-sm font-bold">{activeCount}</p>
            </div>
            <div className="rounded-lg border border-border bg-bg2 p-2 text-center">
              <p className="text-[10px] text-muted">Concluídos</p>
              <p className="text-sm font-bold text-success">{completed.length}</p>
            </div>
            <div className="rounded-lg border border-border bg-bg2 p-2 text-center">
              <p className="text-[10px] text-muted">Último</p>
              <p className="truncate text-[11px] font-semibold">
                {lastVisit ? new Date(lastVisit.starts_at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—'}
              </p>
            </div>
          </div>

          {items.length === 0 ? (
            <Empty icon={CalendarCheck} title="Sem agendamentos" text="Crie um novo agendamento para este cliente acima." />
          ) : (
            <div className="space-y-2">
              {items.map((a) => {
                const st = APPT_STATUS_LABEL[a.status];
                return (
                  <div key={a.id} className="rounded-lg border border-border bg-bg2 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{a.service_name}</span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {fmtDateTime(a.starts_at)} · {a.duration_minutes} min
                      {a.professional_name ? ` · ${a.professional_name}` : ''}
                    </p>
                    {a.notes && <p className="mt-1 line-clamp-2 text-[11px] text-muted/90">{a.notes}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
