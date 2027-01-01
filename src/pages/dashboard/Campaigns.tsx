import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Megaphone, Plus, Pause, Play, X, Trash2, Users, AlertTriangle, Check, ShieldCheck, ShieldAlert, Cloud, RefreshCw, Search, UserPlus, Filter } from 'lucide-react';
import {
  db, CONTACT_STATUS, filterContacts, createContact, previewCampaign, createCampaign, pauseCampaign, resumeCampaign, cancelCampaign, deleteCampaign, campaignStats,
  extractVariables, toLocalInput, fromLocalInput, addDays, fmtDateTime, formatPhone, unsupportedVars, CAMPAIGN_INTERVAL,
  type Campaign, type ROutbound, type Page, type ContactStatus, type CampaignPreviewItem, type MessageTemplate,
} from '@/core';
import { Avatar, Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, Switch, TagChip, Textarea, useFeedback } from "@/ui/components/ui";
import { useContacts, useSettings, useTagMap, useTags } from '@/ui/hooks/data';
import { TemplateList } from '@/ui/features/forms';
import { waCall } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { go } from './router';

export function Campaigns() {
  const campaigns = useLiveQuery(() => db.campaigns.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const msgs = useLiveQuery(() => db.scheduled.filter((m) => !!m.sequenceId).toArray(), []) ?? [];
  const settings = useSettings();
  const { run, confirm } = useFeedback();
  const [open, setOpen] = useState(false);
  const [failuresOf, setFailuresOf] = useState<Campaign | null>(null);
  const running = campaigns.filter((c) => c.remoteId && (c.remoteStatus === 'running' || c.remoteStatus === 'scheduled')).map((c) => c.id).join(',');
  useEffect(() => {
    if (!running) return;
    const tick = () => running.split(',').forEach((id) => void waCall('refreshCampaign', { localId: id }).catch(() => {}));
    tick();
    const t = setInterval(tick, 4000); // sem WebSocket: progresso por consulta
    return () => clearInterval(t);
  }, [running]);
  return (
    <div>
      <PageHeader title="Campanhas" subtitle="Envie uma mensagem personalizada para um grupo de contatos, com ritmo controlado">
        <Button size="sm" variant="primary" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />Nova campanha</Button>
      </PageHeader>
      <div className="space-y-3 px-4 py-4 md:px-6">
        <CampaignRiskNotice />
        <p className="flex items-start gap-1.5 text-xs text-muted"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{settings.waApi.enabled
            ? <>Campanhas rodam na <b>fila do servidor</b>: saem no ritmo escolhido mesmo com o navegador fechado, e toda a equipe vê o progresso. Mensagens com variáveis que a API não aceita viram agendamentos individuais (também no servidor). Contatos bloqueados e “não contatar” nunca entram.</>
            : <>Entre com um usuário dono ou atendente para as campanhas saírem pelo WhatsApp da empresa.</>}</span>
        </p>
        {campaigns.length === 0 ? <Empty icon={Megaphone} title="Nenhuma campanha" text="Ex.: avisar clientes recorrentes sobre uma novidade, ou fazer follow-up de todos com orçamento enviado." action={<Button size="sm" onClick={() => setOpen(true)}>Criar campanha</Button>} /> : (
          <div className="grid gap-3 xl:grid-cols-2">
            {campaigns.map((c) => {
              if (c.remoteId) return <RemoteCampaignCard key={c.id} c={c} onFailures={() => setFailuresOf(c)} />;
              const st = campaignStats(msgs.filter((m) => m.sequenceId === c.id));
              const status = c.status === 'active' && st.pending === 0 && st.paused === 0 ? 'done' : c.status;
              const pct = st.total ? Math.round((st.sent / st.total) * 100) : 0;
              return (
                <Card key={c.id} className="p-4">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold">{c.name}</p>
                      <p className="text-[11px] text-muted">Início {fmtDateTime(c.startAt)} · a cada {c.intervalMinutes} min</p>
                    </div>
                    <Badge tone={status === 'active' ? 'blue' : status === 'paused' ? 'amber' : status === 'done' ? 'green' : 'neutral'}>
                      {{ active: 'Em andamento', paused: 'Pausada', cancelled: 'Cancelada', done: 'Concluída' }[status]}
                    </Badge>
                  </div>
                  <p className="mt-2 line-clamp-2 whitespace-pre-wrap text-xs text-muted">{c.content}</p>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-border"><div className="h-full rounded-full bg-success transition-all" style={{ width: `${pct}%` }} /></div>
                  <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
                    <span><b className="text-fg">{st.sent}</b>/{st.total} enviadas</span>
                    <span>{st.pending} na fila</span>
                    {st.paused > 0 && <span className="text-warn">{st.paused} pausadas</span>}
                    {st.failed > 0 && <span className="text-danger">{st.failed} falharam</span>}
                    {st.cancelled > 0 && <span>{st.cancelled} canceladas</span>}
                  </div>
                  <div className="mt-3 flex gap-1.5">
                    {c.status === 'active' && st.pending > 0 && <Button size="sm" variant="ghost" onClick={() => run(() => pauseCampaign(c.id), 'Campanha pausada')}><Pause className="h-3 w-3" />Pausar</Button>}
                    {c.status === 'paused' && <Button size="sm" variant="ghost" onClick={() => run(() => resumeCampaign(c.id), 'Campanha retomada')}><Play className="h-3 w-3" />Retomar</Button>}
                    {(c.status === 'active' || c.status === 'paused') && (st.pending + st.paused) > 0 && <Button size="sm" variant="ghost" className="text-danger" onClick={async () => (await confirm({ title: 'Cancelar campanha?', text: 'As mensagens ainda não enviadas serão canceladas.', danger: true, confirmLabel: 'Cancelar campanha' })) && run(() => cancelCampaign(c.id), 'Campanha cancelada')}><X className="h-3 w-3" />Cancelar</Button>}
                    <Button size="sm" variant="ghost" onClick={() => go('#/agenda')}>Ver na agenda</Button>
                    <Button size="icon-sm" variant="ghost" className="ml-auto" onClick={async () => (await confirm({ title: 'Excluir campanha?', text: 'Pendentes são canceladas; o histórico das enviadas continua nos contatos.', danger: true, confirmLabel: 'Excluir' })) && run(() => deleteCampaign(c.id), 'Campanha excluída')}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
      <NewCampaign open={open} onClose={() => setOpen(false)} />
      {failuresOf && <FailuresModal c={failuresOf} onClose={() => setFailuresOf(null)} />}
    </div>
  );
}

const REMOTE_LABEL = { scheduled: 'Agendada', running: 'Enviando', completed: 'Concluída', canceled: 'Cancelada' } as const;

function RemoteCampaignCard({ c, onFailures }: { c: Campaign; onFailures: () => void }) {
  const { run, confirm } = useFeedback();
  const st = c.stats ?? { total: 0, pending: 0, processing: 0, sent: 0, failed: 0, canceled: 0 };
  const done = st.sent + st.failed + st.canceled;
  const pct = st.total ? Math.round((done / st.total) * 100) : 0;
  const rs = c.remoteStatus ?? 'scheduled';
  const eta = (st.pending + st.processing) * (c.intervalSeconds ?? CAMPAIGN_INTERVAL.default);
  return (
    <Card className="p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold"><Cloud className="h-3.5 w-3.5 shrink-0 text-primary" />{c.name}</p>
          <p className="text-[11px] text-muted">Início {fmtDateTime(c.startAt)} · a cada {c.intervalSeconds ?? CAMPAIGN_INTERVAL.default} s{rs === 'running' && eta > 0 ? ` · faltam ~${Math.ceil(eta / 60)} min` : ''}</p>
        </div>
        <Badge tone={rs === 'running' ? 'blue' : rs === 'scheduled' ? 'amber' : rs === 'completed' ? 'green' : 'neutral'}>{REMOTE_LABEL[rs]}</Badge>
      </div>
      <p className="mt-2 line-clamp-2 whitespace-pre-wrap text-xs text-muted">{c.content}</p>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-border"><div className="h-full rounded-full bg-success transition-all" style={{ width: `${pct}%` }} /></div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        <span><b className="text-fg">{st.sent}</b>/{st.total} enviadas</span>
        <span>{st.pending + st.processing} na fila</span>
        {st.failed > 0 && <span className="text-danger">{st.failed} falharam</span>}
        {st.canceled > 0 && <span>{st.canceled} canceladas</span>}
      </div>
      <div className="mt-3 flex gap-1.5">
        {(rs === 'scheduled' || rs === 'running') && <Button size="sm" variant="ghost" className="text-danger" onClick={async () => (await confirm({ title: 'Cancelar campanha?', text: 'As mensagens ainda na fila são canceladas. As já enviadas não voltam.', danger: true, confirmLabel: 'Cancelar campanha' })) && run(() => waCall('cancelCampaign', { localId: c.id }), 'Campanha cancelada')}><X className="h-3 w-3" />Cancelar</Button>}
        {st.failed > 0 && <Button size="sm" variant="ghost" onClick={onFailures}><AlertTriangle className="h-3 w-3" />Ver falhas</Button>}
        <Button size="icon-sm" variant="ghost" className="ml-auto" title="Atualizar" onClick={() => run(() => waCall('refreshCampaign', { localId: c.id }))}><RefreshCw className="h-3.5 w-3.5" /></Button>
      </div>
    </Card>
  );
}

function FailuresModal({ c, onClose }: { c: Campaign; onClose: () => void }) {
  const [items, setItems] = useState<ROutbound[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    waCall<Page<ROutbound>>('data', { op: 'campaignMessages', args: { id: c.remoteId, status: 'failed', limit: 200 } })
      .then((p) => setItems(p.items)).catch((e) => setErr((e as Error).message));
  }, [c.remoteId]);
  return (
    <Modal open onClose={onClose} title={`Falhas — ${c.name}`} width={640}>
      {err && <p className="text-xs text-danger">{err}</p>}
      {!items && !err && <p className="text-xs text-muted">Carregando…</p>}
      {items?.length === 0 && <p className="text-xs text-muted">Nenhuma falha.</p>}
      <div className="space-y-1.5">
        {items?.map((m) => (
          <div key={m.id} className="rounded-lg border border-border bg-bg2 p-2.5 text-xs">
            <p className="flex items-center gap-2"><b>{m.contact_name}</b><span className="text-muted">{formatPhone(m.phone)}</span></p>
            <p className="mt-0.5 text-danger">{m.error ?? 'Falhou'}</p>
            <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-muted">{m.content}</p>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function NewCampaign({ open, onClose }: { open: boolean; onClose: () => void }) {
  const contacts = useContacts() ?? [];
  const tags = useTags() ?? [];
  const tagMap = useTagMap();
  const settings = useSettings();
  const { run, toast } = useFeedback();
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [pickMode, setPickMode] = useState<'manual' | 'filters'>('manual');
  const [contactQuery, setContactQuery] = useState('');
  const [manualIds, setManualIds] = useState<Set<string>>(new Set());
  const [addingContact, setAddingContact] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [addingBusy, setAddingBusy] = useState(false);
  const [statuses, setStatuses] = useState<ContactStatus[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [onlyConsented, setOnlyConsented] = useState(true);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [tpl, setTpl] = useState<MessageTemplate | undefined>();
  const [content, setContent] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [startAt, setStartAt] = useState('');
  const [interval, setInterval_] = useState(3);
  const [intervalSec, setIntervalSec] = useState<number>(CAMPAIGN_INTERVAL.default);
  const [riskAck, setRiskAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CampaignPreviewItem[] | null>(null);

  useEffect(() => {
    if (!open) return;
    const d = addDays(new Date(), 1); d.setHours(9, 0, 0, 0);
    setStep(1); setName(''); setPickMode('manual'); setContactQuery(''); setManualIds(new Set());
    setAddingContact(false); setNewName(''); setNewPhone(''); setAddingBusy(false);
    setStatuses([]); setTagIds([]); setOnlyConsented(true); setExcluded(new Set());
    setTpl(undefined); setContent(''); setExtra({}); setStartAt(toLocalInput(d.toISOString()));
    setInterval_(3); setIntervalSec(CAMPAIGN_INTERVAL.default); setRiskAck(false); setPreview(null);
  }, [open]);

  const eligibleBase = useMemo(
    () => filterContacts(contacts, { sort: 'name' }).filter((c) => !c.blocked && c.consentStatus !== 'opted_out'),
    [contacts],
  );
  const filteredBase = useMemo(
    () => filterContacts(eligibleBase, { statuses, tagIds, tagMode: 'any', sort: 'name' }),
    [eligibleBase, statuses, tagIds],
  );
  const listSource = pickMode === 'manual' ? eligibleBase : filteredBase;
  const visibleContacts = useMemo(
    () => (contactQuery.trim() ? filterContacts(listSource, { q: contactQuery, sort: 'name' }) : listSource),
    [listSource, contactQuery],
  );

  const selected = useMemo(() => {
    if (pickMode === 'manual') {
      return eligibleBase.filter((c) => manualIds.has(c.id) && (!onlyConsented || c.consentStatus === 'granted'));
    }
    return filteredBase.filter((c) => !excluded.has(c.id) && (!onlyConsented || c.consentStatus === 'granted'));
  }, [pickMode, eligibleBase, filteredBase, manualIds, excluded, onlyConsented]);

  const isContactChecked = (id: string) => (pickMode === 'manual' ? manualIds.has(id) : !excluded.has(id));
  const toggleContact = (id: string) => {
    if (pickMode === 'manual') {
      setManualIds((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
    } else {
      setExcluded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
    }
  };
  const selectVisible = () => {
    const ids = visibleContacts.filter((c) => !onlyConsented || c.consentStatus === 'granted').map((c) => c.id);
    if (pickMode === 'manual') setManualIds((s) => new Set([...s, ...ids]));
    else setExcluded((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; });
  };
  const clearVisible = () => {
    const ids = visibleContacts.map((c) => c.id);
    if (pickMode === 'manual') setManualIds((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; });
    else setExcluded((s) => new Set([...s, ...ids]));
  };
  const handleQuickAddContact = async () => {
    setAddingBusy(true);
    const created = await run(() => createContact({ name: newName, phone: newPhone, source: 'Campanha', consentStatus: 'granted' }));
    setAddingBusy(false);
    if (!created) return;
    if (pickMode === 'manual') setManualIds((s) => new Set([...s, created.id]));
    else setExcluded((s) => { const n = new Set(s); n.delete(created.id); return n; });
    setNewName(''); setNewPhone(''); setAddingContact(false); setContactQuery('');
    toast(`Contato "${created.name}" adicionado à campanha`);
  };
  const blockedByConsentCount = useMemo(
    () => (onlyConsented ? visibleContacts.filter((c) => c.consentStatus !== 'granted').length : 0),
    [onlyConsented, visibleContacts],
  );
  const auto = ['nome', 'primeiro_nome', 'telefone', 'empresa', 'valor', 'vendedor', 'data'];
  const manualVars = extractVariables(content).filter((v) => !auto.includes(v));
  // fila do servidor: só com as variáveis da API ({{nome}}, {{primeiro_nome}}, {{telefone}})
  const serverMode = settings.waApi.enabled && unsupportedVars(content).length === 0;

  const buildPreview = async () => {
    const pv = await previewCampaign({ content, templateId: tpl?.id, contactIds: selected.map((c) => c.id), startAt: fromLocalInput(startAt)!, intervalMinutes: interval, extraVars: extra, onlyConsented });
    if (serverMode) { // no servidor: início + i × intervalo (sem empurrar para o horário comercial)
      let t = Math.max(new Date(fromLocalInput(startAt)!).getTime(), Date.now());
      for (const p of pv) if (!p.skip) { p.at = new Date(t).toISOString(); t += clampInterval(intervalSec) * 1000; }
    }
    setPreview(pv);
    setStep(3);
  };
  const submit = async () => {
    if (serverMode) {
      setBusy(true);
      const r = await run(() => waCall<{ campaign: { stats: { total: number } }; skipped: number }>('createCampaign', {
        name, content, templateId: tpl?.id, contactIds: ok.map((p) => p.contact.id), startAt: fromLocalInput(startAt)!, intervalSeconds: clampInterval(intervalSec), onlyConsented,
      }));
      setBusy(false);
      if (r) { onClose(); toast(`Campanha na fila do servidor: ${r.campaign.stats.total} mensagem(ns)${r.skipped ? ` · ${r.skipped} contato(s) ainda não sincronizado(s) ficaram de fora` : ''}`); }
      return;
    }
    const r = await run(() => createCampaign({ name, content, templateId: tpl?.id, contactIds: selected.map((c) => c.id), startAt: fromLocalInput(startAt)!, intervalMinutes: interval, extraVars: extra, onlyConsented }));
    if (r) { onClose(); toast(`Campanha criada: ${r.scheduled} mensagem(ns) agendada(s)`); }
  };
  const ok = preview?.filter((p) => !p.skip) ?? [];
  const last = ok[ok.length - 1]?.at;

  return (
    <Modal open={open} onClose={onClose} title="Nova campanha" description={`Passo ${step} de 3 — ${['Público', 'Mensagem e horário', 'Revisão'][step - 1]}`} width={760}
      footer={<>
        {step > 1 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Voltar</Button>}
        <span className="flex-1" />
        {step === 1 && <Button variant="primary" disabled={!selected.length || !name.trim()} onClick={() => setStep(2)}>Continuar ({selected.length})</Button>}
        {step === 2 && <Button variant="primary" disabled={!content.trim() || !startAt} onClick={buildPreview}>Revisar</Button>}
        {step === 3 && <Button variant="primary" disabled={!ok.length || !riskAck} title={!riskAck ? 'Confirme que leu o aviso de risco' : undefined} loading={busy} onClick={submit}><Check className="h-3.5 w-3.5" />{serverMode ? `Criar campanha no servidor (${ok.length})` : `Agendar ${ok.length} mensagem(ns)`}</Button>}
      </>}>
      {step === 1 && (
        <div className="space-y-3">
          <Field label="Nome da campanha"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Novidades de dezembro — clientes recorrentes" /></Field>

          <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-bg2 p-1">
            <button
              type="button"
              onClick={() => setPickMode('manual')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                pickMode === 'manual' ? 'bg-card text-fg shadow-sm' : 'text-muted hover:text-fg',
              )}
            >
              <Users className="h-3.5 w-3.5" />
              Selecionar contatos por nome
            </button>
            <button
              type="button"
              onClick={() => setPickMode('filters')}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                pickMode === 'filters' ? 'bg-card text-fg shadow-sm' : 'text-muted hover:text-fg',
              )}
            >
              <Filter className="h-3.5 w-3.5" />
              Filtrar por tags e status
            </button>
          </div>

          {pickMode === 'filters' && (
            <>
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted">Status (vazio = todos)</p>
                <div className="flex flex-wrap gap-1">{Object.entries(CONTACT_STATUS).map(([k, v]) => (
                  <button key={k} type="button" onClick={() => setStatuses((s) => (s.includes(k as ContactStatus) ? s.filter((x) => x !== k) : [...s, k as ContactStatus]))}
                    className={cn('rounded-full border px-2 py-0.5 text-[11px]', statuses.includes(k as ContactStatus) ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border text-muted')}>{v.label}</button>
                ))}</div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted">Tags (qualquer uma; vazio = todas)</p>
                <div className="flex flex-wrap gap-1">
                  {tags.length === 0 && <span className="text-xs text-muted">Nenhuma tag cadastrada.</span>}
                  {tags.map((t) => (
                    <button key={t.id} type="button" onClick={() => setTagIds((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))} className={cn('rounded-full transition-opacity', !tagIds.includes(t.id) && 'opacity-45')}><TagChip name={t.name} color={t.color} /></button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-[13px]">
            <span>Só contatos com consentimento “Autorizado” <span className="text-xs text-muted">(recomendado)</span></span>
            <Switch checked={onlyConsented} onChange={setOnlyConsented} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted" />
              <Input
                className="pl-8 pr-7"
                placeholder="Buscar contato por nome, telefone ou empresa…"
                value={contactQuery}
                onChange={(e) => setContactQuery(e.target.value)}
              />
              {contactQuery && (
                <button
                  type="button"
                  onClick={() => setContactQuery('')}
                  className="absolute right-2 top-2 text-muted hover:text-fg"
                  title="Limpar busca"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <Button
              size="sm"
              variant={addingContact ? 'primary' : 'outline'}
              onClick={() => {
                setAddingContact((v) => !v);
                if (!addingContact && contactQuery.trim() && !newName) setNewName(contactQuery.trim());
              }}
            >
              <UserPlus className="h-3.5 w-3.5" />
              Novo contato
            </Button>
          </div>

          {addingContact && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
              <p className="text-xs font-medium">Adicionar novo contato (já entra selecionado e com consentimento autorizado)</p>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input placeholder="Nome do contato" value={newName} onChange={(e) => setNewName(e.target.value)} />
                <Input placeholder="WhatsApp (ex.: 88 99999-9999)" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
                <Button size="sm" variant="primary" loading={addingBusy} disabled={!newName.trim() || !newPhone.trim()} onClick={handleQuickAddContact}>
                  <Plus className="h-3.5 w-3.5" />Adicionar
                </Button>
              </div>
            </div>
          )}

          {pickMode === 'manual' && selected.length > 0 && (
            <div className="rounded-lg border border-border bg-bg2 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted">
                <span><b className="text-fg">{selected.length}</b> contato(s) selecionado(s)</span>
                <button type="button" onClick={() => setManualIds(new Set())} className="text-danger hover:underline">Limpar todos</button>
              </div>
              <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                {selected.map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-card pl-1.5 pr-2 py-0.5 text-xs">
                    <Avatar name={c.name} size={16} />
                    <span className="max-w-[160px] truncate">{c.name}</span>
                    <button type="button" onClick={() => toggleContact(c.id)} className="text-muted hover:text-danger" title="Remover">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-muted">
            <span>
              {visibleContacts.length} contato(s) exibido(s) · <b className="text-fg">{selected.length}</b> selecionado(s)
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={selectVisible} className="text-primary hover:underline">Selecionar visíveis</button>
              <span>·</span>
              <button type="button" onClick={clearVisible} className="hover:text-fg hover:underline">Desmarcar visíveis</button>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto rounded-lg border border-border">
            {visibleContacts.length === 0 && (
              <Empty
                icon={Users}
                title={contactQuery.trim() ? `Nenhum contato encontrado para “${contactQuery.trim()}”` : 'Nenhum contato com esses filtros'}
                action={!addingContact ? (
                  <Button size="sm" variant="outline" onClick={() => { setAddingContact(true); if (contactQuery.trim()) setNewName(contactQuery.trim()); }}>
                    <UserPlus className="h-3.5 w-3.5" />Adicionar novo contato
                  </Button>
                ) : undefined}
              />
            )}
            {visibleContacts.map((c) => {
              const noConsent = onlyConsented && c.consentStatus !== 'granted';
              const checked = isContactChecked(c.id) && !noConsent;
              return (
                <label key={c.id} className={cn('flex cursor-pointer items-center gap-2.5 border-b border-border/50 px-3 py-1.5 last:border-0 hover:bg-bg2/60', noConsent && 'cursor-not-allowed opacity-45')}>
                  <input type="checkbox" disabled={noConsent} checked={checked} onChange={() => toggleContact(c.id)} />
                  <Avatar name={c.name} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px]">{c.name}</p>
                    <p className="truncate text-[11px] text-muted">{formatPhone(c.phone)}{c.company ? ` · ${c.company}` : ''}</p>
                  </div>
                  <span className="flex gap-1">{c.tagIds.slice(0, 2).map((t) => tagMap.get(t) && <TagChip key={t} size="xs" name={tagMap.get(t)!.name} color={tagMap.get(t)!.color} />)}</span>
                  <span className="w-24 text-right text-[11px] text-muted">{noConsent ? 'sem consentimento' : CONTACT_STATUS[c.status].label}</span>
                </label>
              );
            })}
          </div>
          {blockedByConsentCount > 0 && (
            <p className="text-[11px] text-muted">
              {blockedByConsentCount} contato(s) bloqueado(s) pelo filtro de consentimento —{' '}
              <button type="button" onClick={() => setOnlyConsented(false)} className="text-primary hover:underline">
                desativar filtro para poder selecioná-los
              </button>.
            </p>
          )}
          <p className="text-[11px] text-muted">Contatos bloqueados e com “não contatar” nunca entram.</p>
        </div>
      )}
      {step === 2 && (
        <div className="grid gap-4 md:grid-cols-[240px_1fr]">
          <TemplateList compact onPick={(t) => { setTpl(t); setContent(t.content); }} selectedId={tpl?.id} />
          <div className="space-y-3">
            <Field label="Mensagem (variáveis {{primeiro_nome}}, {{nome}}, {{telefone}}… são preenchidas por contato)"><Textarea rows={6} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
            {manualVars.length > 0 && (
              <div className="grid grid-cols-2 gap-2">{manualVars.map((v) => <Field key={v} label={`{{${v}}} (igual para todos)`}><Input value={extra[v] ?? ''} onChange={(e) => setExtra({ ...extra, [v]: e.target.value })} /></Field>)}</div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="Começar em"><Input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></Field>
              {serverMode
                ? <Field label="Intervalo entre mensagens (segundos)" hint={`Mínimo ${CAMPAIGN_INTERVAL.min} s · recomendado ${CAMPAIGN_INTERVAL.default} s ou mais`}>
                    <Input type="number" min={CAMPAIGN_INTERVAL.min} max={CAMPAIGN_INTERVAL.max} value={intervalSec}
                      onChange={(e) => setIntervalSec(Number(e.target.value) || 0)}
                      onBlur={() => setIntervalSec(clampInterval(intervalSec))} />
                  </Field>
                : <Field label="Intervalo entre mensagens (min)" hint={`Mínimo efetivo: ${Math.max(1, Math.ceil(settings.sending.minIntervalSeconds / 60))} min`}><Input type="number" min={1} value={interval} onChange={(e) => setInterval_(Math.max(1, Number(e.target.value) || 1))} /></Field>}
            </div>
            {serverMode
              ? <div className="space-y-1.5">
                  <p className="flex items-start gap-1.5 text-[11px] text-muted"><Cloud className="mt-0.5 h-3 w-3 shrink-0 text-primary" />Vai para a fila do servidor como campanha: começa no horário escolhido (ou já, se for passado), sem pausa para horário comercial. Duração estimada: <b className="text-fg">{fmtDuration(selected.length * clampInterval(intervalSec))}</b> para {selected.length} contato(s).</p>
                  {clampInterval(intervalSec) < CAMPAIGN_INTERVAL.default && <p className="flex items-start gap-1.5 text-[11px] text-warn"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />Intervalo curto: quanto mais rápido o envio, maior o risco de o WhatsApp bloquear o número.</p>}
                  {selected.length > 200 && <p className="flex items-start gap-1.5 text-[11px] text-warn"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />Lista grande ({selected.length}). Em números novos ou pouco usados, prefira dividir em várias campanhas menores ao longo de dias.</p>}
                </div>
              : <p className="text-[11px] text-muted">{settings.waApi.enabled ? `Usa ${unsupportedVars(content).map((v) => `{{${v}}}`).join(', ')}, que a API não aceita: vira um agendamento por contato (também na fila do servidor). ` : ''}Horários fora do expediente ({settings.businessHours.start}–{settings.businessHours.end}) são empurrados para o próximo dia útil.</p>}
          </div>
        </div>
      )}
      {step === 3 && preview && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="green">{ok.length} serão agendadas</Badge>
            {preview.length - ok.length > 0 && <Badge tone="amber">{preview.length - ok.length} ignoradas</Badge>}
            {ok.length > 0 && <span className="text-muted">de {fmtDateTime(ok[0].at)} até {fmtDateTime(last)}</span>}
          </div>
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-warn/40 bg-warn/5 p-3 text-xs">
            <Checkbox checked={riskAck} onChange={setRiskAck} className="mt-0.5" />
            <span>
              <b>Li e entendo os riscos.</b> Este envio usa o WhatsApp Web, não a API oficial. Se muitos destinatários bloquearem ou denunciarem, o WhatsApp pode restringir ou banir o número, e não há como desfazer isso por aqui.
              Confirmo que estes contatos autorizaram receber mensagens da empresa (LGPD) e que a mensagem oferece um jeito de sair da lista.
            </span>
          </label>
          {ok.length > settings.sending.dailyLimit && <p className="flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" />Mais que o limite diário ({settings.sending.dailyLimit}); o excedente sai nos dias seguintes.</p>}
          <div className="max-h-80 space-y-1.5 overflow-y-auto">
            {preview.map((p) => (
              <div key={p.contact.id} className={cn('rounded-lg border border-border bg-bg2 p-2.5', p.skip && 'opacity-50')}>
                <div className="mb-1 flex items-center gap-2 text-xs"><Avatar name={p.contact.name} size={18} /><b>{p.contact.name}</b><span className="text-muted">{formatPhone(p.contact.phone)}</span><span className="ml-auto">{p.skip ? <Badge tone="amber">{p.skip}</Badge> : <span className="text-muted">{fmtDateTime(p.at)}</span>}</span></div>
                {p.text && <p className="line-clamp-3 whitespace-pre-wrap text-xs text-muted">{p.text}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}

const clampInterval = (n: number) => Math.min(CAMPAIGN_INTERVAL.max, Math.max(CAMPAIGN_INTERVAL.min, Math.round(n) || CAMPAIGN_INTERVAL.default));

function fmtDuration(sec: number) {
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600), m = Math.ceil((sec % 3600) / 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** Aviso fixo: campanhas pelo WhatsApp Web podem levar ao bloqueio do número. */
function CampaignRiskNotice() {
  return (
    <Card className="border-warn/40 bg-warn/5 p-4">
      <p className="flex items-center gap-2 text-[13px] font-semibold"><ShieldAlert className="h-4 w-4 text-warn" />Envio em massa pode bloquear o seu número do WhatsApp</p>
      <p className="mt-1.5 text-xs text-muted">
        As campanhas saem pelo WhatsApp conectado via WhatsApp Web, <b className="text-fg">não pela API oficial do WhatsApp Business</b>.
        O WhatsApp restringe ou bane números que mandam muitas mensagens em pouco tempo, principalmente para pessoas que não têm o seu número salvo ou não pediram para receber.
        A decisão é do WhatsApp e não temos como reverter um bloqueio.
      </p>
      <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        <li className="flex gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />Envie só para quem autorizou receber (consentimento “Autorizado”).</li>
        <li className="flex gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />Use intervalo de {CAMPAIGN_INTERVAL.default} s ou mais entre mensagens (mínimo {CAMPAIGN_INTERVAL.min} s).</li>
        <li className="flex gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />Em números novos, comece com listas pequenas e aumente aos poucos.</li>
        <li className="flex gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-success" />Personalize com {'{{primeiro_nome}}'} e diga como sair da lista (ex.: “responda SAIR”).</li>
      </ul>
    </Card>
  );
}
