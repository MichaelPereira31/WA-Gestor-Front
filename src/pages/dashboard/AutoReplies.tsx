import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bot, Plus, Pencil, Trash2, Zap, Clock, MessageSquare, Webhook as WebhookIcon, AlertTriangle, CheckCircle2, XCircle, ArrowUp, ArrowDown,
  RefreshCw, Loader2, Upload, Hourglass, Ban, Package, Sparkles, PhoneOff, CalendarCheck, ExternalLink,
} from 'lucide-react';
import {
  db, normalizeText, relativeTime, unsupportedVars, API_TEMPLATE_VARS,
  type Page, type RAutoReplyRule, type RAutoReplyRuleInput, type RAutoReplyTrigger, type RAutoReplyAction, type RSettings, type RBusinessHour,
  type ROutboundAutoReply, type RInbound, type AutoReplyRule, type RBookingSettings,
} from '@/core';
import { openBookingUrl, publicBookingUrl } from '@/config';
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Switch, Textarea, useFeedback, SectionTitle, Checkbox } from '@/ui/components/ui';
import { useAuthUser, useWaState, waCall } from '@/ui/features/waapi';
import { useSettings } from '@/ui/hooks/data';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';

/** Chamada às rotas de dados da API (passa pelo service worker). */
const api = <T,>(op: string, args?: unknown) => waCall<T>('data', { op, args });

const TRIGGER: Record<RAutoReplyTrigger, { label: string; icon: React.ElementType }> = {
  greeting: { label: 'Saudação (após inatividade)', icon: Sparkles },
  keyword: { label: 'Palavra-chave', icon: MessageSquare },
  outside_hours: { label: 'Fora do horário comercial', icon: Clock },
  any: { label: 'Qualquer mensagem', icon: Zap },
};

const DEFAULT_GREETING_TEXT = [
  'Olá {{primeiro_nome}}! 👋 Seja bem-vindo(a)!',
  '',
  'Como podemos ajudar você hoje? Se preferir, responda com uma das opções:',
  '1️⃣ Ver catálogo e preços',
  '2️⃣ Agendar horário ou solicitar orçamento',
  '3️⃣ Acompanhar um pedido',
  '4️⃣ Falar com um atendente',
  '',
  'Assim que possível nossa equipe continua seu atendimento por aqui!',
].join('\n');

const GREETING_PRESETS = [
  { label: '1 hora', minutes: 60 },
  { label: '4 horas', minutes: 240 },
  { label: '12 horas', minutes: 720 },
  { label: '24 horas (1 dia)', minutes: 1440 },
  { label: '3 dias', minutes: 4320 },
  { label: '7 dias', minutes: 10080 },
];

const GUIDANCE_SNIPPETS = [
  { label: '+ Catálogo', text: '\n• Digite *catálogo* para ver nossos produtos e preços.' },
  { label: '+ Horário', text: '\n• Nosso horário de atendimento é de segunda a sexta, das 08h às 18h.' },
  { label: '+ Agendamento', text: '\n• Para agendar um horário, informe o serviço e o dia de preferência.' },
  { label: '+ Pedido', text: '\n• Se já fez um pedido, envie o código (ex.: PED-2026-0001) para agilizar.' },
  { label: '+ Atendente', text: '\n• Se quiser falar direto com um atendente, basta explicar sua dúvida que já retornamos.' },
];
const DEFAULT_REJECT_CALL_TEXT =
  'Olá {{primeiro_nome}}! No momento este número está indisponível para receber ligações. Por favor, envie sua mensagem por aqui que logo um de nossos operadores entrará em contato com você.';

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MAX_COOLDOWN_HOURS = 720; // a API aceita até 30 dias (43200 min)

/** Mesma regra do servidor: palavra (ou expressão) inteira, sem diferenciar maiúsculas e acentos. */
function keywordMatches(text: string, keywords: string[]) {
  const fold = (s: string) => normalizeText(s).split(/\s+/).filter(Boolean).join(' ');
  const t = fold(text);
  return keywords.map(fold).filter(Boolean).some((k) => {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}([^\\p{L}\\p{N}]|$)`, 'u').test(t);
  });
}

const cooldownLabel = (min: number, trigger?: RAutoReplyTrigger) => {
  const span = !min ? 'sem intervalo'
    : min % 1440 === 0 ? `${min / 1440} dia(s)`
    : min % 60 === 0 ? `${min / 60}h`
    : `${min} min`;
  if (trigger === 'greeting') return `após ${span} sem mensagem`;
  return !min ? 'sem intervalo' : `1× a cada ${span} por contato`;
};

export function AutoReplies() {
  const me = useAuthUser();
  const wa = useWaState();
  const appSettings = useSettings();
  const { run, confirm, toast } = useFeedback();
  const [rules, setRules] = useState<RAutoReplyRule[] | null>(null);
  const [settings, setSettings] = useState<RSettings | null>(null);
  const [bookingSettings, setBookingSettings] = useState<RBookingSettings | null>(null);
  const [history, setHistory] = useState<ROutboundAutoReply[]>([]);
  const [inbound, setInbound] = useState<Map<string, RInbound>>(new Map());
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<RAutoReplyRule | 'new' | 'new-booking' | undefined>();
  const localRules = useLiveQuery(() => db.autoReplyRules.orderBy('priority').toArray(), []) ?? [];

  const load = useCallback(async () => {
    setErr('');
    try {
      const [r, s, h, ib, bs] = await Promise.all([
        api<RAutoReplyRule[]>('listAutoReplies'),
        api<RSettings>('getSettings'),
        api<Page<ROutboundAutoReply>>('autoReplyHistory', { limit: 40 }),
        api<Page<RInbound>>('listInbound', { limit: 200 }),
        api<RBookingSettings>('getBookingSettings').catch(() => null),
      ]);
      setRules([...r].sort((a, b) => a.position - b.position));
      setSettings(s);
      setHistory(h.items);
      setInbound(new Map(ib.items.map((m) => [m.id, m])));
      setBookingSettings(bs);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  const canUse = !!me && me.role !== 'admin';
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);

  if (me === undefined) return null;
  if (!me) return <div className="p-6"><Empty icon={Bot} title="Entre na extensão" text="As respostas automáticas ficam no servidor da sua empresa. Faça login para configurá-las." /></div>;
  if (me.role === 'admin') return <div className="p-6"><Empty icon={Bot} title="Sem acesso" text="O administrador não tem WhatsApp. Entre com um usuário dono ou atendente." /></div>;

  const list = rules ?? [];
  const ruleName = new Map(list.map((r) => [r.id, r.name]));
  const connected = wa?.status?.status === 'connected';

  const toggle = (r: RAutoReplyRule, enabled: boolean) => run(async () => {
    const upd = await api<RAutoReplyRule>('updateAutoReply', { ...ruleInput(r), id: r.id, enabled });
    setRules((cur) => cur?.map((x) => (x.id === r.id ? upd : x)) ?? cur);
  }, enabled ? 'Regra ativada' : 'Regra desativada');

  const move = (i: number, dir: -1 | 1) => run(async () => {
    const ids = list.map((r) => r.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    const upd = await api<RAutoReplyRule[]>('reorderAutoReplies', { ids });
    setRules([...upd].sort((a, b) => a.position - b.position));
  });

  const remove = async (r: RAutoReplyRule) => {
    if (!(await confirm({ title: `Excluir “${r.name}”?`, text: 'Respostas que já estão na fila ainda serão enviadas.', danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => {
      await api('deleteAutoReply', { id: r.id });
      setRules((cur) => cur?.filter((x) => x.id !== r.id) ?? cur);
    }, 'Regra excluída');
  };

  /** Regras da versão antiga, que ficavam só neste navegador e nunca disparavam. */
  const importLocal = async () => {
    const lossy = localRules.some((r) => r.matchMode === 'all' || r.onlyKnownContacts);
    if (!(await confirm({
      title: `Enviar ${localRules.length} regra(s) para o servidor?`,
      text: `Elas passam a responder de verdade, na ordem atual.${lossy ? ' Opções que o servidor não tem são ajustadas: “casar todas as palavras” vira “qualquer palavra” e “só contatos do CRM” deixa de valer.' : ''} As regras chegam DESATIVADAS para você revisar e ligar uma a uma.`,
      confirmLabel: 'Enviar',
    }))) return;
    setBusy(true);
    let ok = 0;
    const errors: string[] = [];
    for (const r of localRules) {
      try {
        await api('createAutoReply', fromLocalRule(r));
        await db.autoReplyRules.delete(r.id);
        ok++;
      } catch (e) { errors.push(`${r.name}: ${(e as Error).message}`); }
    }
    setBusy(false);
    toast(errors.length ? `${ok} enviada(s); ${errors.length} com erro — ${errors[0]}` : `${ok} regra(s) enviada(s) — revise e ative`, errors.length ? 'error' : 'success');
    void load();
  };

  return (
    <div>
      <PageHeader title="Respostas automáticas" subtitle="Responda mensagens recebidas por palavra-chave, fora do horário ou com IA (via webhook) — direto do servidor, mesmo com o navegador fechado">
        <Button size="sm" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Atualizar</Button>
        {appSettings.modules.appointments && (
          <Button size="sm" variant="outline" onClick={() => setEditing('new-booking')} disabled={!rules}>
            <CalendarCheck className="h-3.5 w-3.5 text-primary" />Gatilho de agendamento
          </Button>
        )}
        <Button size="sm" variant="primary" onClick={() => setEditing('new')} disabled={!rules}><Plus className="h-3.5 w-3.5" />Nova regra</Button>
      </PageHeader>
      <div className="grid gap-4 px-4 py-4 md:px-6 xl:grid-cols-[1fr_380px]">
        <div className="space-y-3">
          {err && <Card className="flex items-center gap-2 border-danger/30 p-3 text-xs text-danger"><AlertTriangle className="h-4 w-4 shrink-0" />{err}</Card>}
          {wa && !connected && (
            <Card className="flex items-start gap-2 border-warn/30 p-3 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
              <span>O WhatsApp da empresa não está conectado. As regras ficam salvas, mas só respondem enquanto o número estiver conectado (tela WhatsApp).</span>
            </Card>
          )}
          {localRules.length > 0 && (
            <Card className="flex flex-wrap items-center gap-3 border-primary/30 p-3">
              <Upload className="h-4 w-4 text-primary" />
              <p className="min-w-0 flex-1 text-xs">
                <b>{localRules.length} regra(s) salva(s) só neste navegador</b> (versão anterior). Elas nunca responderam: envie para o servidor para passarem a valer.
              </p>
              <Button size="sm" onClick={importLocal} disabled={busy || !rules}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}Enviar para o servidor</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={async () => (await confirm({ title: 'Descartar as regras locais?', danger: true, confirmLabel: 'Descartar' })) && run(() => db.autoReplyRules.clear(), 'Regras locais descartadas')}>Descartar</Button>
            </Card>
          )}

          {appSettings.modules.greeting && (
            <GreetingBanner
              greeting={list.find((r) => r.trigger === 'greeting')}
              bookingUrl={bookingSettings?.slug ? (publicBookingUrl(bookingSettings.slug) ?? undefined) : undefined}
              ready={!!rules}
              onSaved={(saved) => setRules((cur) => {
                const rest = (cur ?? []).filter((x) => x.id !== saved.id);
                return [...rest, saved].sort((a, b) => a.position - b.position);
              })}
              onToggle={toggle}
            />
          )}

          <p className="text-xs text-muted">As regras são avaliadas em ordem; a primeira ativa que casar responde. Na saudação por inatividade, a mensagem só sai no 1º contato ou quando o cliente fica sem mandar mensagem pelo tempo escolhido (sem interromper conversas em andamento). Mensagens de grupos não recebem resposta.</p>
          {!rules && !err && <div className="flex items-center gap-2 p-4 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>}
          {rules && list.length === 0 && <Empty icon={Bot} title="Nenhuma regra" text="Ex.: responder “preço” com a tabela, ou avisar o horário de atendimento fora do expediente." action={<Button size="sm" onClick={() => setEditing('new')}>Criar regra</Button>} />}
          {list.map((r, i) => {
            const T = TRIGGER[r.trigger];
            return (
              <Card key={r.id} className={cn('group p-3.5', !r.enabled && 'opacity-70')}>
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg border border-border bg-bg2"><T.icon className="h-3.5 w-3.5 text-muted" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-muted">#{i + 1}</span>
                      <p className="text-[13px] font-semibold">{r.name}</p>
                      <Badge>{T.label}</Badge>
                      {r.action === 'webhook' && <Badge tone="blue"><WebhookIcon className="h-3 w-3" />IA / webhook</Badge>}
                      {r.action === 'catalog' && <Badge tone="green"><Package className="h-3 w-3" />Catálogo</Badge>}
                      {r.action === 'booking' && <Badge tone="blue"><CalendarCheck className="h-3 w-3" />Link de agendamento</Badge>}
                      <span className="text-[11px] text-muted">{cooldownLabel(r.cooldown_minutes, r.trigger)}</span>
                    </div>
                    {r.trigger === 'keyword' && <p className="mt-1 text-xs text-muted">Palavras: {r.keywords.join(', ')}</p>}
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-xs">
                      {r.action === 'webhook'
                        ? r.webhook_url
                        : r.action === 'catalog'
                          ? `${r.content ? `${r.content} ` : ''}+ catálogo de produtos/serviços`
                          : r.action === 'booking'
                            ? `${r.content ? `${r.content} ` : ''}+ ${bookingSettings?.slug ? (publicBookingUrl(bookingSettings.slug) ?? `/agendar/${bookingSettings.slug}`) : 'link público de agendamento'}`
                            : r.content}
                    </p>
                  </div>
                  <Switch checked={r.enabled} onChange={(v) => toggle(r, v)} />
                  <div className="flex opacity-0 transition-opacity group-hover:opacity-100">
                    <Button size="icon-sm" variant="ghost" title="Subir" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                    <Button size="icon-sm" variant="ghost" title="Descer" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                    <Button size="icon-sm" variant="ghost" onClick={() => setEditing(r)}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="icon-sm" variant="ghost" onClick={() => remove(r)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>

        <div className="space-y-4">
          {settings && appSettings.modules.callRejection && <CallRejectionCard settings={settings} onSaved={setSettings} />}
          {settings && <SettingsCard settings={settings} onSaved={setSettings} />}
          <Card className="h-fit p-4">
            <SectionTitle>Últimas respostas</SectionTitle>
            {history.length === 0 ? <p className="text-xs text-muted">Nenhuma resposta automática ainda.</p> : (
              <div className="space-y-2.5">
                {history.map((h) => {
                  const incoming = h.inbound_message_id ? inbound.get(h.inbound_message_id) : undefined;
                  return (
                    <div key={h.id} className="text-xs">
                      <div className="flex items-center gap-1.5">
                        <HistoryIcon status={h.status} />
                        <b className="truncate">{h.contact_name || incoming?.push_name || h.phone}</b>
                        <span className="truncate text-muted">· {h.auto_reply_rule_id ? (ruleName.get(h.auto_reply_rule_id) || 'regra removida') : 'Ligação rejeitada'}</span>
                        <span className="ml-auto shrink-0 text-muted">{relativeTime(h.sent_at ?? h.created_at)}</span>
                      </div>
                      {incoming?.text && <p className="ml-5 truncate text-muted">“{incoming.text}”</p>}
                      <p className="ml-5 truncate">↳ {h.content}</p>
                      {h.error && <p className="ml-5 text-danger">{h.error}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
      <RuleEditor
        open={!!editing}
        rule={editing && editing !== 'new' && editing !== 'new-booking' ? editing : undefined}
        presetBooking={editing === 'new-booking'}
        bookingSettings={bookingSettings}
        open_now={settings?.open_now}
        onClose={() => setEditing(undefined)}
        onSaved={(r) => setRules((cur) => {
          const rest = (cur ?? []).filter((x) => x.id !== r.id);
          return [...rest, r].sort((a, b) => a.position - b.position);
        })}
      />
    </div>
  );
}

function HistoryIcon({ status }: { status: string }) {
  if (status === 'sent') return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />;
  if (status === 'failed') return <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />;
  if (status === 'canceled') return <Ban className="h-3.5 w-3.5 shrink-0 text-muted" />;
  return <Hourglass className="h-3.5 w-3.5 shrink-0 text-warn" />;
}

const ruleInput = (r: RAutoReplyRule): RAutoReplyRuleInput => ({
  name: r.name, trigger: r.trigger, keywords: r.keywords, action: r.action, content: r.content, webhook_url: r.webhook_url,
  cooldown_minutes: r.cooldown_minutes, enabled: r.enabled,
});

function fromLocalRule(r: AutoReplyRule): RAutoReplyRuleInput {
  return {
    name: r.name.slice(0, 100),
    trigger: r.trigger === 'away' ? 'outside_hours' : r.trigger,
    keywords: r.keywords,
    action: r.action === 'webhook' ? 'webhook' : 'text',
    content: r.content,
    webhook_url: r.webhookUrl,
    cooldown_minutes: Math.min(MAX_COOLDOWN_HOURS, Math.max(0, r.cooldownHours)) * 60,
    enabled: false,
  };
}

// ---------------- rejeição automática de ligações ----------------

export function CallRejectionCard({ settings: extSettings, onSaved }: { settings?: RSettings; onSaved?: (s: RSettings) => void } = {}) {
  const { run } = useFeedback();
  const [localSettings, setLocalSettings] = useState<RSettings | null>(extSettings ?? null);
  const current = extSettings ?? localSettings;

  useEffect(() => {
    if (extSettings) {
      setLocalSettings(extSettings);
      return;
    }
    let alive = true;
    api<RSettings>('getSettings').then((s) => alive && setLocalSettings(s)).catch(() => {});
    return () => { alive = false; };
  }, [extSettings]);

  const [enabled, setEnabled] = useState(current?.reject_calls ?? false);
  const [message, setMessage] = useState(current?.reject_call_message || DEFAULT_REJECT_CALL_TEXT);

  useEffect(() => {
    if (!current) return;
    setEnabled(current.reject_calls);
    setMessage(current.reject_call_message || DEFAULT_REJECT_CALL_TEXT);
  }, [current]);

  if (!current) return null;

  const badVars = unsupportedVars(message);
  const savedMsg = current.reject_call_message || DEFAULT_REJECT_CALL_TEXT;
  const dirtyMsg = message.trim() !== savedMsg.trim();

  const applySaved = (next: RSettings) => {
    setLocalSettings(next);
    onSaved?.(next);
  };

  const toggleReject = (v: boolean) => {
    setEnabled(v);
    void run(async () => {
      const next = await api<RSettings>('updateSettings', {
        reject_calls: v,
        reject_call_message: message.trim() || DEFAULT_REJECT_CALL_TEXT,
      });
      applySaved(next);
    }, v ? 'Rejeição automática de ligações ativada' : 'Rejeição automática de ligações desativada');
  };

  const saveMessage = () => run(async () => {
    const next = await api<RSettings>('updateSettings', {
      reject_calls: enabled,
      reject_call_message: message.trim() || DEFAULT_REJECT_CALL_TEXT,
    });
    applySaved(next);
  }, 'Mensagem de ligação rejeitada salva');

  return (
    <Card className={cn('h-fit p-4', enabled && 'border-primary/30')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border', enabled ? 'border-primary/30 bg-primary/10 text-primary' : 'border-border bg-bg2 text-muted')}>
            <PhoneOff className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-[13px] font-semibold">Rejeitar ligações automaticamente</p>
              <Badge tone={enabled ? 'green' : 'neutral'}>{enabled ? 'Ativa' : 'Desativada'}</Badge>
            </div>
            <p className="mt-0.5 text-[11px] text-muted">
              Quando ligada, recusa chamadas recebidas no WhatsApp na hora e envia a mensagem abaixo ao cliente.
            </p>
          </div>
        </div>
        <Switch checked={enabled} onChange={toggleReject} />
      </div>

      <div className="mt-3 space-y-2">
        <Field
          label="Mensagem personalizada ao rejeitar ligação"
          hint={badVars.length ? `Variável desconhecida: ${badVars.join(', ')}` : `Variáveis aceitas: ${API_TEMPLATE_VARS.join(', ')}`}
        >
          <Textarea
            rows={4}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={DEFAULT_REJECT_CALL_TEXT}
          />
        </Field>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="text-[11px] text-primary hover:underline"
            onClick={() => setMessage(DEFAULT_REJECT_CALL_TEXT)}
          >
            Restaurar mensagem padrão
          </button>
          <div className="flex gap-2">
            {dirtyMsg && <Button size="sm" variant="ghost" onClick={() => setMessage(savedMsg)}>Desfazer</Button>}
            <Button size="sm" variant="primary" disabled={!dirtyMsg || badVars.length > 0 || !message.trim()} onClick={saveMessage}>
              Salvar mensagem
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---------------- horário comercial e limite ----------------

function SettingsCard({ settings, onSaved }: { settings: RSettings; onSaved: (s: RSettings) => void }) {
  const { run } = useFeedback();
  const [tz, setTz] = useState(settings.timezone);
  const [max, setMax] = useState(settings.max_per_hour);
  const [hours, setHours] = useState<RBusinessHour[]>(settings.business_hours);
  useEffect(() => { setTz(settings.timezone); setMax(settings.max_per_hour); setHours(settings.business_hours); }, [settings]);
  const dirty = tz !== settings.timezone || max !== settings.max_per_hour || JSON.stringify(hours) !== JSON.stringify(settings.business_hours);

  const byDay = (d: number) => hours.map((h, i) => ({ ...h, i })).filter((h) => h.weekday === d);
  const set = (i: number, p: Partial<RBusinessHour>) => setHours((cur) => cur.map((h, j) => (j === i ? { ...h, ...p } : h)));
  const toggleDay = (d: number, on: boolean) =>
    setHours((cur) => (on ? [...cur, { weekday: d, start: '08:00', end: '18:00' }] : cur.filter((h) => h.weekday !== d)));
  const weekdaysOnly = () => setHours([1, 2, 3, 4, 5].map((d) => ({ weekday: d, start: '08:00', end: '18:00' })));

  const save = () => run(async () => {
    const sorted = [...hours].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
    onSaved(await api<RSettings>('updateSettings', { timezone: tz.trim(), business_hours: sorted, max_per_hour: max }));
  }, 'Configurações salvas');

  return (
    <Card className="h-fit p-4">
      <SectionTitle action={<Badge tone={settings.open_now ? 'green' : 'amber'}>{settings.open_now ? 'Aberto agora' : 'Fechado agora'}</Badge>}>Horário comercial</SectionTitle>
      <p className="mb-2 text-[11px] text-muted">Usado pelas regras “Fora do horário comercial”. Sem nenhum dia marcado, a empresa é considerada sempre fechada.</p>
      <div className="space-y-1.5">
        {WEEKDAYS.map((label, d) => {
          const items = byDay(d);
          return (
            <div key={d} className="flex flex-wrap items-start gap-2 text-xs sm:flex-nowrap">
              <label className="flex w-24 shrink-0 items-center gap-1.5 pt-1"><Checkbox checked={items.length > 0} onChange={(v) => toggleDay(d, v)} />{label}</label>
              <div className="flex-1 space-y-1">
                {items.length === 0 && <p className="pt-1 text-muted">Fechado</p>}
                {items.map((h) => (
                  <div key={h.i} className="flex items-center gap-1">
                    <Input type="time" className="h-7 w-[92px]" value={h.start} onChange={(e) => set(h.i, { start: e.target.value })} />
                    <span className="text-muted">–</span>
                    <Input type="time" className="h-7 w-[92px]" value={h.end === '24:00' ? '23:59' : h.end} onChange={(e) => set(h.i, { end: e.target.value })} />
                    <Button size="icon-sm" variant="ghost" title="Remover intervalo" onClick={() => setHours((cur) => cur.filter((_, j) => j !== h.i))}><Trash2 className="h-3 w-3" /></Button>
                  </div>
                ))}
                {items.length > 0 && items.length < 4 && (
                  <button className="text-[11px] text-primary hover:underline" onClick={() => setHours((cur) => [...cur, { weekday: d, start: '13:00', end: '18:00' }])}>+ intervalo (ex.: depois do almoço)</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <button className="mt-1 text-[11px] text-primary hover:underline" onClick={weekdaysOnly}>Usar segunda a sexta, 08:00–18:00</button>
      <div className="mt-3 grid grid-cols-[1fr_110px] gap-2">
        <Field label="Fuso horário"><Input value={tz} onChange={(e) => setTz(e.target.value)} placeholder="America/Sao_Paulo" /></Field>
        <Field label="Máx. respostas/hora" hint="0 = sem limite"><Input type="number" min={0} max={1000} value={max} onChange={(e) => setMax(Math.min(1000, Math.max(0, Math.round(Number(e.target.value) || 0))))} /></Field>
      </div>
      <p className="mt-1 text-[11px] text-muted">O limite por hora protege contra conversas em loop com outro robô e reduz o risco de bloqueio do número.</p>
      <div className="mt-3 flex justify-end gap-2">
        {dirty && <Button size="sm" variant="ghost" onClick={() => { setTz(settings.timezone); setMax(settings.max_per_hour); setHours(settings.business_hours); }}>Desfazer</Button>}
        <Button size="sm" variant="primary" disabled={!dirty} onClick={save}>Salvar</Button>
      </div>
    </Card>
  );
}

// ---------------- editor de regra ----------------

function RuleEditor({
  open, rule, presetBooking, bookingSettings, onClose, onSaved, open_now,
}: {
  open: boolean;
  rule?: RAutoReplyRule;
  presetBooking?: boolean;
  bookingSettings?: RBookingSettings | null;
  onClose: () => void;
  onSaved: (r: RAutoReplyRule) => void;
  open_now?: boolean;
}) {
  const { run } = useFeedback();
  const blank = { name: '', enabled: true, trigger: 'keyword' as RAutoReplyTrigger, keywords: '', action: 'text' as RAutoReplyAction, content: '', webhook_url: '', cooldownHours: 24 };
  const bookingBlank = {
    name: 'Enviar link de agendamento',
    enabled: true,
    trigger: 'keyword' as RAutoReplyTrigger,
    keywords: 'agendar, agendamento, horário, marcar, agenda',
    action: 'booking' as RAutoReplyAction,
    content: 'Olá {{primeiro_nome}}! 📅 Você pode escolher o serviço e o melhor horário diretamente pelo nosso link de agendamento:',
    webhook_url: '',
    cooldownHours: 1,
  };
  const [f, setF] = useState(blank);
  const [test, setTest] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF(rule
      ? { name: rule.name, enabled: rule.enabled, trigger: rule.trigger, keywords: rule.keywords.join(', '), action: rule.action, content: rule.content ?? '', webhook_url: rule.webhook_url ?? '', cooldownHours: rule.cooldown_minutes / 60 }
      : presetBooking ? bookingBlank : blank);
    setTest('');
  }, [open, rule?.id, presetBooking]);

  const keywords = f.keywords.split(',').map((k) => k.trim()).filter(Boolean);
  const badVars = useMemo(() => (f.action !== 'webhook' ? unsupportedVars(f.content) : []), [f.action, f.content]);
  const matches = !test ? null
    : f.trigger === 'any' || f.trigger === 'greeting' ? true
    : f.trigger === 'outside_hours' ? (open_now === undefined ? null : !open_now)
    : keywordMatches(test, keywords);

  const save = async () => {
    setSaving(true);
    const minMinutes = f.trigger === 'greeting' ? 1 : 0;
    const input: RAutoReplyRuleInput = {
      name: f.name.trim(), trigger: f.trigger, keywords, action: f.action, content: f.content, webhook_url: f.webhook_url.trim(),
      cooldown_minutes: Math.max(minMinutes, Math.round(Math.min(MAX_COOLDOWN_HOURS, Math.max(0, f.cooldownHours)) * 60)), enabled: f.enabled,
    };
    const r = await run(() => (rule ? api<RAutoReplyRule>('updateAutoReply', { ...input, id: rule.id }) : api<RAutoReplyRule>('createAutoReply', input)), rule ? 'Regra atualizada' : 'Regra criada');
    setSaving(false);
    if (r) { onSaved(r); onClose(); }
  };

  return (
    <Modal open={open} onClose={onClose} title={rule ? 'Editar regra' : 'Nova regra'} width={620}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save} disabled={saving || !f.name.trim()}>{saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Salvar</Button></>}>
      <div className="grid gap-3">
        <div className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label="Nome"><Input autoFocus maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Horário de funcionamento" /></Field>
          <label className="mb-2 flex items-center gap-2 text-[13px]"><Switch checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />Ativa</label>
        </div>
        <Field label="Quando responder">
          <Select value={f.trigger} onChange={(e) => setF({ ...f, trigger: e.target.value as RAutoReplyTrigger })}>
            {Object.entries(TRIGGER).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </Field>
        {f.trigger === 'keyword' && (
          <Field label="Palavras-chave (separadas por vírgula)" hint="Responde se a mensagem tiver QUALQUER uma delas, como palavra inteira. Sem diferença entre maiúsculas e acentos.">
            <Input value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} placeholder="preço, valor, orçamento" />
          </Field>
        )}
        {f.trigger === 'greeting' && (
          <p className="rounded-md border border-primary/25 bg-primary/[.06] px-2.5 py-2 text-xs text-fg/90">
            Dispara no <b>1º contato</b> do cliente ou quando ele volta a mandar mensagem depois de ficar inativo pelo tempo configurado abaixo — sem interromper uma conversa em andamento.
          </p>
        )}
        {f.trigger === 'outside_hours' && <p className="text-xs text-muted">Usa o horário comercial configurado ao lado (agora: {open_now ? 'aberto' : 'fechado'}).</p>}
        {f.trigger === 'any' && <p className="flex items-start gap-1.5 text-xs text-warn"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Responde toda mensagem. Use um intervalo por contato para não responder a cada mensagem da conversa.</p>}
        <Field label="Resposta">
          <Select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value as RAutoReplyAction })}>
            <option value="text">Texto fixo (com variáveis)</option>
            <option value="booking">Enviar link público de agendamento</option>
            <option value="catalog">Enviar o catálogo de produtos/serviços</option>
            <option value="webhook">IA / webhook (n8n, Make, seu backend)</option>
          </Select>
        </Field>
        {f.action === 'booking' ? (
          <div className="space-y-2.5">
            <div className="rounded-lg border border-border bg-bg2/60 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fg">URL pública enviada ao cliente</span>
                {bookingSettings?.slug && (
                  <a
                    href={openBookingUrl(bookingSettings.slug)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                  >
                    Abrir página <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <p className="mt-1 break-all font-mono text-[11px] text-primary">
                {bookingSettings?.slug
                  ? (publicBookingUrl(bookingSettings.slug) ?? `/agendar/${bookingSettings.slug}`)
                  : 'Configure o link público na tela Agendamentos → Disponibilidade & Equipe'}
              </p>
              {bookingSettings && !bookingSettings.enabled && (
                <p className="mt-1.5 flex items-center gap-1 text-[11px] text-warn">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />O link público de agendamento está desativado. Ative em Agendamentos para a regra disparar.
                </p>
              )}
            </div>
            <Field
              label={`Mensagem de abertura (opcional) — variáveis: ${API_TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}`}
              hint="Enviada junto com o link clicável da sua agenda pública. Se deixar vazio, o servidor envia uma saudação padrão com o link."
            >
              <Textarea rows={3} maxLength={1000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} placeholder="Olá {{primeiro_nome}}! 📅 Agende seu horário online pelo link abaixo:" />
            </Field>
            {badVars.length > 0 && <p className="text-xs text-danger">O servidor não conhece: {badVars.map((v) => `{{${v}}}`).join(', ')}</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <a href="#/appointments" className="text-primary hover:underline">Configurar agenda pública →</a>
              {f.trigger === 'keyword' && !f.keywords.trim() && (
                <button
                  type="button"
                  onClick={() => setF((cur) => ({
                    ...cur,
                    name: cur.name.trim() || 'Enviar link de agendamento',
                    keywords: 'agendar, agendamento, horário, marcar, agenda',
                  }))}
                  className="text-primary hover:underline"
                >
                  Preencher palavras-chave sugeridas
                </button>
              )}
            </div>
          </div>
        ) : f.action === 'catalog' ? (
          <div>
            <Field label={`Abertura (opcional) — variáveis: ${API_TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}`} hint="Vai antes da lista. Os itens vêm da tela Catálogo; sem itens ativos, nada é enviado.">
              <Textarea rows={2} maxLength={1000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} placeholder="Oi {{primeiro_nome}}! Segue nosso catálogo 👇" />
            </Field>
            {badVars.length > 0 && <p className="mt-1 text-xs text-danger">O servidor não conhece: {badVars.map((v) => `{{${v}}}`).join(', ')}</p>}
            <a href="#/catalog" className="mt-1 inline-block text-[11px] text-primary hover:underline">Editar o catálogo →</a>
          </div>
        ) : f.action === 'text' ? (
          <div>
            <Field label={`Mensagem — variáveis: ${API_TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}`}><Textarea rows={4} maxLength={4096} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} /></Field>
            {badVars.length > 0 && <p className="mt-1 text-xs text-danger">O servidor não conhece: {badVars.map((v) => `{{${v}}}`).join(', ')}</p>}
          </div>
        ) : (
          <div className="space-y-1.5">
            <Field label="URL do webhook" hint="Chamada pelo servidor (não pelo navegador), então precisa ser um endereço público (endereços de rede interna são bloqueados)."><Input value={f.webhook_url} onChange={(e) => setF({ ...f, webhook_url: e.target.value })} placeholder="https://seu-n8n.com/webhook/whatsapp-reply" /></Field>
            <p className="rounded-md bg-bg px-2.5 py-2 font-mono text-[11px] text-muted">
              POST {'{ event, rule, contact: { name, first_name, phone }, message: { text, type }, history }'} → responda {'{ "reply": "texto" }'} (ou texto puro). Resposta vazia = não responder.
            </p>
          </div>
        )}
        <Field
          label={f.trigger === 'greeting' ? 'Reenviar saudação após quanto tempo sem mensagem do cliente (horas)' : 'Não repetir para o mesmo contato por (horas)'}
          hint={f.trigger === 'greeting' ? `Ex.: 12 = reenvia se o cliente ficar 12 h sem mandar mensagem · máximo ${MAX_COOLDOWN_HOURS} h` : `0 = responde toda mensagem (comum com IA) · máximo ${MAX_COOLDOWN_HOURS} h`}
        >
          <Input type="number" min={f.trigger === 'greeting' ? 0.5 : 0} max={MAX_COOLDOWN_HOURS} step={0.5} value={f.cooldownHours} onChange={(e) => setF({ ...f, cooldownHours: Math.max(0, Number(e.target.value) || 0) })} />
        </Field>
        <div className="rounded-lg border border-border bg-bg2 p-3">
          <Field label="Testar com uma mensagem"><Input value={test} onChange={(e) => setTest(e.target.value)} placeholder="Ex.: qual o preço do kit?" /></Field>
          {matches !== null && <p className={cn('mt-1.5 flex items-center gap-1.5 text-xs', matches ? 'text-success' : 'text-muted')}>{matches ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}{matches ? 'Esta regra responderia (se nenhuma regra acima responder antes).' : 'Esta regra não responderia.'}</p>}
        </div>
      </div>
    </Modal>
  );
}

// ---------------- saudação padronizada por inatividade ----------------

function GreetingBanner({
  greeting, bookingUrl, ready, onSaved, onToggle,
}: {
  greeting?: RAutoReplyRule;
  bookingUrl?: string;
  ready: boolean;
  onSaved: (r: RAutoReplyRule) => void;
  onToggle: (r: RAutoReplyRule, enabled: boolean) => void;
}) {
  const { run } = useFeedback();
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState(DEFAULT_GREETING_TEXT);
  const [minutes, setMinutes] = useState(1440);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setContent(greeting?.content || DEFAULT_GREETING_TEXT);
    setMinutes(greeting?.cooldown_minutes || 1440);
    setEnabled(greeting?.enabled ?? true);
    setOpen(true);
  };

  const badVars = useMemo(() => unsupportedVars(content), [content]);
  const preview = useMemo(
    () => content.replace(/\{\{\s*primeiro_nome\s*\}\}/gi, 'Maria').replace(/\{\{\s*nome\s*\}\}/gi, 'Maria Silva').replace(/\{\{\s*telefone\s*\}\}/gi, '5511999998888'),
    [content],
  );

  const save = async () => {
    if (!content.trim() || badVars.length > 0) return;
    setSaving(true);
    const input: RAutoReplyRuleInput = {
      name: greeting?.name || 'Saudação padronizada',
      trigger: 'greeting',
      action: 'text',
      content: content.trim(),
      cooldown_minutes: Math.max(1, Math.min(MAX_COOLDOWN_HOURS * 60, Math.round(minutes) || 60)),
      enabled,
    };
    const res = await run(
      () => (greeting ? api<RAutoReplyRule>('updateAutoReply', { ...input, id: greeting.id }) : api<RAutoReplyRule>('createAutoReply', input)),
      greeting ? 'Saudação atualizada' : 'Saudação padronizada ativada',
    );
    setSaving(false);
    if (res) {
      onSaved(res);
      setOpen(false);
    }
  };

  return (
    <>
      <Card className={cn('p-3.5', greeting?.enabled ? 'border-success/30 bg-success/[.04]' : 'border-primary/30 bg-primary/[.04]')}>
        <div className="flex flex-wrap items-start gap-3">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-bg2">
            <Sparkles className={cn('h-4 w-4', greeting?.enabled ? 'text-success' : 'text-primary')} />
          </span>
          <div className="min-w-0 flex-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[13px] font-semibold text-fg">Mensagem de saudação padronizada</p>
              {greeting ? (
                <Badge tone={greeting.enabled ? 'green' : 'neutral'}>{greeting.enabled ? 'Ativa' : 'Desativada'}</Badge>
              ) : (
                <Badge tone="blue">Não configurada</Badge>
              )}
              {greeting && <span className="text-[11px] text-muted">{cooldownLabel(greeting.cooldown_minutes, 'greeting')}</span>}
            </div>
            <p className="mt-1 text-muted">
              {greeting
                ? 'Enviada automaticamente no 1º contato ou quando o cliente volta a enviar mensagem após ficar sem conversar pelo tempo definido.'
                : 'Dê boas-vindas com orientações padronizadas (catálogo, horários, agendamento ou atendente) sempre que um cliente iniciar conversa ou retornar após um tempo sem falar.'}
            </p>
            {greeting?.content && (
              <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap rounded-md border border-border/70 bg-bg/70 px-2.5 py-1.5 text-[11px] text-fg/85">
                {greeting.content}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {greeting && <Switch checked={greeting.enabled} onChange={(v) => onToggle(greeting, v)} />}
            <Button size="sm" variant={greeting ? 'outline' : 'primary'} disabled={!ready} onClick={openEditor}>
              {greeting ? <><Pencil className="h-3.5 w-3.5" />Personalizar</> : <><Sparkles className="h-3.5 w-3.5" />Configurar saudação</>}
            </Button>
          </div>
        </div>
      </Card>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Mensagem de saudação padronizada"
        width={680}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="primary" disabled={saving || !content.trim() || badVars.length > 0} onClick={save}>
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Salvar saudação
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
            <span>Disparar saudação no 1º contato e após período de inatividade do cliente</span>
            <Switch checked={enabled} onChange={setEnabled} />
          </div>

          <div className="space-y-2">
            <Field label="Reenviar saudação quando o cliente ficar sem mandar mensagem por:" hint="Se o cliente continuar conversando dentro desse intervalo, a saudação não interrompe a conversa.">
              <div className="flex flex-wrap gap-1.5">
                {GREETING_PRESETS.map((p) => (
                  <button
                    key={p.minutes}
                    type="button"
                    onClick={() => setMinutes(p.minutes)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                      minutes === p.minutes ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted hover:text-fg',
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </Field>
            <div className="flex items-center gap-2 text-xs text-muted">
              <span>Ou informe manualmente em horas:</span>
              <Input
                type="number"
                min={0.5}
                max={MAX_COOLDOWN_HOURS}
                step={0.5}
                className="h-7 w-24"
                value={Number((minutes / 60).toFixed(2))}
                onChange={(e) => setMinutes(Math.max(1, Math.round((Number(e.target.value) || 1) * 60)))}
              />
              <span>h (máx. {MAX_COOLDOWN_HOURS}h = 30 dias)</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <Field label={`Mensagem com orientações — variáveis: ${API_TEMPLATE_VARS.map((v) => `{{${v}}}`).join(' ')}`}>
              <Textarea rows={6} maxLength={4096} value={content} onChange={(e) => setContent(e.target.value)} />
            </Field>
            {badVars.length > 0 && <p className="text-xs text-danger">Variável não suportada: {badVars.map((v) => `{{${v}}}`).join(', ')}</p>}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-muted">Inserir orientação:</span>
              {GUIDANCE_SNIPPETS.map((s) => {
                const text = s.label === '+ Agendamento' && bookingUrl
                  ? `\n• Para agendar um horário online, acesse: ${bookingUrl}`
                  : s.text;
                return (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setContent((cur) => `${cur.trimEnd()}${text}`)}
                    className="rounded-md border border-border bg-bg2 px-2 py-0.5 text-[11px] text-muted hover:border-primary hover:text-fg"
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Prévia no WhatsApp</p>
            <div className="whitespace-pre-wrap break-words rounded-lg rounded-tl-none border border-success/20 bg-success/[.08] p-3 text-xs leading-relaxed">
              {preview || 'Digite a mensagem acima para visualizar.'}
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
