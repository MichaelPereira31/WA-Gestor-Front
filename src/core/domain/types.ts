// Modelo de domínio. Nenhum import de UI ou de chrome.* aqui.

export type ID = string;
export type ISODate = string; // ISO 8601

export type ContactStatus =
  | 'lead'
  | 'first_contact'
  | 'interested'
  | 'quote_sent'
  | 'negotiation'
  | 'won'
  | 'lost'
  | 'post_sale'
  | 'inactive';

export type ConsentStatus = 'unknown' | 'granted' | 'opted_out';

export interface Contact {
  id: ID;
  name: string;
  /** Telefone normalizado em E.164 sem "+" (ex.: 5588999999999). Identificador principal. */
  phone: string;
  email?: string;
  company?: string;
  avatarUrl?: string;
  source?: string;
  owner?: string;
  category?: string;
  tagIds: ID[];
  status: ContactStatus;
  potentialValue?: number;
  observations?: string;
  consentStatus: ConsentStatus;
  blocked: boolean;
  createdAt: ISODate;
  updatedAt: ISODate;
  lastInteractionAt?: ISODate;
  nextFollowUpAt?: ISODate;
  statusChangedAt?: ISODate;
  /** true = dado fictício de demonstração */
  isDemo?: boolean;
  /** Sincronização com a API wa-gerencia: id no servidor e 1 = alteração local ainda não enviada. */
  remoteId?: string;
  dirty?: 0 | 1;
  /** Nome na agenda do celular / do perfil (vindos da API). */
  whatsappName?: string;
  pushName?: string;
  /** Último nome e tags (ids remotos, ordenados) conhecidos no servidor — evita PATCH desnecessário. */
  remoteName?: string;
  remoteTags?: string;
  remoteCrm?: string;
  /** Erro ao enviar o contato para a API (ex.: telefone inválido). */
  syncError?: string;
}

export interface Tag {
  id: ID;
  name: string;
  color: string;
  createdAt: ISODate;
  isDemo?: boolean;
  /** Sincronização com a API wa-gerencia: id no servidor e 1 = alteração local ainda não enviada. */
  remoteId?: string;
  dirty?: 0 | 1;
}

export type NoteType =
  | 'important'
  | 'preference'
  | 'conversation'
  | 'order'
  | 'quote'
  | 'problem'
  | 'meeting'
  | 'pending'
  | 'payment'
  | 'post_sale';

export interface NoteRevision {
  content: string;
  type: NoteType;
  editedAt: ISODate;
}

export interface Note {
  id: ID;
  contactId: ID;
  content: string;
  type: NoteType;
  pinned: boolean;
  history: NoteRevision[];
  createdAt: ISODate;
  updatedAt: ISODate;
  isDemo?: boolean;
  remoteId?: string;
  dirty?: 0 | 1;
}

export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';
export type Priority = 'low' | 'medium' | 'high';
export type PaymentMethod = 'pix' | 'credit_card' | 'debit_card' | 'cash' | 'boleto' | 'transfer' | 'other';

export interface Task {
  id: ID;
  contactId?: ID;
  title: string;
  description?: string;
  category?: string;
  /** Valor da venda/serviço em reais (usado no painel de Vendas). */
  value?: number;
  paymentMethod?: PaymentMethod;
  dueAt?: ISODate;
  priority: Priority;
  status: TaskStatus;
  /** Coluna do quadro Kanban (se a coluna não existir mais ou o status não bater, vai para a 1ª coluna do mesmo tipo). */
  columnId?: ID;
  notifiedAt?: ISODate;
  completedAt?: ISODate;
  assignedTo?: ID;
  remoteId?: string;
  dirty?: 0 | 1;
  createdAt: ISODate;
  updatedAt: ISODate;
  isDemo?: boolean;
}

export type TemplateCategory =
  | 'welcome'
  | 'first_contact'
  | 'prospecting'
  | 'product'
  | 'quote'
  | 'follow_up'
  | 'billing'
  | 'confirmation'
  | 'scheduling'
  | 'post_sale'
  | 'review'
  | 'win_back'
  | 'birthday'
  | 'thanks'
  | 'custom';

export interface MessageTemplate {
  id: ID;
  name: string;
  category: TemplateCategory;
  content: string;
  variables: string[];
  favorite: boolean;
  usageCount: number;
  createdAt: ISODate;
  updatedAt: ISODate;
  isDemo?: boolean;
  /** Sincronização com a API wa-gerencia: id no servidor e 1 = alteração local ainda não enviada. */
  remoteId?: string;
  dirty?: 0 | 1;
  /** Motivo de o template ficar só neste navegador (ex.: variável que a API não aceita). */
  remoteSkip?: string;
}

/**
 * Fluxo: scheduled → ready (horário chegou, usuário é notificado) → sent (usuário confirmou o envio).
 * O envio em si é sempre feito pelo usuário (sem disparo automático).
 */
export type ScheduledStatus =
  | 'scheduled'
  | 'sending'
  | 'awaiting_confirmation'
  | 'ready'
  | 'sent'
  | 'cancelled'
  | 'paused'
  | 'failed';

export type RecurrenceFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';
export interface Recurrence {
  frequency: RecurrenceFrequency;
  /** Último momento em que pode repetir (vazio = sem fim). */
  until?: ISODate;
  /** Data original: define horário, dia da semana e dia do mês. */
  anchor: ISODate;
}

export interface ScheduledMessage {
  id: ID;
  contactId: ID;
  templateId?: ID;
  content: string;
  scheduledAt: ISODate;
  status: ScheduledStatus;
  priority: Priority;
  sequenceId?: ID;
  failureReason?: string;
  sentAt?: ISODate;
  /** true = enviada pelo envio automático */
  autoSent?: boolean;
  /** tentativas do envio automático */
  attempts?: number;
  sendingStartedAt?: ISODate;
  /** Por que o envio automático ainda não enviou (atualizado a cada ciclo). */
  autoWaitReason?: string;
  /** ID da mensagem na API (para acompanhar entrega/leitura) */
  externalId?: string;
  /** Status de entrega informado pela API: pending | sent | delivered | read | failed */
  deliveryStatus?: string;
  /** Sincronização com a API wa-gerencia: id no servidor e 1 = alteração local ainda não enviada. */
  remoteId?: string;
  dirty?: 0 | 1;
  /** Status na fila do servidor: pending | processing | sent | failed | canceled */
  remoteStatus?: string;
  /** Conteúdo/horário enviados ao servidor (para detectar edição local). */
  remoteContent?: string;
  remoteSendAt?: ISODate;
  /** Repetição (vazio = envio único). Na fila do servidor, quem cria a próxima ocorrência é a API. */
  recurrence?: Recurrence;
  /** recurrenceKey enviado ao servidor (para detectar edição local). */
  remoteRecurrence?: string;
  /** A próxima ocorrência já foi criada aqui (só para mensagens fora da fila do servidor). */
  recurrenceAdvanced?: boolean;
  /** Cancelada quando o servidor já estava enviando: a próxima ocorrência deve ser cancelada ao chegar. */
  recurrenceEnded?: boolean;
  /** Mensagem de campanha do servidor (não é sincronizada individualmente). */
  remoteCampaignId?: string;
  createdAt: ISODate;
  updatedAt: ISODate;
  isDemo?: boolean;
}

export type InteractionType =
  | 'note_added'
  | 'note_edited'
  | 'status_changed'
  | 'tag_added'
  | 'tag_removed'
  | 'task_created'
  | 'task_done'
  | 'message_scheduled'
  | 'message_sent'
  | 'message_cancelled'
  | 'contact_created'
  | 'manual_interaction'
  | 'opt_out'
  | 'sale'
  | 'auto_reply'
  | 'message_received'
  | 'message_failed';

export interface Interaction {
  id: ID;
  contactId: ID;
  type: InteractionType;
  description: string;
  meta?: Record<string, unknown>;
  createdAt: ISODate;
  isDemo?: boolean;
}

/** Pós-MVP: mantido no schema para evolução sem migração destrutiva. */
export interface Automation {
  id: ID;
  name: string;
  trigger: string;
  conditions: unknown[];
  actions: unknown[];
  active: boolean;
  createdAt: ISODate;
}

/** Registro de alterações (auditoria). */
export interface AuditEntry {
  id: ID;
  entity: 'contact' | 'note' | 'task' | 'template' | 'schedule' | 'tag' | 'settings' | 'data';
  entityId?: ID;
  action: 'create' | 'update' | 'delete' | 'import' | 'export' | 'wipe';
  summary: string;
  createdAt: ISODate;
}

export type AiProvider = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';

export interface Settings {
  /** Módulos visíveis e disponíveis para este cliente nesta instalação. */
  modules: {
    tasks: boolean;
    sales: boolean;
    agenda: boolean;
    appointments: boolean;
    campaigns: boolean;
    templates: boolean;
    autoreplies: boolean;
    greeting: boolean;
    callRejection: boolean;
    catalog: boolean;
    digitalCatalog: boolean;
    orders: boolean;
    integrations: boolean;
    features: boolean;
    tags: boolean;
  };
  theme: 'dark' | 'light';
  sellerName: string;
  defaultCountryCode: string; // ex.: "55"
  staleDays: number; // dias sem contato para alertar
  businessHours: { start: string; end: string; days: number[] }; // days: 0=dom
  quietHours: { enabled: boolean; start: string; end: string };
  notifications: {
    tasks: boolean;
    appointments: boolean;
    orders: boolean;
    sales: boolean;
    scheduled: boolean;
    overdueFollowUps: boolean;
    staleContacts: boolean;
    /** minutos antes do prazo em que o selo CRM do WhatsApp Web avisa da tarefa (0 = desligado) */
    taskBadgeMinutes: number;
  };
  sending: {
    minIntervalSeconds: number; // intervalo mínimo entre mensagens marcadas como enviadas
    dailyLimit: number;
  };
  /** Envio automático pelo WhatsApp Web aberto (opt-in, desligado por padrão). */
  autoSend: {
    enabled: boolean;
    requireConsent: boolean; // só envia sozinho para contatos com consentimento "Autorizado"
    onlyBusinessHours: boolean;
    pauseWhileTyping: boolean; // adia se você estiver usando o WhatsApp
    acceptedRiskAt?: ISODate;
  };
  retentionDays: number; // 0 = sem expiração do histórico de interações
  /** Respostas automáticas (opt-in). */
  autoReply: { enabled: boolean; maxPerHour: number };
  /** Respostas rápidas digitando "/" na caixa de texto do WhatsApp. */
  quickReplies: boolean;
  /** Envio pela API wa-gerencia. enabled = logado como owner/user. Token no IndexedDB (secrets). */
  waApi: { enabled: boolean; baseUrl: string };
  /** Sincronização de contatos com as conversas do WhatsApp Web. */
  sync: { auto: boolean; intervalMinutes: number; openSavedChats: boolean };
  /** Colunas do quadro de tarefas, na ordem escolhida. `status` = o que a tarefa vira ao entrar na coluna. */
  taskColumns: TaskColumn[];
  /** Recursos que aparecem no WhatsApp Web (página Recursos). */
  features: {
    toolbar: boolean; // barra de ferramentas acima da caixa de mensagem
    aiAssistant: boolean;
    scheduleButton: boolean;
    appointmentButton: boolean;
    noteButton: boolean;
    taskButton: boolean;
    templatesButton: boolean;
    crmBadge: boolean; // botão flutuante "CRM" com status do contato
  };
  /** Onde a barra e o selo ficam no WhatsApp Web (posições arrastadas ficam em chrome.storage.local "waLayoutPos"). */
  layout: {
    toolbar: 'bottom' | 'top';
    badge: 'bottom-right' | 'top-right';
    compact: boolean;
    /** bar = barra sempre aberta · expandable = um botão "CRM" que abre/fecha as ações · side = painel lateral fixo na conversa */
    display: 'bar' | 'expandable' | 'side';
    /** Direção dos botões no botão expansível e no painel lateral (a barra é sempre horizontal). */
    orientation: 'horizontal' | 'vertical';
    /** Lado da conversa onde fica o painel lateral. */
    side: 'right' | 'left';
  };
  /** Configuração da IA (a API key fica separada, em AI_KEY_STORAGE). */
  ai: {
    provider: AiProvider;
    model: string;
    baseUrl: string; // usado por provider "openai_compatible"
    businessContext: string; // descrição do negócio, tom de voz, regras
    language: string; // idioma padrão das respostas
    contextMessages: number; // quantas mensagens da conversa enviar
  };
  demoSeeded: boolean;
}

// ======================= v2: Integrações, campanhas, respostas automáticas =======================

export type WebhookEvent =
  | 'contact.created'
  | 'contact.status_changed'
  | 'contact.opted_out'
  | 'note.created'
  | 'task.created'
  | 'task.completed'
  | 'message.scheduled'
  | 'message.sent'
  | 'message.failed'
  | 'autoreply.sent'
  | 'message.received';

export interface Webhook {
  id: ID;
  name: string;
  url: string;
  events: WebhookEvent[];
  secret: string; // assina o corpo com HMAC-SHA256 (header X-WAGestor-Signature)
  active: boolean;
  createdAt: ISODate;
  lastStatus?: number;
  lastDeliveryAt?: ISODate;
}

export interface OutboxItem {
  id: ID;
  webhookId: ID;
  event: WebhookEvent;
  payload: Record<string, unknown>;
  status: 'pending' | 'delivered' | 'failed';
  attempts: number;
  nextAttemptAt: ISODate;
  lastError?: string;
  responseStatus?: number;
  createdAt: ISODate;
  deliveredAt?: ISODate;
}

export type CampaignStatus = 'active' | 'paused' | 'cancelled' | 'done';

export interface Campaign {
  id: ID;
  name: string;
  templateId?: ID;
  content: string; // texto com variáveis
  contactIds: ID[];
  startAt: ISODate;
  intervalMinutes: number;
  status: CampaignStatus;
  createdAt: ISODate;
  updatedAt: ISODate;
  /** Campanha na fila do servidor (wa-gerencia). */
  remoteId?: string;
  remoteStatus?: 'scheduled' | 'running' | 'completed' | 'canceled';
  intervalSeconds?: number;
  stats?: { total: number; pending: number; processing: number; sent: number; failed: number; canceled: number };
}

/** Exclusão local de algo que existe no servidor, aguardando envio. */
export interface SyncTomb { id: ID; entity: 'contact' | 'tag' | 'template' | 'task' | 'note' | 'task_column'; remoteId: string; createdAt: ISODate }

export type AutoReplyTrigger = 'keyword' | 'away' | 'any';
export type AutoReplyAction = 'template' | 'webhook';

export interface AutoReplyRule {
  id: ID;
  name: string;
  active: boolean;
  trigger: AutoReplyTrigger; // keyword: contém palavras · away: fora do horário comercial · any: qualquer mensagem
  keywords: string[];
  matchMode: 'any' | 'all';
  action: AutoReplyAction;
  content?: string; // resposta (template) — aceita {{nome}} etc.
  webhookUrl?: string; // action=webhook: POST {message, contact} → espera {reply}
  cooldownHours: number; // não repete para o mesmo contato dentro deste período
  onlyKnownContacts: boolean; // só responde quem já está no CRM
  priority: number; // menor = avaliada primeiro
  createdAt: ISODate;
  updatedAt: ISODate;
}

export interface AutoReplyLog {
  id: ID;
  ruleId: ID;
  phone: string;
  contactId?: ID;
  incoming: string;
  reply: string;
  ok: boolean;
  error?: string;
  createdAt: ISODate;
}

export interface TaskColumn { id: ID; name: string; color: string; status: TaskStatus; collapsed?: boolean; remoteId?: string; dirty?: 0 | 1 }
