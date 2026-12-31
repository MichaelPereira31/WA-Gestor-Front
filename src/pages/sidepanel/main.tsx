import { createRoot } from 'react-dom/client';
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, LayoutDashboard, MessageCircle, UserPlus, Link2, CalendarClock, ListTodo, Users, ArrowLeft, Info, RefreshCw } from 'lucide-react';
import '@/styles.css';
import { APP_NAME, db, computeStats, ensureInitialData, findByPhone, formatPhone, normalizeText, CONTACT_STATUS, type Contact } from '@/core';
import { ACTIVE_CHAT_KEY, type ActiveChat } from '@/shared/messages';
import { Avatar, Badge, Button, Empty, FeedbackProvider, Input, SectionTitle, useFeedback } from '@/ui/components/ui';
import { runSync, syncSummaryText } from '@/ui/features/sync';
import { useApplyTheme, useContactMap, useSettings } from '@/ui/hooks/data';
import { ContactDetail, ScheduledRow, TaskRow } from '@/ui/features/contact-detail';
import { ContactFormModal } from '@/ui/features/forms';
import { openDashboard } from '@/ui/lib';
import { AuthGate } from '@/ui/features/waapi';

function useActiveChat(): ActiveChat | null {
  const [chat, setChat] = useState<ActiveChat | null>(null);
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
    const load = async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const r = (await chrome.storage.session.get(ACTIVE_CHAT_KEY))[ACTIVE_CHAT_KEY] as ActiveChat | undefined;
      setChat(tab?.url?.startsWith('https://web.whatsapp.com') && r && (r.tabId == null || r.tabId === tab.id) ? r : null);
    };
    load();
    const onChange = (c: Record<string, chrome.storage.StorageChange>) => c[ACTIVE_CHAT_KEY] && load();
    chrome.storage.session.onChanged.addListener(onChange);
    chrome.tabs.onActivated.addListener(load);
    chrome.tabs.onUpdated.addListener(load);
    return () => {
      chrome.storage.session.onChanged.removeListener(onChange);
      chrome.tabs.onActivated.removeListener(load);
      chrome.tabs.onUpdated.removeListener(load);
    };
  }, []);
  return chat;
}

async function getNameLinks(): Promise<Record<string, string>> {
  if (typeof chrome === 'undefined' || !chrome.storage) return {};
  return ((await chrome.storage.local.get('nameLinks')).nameLinks ?? {}) as Record<string, string>;
}

function SidePanel() {
  useApplyTheme();
  const chat = useActiveChat();
  const [manual, setManual] = useState<string | null>(null);
  const [resolved, setResolved] = useState<{ key: string; contact?: Contact } | null>(null);
  const [creating, setCreating] = useState(false);
  const [linking, setLinking] = useState(false);
  const contactsVersion = useLiveQuery(() => db.contacts.count(), []);
  useEffect(() => { ensureInitialData(); }, []);

  // Resolve a conversa aberta → contato (telefone primeiro, depois vínculo/nome)
  const chatKey = chat ? `${chat.phone ?? ''}|${chat.name ?? ''}` : '';
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!chat || (!chat.phone && !chat.name)) return setResolved(null);
      let c = chat.phone ? await findByPhone(chat.phone) : undefined;
      if (!c && chat.name) {
        const links = await getNameLinks();
        c = links[chat.name] ? await db.contacts.get(links[chat.name]) : await db.contacts.filter((x) => x.name.toLowerCase() === chat.name!.toLowerCase()).first();
      }
      if (alive) setResolved({ key: chatKey, contact: c });
    })();
    return () => { alive = false; };
  }, [chatKey, contactsVersion]);
  useEffect(() => setManual(null), [chatKey]);

  const link = async (contactId: string) => {
    if (!chat?.name) return;
    const links = await getNameLinks();
    await chrome.storage.local.set({ nameLinks: { ...links, [chat.name]: contactId } });
    setLinking(false);
    setResolved({ key: chatKey, contact: await db.contacts.get(contactId) });
  };

  const viewId = manual ?? resolved?.contact?.id;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-3">
        {manual ? <Button size="icon-sm" variant="ghost" onClick={() => setManual(null)}><ArrowLeft className="h-4 w-4" /></Button> : <img src="icons/icon48.png" className="h-5 w-5" alt="" />}
        <span className="text-[13px] font-semibold">{APP_NAME}</span>
        {chat && <Badge tone="green" className="ml-1"><MessageCircle className="h-3 w-3" />WhatsApp</Badge>}
        <SyncButton />
        <Button size="icon-sm" variant="ghost" title="Abrir dashboard" onClick={() => openDashboard(viewId ? `#/contacts/${viewId}` : '')}><LayoutDashboard className="h-4 w-4" /></Button>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {viewId ? (
          <ContactDetail key={viewId} contactId={viewId} compact onDeleted={() => setManual(null)} />
        ) : chat && (chat.phone || chat.name) && resolved?.key === chatKey ? (
          <div className="h-full space-y-3 overflow-y-auto p-3">
            <div className="rounded-xl border border-border bg-card p-4 text-center">
              <Avatar name={chat.name ?? chat.phone ?? '?'} size={44} />
              <p className="mt-2 text-sm font-semibold">{chat.name ?? formatPhone(chat.phone!)}</p>
              {chat.phone && chat.name && <p className="text-xs text-muted">{formatPhone(chat.phone)}</p>}
              <p className="mt-1 text-xs text-muted">Esta conversa ainda não está no seu CRM.</p>
              <div className="mt-3 flex justify-center gap-2">
                <Button size="sm" variant="primary" onClick={() => setCreating(true)}><UserPlus className="h-3.5 w-3.5" />Cadastrar</Button>
                {chat.name && <Button size="sm" onClick={() => setLinking(!linking)}><Link2 className="h-3.5 w-3.5" />Vincular existente</Button>}
              </div>
              {!chat.phone && <p className="mt-3 flex items-start gap-1.5 text-left text-[11px] text-muted"><Info className="mt-0.5 h-3 w-3 shrink-0" />O WhatsApp não exibiu o número desta conversa. Informe o telefone ao cadastrar ou vincule a um contato existente — o vínculo fica salvo.</p>}
            </div>
            {linking && <ContactSearch onPick={link} />}
          </div>
        ) : (
          <Overview onOpen={setManual} />
        )}
      </div>

      <ContactFormModal open={creating} onClose={() => setCreating(false)} initialPhone={chat?.phone ? formatPhone(chat.phone) : ''} initialName={chat?.name}
        onSaved={async (c) => { if (chat?.name && !chat.phone) { const l = await getNameLinks(); await chrome.storage.local.set({ nameLinks: { ...l, [chat.name]: c.id } }); } setResolved({ key: chatKey, contact: c }); }} />
    </div>
  );
}

function SyncButton() {
  const [busy, setBusy] = useState(false);
  const { toast } = useFeedback();
  const go = async () => {
    setBusy(true);
    try { toast(syncSummaryText(await runSync())); }
    catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  return (
    <Button size="icon-sm" variant="ghost" className="ml-auto" title="Sincronizar contatos com o WhatsApp" onClick={go} disabled={busy}>
      <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
    </Button>
  );
}

function ContactSearch({ onPick }: { onPick: (id: string) => void }) {
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) ?? [];
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const n = normalizeText(q); const d = q.replace(/\D/g, '');
    return contacts.filter((c) => !q || normalizeText(c.name + ' ' + (c.company ?? '')).includes(n) || (d.length > 2 && c.phone.includes(d)))
      .sort((a, b) => (b.lastInteractionAt ?? b.createdAt).localeCompare(a.lastInteractionAt ?? a.createdAt)).slice(0, 30);
  }, [contacts, q]);
  return (
    <div className="space-y-2">
      <div className="relative"><Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" /><Input autoFocus className="pl-8" placeholder="Buscar contato" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="space-y-0.5">
        {list.map((c) => (
          <button key={c.id} onClick={() => onPick(c.id)} className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left hover:bg-card">
            <Avatar name={c.name} size={26} />
            <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{c.name}</span><span className="block text-[11px] text-muted">{CONTACT_STATUS[c.status].label} · {formatPhone(c.phone)}</span></span>
          </button>
        ))}
        {list.length === 0 && <Empty icon={Users} title="Nenhum contato" />}
      </div>
    </div>
  );
}

function Overview({ onOpen }: { onOpen: (id: string) => void }) {
  const settings = useSettings();
  const cmap = useContactMap();
  const [tab, setTab] = useState<'today' | 'contacts'>('today');
  const data = useLiveQuery(async () => ({ contacts: await db.contacts.toArray(), tasks: await db.tasks.toArray(), scheduled: await db.scheduled.toArray() }), []);
  const st = useMemo(() => (data ? computeStats({ ...data, interactions: [] }, settings.staleDays) : null), [data, settings.staleDays]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 border-b border-border px-3">
        {([['today', 'Hoje'], ['contacts', 'Contatos']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`relative px-2.5 py-2 text-xs font-medium ${tab === k ? 'text-fg' : 'text-muted'}`}>{l}{tab === k && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded bg-primary" />}</button>
        ))}
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {tab === 'contacts' ? <ContactSearch onPick={onOpen} /> : st && (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <Mini label="Atrasados" value={st.overdueFollowUps} red={st.overdueFollowUps > 0} />
              <Mini label="Prontas" value={st.readyMsgs.length} />
              <Mini label="Hoje" value={st.todayTasks.length + st.todayMsgs.length} />
            </div>
            {st.readyMsgs.length > 0 && <div className="space-y-1.5"><SectionTitle>Prontas para envio</SectionTitle>{st.readyMsgs.map((m) => <ScheduledRow key={m.id} m={m} showContact contactName={cmap.get(m.contactId)?.name} />)}</div>}
            <div className="space-y-1.5">
              <SectionTitle>Tarefas</SectionTitle>
              {[...st.overdueTasks, ...st.todayTasks].length === 0 ? <Empty icon={ListTodo} title="Nada pendente para hoje" /> :
                [...st.overdueTasks, ...st.todayTasks].map((t) => <TaskRow key={t.id} task={t} showContact contactName={t.contactId ? cmap.get(t.contactId)?.name : undefined} onEdit={() => t.contactId && onOpen(t.contactId)} />)}
            </div>
            {st.todayMsgs.filter((m) => m.status === 'scheduled').length > 0 && (
              <div className="space-y-1.5"><SectionTitle>Agendadas hoje</SectionTitle>{st.todayMsgs.filter((m) => m.status === 'scheduled').map((m) => <ScheduledRow key={m.id} m={m} showContact contactName={cmap.get(m.contactId)?.name} />)}</div>
            )}
            {st.needsReturn.length > 0 && (
              <div><SectionTitle>Precisam de retorno</SectionTitle>{st.needsReturn.slice(0, 8).map((c) => (
                <button key={c.id} onClick={() => onOpen(c.id)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-card"><Avatar name={c.name} size={22} /><span className="flex-1 truncate text-[13px]">{c.name}</span><CalendarClock className="h-3.5 w-3.5 text-muted" /></button>
              ))}</div>
            )}
            <p className="pt-2 text-center text-[11px] text-muted">Abra uma conversa no WhatsApp Web para ver o contexto do contato aqui.</p>
          </>
        )}
      </div>
    </div>
  );
}
const Mini = ({ label, value, red }: { label: string; value: number; red?: boolean }) => (
  <div className="rounded-lg border border-border bg-card py-2"><p className={`text-lg font-semibold tabular-nums ${red ? 'text-danger' : ''}`}>{value}</p><p className="text-[10px] uppercase tracking-wider text-muted">{label}</p></div>
);

createRoot(document.getElementById('root')!).render(<FeedbackProvider><AuthGate compact><SidePanel /></AuthGate></FeedbackProvider>);
