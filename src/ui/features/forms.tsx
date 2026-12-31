import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Copy, Send, CalendarClock, Star, AlertTriangle, Check, MessageCircle, X, Repeat } from 'lucide-react';
import {
  CONTACT_STATUS, CONSENT, LEAD_SOURCES, PRIORITY, TAG_COLORS, TEMPLATE_CATEGORIES, TASK_STATUS, PAYMENT_METHOD, TASK_CATEGORY_SUGGESTIONS, parseBRL,
  createContact, updateContact, createTag, createTask, updateTask, scheduleMessage, rescheduleMessage, checkScheduleWindow,
  templateVarsFor, renderTemplate, markTemplateUsed, formatPhone, fromLocalInput, toLocalInput, addDays, normalizeText,
  logInteraction, chatSuggestions, normalizePhone, isValidPhone, phoneKey,
  type Contact, type ContactStatus, type ConsentStatus, type Priority, type Task, type TaskStatus, type MessageTemplate, type ScheduledMessage, type PaymentMethod,
  RECURRENCE_LABEL, recurrenceText, nextOccurrence, type Recurrence, type RecurrenceFrequency,
} from '@/core';
import { Button, Field, Input, Modal, Select, Textarea, TagChip, useFeedback, Badge, Avatar } from '../components/ui';
import { useContacts, useSettings, useTags, useTasks, useTemplates } from '../hooks/data';
import { copyText, cn } from '../lib';
import { AiAssistButton } from './ai';
import { waCall } from './waapi';
import { useAuthUser } from './waapi';
import type { WaUser } from '@/core';
import { ACTIVE_CHAT_KEY, type ActiveChat } from '@/shared/messages';

const looksLikePhone = (s?: string) => !!s && /^\+?[\d\s().-]{8,}$/.test(s.trim());

/** Conversa aberta no WhatsApp (últimas 2 h) que ainda não está no CRM. */
async function activeChatNotInCrm(knownKeys: Set<string>): Promise<{ name?: string; phone: string } | null> {
  if (typeof chrome === 'undefined' || !chrome.storage?.session) return null;
  const chat = (await chrome.storage.session.get(ACTIVE_CHAT_KEY))[ACTIVE_CHAT_KEY] as ActiveChat | undefined;
  if (!chat?.phone || Date.now() - new Date(chat.detectedAt).getTime() > 2 * 3_600_000) return null;
  if (knownKeys.has(phoneKey(normalizePhone(chat.phone)))) return null;
  return { name: looksLikePhone(chat.name) ? undefined : chat.name, phone: chat.phone };
}

// ===================== Contato =====================

export function ContactFormModal({ open, onClose, contact, initialPhone, initialName, onSaved }: {
  open: boolean; onClose: () => void; contact?: Contact; initialPhone?: string; initialName?: string; onSaved?: (c: Contact) => void;
}) {
  const { run } = useFeedback();
  const allContacts = useContacts() ?? [];
  const settings = useSettings();
  const [suggestions, setSuggestions] = useState<{ name: string; phone: string }[]>([]);
  const [suggestOpen, setSuggestOpen] = useState<'name' | 'phone' | null>(null);
  const [autoFrom, setAutoFrom] = useState<string | null>(null);
  const blurTimer = useRef<number>();
  const openSuggest = (k: 'name' | 'phone') => { window.clearTimeout(blurTimer.current); setSuggestOpen(k); };
  const closeSuggestSoon = () => { window.clearTimeout(blurTimer.current); blurTimer.current = window.setTimeout(() => setSuggestOpen(null), 150); };
  const empty = { name: '', phone: '', email: '', company: '', source: 'WhatsApp', owner: '', category: '', status: 'lead' as ContactStatus, potentialValue: '', observations: '', consentStatus: 'unknown' as ConsentStatus, blocked: false, avatarUrl: '' };
  const [f, setF] = useState(empty);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (contact)
      setF({ name: contact.name, phone: formatPhone(contact.phone), email: contact.email ?? '', company: contact.company ?? '', source: contact.source ?? '', owner: contact.owner ?? '', category: contact.category ?? '', status: contact.status, potentialValue: contact.potentialValue?.toString() ?? '', observations: contact.observations ?? '', consentStatus: contact.consentStatus, blocked: contact.blocked, avatarUrl: contact.avatarUrl ?? '' });
    else setF({ ...empty, phone: initialPhone ?? '', name: initialName ?? '' });
    setTagIds(contact?.tagIds ?? []);
    setAutoFrom(null);
    setSuggestOpen(null);
    if (!contact) {
      chatSuggestions().then(setSuggestions).catch(() => setSuggestions([]));
      // Preenchimento automático com a conversa aberta no WhatsApp
      if (!initialPhone) {
        const keys = new Set(allContacts.map((c) => phoneKey(c.phone)));
        activeChatNotInCrm(keys).then((chat) => {
          if (!chat) return;
          setF((x) => (x.phone ? x : { ...x, phone: formatPhone(normalizePhone(chat.phone)), name: x.name || chat.name || '' }));
          setAutoFrom('Preenchido com a conversa aberta no WhatsApp');
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, contact?.id]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  // Validação ao vivo do telefone
  const normalized = normalizePhone(f.phone, settings.defaultCountryCode);
  const dup = normalized ? allContacts.find((c) => c.id !== contact?.id && phoneKey(c.phone) === phoneKey(normalized)) : undefined;
  const phoneState: { tone: 'ok' | 'warn' | 'err' | 'none'; text: string } = !f.phone.trim()
    ? { tone: 'none', text: 'Identificador principal. DDD + número.' }
    : dup ? { tone: 'warn', text: `Já cadastrado: ${dup.name}` }
      : isValidPhone(normalized) ? { tone: 'ok', text: `WhatsApp: ${formatPhone(normalized)}` }
        : { tone: 'err', text: 'Número incompleto — use DDD + número' };

  // Sugestões das conversas do WhatsApp (por nome ou por dígitos do telefone)
  const matches = useMemo(() => {
    if (contact || !suggestOpen) return [];
    if (suggestOpen === 'name') {
      const q = normalizeText(f.name.trim());
      return q.length < 2 ? [] : suggestions.filter((s) => normalizeText(s.name).includes(q)).slice(0, 6);
    }
    const d = f.phone.replace(/\D/g, '');
    return d.length < 4 ? [] : suggestions.filter((s) => s.phone.includes(d)).slice(0, 6);
  }, [suggestOpen, f.name, f.phone, suggestions, contact]);
  const pick = (s: { name: string; phone: string }) => {
    setF((x) => ({ ...x, name: s.name, phone: formatPhone(s.phone) }));
    setAutoFrom('Preenchido a partir das suas conversas do WhatsApp');
    setSuggestOpen(null);
  };
  const SuggestList = () => matches.length ? (
    <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-lg border border-border bg-bg2 p-1 shadow-xl animate-pop-in">
      <p className="px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted">Do seu WhatsApp</p>
      {matches.map((s) => (
        <button key={s.phone} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-card">
          <MessageCircle className="h-3.5 w-3.5 text-success" /><span className="flex-1 truncate text-[13px]">{s.name}</span><span className="text-xs text-muted">{formatPhone(s.phone)}</span>
        </button>
      ))}
    </div>
  ) : null;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    const data = {
      name: f.name, phone: f.phone, email: f.email || undefined, company: f.company || undefined, source: f.source || undefined,
      owner: f.owner || undefined, category: f.category || undefined, status: f.status, consentStatus: f.consentStatus, blocked: f.blocked,
      potentialValue: f.potentialValue ? Number(f.potentialValue.replace(',', '.')) : undefined, observations: f.observations || undefined,
      avatarUrl: f.avatarUrl || undefined, tagIds,
    };
    const saved = await run(() => (contact ? updateContact(contact.id, data) : createContact(data)), contact ? 'Contato atualizado' : 'Contato criado');
    setSaving(false);
    if (saved) {
      onSaved?.(saved);
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={contact ? 'Editar contato' : 'Novo contato'} width={560}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={() => submit()} loading={saving}>Salvar <span className="opacity-60">⌘↵</span></Button></>}>
      <form onSubmit={submit} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && submit()} className="grid grid-cols-2 gap-3">
        {autoFrom && (
          <div className="col-span-2 -mb-1 flex items-center gap-2 rounded-md border border-success/25 bg-success/[.07] px-2.5 py-1.5 text-xs text-success animate-fade-in">
            <MessageCircle className="h-3.5 w-3.5" />{autoFrom}
            <button type="button" className="ml-auto text-muted hover:text-fg" title="Limpar" onClick={() => { setF((x) => ({ ...x, name: '', phone: '' })); setAutoFrom(null); }}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <Field label="Nome *">
          <div className="relative">
            <Input autoFocus value={f.name} onChange={(e) => { set('name', e.target.value); openSuggest('name'); }} onFocus={() => openSuggest('name')} onBlur={closeSuggestSoon} placeholder={suggestions.length ? 'Digite para buscar no seu WhatsApp' : 'Nome do contato'} autoComplete="off" />
            {suggestOpen === 'name' && <SuggestList />}
          </div>
        </Field>
        <Field label="Telefone (WhatsApp) *">
          <div className="relative">
            <Input value={f.phone} inputMode="tel" autoComplete="off"
              onChange={(e) => { set('phone', e.target.value); openSuggest('phone'); }}
              onFocus={() => openSuggest('phone')}
              onBlur={() => { closeSuggestSoon(); if (isValidPhone(normalized)) set('phone', formatPhone(normalized)); }}
              placeholder="+55 88 99999-9999"
              className={cn(phoneState.tone === 'err' && 'border-danger/60', phoneState.tone === 'warn' && 'border-warn/60', phoneState.tone === 'ok' && 'border-success/50')} />
            {suggestOpen === 'phone' && <SuggestList />}
          </div>
          <span className={cn('flex items-center gap-1 text-[11px]', { ok: 'text-success', warn: 'text-warn', err: 'text-danger', none: 'text-muted/80' }[phoneState.tone])}>
            {phoneState.tone === 'ok' && <Check className="h-3 w-3" />}{phoneState.tone === 'warn' && <AlertTriangle className="h-3 w-3" />}{phoneState.text}
          </span>
        </Field>
        <Field label="Empresa"><Input value={f.company} onChange={(e) => set('company', e.target.value)} /></Field>
        <Field label="E-mail"><Input type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Status">
          <Select value={f.status} onChange={(e) => set('status', e.target.value as ContactStatus)}>
            {Object.entries(CONTACT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="Valor potencial (R$)"><Input inputMode="decimal" value={f.potentialValue} onChange={(e) => set('potentialValue', e.target.value)} placeholder="0" /></Field>
        <Field label="Origem do lead">
          <Select value={f.source} onChange={(e) => set('source', e.target.value)}>
            <option value="">—</option>
            {[...new Set([...LEAD_SOURCES, f.source].filter(Boolean))].map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Responsável"><Input value={f.owner} onChange={(e) => set('owner', e.target.value)} placeholder="Você" /></Field>
        <Field label="Categoria"><Input value={f.category} onChange={(e) => set('category', e.target.value)} placeholder="Ex.: Cliente VIP" /></Field>
        <Field label="Consentimento de comunicação">
          <Select value={f.consentStatus} onChange={(e) => set('consentStatus', e.target.value as ConsentStatus)}>
            {Object.entries(CONSENT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="Tags" className="col-span-2"><TagPicker value={tagIds} onChange={setTagIds} /></Field>
        <Field label="Observações" className="col-span-2"><Textarea value={f.observations} onChange={(e) => set('observations', e.target.value)} rows={3} /></Field>
        <Field label="Foto (URL, opcional)" className="col-span-2"><Input value={f.avatarUrl} onChange={(e) => set('avatarUrl', e.target.value)} placeholder="https://…" /></Field>
        <label className="col-span-2 flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={f.blocked} onChange={(e) => set('blocked', e.target.checked)} /> Bloquear contato (nenhuma mensagem poderá ser agendada)
        </label>
      </form>
    </Modal>
  );
}

// ===================== Tags =====================

export function TagPicker({ value, onChange, onAdd, onRemove }: { value: string[]; onChange?: (v: string[]) => void; onAdd?: (id: string) => void; onRemove?: (id: string) => void }) {
  const tags = useTags() ?? [];
  const { run } = useFeedback();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const selected = tags.filter((t) => value.includes(t.id));
  const options = tags.filter((t) => !value.includes(t.id) && normalizeText(t.name).includes(normalizeText(q)));
  const exact = tags.some((t) => t.name.toLowerCase() === q.trim().toLowerCase());
  const add = (id: string) => { onChange?.([...value, id]); onAdd?.(id); setQ(''); };
  const remove = (id: string) => { onChange?.(value.filter((x) => x !== id)); onRemove?.(id); };
  const createAndAdd = async () => {
    const t = await run(() => createTag(q, TAG_COLORS[tags.length % TAG_COLORS.length]), 'Tag criada');
    if (t) add(t.id);
  };
  return (
    <div className="relative">
      <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-md border border-border bg-bg2 px-1.5 py-1" onClick={() => setOpen(true)}>
        {selected.map((t) => <TagChip key={t.id} name={t.name} color={t.color} onRemove={() => remove(t.id)} />)}
        <input
          value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); if (options[0]) add(options[0].id); else if (q.trim()) createAndAdd(); }
            if (e.key === 'Backspace' && !q && selected.length) remove(selected[selected.length - 1].id);
          }}
          placeholder={selected.length ? '' : 'Adicionar tag…'} className="min-w-[90px] flex-1 bg-transparent px-1 text-[13px] outline-none placeholder:text-muted/70"
        />
      </div>
      {open && (options.length > 0 || (q.trim() && !exact)) && (
        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-border bg-bg2 p-1 shadow-xl animate-pop-in">
          {options.map((t) => (
            <button key={t.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(t.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-card">
              <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />{t.name}
            </button>
          ))}
          {q.trim() && !exact && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={createAndAdd} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-primary hover:bg-card">
              <Plus className="h-3.5 w-3.5" /> Criar tag “{q.trim()}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ===================== Contato (seletor) =====================

export function ContactSelect({ value, onChange }: { value?: string; onChange: (id: string) => void }) {
  const contacts = useContacts() ?? [];
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const cur = contacts.find((c) => c.id === value);
  const list = useMemo(() => {
    const n = normalizeText(q);
    const d = q.replace(/\D/g, '');
    return contacts.filter((c) => !n || normalizeText(c.name).includes(n) || (d.length > 2 && c.phone.includes(d))).slice(0, 8);
  }, [contacts, q]);
  return (
    <div className="relative">
      {cur && !open ? (
        <button type="button" onClick={() => setOpen(true)} className="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-bg2 px-2 text-left">
          <Avatar name={cur.name} size={20} /><span className="flex-1 truncate">{cur.name}</span><span className="text-xs text-muted">{formatPhone(cur.phone)}</span>
        </button>
      ) : (
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" />
          <Input autoFocus={open} className="pl-8" placeholder="Buscar contato por nome ou telefone" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
        </div>
      )}
      {open && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-border bg-bg2 p-1 shadow-xl">
          {list.length === 0 && <p className="px-2 py-2 text-xs text-muted">Nenhum contato encontrado.</p>}
          {list.map((c) => (
            <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(c.id); setOpen(false); setQ(''); }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-card">
              <Avatar name={c.name} size={20} /><span className="flex-1 truncate">{c.name}</span><span className="text-xs text-muted">{formatPhone(c.phone)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ===================== Tarefa =====================

export function TaskFormModal({ open, onClose, task, contactId, defaultStatus, columnId }: { open: boolean; onClose: () => void; task?: Task; contactId?: string; defaultStatus?: TaskStatus; columnId?: string }) {
  const { run } = useFeedback();
  const tomorrow9 = () => { const d = addDays(new Date(), 1); d.setHours(9, 0, 0, 0); return d.toISOString(); };
  const [f, setF] = useState({ title: '', description: '', contactId: '', assignedTo:'', dueAt: '', priority: 'medium' as Priority, status: 'pending' as TaskStatus, category: '', value: '', paymentMethod: '' as PaymentMethod | '' });
  const me=useAuthUser();const [assignees,setAssignees]=useState<WaUser[]>([]);
  const allTasks = useTasks();
  const categories = useMemo(() => Array.from(new Set([...TASK_CATEGORY_SUGGESTIONS, ...(allTasks ?? []).map((t) => t.category?.trim()).filter((c): c is string => !!c)])).sort((a, b) => a.localeCompare(b, 'pt-BR')), [allTasks]);
  useEffect(() => {
    if (!open) return;
    void (async()=>{try{const page=await waCall<{items:WaUser[]}>('listUsers',{limit:100});setAssignees([...(me?[me]:[]),...page.items].filter((u,i,a)=>a.findIndex((x)=>x.id===u.id)===i))}catch{setAssignees(me?[me]:[])}})();
    setF(task
      ? { title: task.title, description: task.description ?? '', contactId: task.contactId ?? '', assignedTo:task.assignedTo??'', dueAt: toLocalInput(task.dueAt), priority: task.priority, status: task.status, category: task.category ?? '', value: task.value != null ? task.value.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '', paymentMethod: task.paymentMethod ?? '' }
      : { title: '', description: '', contactId: contactId ?? '', assignedTo:me?.id??'', dueAt: toLocalInput(tomorrow9()), priority: 'medium', status: defaultStatus ?? 'pending', category: '', value: '', paymentMethod: '' });
  }, [open, task?.id, contactId, defaultStatus,me?.id]);
  const valueBad = f.value.trim() !== '' && parseBRL(f.value) === undefined;
  const quick = ['Retornar ligação', 'Enviar orçamento', 'Confirmar pedido', 'Verificar pagamento', 'Entrar em contato', 'Solicitar feedback', 'Resolver problema'];
  const submit = async () => {
    if (valueBad) return;
    const data = {
      title: f.title, description: f.description || undefined, contactId: f.contactId || undefined, assignedTo:f.assignedTo||undefined,dueAt: fromLocalInput(f.dueAt), priority: f.priority, status: f.status,
      category: f.category.trim() || undefined, value: parseBRL(f.value), paymentMethod: f.paymentMethod || undefined,
    };
    const ok = await run(() => (task ? updateTask(task.id, data) : createTask({ ...data, ...(columnId ? { columnId } : {}) })), task ? 'Tarefa atualizada' : 'Tarefa criada');
    if (ok) onClose();
  };
  const preset = (days: number, h = 9) => { const d = addDays(new Date(), days); d.setHours(h, 0, 0, 0); setF((x) => ({ ...x, dueAt: toLocalInput(d.toISOString()) })); };
  return (
    <Modal open={open} onClose={onClose} title={task ? 'Editar tarefa' : 'Nova tarefa'} width={520}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={submit}>Salvar</Button></>}>
      <div className="grid gap-3" onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && submit()}>
        <Field label="Título *"><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="O que precisa ser feito?" /></Field>
        {!task && (
          <div className="-mt-1 flex flex-wrap gap-1">
            {quick.map((q) => <button key={q} onClick={() => setF({ ...f, title: q })} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted hover:border-primary/50 hover:text-fg">{q}</button>)}
          </div>
        )}
        <Field label="Contato relacionado"><ContactSelect value={f.contactId} onChange={(id) => setF({ ...f, contactId: id })} /></Field>
        {assignees.length>1&&<Field label="Responsável"><Select value={f.assignedTo} onChange={(e)=>setF({...f,assignedTo:e.target.value})}><option value="">Sem responsável</option>{assignees.map((u)=><option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data e horário"><Input type="datetime-local" value={f.dueAt} onChange={(e) => setF({ ...f, dueAt: e.target.value })} /></Field>
          <Field label="Prioridade">
            <Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Priority })}>
              {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </Select>
          </Field>
        </div>
        <div className="-mt-1 flex gap-1">
          {[['Hoje 17h', 0, 17], ['Amanhã', 1, 9], ['Em 3 dias', 3, 9], ['Próx. semana', 7, 9]].map(([l, d, h]) => (
            <button key={l as string} onClick={() => preset(d as number, h as number)} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted hover:text-fg">{l}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status">
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as TaskStatus })}>
              {Object.entries(TASK_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </Select>
          </Field>
          <Field label="Categoria">
            <Input list="task-categories" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Ex.: Venda" />
            <datalist id="task-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor (R$)" hint={valueBad ? 'Valor inválido. Ex.: 1.250,00' : 'Entra no painel de Vendas'}>
            <Input inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} placeholder="0,00" className={cn(valueBad && 'border-danger')} />
          </Field>
          <Field label="Forma de pagamento">
            <Select value={f.paymentMethod} onChange={(e) => setF({ ...f, paymentMethod: e.target.value as PaymentMethod | '' })}>
              <option value="">Não informada</option>
              {Object.entries(PAYMENT_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Descrição"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={3} /></Field>
      </div>
    </Modal>
  );
}

// ===================== Template: preencher variáveis + preview =====================

export function useTemplateComposer(contact?: Contact) {
  const [template, setTemplate] = useState<MessageTemplate | undefined>();
  const [vars, setVars] = useState<Record<string, string>>({});
  const [text, setText] = useState('');
  const [auto, setAuto] = useState<Record<string, string | undefined>>({});
  useEffect(() => { templateVarsFor(contact).then(setAuto); }, [contact?.id]);
  useEffect(() => {
    if (template) setText(renderTemplate(template.content, { ...auto, ...vars }));
  }, [template, vars, auto]);
  const missing = useMemo(() => Array.from(new Set(Array.from(text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)).map((m) => m[1]))), [text]);
  return { template, setTemplate: (t?: MessageTemplate) => { setTemplate(t); setVars({}); if (!t) setText(''); }, vars, setVars, text, setText, missing, auto };
}

export function TemplateList({ onPick, selectedId, compact }: { onPick: (t: MessageTemplate) => void; selectedId?: string; compact?: boolean }) {
  const templates = useTemplates() ?? [];
  const [q, setQ] = useState('');
  const list = useMemo(
    () => templates
      .filter((t) => !q || normalizeText(t.name + ' ' + t.content).includes(normalizeText(q)))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.usageCount - a.usageCount || a.name.localeCompare(b.name)),
    [templates, q],
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="relative"><Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" /><Input className="pl-8" placeholder="Buscar template" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className={cn('flex flex-col gap-1 overflow-y-auto', compact ? 'max-h-48' : 'max-h-64')}>
        {list.map((t) => (
          <button key={t.id} onClick={() => onPick(t)} className={cn('rounded-md border px-2.5 py-1.5 text-left transition-colors', selectedId === t.id ? 'border-primary/60 bg-primary/10' : 'border-transparent hover:bg-card')}>
            <div className="flex items-center gap-1.5 text-[13px] font-medium">{t.favorite && <Star className="h-3 w-3 fill-warn text-warn" />}{t.name}<span className="ml-auto text-[10px] font-normal text-muted">{TEMPLATE_CATEGORIES[t.category]}</span></div>
            <p className="truncate text-xs text-muted">{t.content}</p>
          </button>
        ))}
        {list.length === 0 && <p className="px-2 py-3 text-xs text-muted">Nenhum template.</p>}
      </div>
    </div>
  );
}

/** Modal "Usar template": escolher, preencher variáveis, preview, copiar / abrir no WhatsApp / agendar. */
export function UseTemplateModal({ open, onClose, contact, onSchedule }: { open: boolean; onClose: () => void; contact?: Contact; onSchedule?: (text: string, templateId?: string) => void }) {
  const c = useTemplateComposer(contact);
  const { toast, run } = useFeedback();
  const settings = useSettings();
  useEffect(() => { if (!open) c.setTemplate(undefined); }, [open]);
  const vars = c.template?.variables ?? [];
  const copy = async () => {
    if (await copyText(c.text)) { toast('Mensagem copiada — cole no WhatsApp'); if (c.template) await markTemplateUsed(c.template.id); onClose(); }
  };
  const openWa = async () => {
    if (!contact) return;
    const ok = await run(async () => {
      if (!settings.waApi.enabled) throw new Error('Entre com um usuário dono ou atendente para enviar — os envios saem só pelo WhatsApp da empresa (API).');
      const m = await waCall<{ id: string; to: string }>('sendText', { to: contact.phone, text: c.text });
      if (c.template) await markTemplateUsed(c.template.id);
      await logInteraction(contact.id, 'message_sent', `Mensagem enviada pela API (template): ${c.text.slice(0, 120)}`, { messageId: m.id, via: 'api' });
      return true;
    }, 'Mensagem enviada pela sua API');
    if (ok) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title="Usar template" description={contact ? `Para ${contact.name}` : undefined} width={720}>
      <div className="grid gap-4 md:grid-cols-[260px_1fr]">
        <TemplateList onPick={c.setTemplate} selectedId={c.template?.id} />
        <div className="flex flex-col gap-3">
          {!c.template ? <p className="py-10 text-center text-xs text-muted">Escolha um template à esquerda.</p> : (
            <>
              {vars.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {vars.map((v) => (
                    <Field key={v} label={`{{${v}}}`}>
                      <Input value={c.vars[v] ?? c.auto[v] ?? ''} onChange={(e) => c.setVars({ ...c.vars, [v]: e.target.value })} placeholder={v} />
                    </Field>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between"><span className="text-xs font-medium text-muted">Preview (editável)</span><AiAssistButton text={c.text} onResult={c.setText} contactId={contact?.id} /></div>
              <Textarea rows={7} value={c.text} onChange={(e) => c.setText(e.target.value)} />
              {c.missing.length > 0 && <p className="flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" />Variáveis sem valor: {c.missing.join(', ')}</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button onClick={copy}><Copy className="h-3.5 w-3.5" />Copiar</Button>
                {onSchedule && <Button onClick={() => { onSchedule(c.text, c.template?.id); onClose(); }} disabled={c.missing.length > 0}><CalendarClock className="h-3.5 w-3.5" />Agendar</Button>}
                {contact && <Button variant="primary" onClick={openWa} disabled={c.missing.length > 0}><Send className="h-3.5 w-3.5" />Enviar agora</Button>}
              </div>
              {contact && <p className="text-[11px] text-muted">“Enviar agora” envia na hora pelo WhatsApp da empresa (API) (sem reenvio automático se der erro). Para outro horário, use “Agendar”.</p>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ===================== Agendamento =====================

/** Valor do campo de repetição: frequência ('' = não repete) e data final opcional (yyyy-mm-dd). */
export interface RepeatValue { frequency: RecurrenceFrequency | ''; until: string }
export const NO_REPEAT: RepeatValue = { frequency: '', until: '' };
const dateInput = (iso?: string) => (iso ? toLocalInput(iso).slice(0, 10) : '');
/** Converte o campo para a repetição; a data final vale até o fim do dia. */
export const repeatToRecurrence = (v: RepeatValue): Omit<Recurrence, 'anchor'> | undefined =>
  (v.frequency ? { frequency: v.frequency, ...(v.until ? { until: new Date(`${v.until}T23:59:59`).toISOString() } : {}) } : undefined);

export function RepeatField({ value, onChange, at }: { value: RepeatValue; onChange: (v: RepeatValue) => void; at: string }) {
  const rec = repeatToRecurrence(value);
  const anchor = fromLocalInput(at);
  const full = rec && anchor ? { ...rec, anchor } : undefined;
  const next = full ? nextOccurrence(full, new Date(full.anchor)) : undefined;
  const badUntil = !!rec?.until && !!anchor && rec.until < anchor;
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Repetir">
          <Select value={value.frequency} onChange={(e) => onChange({ frequency: e.target.value as RepeatValue['frequency'], until: e.target.value ? value.until : '' })}>
            <option value="">Não repetir</option>
            {Object.entries(RECURRENCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        {value.frequency && <Field label="Até (opcional)"><Input type="date" min={at.slice(0, 10)} value={value.until} onChange={(e) => onChange({ ...value, until: e.target.value })} /></Field>}
      </div>
      {badUntil && <p className="text-xs text-danger">O fim da repetição precisa ser depois do primeiro envio.</p>}
      {full && !badUntil && (
        <p className="flex items-start gap-1.5 text-[11px] text-muted"><Repeat className="mt-0.5 h-3 w-3 shrink-0" />
          <span>{recurrenceText(full)}{next ? `. Depois do primeiro envio, o próximo é em ${new Date(next).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}. O texto é sempre o mesmo em todos os envios.</span>
        </p>
      )}
    </div>
  );
}

export function ScheduleModal({ open, onClose, contactId, initialText, templateId, existing }: {
  open: boolean; onClose: () => void; contactId?: string; initialText?: string; templateId?: string; existing?: ScheduledMessage;
}) {
  const { run } = useFeedback();
  const contacts = useContacts() ?? [];
  const [cid, setCid] = useState('');
  const [tplId, setTplId] = useState<string | undefined>();
  const [text, setText] = useState('');
  const [at, setAt] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [pickTpl, setPickTpl] = useState(false);
  const [repeat, setRepeat] = useState<RepeatValue>(NO_REPEAT);
  const [warn, setWarn] = useState<{ outsideBusinessHours: boolean; inQuietHours: boolean } | null>(null);
  const contact = contacts.find((c) => c.id === cid);
  const comp = useTemplateComposer(contact);
  const settings = useSettings();
  const willAutoSend = settings.autoSend.enabled && (!settings.autoSend.requireConsent || contact?.consentStatus === 'granted');

  useEffect(() => {
    if (!open) return;
    const d = addDays(new Date(), 1); d.setHours(10, 0, 0, 0);
    setCid(existing?.contactId ?? contactId ?? '');
    setText(existing?.content ?? initialText ?? '');
    setAt(toLocalInput(existing?.scheduledAt ?? d.toISOString()));
    setPriority(existing?.priority ?? 'medium');
    setTplId(existing?.templateId ?? templateId);
    setPickTpl(false);
    setRepeat(existing?.recurrence ? { frequency: existing.recurrence.frequency, until: dateInput(existing.recurrence.until) } : NO_REPEAT);
  }, [open]);
  useEffect(() => { if (comp.template) { setText(comp.text); setTplId(comp.template.id); } }, [comp.text]);
  useEffect(() => { const iso = fromLocalInput(at); if (iso) checkScheduleWindow(iso).then(setWarn); }, [at]);

  const blocked = contact && (contact.blocked || contact.consentStatus === 'opted_out');
  const unfilled = /\{\{\s*\w+\s*\}\}/.test(text);
  const submit = async () => {
    const iso = fromLocalInput(at)!;
    // só o texto mudou: mantém a data original da série (ex.: dia 31)
    const old = existing?.recurrence;
    const keepSeries = !!old && old.frequency === repeat.frequency && dateInput(old.until) === repeat.until && at === toLocalInput(existing.scheduledAt);
    const ok = existing
      ? await run(() => rescheduleMessage(existing.id, iso, text, keepSeries ? undefined : repeatToRecurrence(repeat) ?? null), 'Agendamento atualizado')
      : await run(() => scheduleMessage({ contactId: cid, content: text, scheduledAt: iso, priority, templateId: tplId, recurrence: repeatToRecurrence(repeat) }), 'Mensagem agendada');
    if (ok !== undefined) onClose();
  };
  const preset = (days: number, h: number) => { const d = addDays(new Date(), days); d.setHours(h, 0, 0, 0); setAt(toLocalInput(d.toISOString())); };

  return (
    <Modal open={open} onClose={onClose} title={existing ? 'Reagendar mensagem' : 'Agendar mensagem'} width={600}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={submit} disabled={!cid || !text.trim() || !!blocked || unfilled}><CalendarClock className="h-3.5 w-3.5" />{existing ? 'Salvar' : 'Agendar'}</Button></>}>
      <div className="grid gap-3">
        <Field label="Contato">{existing ? <div className="flex h-8 items-center gap-2"><Avatar name={contact?.name ?? '?'} size={20} />{contact?.name}</div> : <ContactSelect value={cid} onChange={setCid} />}</Field>
        {blocked && <p className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger/10 px-2.5 py-2 text-xs text-danger"><AlertTriangle className="h-3.5 w-3.5" />Este contato está bloqueado ou pediu para não ser contatado.</p>}
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted">Mensagem</span>
          <span className="flex gap-1"><AiAssistButton text={text} onResult={setText} contactId={cid || undefined} /><Button size="sm" variant="ghost" onClick={() => setPickTpl((x) => !x)}>{pickTpl ? 'Fechar templates' : 'Usar template'}</Button></span>
        </div>
        {pickTpl && (
          <div className="grid gap-3 rounded-lg border border-border p-2 md:grid-cols-2">
            <TemplateList compact onPick={(t) => comp.setTemplate(t)} selectedId={comp.template?.id} />
            <div className="grid content-start gap-2">
              {(comp.template?.variables ?? []).map((v) => (
                <Field key={v} label={`{{${v}}}`}><Input value={comp.vars[v] ?? comp.auto[v] ?? ''} onChange={(e) => comp.setVars({ ...comp.vars, [v]: e.target.value })} /></Field>
              ))}
              {comp.template && comp.template.variables.length === 0 && <p className="text-xs text-muted">Sem variáveis.</p>}
            </div>
          </div>
        )}
        <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva a mensagem ou use um template" />
        {unfilled && <p className="text-xs text-warn">Preencha as variáveis {'{{…}}'} antes de agendar.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Data e horário"><Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
          <Field label="Prioridade">
            <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} disabled={!!existing}>
              {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </Select>
          </Field>
        </div>
        <div className="-mt-1 flex flex-wrap gap-1">
          {[['Hoje 15h', 0, 15], ['Amanhã 9h', 1, 9], ['Amanhã 14h', 1, 14], ['Em 3 dias', 3, 10], ['Em 7 dias', 7, 10]].map(([l, d, h]) => (
            <button key={l as string} onClick={() => preset(d as number, h as number)} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted hover:text-fg">{l}</button>
          ))}
        </div>
        <RepeatField value={repeat} onChange={setRepeat} at={at} />
        {warn && (warn.outsideBusinessHours || warn.inQuietHours) && (
          <p className="flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" />
            {warn.inQuietHours ? 'Horário dentro do período silencioso.' : 'Fora do horário comercial configurado.'} Você ainda pode agendar.
          </p>
        )}
        {settings.waApi.enabled ? (contact && settings.autoSend.requireConsent && contact.consentStatus !== 'granted'
          ? <p className="flex items-start gap-1.5 text-[11px] text-warn"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />Este contato não está com consentimento “Autorizado”: a mensagem não sai sozinha, fica “Pronta para envio” para você enviar{repeat.frequency ? ', e a repetição só segue depois de cada envio' : ''}. Mude na ficha do contato ou desligue essa exigência em Configurações › Envio automático.</p>
          : <p className="flex items-start gap-1.5 text-[11px] text-success"><Check className="mt-0.5 h-3 w-3 shrink-0" />Sai pela fila do servidor no horário, mesmo com o navegador fechado (o WhatsApp da empresa precisa estar conectado).</p>)
          : willAutoSend
          ? <p className="flex items-start gap-1.5 text-[11px] text-success"><Check className="mt-0.5 h-3 w-3 shrink-0" />Envio automático: no horário, se o WhatsApp Web estiver aberto e você não estiver usando, a mensagem é enviada sozinha. Caso contrário, fica “Pronta para envio”.</p>
          : <p className="flex items-start gap-1.5 text-[11px] text-muted"><Check className="mt-0.5 h-3 w-3 shrink-0" />No horário, você recebe um aviso e a mensagem fica “Pronta para envio”. Um clique abre a conversa com o texto preenchido; o envio final é seu.{settings.autoSend.enabled && settings.autoSend.requireConsent && contact && ' (Envio automático exige consentimento “Autorizado” neste contato.)'}</p>}
      </div>
    </Modal>
  );
}

export function StatusBadge({ status }: { status: ContactStatus }) {
  return <Badge tone={CONTACT_STATUS[status].tone}>{CONTACT_STATUS[status].label}</Badge>;
}
