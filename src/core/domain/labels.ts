import type {
  PaymentMethod,
  ContactStatus,
  NoteType,
  Priority,
  ScheduledStatus,
  TaskStatus,
  TemplateCategory,
  ConsentStatus,
} from './types';

export const APP_NAME = 'WA-Gerencia';

export const CONTACT_STATUS: Record<ContactStatus, { label: string; tone: Tone }> = {
  lead: { label: 'Novo lead', tone: 'blue' },
  first_contact: { label: 'Primeiro contato', tone: 'blue' },
  interested: { label: 'Interessado', tone: 'blue' },
  quote_sent: { label: 'Orçamento enviado', tone: 'amber' },
  negotiation: { label: 'Negociação', tone: 'amber' },
  won: { label: 'Venda concluída', tone: 'green' },
  lost: { label: 'Perdido', tone: 'red' },
  post_sale: { label: 'Pós-venda', tone: 'green' },
  inactive: { label: 'Inativo', tone: 'neutral' },
};

export const ACTIVE_CLIENT_STATUSES: ContactStatus[] = ['won', 'post_sale'];
export const NEGOTIATION_STATUSES: ContactStatus[] = ['interested', 'quote_sent', 'negotiation'];

export const NOTE_TYPES: Record<NoteType, { label: string; tone: Tone }> = {
  important: { label: 'Informação importante', tone: 'red' },
  preference: { label: 'Preferência', tone: 'blue' },
  conversation: { label: 'Conversa', tone: 'neutral' },
  order: { label: 'Pedido', tone: 'green' },
  quote: { label: 'Orçamento', tone: 'amber' },
  problem: { label: 'Problema', tone: 'red' },
  meeting: { label: 'Reunião', tone: 'blue' },
  pending: { label: 'Pendência', tone: 'amber' },
  payment: { label: 'Pagamento', tone: 'green' },
  post_sale: { label: 'Pós-venda', tone: 'green' },
};

export const TASK_STATUS: Record<TaskStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Pendente', tone: 'amber' },
  in_progress: { label: 'Em andamento', tone: 'blue' },
  done: { label: 'Concluída', tone: 'green' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
};

export const PAYMENT_METHOD: Record<PaymentMethod, string> = {
  pix: 'Pix', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito', cash: 'Dinheiro', boleto: 'Boleto', transfer: 'Transferência', other: 'Outro',
};

/** Sugestões de categoria para tarefas de venda (o usuário pode digitar qualquer outra). */
export const TASK_CATEGORY_SUGGESTIONS = ['Venda', 'Orçamento', 'Serviço', 'Pós-venda', 'Cobrança', 'Renovação'];

export const PRIORITY: Record<Priority, { label: string; tone: Tone }> = {
  low: { label: 'Baixa', tone: 'neutral' },
  medium: { label: 'Média', tone: 'blue' },
  high: { label: 'Alta', tone: 'red' },
};

export const SCHEDULED_STATUS: Record<ScheduledStatus, { label: string; tone: Tone }> = {
  scheduled: { label: 'Agendada', tone: 'blue' },
  sending: { label: 'Enviando…', tone: 'blue' },
  awaiting_confirmation: { label: 'Aguardando confirmação', tone: 'amber' },
  ready: { label: 'Pronta para envio', tone: 'green' },
  sent: { label: 'Enviada', tone: 'neutral' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
  paused: { label: 'Pausada', tone: 'amber' },
  failed: { label: 'Falhou', tone: 'red' },
};

export const TEMPLATE_CATEGORIES: Record<TemplateCategory, string> = {
  welcome: 'Boas-vindas',
  first_contact: 'Primeiro contato',
  prospecting: 'Prospecção',
  product: 'Apresentação de produto',
  quote: 'Envio de orçamento',
  follow_up: 'Follow-up',
  billing: 'Cobrança',
  confirmation: 'Confirmação',
  scheduling: 'Agendamento',
  post_sale: 'Pós-venda',
  review: 'Solicitação de avaliação',
  win_back: 'Recuperação de cliente',
  birthday: 'Aniversário',
  thanks: 'Agradecimento',
  custom: 'Personalizado',
};

export const CONSENT: Record<ConsentStatus, { label: string; tone: Tone }> = {
  unknown: { label: 'Não informado', tone: 'neutral' },
  granted: { label: 'Autorizado', tone: 'green' },
  opted_out: { label: 'Não contatar', tone: 'red' },
};

export const TEMPLATE_VARIABLES = [
  // as 3 primeiras são aceitas pela API (templates sincronizados com a equipe)
  'nome',
  'primeiro_nome',
  'telefone',
  'empresa',
  'produto',
  'valor',
  'vendedor',
  'data',
  'link',
  'pedido',
  'protocolo',
] as const;

export const LEAD_SOURCES = ['WhatsApp', 'Instagram', 'Indicação', 'Site', 'Google', 'Facebook', 'Evento', 'Outro'];

export const TAG_COLORS = ['#3B82F6', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#EC4899', '#14B8A6', '#64748B'];

export const WEBHOOK_EVENTS: Record<import('./types').WebhookEvent, string> = {
  'contact.created': 'Contato criado',
  'contact.status_changed': 'Status do contato alterado',
  'contact.opted_out': 'Contato pediu “não contatar”',
  'note.created': 'Anotação criada',
  'task.created': 'Tarefa criada',
  'task.completed': 'Tarefa concluída',
  'message.scheduled': 'Mensagem agendada',
  'message.sent': 'Mensagem enviada',
  'message.failed': 'Falha no envio',
  'autoreply.sent': 'Resposta automática enviada',
  'message.received': 'Mensagem recebida (via respostas automáticas)',
};

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red';
