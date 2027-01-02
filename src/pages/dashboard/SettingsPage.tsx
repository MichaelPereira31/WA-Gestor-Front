import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Upload, Trash2, FlaskConical, ShieldCheck, Shield, Bell, Clock, Database, User, Send, Ban, Zap, AlertTriangle, Blocks, ListTodo, BadgeDollarSign, CalendarDays, CalendarCheck, Megaphone, FileText, Package, Webhook, Sparkles, Tags, Bot, MessageSquare, PhoneOff, Store, ShoppingBag } from 'lucide-react';
import {
  db, saveSettings, exportBackup, importBackup, wipeAllData, removeDemoData, seedDemoData, exportContactsCSV, applyRetention, updateContact,
  fmtDateTime, formatPhone, type Settings,
} from '@/core';
import { Avatar, Button, Card, Field, Input, Select, Switch, useFeedback } from '@/ui/components/ui';
import { useSettings } from '@/ui/hooks/data';
import { downloadFile, readFileText, cn } from '@/ui/lib';
import { PageHeader } from './App';
import { AutoSendBanner } from './AutoSendBanner';
import { useAuthUser, waCall } from '@/ui/features/waapi';
import { PRIVACY_URL, TERMS_URL } from '@/config';

const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function SettingsPage() {
  const s = useSettings();
  const apiUser = useAuthUser();
  const { run, confirm, toast } = useFeedback();
  const set = (patch: Partial<Settings>) => saveSettings(patch);
  const audit = useLiveQuery(() => db.audit.orderBy('createdAt').reverse().limit(30).toArray(), []);
  const blocked = useLiveQuery(() => db.contacts.filter((c) => c.blocked || c.consentStatus === 'opted_out').toArray(), []);
  const demo = useLiveQuery(() => db.contacts.filter((c) => !!c.isDemo).count(), []);
  const [restoring, setRestoring] = useState(false);
  const [accountName,setAccountName]=useState(apiUser?.name??'');
  const [accountEmail,setAccountEmail]=useState(apiUser?.email??'');
  const [currentPassword,setCurrentPassword]=useState('');
  const [newPassword,setNewPassword]=useState('');
  useEffect(()=>{setAccountName(apiUser?.name??'');setAccountEmail(apiUser?.email??'')},[apiUser?.name,apiUser?.email]);
  const modules: { key: keyof Settings['modules']; label: string; description: string; icon: React.ElementType }[] = [
    { key: 'tasks', label: 'Tarefas', description: 'Quadro de tarefas, follow-ups e lembretes.', icon: ListTodo },
    { key: 'sales', label: 'Vendas', description: 'Indicadores, totais e relatórios de vendas.', icon: BadgeDollarSign },
    { key: 'agenda', label: 'Agenda', description: 'Mensagens agendadas para contatos e grupos.', icon: CalendarDays },
    { key: 'appointments', label: 'Agendamentos', description: 'Horários de serviços e compromissos com clientes.', icon: CalendarCheck },
    { key: 'campaigns', label: 'Campanhas', description: 'Envios para listas de contatos.', icon: Megaphone },
    { key: 'templates', label: 'Templates', description: 'Modelos de mensagem e respostas rápidas.', icon: FileText },
    { key: 'autoreplies', label: 'Respostas automáticas', description: 'Regras por palavra-chave, fora do horário e webhook com IA.', icon: Bot },
    { key: 'greeting', label: 'Saudação após inatividade', description: 'Mensagem de boas-vindas e orientações no 1º contato ou retorno.', icon: MessageSquare },
    { key: 'callRejection', label: 'Rejeição de ligações', description: 'Recusa chamadas no WhatsApp e envia aviso personalizado.', icon: PhoneOff },
    { key: 'catalog', label: 'Catálogo de produtos', description: 'Produtos, fotos, variações, estoque e envio automático no WhatsApp.', icon: Package },
    { key: 'digitalCatalog', label: 'Catálogos digitais e loja pública', description: 'Links públicos personalizados (/c/slug) com validade por período.', icon: Store },
    { key: 'orders', label: 'Pedidos e dashboard da loja', description: 'Recebimento de pedidos, status, PDF, pagamento e métricas.', icon: ShoppingBag },
    { key: 'integrations', label: 'Integrações', description: 'Webhooks e conexões com outros serviços.', icon: Webhook },
    { key: 'features', label: 'Recursos', description: 'Assistente de IA e ferramentas no WhatsApp Web.', icon: Sparkles },
    { key: 'tags', label: 'Tags', description: 'Etiquetas para organizar contatos.', icon: Tags },
  ];

  const toggleModule = (key: keyof Settings['modules'], enabled: boolean) => {
    void set({ modules: { ...s.modules, [key]: enabled } });
    if (key === 'callRejection' && !enabled && apiUser && apiUser.role !== 'admin') {
      waCall('data', { op: 'updateSettings', args: { reject_calls: false } }).catch(() => {});
    }
  };

  const backup = async () => downloadFile(`wa-gerencia-backup-${new Date().toISOString().slice(0, 10)}.json`, await exportBackup(), 'application/json');
  const restore = async (f?: File) => {
    if (!f) return;
    if (!(await confirm({ title: 'Restaurar backup?', text: 'Todos os dados atuais serão substituídos pelo conteúdo do arquivo.', confirmLabel: 'Restaurar', danger: true }))) return;
    setRestoring(true);
    await run(async () => importBackup(await readFileText(f)), 'Backup restaurado');
    setRestoring(false);
  };

  return (
    <div>
      <PageHeader title="Configurações" />
      <div className="grid max-w-5xl gap-4 px-4 py-4 md:px-6 lg:grid-cols-2">
        {apiUser&&<Section icon={User} title="Conta de acesso à equipe" className="lg:col-span-2">
          <div className="grid gap-2 sm:grid-cols-2"><Field label="Nome"><Input value={accountName} maxLength={100} onChange={(e)=>setAccountName(e.target.value)}/></Field><Field label="E-mail"><Input type="email" value={accountEmail} maxLength={254} onChange={(e)=>setAccountEmail(e.target.value)}/></Field></div>
          <Button size="sm" onClick={()=>run(()=>waCall('updateUser',{id:apiUser.id,name:accountName.trim(),email:accountEmail.trim()}),'Dados da conta atualizados')}>Salvar dados da conta</Button>
          <div className="grid gap-2 border-t border-border pt-3 sm:grid-cols-2"><Field label="Senha atual"><Input type="password" autoComplete="current-password" value={currentPassword} onChange={(e)=>setCurrentPassword(e.target.value)}/></Field><Field label="Nova senha (8 a 72 caracteres)"><Input type="password" autoComplete="new-password" value={newPassword} onChange={(e)=>setNewPassword(e.target.value)}/></Field></div>
          <Button size="sm" variant="outline" disabled={!currentPassword||!newPassword} onClick={()=>run(async()=>{await waCall('changePassword',{current_password:currentPassword,new_password:newPassword});setCurrentPassword('');setNewPassword('')},'Senha alterada')}>Alterar senha</Button>
          <p className="text-[11px] text-muted">Se esquecer a senha, peça ao dono da conta ou ao administrador para redefini-la em Equipe. O serviço não tem envio de e-mail configurado para links de recuperação.</p>
        </Section>}
        {(!apiUser || apiUser.role !== 'user') && <Section icon={Blocks} title="Funcionalidades do cliente" className="lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted">Atalhos visuais de exibição neste navegador. Para controle hierárquico real no servidor (Admin → Owner → Operador), use a central de Funcionalidades e Permissões.</p>
            {apiUser && (
              <Button size="sm" variant="primary" onClick={() => { location.hash = '#/rbac'; }}>
                <Shield className="h-3.5 w-3.5" />Funcionalidades e Permissões (RBAC)
              </Button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {modules.map(({ key, label, description, icon: Icon }) => (
              <div key={key} className="flex items-center gap-3 rounded-lg border border-border bg-bg2 px-3 py-2.5">
                <Icon className="h-4 w-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1"><p className="text-[13px] font-medium">{label}</p><p className="text-[11px] text-muted">{description}</p></div>
                <Switch checked={s.modules[key]} onChange={(v) => toggleModule(key, v)} />
              </div>
            ))}
          </div>
        </Section>}
        <Section icon={User} title="Perfil e aparência">
          <Field label="Seu nome (variável {{vendedor}})"><Input defaultValue={s.sellerName} key={s.sellerName} onBlur={(e) => set({ sellerName: e.target.value })} placeholder="Ex.: Michael" /></Field>
          <Row label="Respostas rápidas com “/” no WhatsApp"><Switch checked={s.quickReplies} onChange={(v) => set({ quickReplies: v })} /></Row>
          <Row label="Tema escuro"><Switch checked={s.theme === 'dark'} onChange={(v) => set({ theme: v ? 'dark' : 'light' })} /></Row>
          <Field label="DDI padrão para números sem código do país"><Input defaultValue={s.defaultCountryCode} key={s.defaultCountryCode} onBlur={(e) => set({ defaultCountryCode: e.target.value.replace(/\D/g, '') || '55' })} /></Field>
          <Field label="Alertar contatos sem interação há (dias)"><Input type="number" min={1} defaultValue={s.staleDays} key={s.staleDays} onBlur={(e) => set({ staleDays: Math.max(1, Number(e.target.value) || 15) })} /></Field>
        </Section>

        <Section icon={Clock} title="Horário comercial e silencioso">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Início"><Input type="time" value={s.businessHours.start} onChange={(e) => set({ businessHours: { ...s.businessHours, start: e.target.value } })} /></Field>
            <Field label="Fim"><Input type="time" value={s.businessHours.end} onChange={(e) => set({ businessHours: { ...s.businessHours, end: e.target.value } })} /></Field>
          </div>
          <div className="flex gap-1">{DAYS.map((d, i) => (
            <button key={d} onClick={() => set({ businessHours: { ...s.businessHours, days: s.businessHours.days.includes(i) ? s.businessHours.days.filter((x) => x !== i) : [...s.businessHours.days, i].sort() } })}
              className={cn('h-7 flex-1 rounded-md border text-xs', s.businessHours.days.includes(i) ? 'border-primary/50 bg-primary/10 text-primary' : 'border-border text-muted')}>{d}</button>
          ))}</div>
          <Row label="Horário silencioso (sem notificações)"><Switch checked={s.quietHours.enabled} onChange={(v) => set({ quietHours: { ...s.quietHours, enabled: v } })} /></Row>
          {s.quietHours.enabled && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="De"><Input type="time" value={s.quietHours.start} onChange={(e) => set({ quietHours: { ...s.quietHours, start: e.target.value } })} /></Field>
              <Field label="Até"><Input type="time" value={s.quietHours.end} onChange={(e) => set({ quietHours: { ...s.quietHours, end: e.target.value } })} /></Field>
            </div>
          )}
        </Section>

        <Section icon={Bell} title="Notificações para o operador">
          <Row label="Agendamentos criados, confirmados e concluídos"><Switch checked={s.notifications.appointments} onChange={(v) => set({ notifications: { ...s.notifications, appointments: v } })} /></Row>
          <Row label="Novas compras e pedidos da loja"><Switch checked={s.notifications.orders} onChange={(v) => set({ notifications: { ...s.notifications, orders: v } })} /></Row>
          <Row label="Vendas finalizadas e pagamentos confirmados"><Switch checked={s.notifications.sales} onChange={(v) => set({ notifications: { ...s.notifications, sales: v } })} /></Row>
          <Row label="Tarefas criadas, concluídas, próximas e vencidas"><Switch checked={s.notifications.tasks} onChange={(v) => set({ notifications: { ...s.notifications, tasks: v } })} /></Row>
          <Row label="Avisar no selo CRM do WhatsApp Web quando a tarefa do contato vence em">
            <Select className="w-32" value={String(s.notifications.taskBadgeMinutes ?? 60)} onChange={(e) => set({ notifications: { ...s.notifications, taskBadgeMinutes: Number(e.target.value) } })}>
              {[[0, 'Desligado'], [15, '15 min'], [30, '30 min'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas'], [1440, '1 dia']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </Row>
          <Row label="Mensagens prontas para envio"><Switch checked={s.notifications.scheduled} onChange={(v) => set({ notifications: { ...s.notifications, scheduled: v } })} /></Row>
          <Row label="Resumo diário de follow-ups atrasados"><Switch checked={s.notifications.overdueFollowUps} onChange={(v) => set({ notifications: { ...s.notifications, overdueFollowUps: v } })} /></Row>
          <Row label="Clientes sem retorno"><Switch checked={s.notifications.staleContacts} onChange={(v) => set({ notifications: { ...s.notifications, staleContacts: v } })} /></Row>
        </Section>

        <Section icon={Send} title="Limites de envio">
          <p className="text-xs text-muted">Valem para o envio assistido e para o automático. Evitam ritmo de disparo em massa.</p>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Intervalo mínimo entre envios (s)"><Input type="number" min={10} defaultValue={s.sending.minIntervalSeconds} key={'i' + s.sending.minIntervalSeconds} onBlur={(e) => set({ sending: { ...s.sending, minIntervalSeconds: Math.max(10, Number(e.target.value) || 30) } })} /></Field>
            <Field label="Limite diário"><Input type="number" min={1} defaultValue={s.sending.dailyLimit} key={'d' + s.sending.dailyLimit} onBlur={(e) => set({ sending: { ...s.sending, dailyLimit: Math.max(1, Number(e.target.value) || 80) } })} /></Field>
          </div>
        </Section>

        <Section icon={Zap} title="Envio de agendamentos e campanhas" className="lg:col-span-2">
          <p className="text-xs text-muted">Agendamentos e campanhas vão para a <b>fila do servidor</b> (API wa-gerencia) e saem no horário, mesmo com o navegador fechado. A fila envia uma mensagem por vez por número. Com o WhatsApp desconectado, a mensagem espera; com mais de 24 h de atraso, vira falha. O WhatsApp Web não envia nada.</p>
          <AutoSendBanner compact />
          <div className="grid gap-2 rounded-lg border border-border bg-bg2 p-3 md:grid-cols-2">
            <Row label="Só enviar para contatos com consentimento “Autorizado”"><Switch checked={s.autoSend.requireConsent} onChange={(v) => set({ autoSend: { ...s.autoSend, requireConsent: v } })} /></Row>
          </div>
          {!s.autoSend.requireConsent && <p className="flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" />Enviando também para contatos sem consentimento registrado — maior risco de denúncia e bloqueio.</p>}
        </Section>

        <Section icon={Database} title="Dados, backup e retenção">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={backup}><Download className="h-3.5 w-3.5" />Backup (JSON)</Button>
            <label><Button size="sm" loading={restoring} onClick={(e) => (e.currentTarget.nextSibling as HTMLInputElement).click()}><Upload className="h-3.5 w-3.5" />Restaurar backup</Button><input type="file" accept=".json" className="hidden" onChange={(e) => restore(e.target.files?.[0])} /></label>
            <Button size="sm" onClick={async () => { downloadFile('contatos.csv', await exportContactsCSV(), 'text/csv'); toast('CSV exportado'); }}><Download className="h-3.5 w-3.5" />Contatos (CSV)</Button>
          </div>
          <Field label="Retenção do histórico de atividades">
            <Select value={s.retentionDays} onChange={async (e) => { await set({ retentionDays: Number(e.target.value) }); const n = await applyRetention(); if (n) toast(`${n} registro(s) antigos removidos`); }}>
              <option value={0}>Manter tudo</option><option value={90}>90 dias</option><option value={180}>180 dias</option><option value={365}>1 ano</option><option value={730}>2 anos</option>
            </Select>
          </Field>
          <div className="rounded-lg border border-warn/25 bg-warn/[.05] p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-warn"><FlaskConical className="h-3.5 w-3.5" />Dados de demonstração: {demo ?? 0} contato(s)</p>
            <div className="flex gap-2">
              <Button size="sm" disabled={!demo} onClick={() => run(removeDemoData, 'Demonstração removida')}>Remover demo</Button>
              <Button size="sm" variant="ghost" disabled={!!demo} onClick={() => run(seedDemoData, 'Demonstração carregada')}>Carregar demo</Button>
            </div>
          </div>
          <Button size="sm" variant="danger" onClick={async () => (await confirm({ title: 'Excluir TODOS os dados?', text: 'Contatos, notas, tarefas, templates, agendamentos e histórico serão apagados deste navegador. Faça um backup antes. Não pode ser desfeito.', confirmLabel: 'Excluir tudo', danger: true })) && run(wipeAllData, 'Todos os dados foram excluídos')}>
            <Trash2 className="h-3.5 w-3.5" />Excluir todos os dados
          </Button>
        </Section>

        <Section icon={Ban} title={`Bloqueados e opt-out (${blocked?.length ?? 0})`}>
          <p className="text-xs text-muted">Contatos aqui não podem receber mensagens agendadas; agendamentos pendentes são cancelados automaticamente.</p>
          <div className="max-h-56 space-y-1 overflow-y-auto">
            {blocked?.length === 0 && <p className="text-xs text-muted/80">Nenhum contato bloqueado.</p>}
            {blocked?.map((c) => (
              <div key={c.id} className="flex items-center gap-2 py-1">
                <Avatar name={c.name} size={22} /><span className="flex-1 truncate text-[13px]">{c.name}</span><span className="text-[11px] text-muted">{formatPhone(c.phone)} · {c.blocked ? 'bloqueado' : 'opt-out'}</span>
                <Button size="sm" variant="ghost" onClick={() => run(() => updateContact(c.id, { blocked: false, consentStatus: c.consentStatus === 'opted_out' ? 'unknown' : c.consentStatus }), 'Liberado')}>Liberar</Button>
              </div>
            ))}
          </div>
        </Section>

        <Section icon={ShieldCheck} title="Registro de alterações" className="lg:col-span-2">
          <div className="max-h-64 overflow-y-auto text-xs">
            {audit?.map((a) => <div key={a.id} className="flex gap-3 border-b border-border/50 py-1.5 last:border-0"><span className="w-24 shrink-0 text-muted">{fmtDateTime(a.createdAt)}</span><span className="w-16 shrink-0 text-muted">{a.action}</span><span>{a.summary}</span></div>)}
            {audit?.length === 0 && <p className="text-muted">Sem registros.</p>}
          </div>
          <div className="space-y-1.5 border-t border-border/50 pt-3 text-[11px] leading-relaxed text-muted">
            <p>
              <b>Privacidade e armazenamento:</b> preferências da extensão, cache offline (IndexedDB) e sua chave de API de IA ficam armazenados localmente neste navegador. Quando conectado à conta da empresa, dados do CRM (contatos, tags, notas, tarefas, agendamentos, catálogo, templates, campanhas e respostas automáticas) e as chaves da sessão pareada do WhatsApp (via QR code) são sincronizados com o servidor da API para permitir o uso em equipe e o envio com o navegador fechado.
            </p>
            {(PRIVACY_URL || TERMS_URL) && (
              <p className="flex flex-wrap gap-3">
                {PRIVACY_URL && <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Política de Privacidade</a>}
                {TERMS_URL && <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Termos de Uso</a>}
              </p>
            )}
          </div>
        </Section>
      </div>
    </div>
  );
}

function Section({ icon: Icon, title, children, className }: { icon: React.ElementType; title: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn('space-y-3 p-4', className)}>
      <h2 className="flex items-center gap-2 text-[13px] font-semibold"><Icon className="h-4 w-4 text-muted" />{title}</h2>
      {children}
    </Card>
  );
}
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex items-center justify-between gap-3 text-[13px]"><span>{label}</span>{children}</div>;
