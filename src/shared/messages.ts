// Contrato de mensagens entre content script ↔ background ↔ páginas.
export interface ActiveChat {
  phone?: string; // dígitos, quando detectável
  name?: string;
  tabId?: number;
  detectedAt: string;
  source: 'header' | 'message-id' | 'url' | 'none';
}

export type RuntimeMessage =
  | { type: 'WA_CHAT_CHANGED'; chat: ActiveChat }
  | { type: 'OPEN_SIDE_PANEL' }
  | { type: 'LOOKUP_PHONE'; phone?: string; name?: string }
  | { type: 'OPEN_DASHBOARD'; hash?: string }
  | { type: 'FLUSH_OUTBOX' }
  | { type: 'QUICK_REPLIES'; phone?: string; name?: string }
  | { type: 'AI_STATUS' }
  | { type: 'AI_ASSIST'; phone?: string; name?: string; input: { action: string; text?: string; instruction?: string; conversation?: { fromMe: boolean; text: string }[] } }
  | { type: 'CHAT_SCHEDULE'; phone?: string; name?: string; text: string; at: string; recurrence?: ChatRecurrence }
  | { type: 'CHAT_SCHEDULE_GROUP'; name?: string; text: string; at: string; recurrence?: ChatRecurrence }
  | { type: 'CHAT_CATALOG_ITEMS' }
  | {
      type: 'CHAT_APPOINTMENT';
      phone?: string;
      name?: string;
      catalogItemId?: string;
      serviceName?: string;
      notes?: string;
      startsAt: string;
      durationMinutes: number;
      reminder?: { enabled: boolean; minutesBefore?: number; sendAt?: string; text?: string };
    }
  | { type: 'CHAT_NOTE'; phone?: string; name?: string; content: string; noteType: string }
  | { type: 'CHAT_TASK'; phone?: string; name?: string; title: string; description?: string; dueAt?: string; priority: 'low' | 'medium' | 'high'; status: 'pending' | 'in_progress'; columnId?: string; value?: number; paymentMethod?: 'pix' | 'credit_card' | 'debit_card' | 'cash' | 'boleto' | 'transfer' | 'other'; category?: string }
  | { type: 'CHAT_TASKS'; phone?: string; name?: string }
  | { type: 'CHAT_TASK_STATUS'; id: string; status: 'pending' | 'in_progress' | 'done' }
  | { type: 'SYNC_NOW' }
  | { type: 'SYNC_PROGRESS'; progress: Partial<SyncRun> }
  | { type: 'SYNC_BATCH'; chats: ImportedChat[] }
  | { type: 'WIDGET_FEED' }
  | { type: 'WIDGET_MARK_READ'; id?: string; kind?: 'appointment' | 'order' | 'sale' | 'task' }
  | { type: 'WIDGET_COMPLETE_TASK'; id: string };

/** Estado da sincronização completa (chrome.storage.local "waSyncRun"). */
export interface SyncRun {
  running: boolean;
  phase: 'chats' | 'contacts' | 'done' | 'cancelled' | 'interrupted' | 'error';
  done: number;
  total: number;
  found?: number;
  current?: string;
  created: number;
  updated: number;
  existing: number;
  noPhone: number;
  startedAt: string;
  updatedAt: string;
  error?: string;
}
export const SYNC_RUN_KEY = 'waSyncRun';

/** Repetição escolhida no painel do chat; a data original é o próprio horário do agendamento. */
export interface ChatRecurrence { frequency: 'daily' | 'weekly' | 'monthly' | 'yearly'; until?: string }
export interface ChatActionResult { ok: boolean; error?: string; text?: string; created?: boolean; /** need_phone: o número da conversa não foi encontrado */ code?: 'need_phone' }

export interface IncomingMsg { phone?: string; name?: string; text: string }
export interface ReplyDecisionMsg { ruleId: string; ruleName: string; reply: string; contactId?: string }
export interface QuickReplyItem { id: string; name: string; text: string; favorite: boolean }
export interface ImportedChat { name?: string; phone?: string; group?: boolean }

/** background → content script (aba do WhatsApp Web) */
export type TabMessage =
  | { type: 'IMPORT_CHATS'; limit: number; openNamed: boolean; skipTitles?: string[]; maxOpen?: number; respectIdle?: boolean };

export interface ImportChatsResult { chats: ImportedChat[]; error?: string; interrupted?: boolean; opened?: number }


export interface LookupResult {
  found: boolean;
  name?: string;
  status?: string;
  tags?: { name: string; color: string }[];
  openTasks?: number;
  /** tarefa aberta com prazo mais próximo, quando vencida ou dentro da antecedência configurada */
  taskAlert?: { title: string; dueAt: string; overdue: boolean; more: number };
  optedOut?: boolean;
}

export const ACTIVE_CHAT_KEY = 'activeChat';

export interface ChatTaskItem { id: string; title: string; dueAt?: string; priority: 'low' | 'medium' | 'high'; status: string }

export interface WidgetNotificationItem {
  id: string;
  kind: 'appointment' | 'order' | 'sale' | 'task';
  title: string;
  message: string;
  route: string;
  contactName: string;
  amountCents?: number | null;
  read: boolean;
  createdAt: string;
}

export interface WidgetTaskItem {
  id: string;
  title: string;
  contactName?: string;
  dueAt?: string;
  priority: 'low' | 'medium' | 'high';
  status: string;
  value?: number;
}

export interface WidgetAppointmentItem {
  id: string;
  contactName: string;
  serviceName: string;
  professionalName?: string;
  startsAt: string;
  status: string;
  priceCents?: number | null;
}

export interface WidgetOrderItem {
  id: string;
  code: string;
  customerName: string;
  totalCents: number;
  status: string;
  paymentStatus: string;
  itemsCount: number;
  createdAt: string;
}

export interface WidgetFeedResult {
  loggedIn: boolean;
  unreadCount: number;
  notifications: WidgetNotificationItem[];
  tasks: WidgetTaskItem[];
  appointments: WidgetAppointmentItem[];
  orders: WidgetOrderItem[];
}
