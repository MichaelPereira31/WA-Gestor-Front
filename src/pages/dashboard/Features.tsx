import { useEffect, useState } from 'react';
import { Sparkles, LayoutPanelTop, Move, RotateCcw, CalendarClock, CalendarCheck, StickyNote, FileText, Slash, BadgeCheck, Bot, Zap, Megaphone, Webhook, Eye, EyeOff, CheckCircle2, ShieldCheck, KeyRound, ArrowRight, ListTodo } from 'lucide-react';
import { AI_PROVIDERS, getAiKey, setAiKey, maskKey, listModels, testAi, saveSettings, getSettings, ensureHostPermission, aiBaseUrl, type AiProvider, type Settings } from '@/core';
import { Badge, Button, Card, Field, Input, Select, Switch, Textarea, useFeedback } from '@/ui/components/ui';
import { useSettings } from '@/ui/hooks/data';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { automationTab } from '@/shared/tabs';
import { isExtension, onStorageChange, storageGet, storageRemove, storageSet } from '@/shared/runtime';
import { go } from './router';

type FeatureKey = keyof Settings['features'];
const CHAT_FEATURES: { key: FeatureKey | 'quickReplies'; icon: React.ElementType; title: string; desc: string; tone?: string }[] = [
  { key: 'aiAssistant', icon: Sparkles, title: 'Assistente de IA', desc: 'Sugere respostas lendo a conversa, melhora, corrige, muda o tom, traduz e resume — com a sua API key.', tone: 'text-violet-400' },
  { key: 'templatesButton', icon: FileText, title: 'Templates no chat', desc: 'Botão para inserir um template já preenchido com os dados do contato.' },
  { key: 'quickReplies', icon: Slash, title: 'Respostas rápidas com “/”', desc: 'Digite “/” na caixa de mensagem para buscar e inserir templates pelo teclado.' },
  { key: 'scheduleButton', icon: CalendarClock, title: 'Agendar pelo chat', desc: 'Agenda a mensagem que você está escrevendo para este contato, sem sair do WhatsApp.' },
  { key: 'appointmentButton', icon: CalendarCheck, title: 'Agendar serviço pelo chat', desc: 'Agenda um atendimento/serviço com lembrete automático no WhatsApp direto da conversa.' },
  { key: 'noteButton', icon: StickyNote, title: 'Nota rápida pelo chat', desc: 'Registra uma anotação no contato da conversa aberta (cadastra o contato se precisar).' },
  { key: 'taskButton', icon: ListTodo, title: 'Tarefa pelo chat', desc: 'Cria uma tarefa (ex.: retornar ligação) para o contato da conversa aberta e mostra as tarefas abertas dele.' },
  { key: 'crmBadge', icon: BadgeCheck, title: 'Selo do CRM na conversa', desc: 'Botão flutuante com status, tags e tarefas do contato; abre o painel lateral.' },
];

export function Features() {
  const s = useSettings();
  const setFeature = (k: FeatureKey | 'quickReplies', v: boolean) => (k === 'quickReplies' ? saveSettings({ quickReplies: v }) : saveSettings({ features: { ...s.features, [k]: v } }));
  const featureOn = (k: FeatureKey | 'quickReplies') => (k === 'quickReplies' ? s.quickReplies : s.features[k]);

  return (
    <div>
      <PageHeader title="Recursos" subtitle="Ative o que aparece no WhatsApp Web e configure o assistente de IA" />
      <div className="grid gap-4 px-4 py-4 md:px-6 xl:grid-cols-[1fr_460px]">
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-bg2"><LayoutPanelTop className="h-4 w-4 text-primary" /></span>
              <div className="flex-1">
                <p className="text-[13px] font-semibold">Barra de ferramentas no chat</p>
                <p className="text-xs text-muted">Aparece logo acima da caixa de mensagem do WhatsApp Web com os recursos ligados abaixo.</p>
              </div>
              <Switch checked={s.features.toolbar} onChange={(v) => setFeature('toolbar', v)} />
            </div>
            <ToolbarPreview s={s} />
          </Card>

          <LayoutCard />

          <div className="grid gap-3 md:grid-cols-2">
            {CHAT_FEATURES.map((f) => {
              const inBar = f.key !== 'quickReplies' && f.key !== 'crmBadge';
              const disabled = inBar && !s.features.toolbar;
              return (
                <Card key={f.key} className={cn('flex gap-3 p-3.5 transition-opacity', disabled && 'opacity-50')}>
                  <f.icon className={cn('mt-0.5 h-4 w-4 shrink-0 text-muted', f.tone)} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium">{f.title}</p>
                    <p className="text-xs text-muted">{f.desc}</p>
                    {f.key === 'aiAssistant' && <AiStatusBadge />}
                  </div>
                  <Switch checked={featureOn(f.key)} onChange={(v) => setFeature(f.key, v)} />
                </Card>
              );
            })}
          </div>

          <Diagnostics />

          <p className="pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Automações</p>
          <div className="grid gap-3 md:grid-cols-3">
            <AutomationLink icon={Zap} title="Envio automático" on={s.autoSend.enabled} onClick={() => go('#/settings')} />
            <AutomationLink icon={Bot} title="Respostas automáticas (no servidor)" onClick={() => go('#/autoreplies')} />
            <AutomationLink icon={Megaphone} title="Campanhas" onClick={() => go('#/campaigns')} />
            <AutomationLink icon={Webhook} title="Webhooks" onClick={() => go('#/integrations')} />
          </div>
        </div>

        <AiConfig />
      </div>
    </div>
  );
}

const LAYOUT_POS_KEY = 'waLayoutPos';

/** Onde a barra e o selo aparecem no WhatsApp Web, para não cobrirem as mensagens. */
function LayoutCard() {
  const s = useSettings();
  const { toast } = useFeedback();
  const [custom, setCustom] = useState<{ toolbar?: unknown; badge?: unknown }>({});
  useEffect(() => {
    storageGet<typeof custom>('local', LAYOUT_POS_KEY).then((r) => setCustom(r ?? {}));
    return onStorageChange('local', LAYOUT_POS_KEY, (v) => setCustom((v ?? {}) as typeof custom));
  }, []);
  const setLayout = (p: Partial<Settings['layout']>) => saveSettings({ layout: { ...s.layout, ...p } });
  // escolher uma posição pronta descarta a posição arrastada daquele item
  const pick = async (key: 'toolbar' | 'badge', p: Partial<Settings['layout']>) => {
    if (custom[key]) { const { [key]: _drop, ...rest } = custom; await storageSet('local', LAYOUT_POS_KEY, rest); }
    await setLayout(p);
  };
  const reset = async () => { await storageRemove('local', LAYOUT_POS_KEY); toast('Posições restauradas'); };
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-bg2"><Move className="h-4 w-4 text-primary" /></span>
        <div className="flex-1">
          <p className="text-[13px] font-semibold">Posição no WhatsApp Web</p>
          <p className="text-xs text-muted">Se a barra ou o selo cobrirem mensagens, mude aqui ou <b>arraste direto no WhatsApp</b> (barra pela alça ⠿, selo pelo próprio botão). Duplo clique volta ao padrão.</p>
        </div>
      </div>
      <p className="mt-4 mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">Exibição dos botões</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {DISPLAY_OPTIONS.map((o) => {
          const on = s.layout.display === o.display && (o.display === 'bar' || s.layout.orientation === o.orientation);
          return (
            <button key={o.id} type="button" onClick={() => pick('toolbar', { display: o.display, ...(o.orientation ? { orientation: o.orientation } : {}) })}
              className={cn('rounded-xl border p-2.5 text-left transition-colors', on ? 'border-primary bg-primary/10' : 'border-border bg-bg2 hover:border-muted/40')}>
              <DisplayPreview display={o.display} vertical={o.orientation === 'vertical'} />
              <p className="mt-2 text-[13px] font-medium">{o.title}</p>
              <p className="text-[11px] text-muted">{o.desc}</p>
            </button>
          );
        })}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {s.layout.display === 'side' ? (
          <Field label="Lado do painel">
            <Select value={custom.toolbar ? 'custom' : s.layout.side} onChange={(e) => e.target.value !== 'custom' && pick('toolbar', { side: e.target.value as Settings['layout']['side'] })}>
              <option value="right">Direita da conversa</option>
              <option value="left">Esquerda da conversa</option>
              {custom.toolbar ? <option value="custom">Posição arrastada</option> : null}
            </Select>
          </Field>
        ) : (
        <Field label={s.layout.display === 'expandable' ? 'Botão CRM' : 'Barra de ferramentas'}>
          <Select value={custom.toolbar ? 'custom' : s.layout.toolbar} onChange={(e) => e.target.value !== 'custom' && pick('toolbar', { toolbar: e.target.value as Settings['layout']['toolbar'] })}>
            <option value="bottom">Acima da caixa de mensagem</option>
            <option value="top">No topo da conversa</option>
            {custom.toolbar ? <option value="custom">Posição arrastada</option> : null}
          </Select>
        </Field>
        )}
        <Field label="Selo do CRM">
          <Select value={custom.badge ? 'custom' : s.layout.badge} onChange={(e) => e.target.value !== 'custom' && pick('badge', { badge: e.target.value as Settings['layout']['badge'] })}>
            <option value="bottom-right">Canto inferior direito</option>
            <option value="top-right">Canto superior direito</option>
            {custom.badge ? <option value="custom">Posição arrastada</option> : null}
          </Select>
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="flex flex-1 items-center gap-2 text-[13px]">
          <Switch checked={s.layout.compact} onChange={(v) => setLayout({ compact: v })} />
          Modo compacto <span className="text-xs text-muted">— barra só com ícones; selo só com o ícone até passar o mouse (avisos de prazo continuam visíveis)</span>
        </label>
        {(!!custom.toolbar || !!custom.badge) && <Button size="sm" variant="ghost" onClick={reset}><RotateCcw className="h-3.5 w-3.5" />Restaurar posições</Button>}
      </div>
    </Card>
  );
}

const DISPLAY_OPTIONS: { id: string; display: Settings['layout']['display']; orientation?: Settings['layout']['orientation']; title: string; desc: string }[] = [
  { id: 'bar', display: 'bar', title: 'Barra (padrão)', desc: 'Sempre aberta, acima da caixa de mensagem' },
  { id: 'expandable', display: 'expandable', orientation: 'horizontal', title: 'Botão CRM expansível', desc: 'Só um botão “CRM”; clique para abrir as ações' },
  { id: 'side-h', display: 'side', orientation: 'horizontal', title: 'Painel lateral horizontal', desc: 'Fixo no canto da conversa, botões em linha' },
  { id: 'side-v', display: 'side', orientation: 'vertical', title: 'Painel lateral vertical', desc: 'Coluna na lateral da conversa, ocupa pouco espaço' },
];

/** Miniatura do chat mostrando onde e como os botões aparecem. */
function DisplayPreview({ display, vertical }: { display: Settings['layout']['display']; vertical: boolean }) {
  const dot = <span className="h-1.5 w-1.5 rounded-full bg-muted/70" />;
  const btns = <>{dot}{dot}{dot}{dot}</>;
  return (
    <div className="relative h-16 overflow-hidden rounded-md bg-[#0b141a]">
      <div className="absolute inset-x-0 top-0 h-2.5 bg-[#202c33]" />
      <div className="absolute inset-x-1.5 bottom-1 h-2.5 rounded-full bg-[#202c33]" />
      {display === 'bar' && <div className="absolute bottom-4 left-1.5 flex gap-1 rounded border border-border bg-bg2 px-1 py-0.5">{btns}</div>}
      {display === 'expandable' && (
        <div className="absolute bottom-4 left-1.5 flex items-center gap-1 rounded border border-border bg-bg2 px-1 py-0.5">
          <span className="text-[8px] font-bold leading-none text-green-500">CRM ›</span>{btns}
        </div>
      )}
      {display === 'side' && (
        <div className={cn('absolute right-1.5 flex gap-1 rounded border border-border bg-bg2 p-1', vertical ? 'top-1/2 -translate-y-1/2 flex-col items-center' : 'top-3.5 items-center')}>
          <span className="text-[7px] font-bold leading-none text-green-500">CRM</span>{btns}
        </div>
      )}
    </div>
  );
}

function ToolbarPreview({ s }: { s: Settings }) {
  const items: [boolean, React.ElementType, string, string?][] = [
    [s.features.aiAssistant, Sparkles, 'IA', 'text-violet-400'], [s.features.templatesButton, FileText, 'Templates'], [s.features.scheduleButton, CalendarClock, 'Agendar'], [s.features.appointmentButton, CalendarCheck, 'Serviço'], [s.features.noteButton, StickyNote, 'Nota'], [s.features.taskButton, ListTodo, 'Tarefa'],
  ];
  const on = items.filter((i) => i[0]);
  if (!s.features.toolbar || !on.length) return null;
  return (
    <div className="mt-4 rounded-lg bg-[#0b141a] p-3">
      <div className="mb-1.5 inline-flex gap-0.5 rounded-[10px] border border-border bg-bg2/90 p-[3px]">
        {on.map(([, Icon, l, tone]) => <span key={l} className={cn('flex h-[26px] items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted', tone)}><Icon className="h-3.5 w-3.5" />{l}</span>)}
      </div>
      <div className="flex h-10 items-center rounded-full bg-[#202c33] px-4 text-[13px] text-[#8696a0]">Digite uma mensagem</div>
    </div>
  );
}

function AiStatusBadge() {
  const s = useSettings();
  const [key, setKey] = useState('');
  useEffect(() => { getAiKey().then(setKey); }, [s.ai]);
  return key && s.ai.model ? <Badge tone="green" className="mt-1.5"><CheckCircle2 className="h-3 w-3" />{AI_PROVIDERS[s.ai.provider].label.split(' (')[0]} · {s.ai.model}</Badge> : <Badge tone="amber" className="mt-1.5">Configure a API key ao lado</Badge>;
}

function AutomationLink({ icon: Icon, title, on, onClick }: { icon: React.ElementType; title: string; on?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left hover:border-muted/40">
      <Icon className="h-4 w-4 text-muted" />
      <span className="flex-1 text-[13px]">{title}</span>
      {on !== undefined && <span className={cn('text-[11px]', on ? 'text-success' : 'text-muted')}>{on ? 'Ligado' : 'Desligado'}</span>}
      <ArrowRight className="h-3.5 w-3.5 text-muted" />
    </button>
  );
}

function AiConfig() {
  const { toast } = useFeedback();
  const [provider, setProvider] = useState<AiProvider>('openai');
  const [savedKey, setSavedKey] = useState('');
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [ctx, setCtx] = useState('');
  const [lang, setLang] = useState('português do Brasil');
  const [nctx, setNctx] = useState(20);
  const [busy, setBusy] = useState<'models' | 'test' | 'save' | null>(null);
  const [testOk, setTestOk] = useState<boolean | null>(null);

  useEffect(() => {
    getAiKey().then(setSavedKey);
    getSettings().then(({ ai }) => { setProvider(ai.provider); setBaseUrl(ai.baseUrl); setModel(ai.model); setCtx(ai.businessContext); setLang(ai.language); setNctx(ai.contextMessages); });
  }, []);

  const effectiveKey = key || savedKey;
  const base = aiBaseUrl(provider, baseUrl);
  const permit = async () => { if (!base) throw new Error('Informe a URL base.'); if (!(await ensureHostPermission(base))) throw new Error('Permissão de acesso ao provedor negada.'); };

  const loadModels = async () => {
    setBusy('models');
    try {
      await permit();
      const list = await listModels(provider, effectiveKey, baseUrl);
      setModels(list);
      if (!list.length) toast('Nenhum modelo retornado para esta chave', 'error');
      else if (!list.includes(model)) setModel(list[0]);
    } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };
  const test = async () => {
    setBusy('test'); setTestOk(null);
    try { await permit(); await testAi({ provider, model, baseUrl, key: effectiveKey }); setTestOk(true); }
    catch (e) { setTestOk(false); toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };
  const save = async () => {
    setBusy('save');
    try {
      await permit();
      if (key) { await setAiKey(key); setSavedKey(key.trim()); setKey(''); }
      await saveSettings({ ai: { provider, model: model.trim(), baseUrl: baseUrl.trim(), businessContext: ctx, language: lang || 'português do Brasil', contextMessages: nctx } });
      toast('Assistente de IA salvo');
    } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };
  const removeKey = async () => { await setAiKey(''); setSavedKey(''); toast('API key removida'); };

  return (
    <Card className="h-fit space-y-3 p-4">
      <h2 className="flex items-center gap-2 text-[13px] font-semibold"><Sparkles className="h-4 w-4 text-violet-400" />Assistente de IA</h2>
      <Field label="Provedor">
        <Select value={provider} onChange={(e) => { setProvider(e.target.value as AiProvider); setModels([]); setModel(''); setTestOk(null); }}>
          {Object.entries(AI_PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
      </Field>
      {provider === 'openai_compatible' && (
        <Field label="URL base da API" hint="Ex.: https://openrouter.ai/api/v1 · https://api.groq.com/openai/v1 · http://localhost:11434/v1 (Ollama)">
          <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://…/v1" />
        </Field>
      )}
      <Field label="API key" hint={savedKey && !key ? `Salva: ${maskKey(savedKey)}` : undefined}>
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <KeyRound className="absolute left-2.5 top-2 h-4 w-4 text-muted" />
            <Input type={show ? 'text' : 'password'} className="pl-8 pr-8 font-mono text-xs" value={key} onChange={(e) => setKey(e.target.value)} placeholder={savedKey ? 'Digite para trocar a chave' : AI_PROVIDERS[provider].keyHint} autoComplete="off" />
            <button type="button" className="absolute right-2 top-2 text-muted" onClick={() => setShow(!show)}>{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
          </div>
          {savedKey && <Button size="sm" variant="ghost" onClick={removeKey}>Remover</Button>}
        </div>
      </Field>
      {AI_PROVIDERS[provider].docs && <a href={AI_PROVIDERS[provider].docs} target="_blank" rel="noreferrer" className="-mt-1 block text-[11px] text-primary hover:underline">Onde pego minha chave?</a>}
      <Field label="Modelo">
        <div className="flex gap-1.5">
          {models.length ? (
            <Select value={model} onChange={(e) => setModel(e.target.value)} className="flex-1">{models.map((m) => <option key={m}>{m}</option>)}</Select>
          ) : <Input className="flex-1 font-mono text-xs" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Carregue a lista ou digite o nome" />}
          <Button size="sm" onClick={loadModels} disabled={!effectiveKey || busy !== null} loading={busy === 'models'}>Carregar modelos</Button>
        </div>
      </Field>
      <Field label="Sobre o seu negócio (a IA segue isto)" hint="Produtos, preços de referência, prazos, políticas, tom de voz, o que nunca prometer.">
        <Textarea rows={5} value={ctx} onChange={(e) => setCtx(e.target.value)} placeholder="Ex.: Somos uma loja de artigos esportivos. Entregamos em 2 dias úteis na cidade. Tom: próximo e direto, sem gírias. Nunca ofereça desconto acima de 10% sem aprovação." />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Idioma das respostas"><Input value={lang} onChange={(e) => setLang(e.target.value)} /></Field>
        <Field label="Mensagens lidas da conversa"><Input type="number" min={4} max={60} value={nctx} onChange={(e) => setNctx(Math.min(60, Math.max(4, Number(e.target.value) || 20)))} /></Field>
      </div>
      <div className="flex items-center gap-2 pt-1">
        <Button size="sm" onClick={test} disabled={!effectiveKey || !model || busy !== null} loading={busy === 'test'}>Testar conexão</Button>
        {testOk === true && <span className="flex items-center gap-1 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" />Funcionando</span>}
        <Button size="sm" variant="primary" className="ml-auto" onClick={save} disabled={busy !== null || (!effectiveKey && !key)} loading={busy === 'save'}>Salvar</Button>
      </div>
      <p className="flex items-start gap-1.5 border-t border-border pt-3 text-[11px] text-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        A chave fica salva só neste navegador e as chamadas vão direto daqui para o provedor escolhido — nada passa por servidores do WA-Gerencia. Ao usar a IA, o rascunho, as últimas mensagens da conversa e as anotações do contato são enviados ao provedor; o custo de uso é cobrado na sua conta dele.
      </p>
    </Card>
  );
}

function Diagnostics() {
  const [res, setRes] = useState<Record<string, boolean | number> | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(''); setRes(null);
    try {
      if (!isExtension) throw new Error('O diagnóstico do WhatsApp Web está disponível apenas na extensão do Chrome.');
      const tab = await automationTab();
      if (!tab?.id) throw new Error('Abra o WhatsApp Web em uma aba (e, para testar tudo, abra uma conversa individual).');
      const r = await chrome.tabs.sendMessage(tab.id, { type: 'WA_DIAGNOSE' }).catch((e: Error) => { throw new Error(e.message.includes('Receiving end') ? 'Recarregue a aba do WhatsApp Web (a extensão foi atualizada depois que ela abriu).' : e.message); });
      setRes(r as Record<string, boolean | number>);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const ok = (v: boolean | number) => (typeof v === 'number' ? v > 0 : v);
  return (
    <Card className="p-4">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-4 w-4 text-muted" />
        <div className="flex-1"><p className="text-[13px] font-semibold">Diagnóstico do WhatsApp Web</p><p className="text-xs text-muted">Confere se a extensão está encontrando cada parte do WhatsApp (o WhatsApp muda a interface com frequência). Não lê suas mensagens.</p></div>
        <Button size="sm" onClick={run} loading={busy}>Testar agora</Button>
      </div>
      {err && <p className="mt-3 text-xs text-danger">{err}</p>}
      {res && (
        <div className="mt-3 grid gap-1 sm:grid-cols-2">
          {Object.entries(res).map(([k, v]) => (
            <div key={k} className="flex items-center gap-2 text-xs">
              {ok(v) ? <CheckCircle2 className="h-3.5 w-3.5 text-success" /> : <span className="h-3.5 w-3.5 rounded-full border border-warn text-center text-[9px] leading-[12px] text-warn">!</span>}
              <span className="flex-1">{k}</span><span className="text-muted">{typeof v === 'number' ? v : v ? 'ok' : 'não encontrado'}</span>
            </div>
          ))}
          <p className="col-span-full mt-1 text-[11px] text-muted">Itens da conversa só aparecem com uma conversa aberta; “mensagens suas” precisa de uma conversa com mensagens enviadas por você.</p>
        </div>
      )}
    </Card>
  );
}
