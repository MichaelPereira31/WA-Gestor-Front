import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LayoutDashboard, PanelRight, MessageCircle, StickyNote, AlertTriangle, Send } from 'lucide-react';
import '@/styles.css';
import { APP_NAME, db, ensureInitialData, findByPhone } from '@/core';
import { ACTIVE_CHAT_KEY, type ActiveChat } from '@/shared/messages';
import { userTab } from '@/shared/tabs';
import { Button, FeedbackProvider, Kbd } from '@/ui/components/ui';
import { useApplyTheme } from '@/ui/hooks/data';
import { ContactSelect } from '@/ui/features/forms';
import { NoteComposer } from '@/ui/features/contact-detail';
import { openDashboard } from '@/ui/lib';
import { AuthGate, FullScreenLink } from '@/ui/features/waapi';

function Popup() {
  useApplyTheme();
  const [contactId, setContactId] = useState('');
  const [saved, setSaved] = useState(0);
  useEffect(() => {
    ensureInitialData();
    // pré-seleciona o contato da conversa aberta no WhatsApp
    (async () => {
      if (typeof chrome === 'undefined' || !chrome.storage?.session) return;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const chat = (await chrome.storage.session.get(ACTIVE_CHAT_KEY))[ACTIVE_CHAT_KEY] as ActiveChat | undefined;
      if (!tab?.url?.startsWith('https://web.whatsapp.com') || !chat) return;
      const c = chat.phone ? await findByPhone(chat.phone) : chat.name ? await db.contacts.filter((x) => x.name.toLowerCase() === chat.name!.toLowerCase()).first() : undefined;
      if (c) setContactId(c.id);
    })();
  }, []);
  const counts = useLiveQuery(async () => {
    const now = new Date().toISOString();
    return {
      overdue: await db.tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && !!t.dueAt && t.dueAt < now).count(),
      ready: await db.scheduled.where('status').anyOf('ready', 'awaiting_confirmation').count(),
    };
  }, []);
  const openPanel = async () => {
    const w = await chrome.windows.getCurrent();
    if (w.id != null) await chrome.sidePanel.open({ windowId: w.id });
    window.close();
  };
  const openWa = async () => {
    const t = await userTab();
    if (t?.id) await chrome.tabs.update(t.id, { active: true }); else await chrome.tabs.create({ url: 'https://web.whatsapp.com' });
    window.close();
  };

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center gap-2">
        <img src="icons/icon48.png" className="h-5 w-5" alt="" />
        <span className="text-[13px] font-semibold">{APP_NAME}</span>
        <span className="ml-auto flex gap-1">
          <Button size="icon-sm" variant="ghost" title="Abrir WhatsApp Web" onClick={openWa}><MessageCircle className="h-4 w-4" /></Button>
          <Button size="icon-sm" variant="ghost" title="Painel lateral" onClick={openPanel}><PanelRight className="h-4 w-4" /></Button>
          <Button size="icon-sm" variant="ghost" title="Dashboard" onClick={() => { openDashboard(); window.close(); }}><LayoutDashboard className="h-4 w-4" /></Button>
        </span>
      </div>

      {counts && (counts.overdue > 0 || counts.ready > 0) && (
        <button onClick={() => { openDashboard('#/home'); window.close(); }} className="flex w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left text-xs hover:border-muted/40">
          {counts.overdue > 0 && <span className="flex items-center gap-1 text-danger"><AlertTriangle className="h-3.5 w-3.5" />{counts.overdue} tarefa(s) atrasada(s)</span>}
          {counts.ready > 0 && <span className="flex items-center gap-1 text-success"><Send className="h-3.5 w-3.5" />{counts.ready} pronta(s) p/ envio</span>}
        </button>
      )}

      <div className="space-y-2">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted"><StickyNote className="h-3.5 w-3.5" />Anotação rápida</p>
        <ContactSelect value={contactId} onChange={setContactId} />
        {contactId ? <NoteComposer key={contactId + saved} contactId={contactId} autoFocus onSaved={() => setSaved((n) => n + 1)} />
          : <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted">Escolha um contato para anotar.</p>}
      </div>
      <FullScreenLink />
      <p className="flex items-center justify-center gap-1.5 text-[10px] text-muted"><Kbd>Alt</Kbd><Kbd>Shift</Kbd><Kbd>C</Kbd> abre este popup · <Kbd>Ctrl</Kbd><Kbd>K</Kbd> no dashboard</p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<FeedbackProvider><AuthGate compact><Popup /></AuthGate></FeedbackProvider>);
