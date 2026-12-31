import { useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, AlertTriangle, UserPlus, PenLine, Users, EyeOff, Loader2, Contact2, Square } from 'lucide-react';
import { syncWhatsAppContacts, getSyncState, getChatIndex, resetChatIndex, saveSettings, relativeTime, type SyncSummary } from '@/core';
import { SYNC_RUN_KEY, type ImportChatsResult, type SyncRun } from '@/shared/messages';
import { automationTab, whatsappTabs } from '@/shared/tabs';
import { isExtension, onStorageChange, storageGet, storageSet } from '@/shared/runtime';
import { Button, Modal, Select, Switch, useFeedback } from '../components/ui';
import { useSettings } from '../hooks/data';

async function whatsappTabId(): Promise<number> {
  const tab = await automationTab();
  if (!tab?.id) throw new Error('Abra o WhatsApp Web em uma aba e tente de novo.');
  return tab.id;
}

/** Roda a sincronização a partir de uma página da extensão (dashboard, painel lateral). */
export async function runSync(opts: { maxOpen?: number; openSaved?: boolean } = {}): Promise<SyncSummary> {
  const tabId = await whatsappTabId();
  try {
    return await syncWhatsAppContacts((m) => chrome.tabs.sendMessage(tabId, m) as Promise<ImportChatsResult | undefined>, opts);
  } catch (e) {
    if ((e as Error).message.includes('Receiving end does not exist'))
      throw new Error('Recarregue a aba do WhatsApp Web (a extensão foi instalada ou atualizada depois que ela abriu).');
    throw e;
  }
}

export const syncSummaryText = (s: SyncSummary) =>
  `${s.created} novo(s) · ${s.updated} atualizado(s) · ${s.existing} já no CRM${s.noPhone ? ` · ${s.noPhone} sem número visível` : ''}`;

export function useLastSync() {
  const [last, setLast] = useState<SyncSummary | null>(null);
  useEffect(() => {
    getSyncState().then(setLast);
    return onStorageChange('local', 'waSyncState', (v) => { if (v) setLast(v as SyncSummary); });
  }, []);
  return last;
}

// ---------------- Sincronização completa ----------------

export function useSyncRun(): SyncRun | null {
  const [run, setRun] = useState<SyncRun | null>(null);
  useEffect(() => {
    storageGet<SyncRun>('local', SYNC_RUN_KEY).then((r) => setRun(r ?? null));
    return onStorageChange('local', SYNC_RUN_KEY, (v) => { if (v) setRun(v as SyncRun); });
  }, []);
  // sem notícias há 90 s = aba fechada/recarregada
  if (run?.running && Date.now() - new Date(run.updatedAt).getTime() > 90_000) return { ...run, running: false, phase: 'interrupted' };
  return run;
}

export async function startFullSync(includeAddressBook = true) {
  if (!isExtension) throw new Error('A leitura direta do WhatsApp Web está disponível apenas na extensão do Chrome.');
  const tabId = await whatsappTabId();
  const index = await getChatIndex();
  const links = (await storageGet<Record<string, string>>('local', 'nameLinks')) ?? {};
  const skipTitles = [...new Set([...Object.keys(index), ...Object.keys(links)])];
  const now = new Date().toISOString();
  const fresh: SyncRun = { running: true, phase: 'chats', done: 0, total: 0, created: 0, updated: 0, existing: 0, noPhone: 0, startedAt: now, updatedAt: now, current: 'Iniciando…' };
  await storageSet('local', SYNC_RUN_KEY, fresh);
  let r: { ok: boolean; error?: string } | undefined;
  try {
    r = await chrome.tabs.sendMessage(tabId, { type: 'FULL_SYNC_START', skipTitles, includeAddressBook });
  } catch (e) {
    r = { ok: false, error: (e as Error).message.includes('Receiving end') ? 'Recarregue a aba do WhatsApp Web (a extensão foi atualizada depois que ela abriu).' : (e as Error).message };
  }
  if (!r?.ok) {
    await storageSet('local', SYNC_RUN_KEY, { ...fresh, running: false, phase: 'error', error: r?.error ?? 'O WhatsApp Web não respondeu.' });
    throw new Error(r?.error ?? 'O WhatsApp Web não respondeu.');
  }
}

export async function cancelFullSync() {
  if (!isExtension) return;
  for (const tab of await whatsappTabs()) if (tab.id) await chrome.tabs.sendMessage(tab.id, { type: 'FULL_SYNC_CANCEL' }).catch(() => {});
}

function FullSyncPanel() {
  const run = useSyncRun();
  const { toast } = useFeedback();
  const [starting, setStarting] = useState(false);
  const start = async () => {
    setStarting(true);
    try { await startFullSync(true); } catch (e) { toast((e as Error).message, 'error'); } finally { setStarting(false); }
  };
  const running = !!run?.running;
  const pct = run && run.phase === 'contacts' && run.total ? Math.round((run.done / run.total) * 100) : null;
  const phaseText: Record<SyncRun['phase'], string> = {
    chats: 'Etapa 1 de 2 — lendo a lista de conversas',
    contacts: 'Etapa 2 de 2 — contatos da agenda do celular',
    done: 'Concluída', cancelled: 'Cancelada', interrupted: 'Pausada', error: 'Erro',
  };
  const etaMin = run && run.phase === 'contacts' && run.total ? Math.ceil(((run.total - run.done) * 3.5) / 60) : null;

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/[.04] p-3">
      <div className="flex items-start gap-3">
        <Contact2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold">Sincronização completa — todos os contatos do celular</p>
          <p className="text-xs text-muted">Percorre todas as conversas e também a lista “Nova conversa” do WhatsApp (sua agenda do celular com quem tem WhatsApp, mesmo sem conversa). Abre cada contato novo para pegar o número — cerca de 3–4 s por contato. Contatos já sincronizados são pulados, então dá para parar e continuar depois.</p>
        </div>
      </div>

      {run && (run.running || run.phase !== 'done' || run.created + run.updated + run.existing > 0) && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-2 text-xs">
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> : run.phase === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 text-success" /> : <AlertTriangle className="h-3.5 w-3.5 text-warn" />}
            <span className="font-medium">{phaseText[run.phase]}</span>
            {run.phase === 'contacts' && run.total > 0 && <span className="text-muted">{run.done}/{run.total}{run.found ? ` · ${run.found} na agenda` : ''}{running && etaMin ? ` · ~${etaMin} min restantes` : ''}</span>}
            {run.phase === 'chats' && running && run.done > 0 && <span className="text-muted">{run.done} conversas lidas</span>}
          </div>
          {pct !== null && <div className="h-1.5 overflow-hidden rounded-full bg-border"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>}
          {running && run.current && <p className="truncate text-[11px] text-muted">{run.current}</p>}
          <div className="flex flex-wrap gap-3 text-xs">
            <span className="text-success">{run.created} novos</span><span className="text-primary">{run.updated} atualizados</span><span className="text-muted">{run.existing} já no CRM</span>{run.noPhone > 0 && <span className="text-warn">{run.noPhone} sem número</span>}
          </div>
          {run.phase === 'interrupted' && <p className="text-xs text-warn">Pausada porque você usou o WhatsApp (ou a aba foi recarregada). Clique em continuar — o que já foi salvo é mantido.</p>}
          {run.phase === 'error' && run.error && <p className="text-xs text-danger">{run.error}</p>}
        </div>
      )}

      <div className="mt-3 flex gap-2">
        {running
          ? <Button size="sm" variant="danger" onClick={() => cancelFullSync()}><Square className="h-3 w-3" />Parar</Button>
          : <Button size="sm" variant="primary" loading={starting} onClick={start}><Contact2 className="h-3.5 w-3.5" />{run && ['interrupted', 'cancelled'].includes(run.phase) ? 'Continuar sincronização completa' : 'Sincronizar todos os contatos'}</Button>}
        {running && <span className="self-center text-[11px] text-muted">Não mexa no WhatsApp enquanto roda; você pode fechar esta janela.</span>}
      </div>
    </div>
  );
}

export function SyncModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSettings();
  const last = useLastSync();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SyncSummary | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setResult(null); setError(''); } }, [open]);

  const run = async () => {
    setBusy(true); setError(''); setResult(null);
    try {
      const r = await runSync({ openSaved: s.sync.openSavedChats });
      setResult(r);
      toast(`Sincronizado: ${r.created} novo(s), ${r.updated} atualizado(s)`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Sincronizar contatos com o WhatsApp" description="Traz para o CRM os contatos do seu WhatsApp. Grupos são ignorados e nada é apagado." width={600}
      footer={<><Button variant="ghost" onClick={onClose}>Fechar</Button><Button onClick={run} loading={busy}><RefreshCw className="h-3.5 w-3.5" />Sincronizar conversas</Button></>}>
      <div className="space-y-3">
        <p className="text-xs text-muted">Todo contato sincronizado é salvo com consentimento <b>Autorizado</b> (quem já pediu para não ser contatado continua bloqueado).</p>
        <FullSyncPanel />
        <p className="pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Sincronização rápida (só a lista de conversas)</p>
        <label className="flex items-start gap-3 rounded-lg border border-border bg-bg2 p-3 text-[13px]">
          <Switch checked={s.sync.openSavedChats} onChange={(v) => saveSettings({ sync: { ...s.sync, openSavedChats: v } })} />
          <span>Descobrir o número de contatos salvos na agenda
            <span className="block text-xs text-muted">O WhatsApp só mostra o número de quem não está salvo. Com isto ligado, a extensão abre cada conversa nova uma única vez (≈1–2 s cada) e lembra o resultado — a primeira sincronização é a mais demorada. Não use o WhatsApp enquanto ela roda.</span>
          </span>
        </label>
        <div className="flex items-center gap-3 rounded-lg border border-border bg-bg2 p-3 text-[13px]">
          <Switch checked={s.sync.auto} onChange={(v) => saveSettings({ sync: { ...s.sync, auto: v } })} />
          <span className="flex-1">Sincronizar automaticamente<span className="block text-xs text-muted">Com o WhatsApp Web aberto e você sem usá-lo; até 15 conversas novas por vez.</span></span>
          <Select className="h-7 w-auto text-xs" value={s.sync.intervalMinutes} disabled={!s.sync.auto} onChange={(e) => saveSettings({ sync: { ...s.sync, intervalMinutes: Number(e.target.value) } })}>
            {[15, 30, 60, 180, 720].map((m) => <option key={m} value={m}>a cada {m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
          </Select>
        </div>

        {busy && <p className="flex items-center gap-2 text-xs text-primary"><Loader2 className="h-3.5 w-3.5 animate-spin" />Lendo suas conversas no WhatsApp Web…</p>}
        {error && <p className="flex items-start gap-1.5 text-xs text-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
        {result && (
          <div className="grid grid-cols-4 gap-2 text-center">
            <Stat icon={UserPlus} label="Novos" value={result.created} tone="text-success" />
            <Stat icon={PenLine} label="Nomes atualizados" value={result.updated} tone="text-primary" />
            <Stat icon={Users} label="Já no CRM" value={result.existing} />
            <Stat icon={EyeOff} label="Sem número" value={result.noPhone} tone={result.noPhone ? 'text-warn' : undefined} />
          </div>
        )}
        {result?.noPhone ? <p className="text-[11px] text-muted">“Sem número”: conversas em que o WhatsApp esconde o número (ou com a descoberta desligada). Vincule pelo painel lateral ao abrir a conversa.</p> : null}
        {result?.interrupted && <p className="text-xs text-warn">Pausada porque você usou o WhatsApp — rode de novo para continuar de onde parou.</p>}
        {!result && last && <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 className="h-3.5 w-3.5 text-success" />Última sincronização {relativeTime(last.at)}: {syncSummaryText(last)}</p>}
        <button className="text-[11px] text-muted hover:text-fg" onClick={async () => { await resetChatIndex(); toast('Índice limpo: a próxima sincronização relê todas as conversas'); }}>Reler todas as conversas na próxima vez</button>
      </div>
    </Modal>
  );
}

function Stat({ icon: Icon, label, value, tone }: { icon: React.ElementType; label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card py-2.5">
      <Icon className={`mx-auto h-4 w-4 ${tone ?? 'text-muted'}`} />
      <p className={`mt-1 text-lg font-semibold tabular-nums ${tone ?? ''}`}>{value}</p>
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
    </div>
  );
}

