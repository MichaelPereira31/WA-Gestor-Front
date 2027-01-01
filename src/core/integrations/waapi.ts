/**
 * Cliente da API wa-gerencia (guia de integração do front-end).
 *
 * Regras seguidas:
 *  - Só o SERVICE WORKER chama este módulo. Telas pedem por chrome.runtime.sendMessage({ kind: 'waapi', ... }).
 *  - Token e credenciais ficam no IndexedDB da extensão (tabela `secrets`): content scripts não têm acesso.
 *    Para as telas, só o usuário logado (nome, e-mail, papel) vai para chrome.storage.local (`authUser`).
 *  - Token vale 1 h e não há refresh: com "manter conectado", refazemos o login sozinhos com as credenciais salvas.
 *  - Erros vêm como { error, field? } em português. 403 "usuário desativado" encerra a sessão.
 *  - A API rejeita campos desconhecidos: enviamos só os campos documentados.
 *  - Nunca reenvia uma mensagem automaticamente (não existe consulta de mensagem por id nesta API).
 */
import { db } from '../storage/db';
import { getSettings, saveSettings } from '../storage/settings';
import { API_URL } from '../../config';
import { storageGet, storageRemove, storageSet } from '../../shared/runtime';
import type { Recurrence, RecurrenceFrequency } from '../domain/types';

export type Role = 'admin' | 'owner' | 'user';
export interface WaUser { id: string; name: string; email: string; role: Role; owner_id?: string; user_limit?: number; active: boolean; created_at: string; updated_at: string }
export interface LoginResponse { access_token: string; token_type: 'Bearer'; expires_at: string; user: WaUser }
export type WhatsAppStatus = 'disconnected' | 'pairing' | 'connecting' | 'connected';
export interface WhatsAppSession { status: WhatsAppStatus; jid?: string; phone?: string; push_name?: string; qr_code?: string; qr_expires_at?: string }
export interface SentMessage { id: string; to: string; timestamp: string }
export interface Health { status: 'UP' | 'DOWN'; service: string; version: string; uptime: string; timestamp: string; components: { name: string; status: 'UP' | 'DOWN'; latency: string }[] }
export interface Page<T> { items: T[]; total: number; limit: number; offset: number }
export interface RTag { id: string; name: string; color?: string }
export interface RTagDetail extends RTag { contact_count: number; created_at: string; updated_at: string }
export interface RContact {
  id: string; phone: string; name: string; whatsapp_name?: string; push_name?: string; business_name?: string;
  email?: string; company?: string; status?: string; consent_status?: string; blocked?: boolean; potential_value?: number;
  last_interaction_at?: string; next_follow_up_at?: string; status_changed_at?: string;
  source: 'whatsapp' | 'manual'; tags: RTag[]; synced_at?: string; created_at: string; updated_at: string;
}
export interface RTask { id:string;contact_id?:string;column_id?:string;assigned_to?:string;title:string;description?:string;category?:string;value?:number;payment_method?:string;due_at?:string;priority:'low'|'medium'|'high';status:'pending'|'in_progress'|'done'|'cancelled';completed_at?:string;created_at:string;updated_at:string }
export interface RTaskColumn { id:string;name:string;color:string;kind:'pending'|'in_progress'|'done'|'cancelled';position:number;created_at:string;updated_at:string }
export interface RNote { id:string;contact_id:string;content:string;type:string;pinned:boolean;history:{content:string;type:string;edited_at:string}[];created_at:string;updated_at:string }
export interface RDeletion { entity:string; id:string; deleted_at:string }
export interface RSalesSums { done: number; open: number; done_count: number; open_count: number }
export interface RSalesBucket extends RSalesSums { key: string }
export interface RSalesSummary {
  period: string;
  current_month: RSalesSums;
  previous_month: RSalesSums;
  total: RSalesSums;
  cancelled: number;
  cancelled_count: number;
  overdue: number;
  overdue_count: number;
  ticket: number;
  months: RSalesBucket[];
  by_payment_method: RSalesBucket[];
  by_category: RSalesBucket[];
  categories: string[];
  top_sales: RTask[];
}
export interface RTemplate { id: string; name: string; content: string; created_at: string; updated_at: string }
export interface RQuickReply { id: string; shortcut: string; content: string; created_at: string; updated_at: string }
export type OutboundStatus = 'pending' | 'processing' | 'sent' | 'failed' | 'canceled';
export interface RRecurrence { frequency: RecurrenceFrequency; until?: string; anchor?: string; timezone?: string }
/** Repetição no formato da API, com o fuso deste computador. */
const recurrenceBody = (r?: Recurrence) =>
  (r ? { recurrence: { frequency: r.frequency, anchor: r.anchor, ...(r.until ? { until: r.until } : {}), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } satisfies RRecurrence } : {});
export interface ROutbound {
  id: string; campaign_id?: string; contact_id?: string; template_id?: string; /** destino grupo (phone vazio, contact_name = nome do grupo) */ group_jid?: string;
  phone: string; contact_name: string; content: string;
  send_at: string; recurrence?: RRecurrence; status: OutboundStatus; attempts: number; error?: string; whatsapp_message_id?: string; sent_at?: string;
  created_by?: string; created_at: string; updated_at: string;
}
export type CampaignStatusR = 'scheduled' | 'running' | 'completed' | 'canceled';
export interface RCampaign {
  id: string; name: string; template_id?: string; content: string; tag_ids: string[]; start_at: string; interval_seconds: number;
  status: CampaignStatusR; stats: { total: number; pending: number; processing: number; sent: number; failed: number; canceled: number };
  canceled_at?: string; created_by?: string; created_at: string;
}
export interface ROutboundAutoReply extends ROutbound { kind?: 'schedule' | 'campaign' | 'auto_reply' | 'reminder'; auto_reply_rule_id?: string; inbound_message_id?: string }
export type RAutoReplyTrigger = 'any' | 'keyword' | 'outside_hours' | 'greeting';
export type RAutoReplyAction = 'text' | 'webhook' | 'catalog' | 'booking';
export interface RAutoReplyRuleInput {
  name: string; trigger: RAutoReplyTrigger; keywords?: string[]; action: RAutoReplyAction; content?: string; webhook_url?: string;
  cooldown_minutes: number; enabled?: boolean;
}
export interface RAutoReplyRule extends Required<Omit<RAutoReplyRuleInput, 'content' | 'webhook_url'>> {
  id: string; content?: string; webhook_url?: string; position: number; created_at: string; updated_at: string;
}
export type RCatalogKind = 'product' | 'service';
export interface RProductImage {
  id: string; url: string; mime_type: string; size_bytes: number; alt_text: string; position: number; created_at: string;
}
export interface RProductVariantInput {
  sku?: string; size?: string; color?: string; model?: string; label?: string;
  price_override_cents?: number | null; stock_quantity?: number; active?: boolean;
}
export interface RProductVariant {
  id: string; sku: string; size: string; color: string; model: string; label: string;
  price_override_cents: number | null; price_override_label: string; stock_quantity: number;
  active: boolean; position: number; created_at: string; updated_at: string;
}
export interface RCatalogItemInput {
  kind: RCatalogKind; sku?: string; name: string; description?: string; category?: string;
  /** Em centavos; ausente = sem preço. */ price_cents?: number | null;
  promo_price_cents?: number | null; track_stock?: boolean; stock_quantity?: number;
  featured?: boolean; active?: boolean;
}
export interface RCatalogItem {
  id: string; kind: RCatalogKind; sku: string; name: string; description: string; category: string;
  price_cents: number | null; /** "R$ 45,00" ou vazio */ price_label: string;
  promo_price_cents: number | null; promo_price_label: string;
  track_stock: boolean; stock_quantity: number; total_stock: number;
  featured: boolean; active: boolean; position: number;
  images: RProductImage[]; variants: RProductVariant[];
  created_at: string; updated_at: string;
}
/** Limites do catálogo (iguais aos da API). */
export const CATALOG_LIMITS = { items: 300, name: 100, description: 500, category: 60, intro: 1000 } as const;

export interface RDigitalCatalogInput {
  slug?: string; name: string; description?: string; published?: boolean; starts_at?: string | null; expires_at?: string | null;
  whatsapp_phone?: string; theme_color?: string; confirm_template_id?: string | null;
  status_template_id?: string | null; default_operator_id?: string | null;
  auto_create_task?: boolean; auto_notify_whatsapp?: boolean;
}
export interface RDigitalCatalogItemInput {
  product_id: string; custom_price_cents?: number | null; custom_promo_price_cents?: number | null;
  featured?: boolean; active?: boolean;
}
export interface RDigitalCatalogItem {
  product_id: string; custom_price_cents: number | null; custom_promo_price_cents: number | null;
  effective_price_cents: number | null; effective_price_label: string;
  effective_promo_cents: number | null; effective_promo_label: string;
  position: number; featured: boolean; active: boolean; product: RCatalogItem;
}
export interface RDigitalCatalog {
  id: string; slug: string; name: string; description: string; cover_url: string;
  published: boolean; starts_at: string | null; expires_at: string | null; whatsapp_phone: string; theme_color: string;
  confirm_template_id: string | null; status_template_id: string | null; default_operator_id: string | null;
  auto_create_task: boolean; auto_notify_whatsapp: boolean;
  views_count: number; item_count: number; order_count: number;
  items?: RDigitalCatalogItem[]; created_at: string; updated_at: string;
}

export type ROrderStatus = 'pending' | 'confirmed' | 'preparing' | 'ready' | 'shipped' | 'delivered' | 'canceled';
export type ROrderPaymentStatus = 'pending' | 'partial' | 'paid' | 'refunded' | 'canceled';
export type ROrderDeliveryType = 'pickup' | 'delivery';

export interface ROrderItem {
  id: string; product_id: string | null; variant_id: string | null; product_name: string; sku: string;
  variant_label: string; unit_price_cents: number; unit_price_label: string; quantity: number;
  total_cents: number; total_label: string;
}
export interface ROrderHistory {
  id: string; actor_id: string | null; actor_name: string; event_type: string;
  from_value: string; to_value: string; note: string; created_at: string;
}
export interface ROrder {
  id: string; code: string; catalog_id: string | null; catalog_name: string;
  contact_id: string | null; assigned_to: string | null; assigned_to_name: string; task_id: string | null;
  customer_name: string; customer_phone: string; customer_email: string; customer_document: string;
  status: ROrderStatus; status_label: string;
  subtotal_cents: number; discount_cents: number; shipping_cents: number; total_cents: number; total_label: string;
  payment_status: ROrderPaymentStatus; payment_status_label: string; payment_method: string; paid_at: string | null;
  delivery_type: ROrderDeliveryType; delivery_address: string; delivery_notes: string; notes: string;
  items: ROrderItem[]; history?: ROrderHistory[]; created_at: string; updated_at: string;
}
export interface RCreateOrderInput {
  catalog_id?: string; idempotency_key?: string;
  customer_name: string; customer_phone: string; customer_email?: string; customer_document?: string;
  payment_method?: string; delivery_type?: ROrderDeliveryType; delivery_address?: string; delivery_notes?: string;
  notes?: string; discount_cents?: number; shipping_cents?: number; assigned_to?: string;
  notify_whatsapp?: boolean; create_task?: boolean;
  items: { product_id: string; variant_id?: string; quantity: number }[];
}
export interface ROrderDashboard {
  revenue_cents: number; paid_revenue_cents: number; total_orders: number; canceled_orders: number;
  ticket_cents: number; total_views: number; conversion_rate: number;
  by_status: { status: ROrderStatus; label: string; count: number; revenue_cents: number }[];
  top_products: { product_id: string; product_name: string; quantity_sold: number; revenue_cents: number }[];
  top_catalogs: { catalog_id: string; catalog_name: string; slug: string; views: number; orders: number; revenue_cents: number; conversion_rate: number }[];
  by_operator: { operator_id: string; operator_name: string; orders: number; revenue_cents: number; ticket_cents: number }[];
}

export type ROperatorNotificationKind = 'appointment' | 'order' | 'sale' | 'task';
export interface ROperatorNotification {
  id: string;
  kind: ROperatorNotificationKind;
  event: string;
  title: string;
  message: string;
  entity_id: string;
  route: string;
  contact_name: string;
  amount_cents?: number | null;
  read: boolean;
  read_at?: string | null;
  created_at: string;
}
export interface ROperatorNotificationList {
  items: ROperatorNotification[];
  unread_count: number;
}

export interface RRbacPermission {
  id: string;
  feature_id: string;
  feature_code: string;
  code: string;
  name: string;
  description: string;
  position: number;
  created_at: string;
}

export interface RRbacFeature {
  id: string;
  code: string;
  name: string;
  description: string;
  category: string;
  icon: string;
  active: boolean;
  position: number;
  authorized_owners: number;
  enabled_owners: number;
  permissions: RRbacPermission[];
  created_at: string;
  updated_at: string;
}

export interface RRbacOwnerFeature {
  feature: RRbacFeature;
  authorized: boolean;
  enabled: boolean;
  effective: boolean;
  authorized_at?: string | null;
  updated_at?: string | null;
  active_operators: number;
  operator_names: string[];
}

export interface RRbacOperatorPermissionItem {
  permission: RRbacPermission;
  granted: boolean;
  effective: boolean;
}

export interface RRbacOperatorFeatureAccess {
  feature: RRbacFeature;
  authorized: boolean;
  enabled: boolean;
  effective: boolean;
  permissions: RRbacOperatorPermissionItem[];
}

export interface RRbacEffectiveAccess {
  role: Role;
  owner_id?: string;
  features: RRbacOwnerFeature[];
  permissions: string[];
}

export interface RRbacAuditLog {
  id: string;
  owner_id?: string | null;
  actor_id?: string | null;
  actor_name: string;
  actor_role: string;
  target_user_id?: string | null;
  target_user_name: string;
  feature_code: string;
  feature_name: string;
  permission_code: string;
  permission_name: string;
  action: string;
  previous_state: string;
  new_state: string;
  created_at: string;
}

export const mediaUrl = (u?: string | null) => (!u ? '' : /^https?:\/\//i.test(u) ? u : `${API_URL}${u.startsWith('/') ? '' : '/'}${u}`);

export type RAppointmentStatus = 'scheduled' | 'confirmed' | 'in_progress' | 'completed' | 'canceled' | 'no_show';
export interface RAppointmentReminderInput {
  enabled: boolean;
  minutes_before?: number;
  send_at?: string;
  text?: string;
  template_id?: string;
}
export interface RAppointmentInput {
  contact_id: string;
  catalog_item_id?: string;
  service_id?: string;
  professional_id?: string;
  service_name?: string;
  notes?: string;
  starts_at: string;
  ends_at?: string;
  duration_minutes?: number;
  reminder?: RAppointmentReminderInput;
}
export interface RAppointmentReminder {
  enabled: boolean;
  minutes_before?: number;
  send_at?: string;
  message?: string;
  template_id?: string;
  outbound_id?: string;
  status?: OutboundStatus;
  sent_at?: string;
  error?: string;
}
export interface RAppointmentNotification {
  id: string;
  rule_id?: string | null;
  kind: 'confirmation' | 'reminder' | 'cancellation';
  minutes_before?: number | null;
  outbound_id?: string | null;
  status?: OutboundStatus;
  send_at?: string | null;
  sent_at?: string | null;
  content?: string;
  error?: string;
  created_at: string;
}
export interface RAppointmentHistory {
  id: string;
  actor_id?: string | null;
  actor_name: string;
  from_status?: string;
  to_status: string;
  note?: string;
  created_at: string;
}
export interface RAppointment {
  id: string;
  contact_id?: string;
  catalog_item_id?: string;
  service_id?: string;
  professional_id?: string;
  professional_name?: string;
  contact_name: string;
  contact_phone: string;
  service_name: string;
  service_color?: string;
  price_cents?: number | null;
  notes?: string;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  buffer_minutes?: number;
  blocked_until?: string;
  status: RAppointmentStatus;
  source?: 'crm' | 'public';
  reminder: RAppointmentReminder;
  notifications?: RAppointmentNotification[];
  history?: RAppointmentHistory[];
  created_by?: string;
  created_at: string;
  updated_at: string;
}
export interface RBookingServiceImage {
  id: string;
  url: string;
  alt_text: string;
  position: number;
  created_at: string;
}
export interface RBookingService {
  id: string;
  name: string;
  description: string;
  duration_minutes: number;
  buffer_minutes: number;
  price_cents: number | null;
  price_label: string;
  color: string;
  active: boolean;
  position: number;
  images?: RBookingServiceImage[];
  created_at: string;
  updated_at: string;
}
export interface RBookingServiceInput {
  name: string;
  description?: string;
  duration_minutes: number;
  buffer_minutes?: number;
  price_cents?: number | null;
  color?: string;
  active?: boolean;
}
export interface RBookingProfessional {
  id: string;
  user_id: string | null;
  name: string;
  role_label: string;
  color: string;
  active: boolean;
  use_company_hours: boolean;
  weekly_hours: RBusinessHour[];
  created_at: string;
  updated_at: string;
}
export interface RBookingProfessionalInput {
  user_id?: string | null;
  name: string;
  role_label?: string;
  color?: string;
  active?: boolean;
  use_company_hours?: boolean;
  weekly_hours?: RBusinessHour[];
}
export interface RBookingBlock {
  id: string;
  professional_id: string | null;
  kind: 'holiday' | 'day_off' | 'block';
  title: string;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  created_at: string;
}
export interface RBookingBlockInput {
  professional_id?: string | null;
  kind: 'holiday' | 'day_off' | 'block';
  title?: string;
  starts_at: string;
  ends_at: string;
  all_day?: boolean;
}
export interface RBookingReminderRule {
  id: string;
  name: string;
  minutes_before: number;
  message: string;
  template_id: string | null;
  active: boolean;
  position: number;
  created_at: string;
  updated_at: string;
}
export interface RBookingReminderRuleInput {
  name: string;
  minutes_before: number;
  message?: string;
  template_id?: string | null;
  active?: boolean;
}
export interface RBookingSettings {
  slug: string;
  enabled: boolean;
  business_name: string;
  description: string;
  theme_color: string;
  timezone: string;
  slot_interval_minutes: number;
  min_advance_minutes: number;
  max_advance_days: number;
  auto_confirm: boolean;
  weekly_hours: RBusinessHour[];
  confirmation_enabled: boolean;
  confirmation_message: string;
  cancellation_enabled: boolean;
  cancellation_message: string;
}
export interface RAvailableSlot {
  starts_at: string;
  ends_at: string;
  label: string;
  professional_ids?: string[];
}
export interface RAppointmentDashboard {
  today_count: number;
  upcoming_count: number;
  completed_count: number;
  canceled_count: number;
  no_show_count: number;
  total_count: number;
  attendance_rate: number;
  by_service: { service_name: string; count: number; completed: number; revenue_cents: number }[];
}
export interface RPublicBookingInfo {
  slug: string;
  business_name: string;
  description: string;
  theme_color: string;
  timezone: string;
  min_advance_minutes: number;
  max_advance_days: number;
  weekly_hours: RBusinessHour[];
  services: RBookingService[];
  professionals: RBookingProfessional[];
}
export interface RPublicBookingInput {
  service_id: string;
  professional_id?: string;
  starts_at: string;
  customer_name: string;
  customer_phone: string;
  notes?: string;
}
export const APPOINTMENT_LIMITS = { service_name: 120, notes: 1000, min_duration: 5, default_duration: 60, max_duration: 1440, max_reminder_minutes: 43200 } as const;
export const DEFAULT_APPOINTMENT_REMINDER_TEXT = 'Olá {{primeiro_nome}}! Lembramos do seu agendamento de *{{servico}}* em {{data}} às {{hora}}. Qualquer dúvida, estamos à disposição!';
export interface RBusinessHour { weekday: number; start: string; end: string }
export interface RSettings {
  timezone: string; business_hours: RBusinessHour[]; max_per_hour: number;
  reject_calls: boolean; reject_call_message: string; open_now: boolean;
}
export interface RInbound {
  id: string; contact_id?: string; whatsapp_message_id: string; phone: string; push_name?: string;
  type: 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location' | 'contact'; text: string; received_at: string;
}
/** Grupo do qual o WhatsApp conectado participa (GET /whatsapp/groups). */
export interface RGroup { jid: string; name: string; participants: number; announce_only: boolean; is_admin: boolean; can_send: boolean }
/** Limites do intervalo entre mensagens de campanha (iguais aos da API). */
export const CAMPAIGN_INTERVAL = { min: 30, default: 60, max: 3600 } as const;
/** Exatamente um entre text e template_id. */
export type MessageContent = { text: string; template_id?: never } | { template_id: string; text?: never };
export type CreateScheduleRequest = MessageContent & { contact_id: string; send_at: string };
export type CreateCampaignRequest = MessageContent & { name: string; tag_ids?: string[]; contact_ids?: string[]; start_at?: string; interval_seconds?: number };
/** Variáveis aceitas pela API em templates e campanhas. */
export const API_TEMPLATE_VARS = ['nome', 'primeiro_nome', 'telefone'];

export type CreateUserRequest =
  | { name: string; email: string; password: string; role: 'owner'; user_limit: number }
  | { name: string; email: string; password: string; role: 'user' };

export const AUTH_USER_KEY = 'authUser'; // chrome.storage.local — sem token
const SESSION_ID = 'waSession';
const CREDS_ID = 'waCreds';

/** Códigos internos derivados do status HTTP (a API devolve só a mensagem). */
export type WaErrorCode = 'invalid' | 'unauthorized' | 'inactive' | 'forbidden' | 'not_found' | 'conflict' | 'unprocessable'
  | 'rate_limited' | 'server_error' | 'unreachable' | 'timeout' | 'not_logged_in' | 'unknown';
export interface WaApiError { code: WaErrorCode | string; message: string; status?: number; field?: string; retryAfter?: number }
export class WaApiException extends Error implements WaApiError {
  code: string; status?: number; field?: string; retryAfter?: number;
  constructor(e: WaApiError) { super(e.message); this.code = e.code; this.status = e.status; this.field = e.field; this.retryAfter = e.retryAfter; }
}

function codeFor(status: number, msg: string): WaErrorCode {
  if (status === 400) return 'invalid';
  if (status === 401) return 'unauthorized';
  if (status === 403) return /desativad/i.test(msg) ? 'inactive' : 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 422) return 'unprocessable';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  return 'unknown';
}

// ---------------- sessão ----------------

interface StoredSession { token: string; expiresAt: string }
interface StoredCreds { email: string; password: string }

async function readSecret<T>(id: string): Promise<T | undefined> {
  const v = (await db.secrets.get(id))?.value;
  if (!v) return undefined;
  try { return JSON.parse(v) as T; } catch { return undefined; }
}
const writeSecret = (id: string, v: unknown) => db.secrets.put({ id, value: JSON.stringify(v) });

export async function getAuthUser(): Promise<WaUser | null> {
  return (await storageGet<WaUser>('local', AUTH_USER_KEY)) ?? null;
}
async function setAuthUser(u: WaUser | null) {
  if (u) await storageSet('local', AUTH_USER_KEY, u);
  else await storageRemove('local', AUTH_USER_KEY);
  // "pode enviar" = logado como owner ou user (admin não envia)
  const s = await getSettings();
  const enabled = !!u && u.role !== 'admin';
  if (s.waApi.enabled !== enabled || s.waApi.baseUrl !== API_URL) await saveSettings({ waApi: { enabled, baseUrl: API_URL } });
}

/** Encerra a sessão só na extensão (a API não tem rota de logout de sessão). */
export async function clearSession() {
  await db.secrets.bulkDelete([SESSION_ID, CREDS_ID]);
  await setAuthUser(null);
}

let loginInFlight: Promise<LoginResponse> | null = null;

async function doLogin(email: string, password: string, remember: boolean): Promise<LoginResponse> {
  const r = await raw<LoginResponse>('/auth/login', { method: 'POST', body: { email: email.trim(), password } }, null);
  await writeSecret(SESSION_ID, { token: r.access_token, expiresAt: r.expires_at } satisfies StoredSession);
  if (remember) await writeSecret(CREDS_ID, { email: email.trim(), password } satisfies StoredCreds);
  else await db.secrets.delete(CREDS_ID);
  await setAuthUser(r.user);
  return r;
}

/** Login de novo com as credenciais salvas ("manter conectado"). */
async function relogin(): Promise<string | null> {
  const creds = await readSecret<StoredCreds>(CREDS_ID);
  if (!creds) return null;
  try {
    loginInFlight ??= doLogin(creds.email, creds.password, true).finally(() => { loginInFlight = null; });
    return (await loginInFlight).access_token;
  } catch (e) {
    // senha trocada ou conta desativada: encerra
    if (e instanceof WaApiException && ['unauthorized', 'inactive'].includes(e.code)) await clearSession();
    return null;
  }
}

/** Token válido (renova 2 min antes de expirar, se houver credenciais). */
async function token(): Promise<string> {
  const s = await readSecret<StoredSession>(SESSION_ID);
  if (s && new Date(s.expiresAt).getTime() - Date.now() > 120_000) return s.token;
  const t = await relogin();
  if (t) return t;
  if (s && new Date(s.expiresAt).getTime() > Date.now()) return s.token;
  await clearSession();
  throw new WaApiException({ code: 'not_logged_in', message: 'Sessão expirada — entre novamente na extensão.' });
}

// ---------------- HTTP ----------------

interface Opts { method?: string; body?: unknown; formData?: FormData; timeoutMs?: number; binary?: boolean }

async function raw<T>(path: string, o: Opts, bearer: string | null): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 20_000);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: o.method ?? 'GET',
      signal: ctrl.signal,
      headers: {
        ...(o.body !== undefined && !o.formData ? { 'Content-Type': 'application/json' } : {}),
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: o.formData ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined),
    });
  } catch (e) {
    const timeout = (e as Error).name === 'AbortError';
    throw new WaApiException({ code: timeout ? 'timeout' : 'unreachable', message: timeout ? 'A API não respondeu a tempo.' : 'API indisponível — o servidor ou o túnel pode estar fora do ar.' });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  if (o.binary && res.ok) return (await res.blob()) as T;
  const text = await res.text();
  let body: { error?: string; field?: string } | undefined;
  try { body = text ? JSON.parse(text) : {}; } catch {
    if (res.status === 404) {
      throw new WaApiException({ code: 'not_found', status: res.status, message: 'Rota não encontrada na API (404) — verifique se o backend está atualizado.' });
    }
    // página HTML (ex.: Cloudflare com o túnel fora do ar)
    throw new WaApiException({ code: 'unreachable', status: res.status, message: 'API indisponível — o túnel pode estar fora do ar.' });
  }
  if (!res.ok) {
    const message = body?.error || (res.status >= 500 ? 'Ocorreu um erro no servidor, tente novamente.' : `Erro HTTP ${res.status}`);
    const ra = Number(res.headers.get('Retry-After'));
    throw new WaApiException({ code: codeFor(res.status, message), status: res.status, message, field: body?.field, retryAfter: Number.isFinite(ra) && ra > 0 ? ra : undefined });
  }
  return body as T;
}

/** Requisição autenticada. Em 401, tenta um novo login (se "manter conectado") e repete uma vez. */
async function call<T>(path: string, o: Opts = {}): Promise<T> {
  let t = await token();
  try {
    return await raw<T>(path, o, t);
  } catch (e) {
    if (!(e instanceof WaApiException)) throw e;
    if (e.code === 'inactive') { await clearSession(); throw e; }
    if (e.code !== 'unauthorized') throw e;
    // 401 = a requisição foi recusada antes de qualquer efeito: repetir é seguro (inclusive envio)
    const nt = await relogin();
    if (!nt) { await clearSession(); throw new WaApiException({ code: 'not_logged_in', status: 401, message: 'Sessão expirada — entre novamente na extensão.' }); }
    t = nt;
    return raw<T>(path, o, t);
  }
}

const blobToDataUrl = async (b: Blob) => {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${b.type || 'image/png'};base64,${btoa(s)}`;
};

export const waAuth = {
  login: (p: { email: string; password: string; remember?: boolean }) => doLogin(p.email, p.password, p.remember ?? true),
  logout: clearSession,
  user: getAuthUser,
};

export const waApi = {
  health: () => raw<Health>('/health', {}, null).catch((e) => {
    // 503 também traz o corpo Health, mas raw() lança: devolvemos DOWN
    if (e instanceof WaApiException && e.status === 503) return { status: 'DOWN' } as Health;
    throw e;
  }),
  me: async () => { const u = await call<WaUser>('/auth/me'); await setAuthUser(u); return u; },
  status: () => call<WhatsAppSession>('/whatsapp/status'),
  connect: () => call<WhatsAppSession>('/whatsapp/connect', { method: 'POST', timeoutMs: 45_000 }),
  qr: async () => blobToDataUrl(await call<Blob>('/whatsapp/qr', { binary: true })),
  disconnect: () => call<WhatsAppSession>('/whatsapp/disconnect', { method: 'POST' }),
  unlink: () => call<void>('/whatsapp/logout', { method: 'POST' }),
  /** POST /whatsapp/messages — 201. Pode levar alguns segundos. */
  sendText: (p: { to: string; text: string }) => call<SentMessage>('/whatsapp/messages', { method: 'POST', body: { to: p.to, text: p.text }, timeoutMs: 60_000 }),
  listUsers: (p: {search?:string;limit?:number;offset?:number} = {}) => call<Page<WaUser>>(`/users${q(p)}`),
  getUser: (p: { id: string }) => call<WaUser>(`/users/${encodeURIComponent(p.id)}`),
  createUser: (p: CreateUserRequest) => call<WaUser>('/users', {
    method: 'POST',
    body: p.role === 'owner'
      ? { name: p.name, email: p.email, password: p.password, role: 'owner', user_limit: p.user_limit }
      : { name: p.name, email: p.email, password: p.password, role: 'user' },
  }),
  updateUser: (p:{id:string;name:string;email:string})=>call<WaUser>(`/users/${encodeURIComponent(p.id)}`,{method:'PATCH',body:{name:p.name,email:p.email}}),
  resetUserPassword: (p:{id:string;password:string})=>call<void>(`/users/${encodeURIComponent(p.id)}/password`,{method:'POST',body:{password:p.password}}),
  deleteUser: (p:{id:string})=>call<void>(`/users/${encodeURIComponent(p.id)}`,{method:'DELETE'}),
  changePassword: async (p:{current_password:string;new_password:string})=>{await call<void>('/auth/password',{method:'POST',body:p});const creds=await readSecret<StoredCreds>(CREDS_ID);if(creds)await writeSecret(CREDS_ID,{...creds,password:p.new_password})},
  setUserLimit: (p: { id: string; user_limit: number }) => call<WaUser>(`/users/${encodeURIComponent(p.id)}/user-limit`, { method: 'PATCH', body: { user_limit: p.user_limit } }),
  activateUser: (p: { id: string }) => call<WaUser>(`/users/${encodeURIComponent(p.id)}/activate`, { method: 'POST' }),
  deactivateUser: (p: { id: string }) => call<WaUser>(`/users/${encodeURIComponent(p.id)}/deactivate`, { method: 'POST' }),
  /** usado pelo "Enviar agora" de um agendamento que está na fila do servidor */
  cancelRemoteSchedule: (remoteId: string) => call<unknown>(`/schedules/${encodeURIComponent(remoteId)}/cancel`, { method: 'POST' }),
};

const q = (p: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== '') s.set(k, String(v));
  const x = s.toString();
  return x ? `?${x}` : '';
};
const id = (x: string) => encodeURIComponent(x);
const content = (p: { text?: string; template_id?: string }) => (p.template_id ? { template_id: p.template_id } : { text: p.text ?? '' });

/** Rotas de dados compartilhados com a equipe (contatos, tags, templates, respostas rápidas, agendamentos, campanhas). */
export const waData = {
  syncContacts: () => call<{ synced: number }>('/contacts/sync', { method: 'POST', timeoutMs: 60_000 }),
  listContacts: (p: { search?: string; tag_id?: string; updated_since?:string; limit?: number; offset?: number } = {}) => call<Page<RContact>>(`/contacts${q(p)}`),
  createContact: (p: { phone: string; name?: string; tag_ids?: string[] }) => call<RContact>('/contacts', {
    method: 'POST', body: { phone: p.phone, ...(p.name ? { name: p.name } : {}), ...(p.tag_ids?.length ? { tag_ids: p.tag_ids } : {}) },
  }),
  getContact: (p: { id: string }) => call<RContact>(`/contacts/${id(p.id)}`),
  renameContact: (p: { id: string; name: string }) => call<RContact>(`/contacts/${id(p.id)}`, { method: 'PATCH', body: { name: p.name } }),
  deleteContact: (p: { id: string }) => call<void>(`/contacts/${id(p.id)}`, { method: 'DELETE' }),
  setContactTags: (p: { id: string; tag_ids: string[] }) => call<RContact>(`/contacts/${id(p.id)}/tags`, { method: 'PUT', body: { tag_ids: p.tag_ids } }),
  updateContactCRM: (p:{id:string;email?:string;company?:string;status?:string;consent_status?:string;blocked?:boolean;potential_value?:number;last_interaction_at?:string;next_follow_up_at?:string;status_changed_at?:string})=>call<RContact>(`/contacts/${id(p.id)}`,{method:'PATCH',body:Object.fromEntries(Object.entries(p).filter(([k,v])=>k!=='id'&&v!==undefined))}),
  listDeleted: (p:{since:string})=>call<RDeletion[]>(`/sync/deleted${q(p)}`),

  listTasks: (p:{search?:string;status?:string;column_id?:string;contact_id?:string;assigned_to?:string;limit?:number;offset?:number}={})=>call<Page<RTask>>(`/tasks${q(p)}`),
  createTask: (p:Omit<RTask,'id'|'created_at'|'updated_at'>)=>call<RTask>('/tasks',{method:'POST',body:p}),
  updateTask: (p:Omit<RTask,'created_at'|'updated_at'>)=>call<RTask>(`/tasks/${id(p.id)}`,{method:'PUT',body:p}),
  deleteTask: (p:{id:string})=>call<void>(`/tasks/${id(p.id)}`,{method:'DELETE'}),
  salesSummary: (p:{period?:'3'|'6'|'12'|'year';category?:string;payment_method?:string;timezone?:string}={})=>call<RSalesSummary>(`/sales/summary${q(p)}`),
  listTaskColumns: ()=>call<RTaskColumn[]>('/task-columns'),
  createTaskColumn: (p:Omit<RTaskColumn,'id'|'created_at'|'updated_at'>)=>call<RTaskColumn>('/task-columns',{method:'POST',body:p}),
  updateTaskColumn: (p:Omit<RTaskColumn,'created_at'|'updated_at'>)=>call<RTaskColumn>(`/task-columns/${id(p.id)}`,{method:'PUT',body:p}),
  deleteTaskColumn: (p:{id:string})=>call<void>(`/task-columns/${id(p.id)}`,{method:'DELETE'}),
  reorderTaskColumns: (p:{ids:string[]})=>call<RTaskColumn[]>('/task-columns/order',{method:'PUT',body:{ids:p.ids}}),
  listNotes: (p:{contact_id:string})=>call<RNote[]>(`/contacts/${id(p.contact_id)}/notes`),
  createNote: (p:{contact_id:string;content:string;type:string;pinned:boolean})=>call<RNote>(`/contacts/${id(p.contact_id)}/notes`,{method:'POST',body:{content:p.content,type:p.type,pinned:p.pinned}}),
  updateNote: (p:{id:string;content:string;type:string;pinned:boolean})=>call<RNote>(`/notes/${id(p.id)}`,{method:'PUT',body:{content:p.content,type:p.type,pinned:p.pinned}}),
  deleteNote: (p:{id:string})=>call<void>(`/notes/${id(p.id)}`,{method:'DELETE'}),

  listTags: () => call<RTagDetail[]>('/tags'),
  createTag: (p: { name: string; color?: string }) => call<RTagDetail>('/tags', { method: 'POST', body: { name: p.name, ...(p.color ? { color: p.color } : {}) } }),
  updateTag: (p: { id: string; name: string; color?: string }) => call<RTag>(`/tags/${id(p.id)}`, { method: 'PUT', body: { name: p.name, color: p.color ?? '' } }),
  deleteTag: (p: { id: string }) => call<void>(`/tags/${id(p.id)}`, { method: 'DELETE' }),

  listTemplates: () => call<RTemplate[]>('/templates'),
  createTemplate: (p: { name: string; content: string }) => call<RTemplate>('/templates', { method: 'POST', body: { name: p.name, content: p.content } }),
  updateTemplate: (p: { id: string; name: string; content: string }) => call<RTemplate>(`/templates/${id(p.id)}`, { method: 'PUT', body: { name: p.name, content: p.content } }),
  deleteTemplate: (p: { id: string }) => call<void>(`/templates/${id(p.id)}`, { method: 'DELETE' }),

  listQuickReplies: () => call<RQuickReply[]>('/quick-replies'),
  createQuickReply: (p: { shortcut: string; content: string }) => call<RQuickReply>('/quick-replies', { method: 'POST', body: { shortcut: p.shortcut, content: p.content } }),
  updateQuickReply: (p: { id: string; shortcut: string; content: string }) => call<RQuickReply>(`/quick-replies/${id(p.id)}`, { method: 'PUT', body: { shortcut: p.shortcut, content: p.content } }),
  deleteQuickReply: (p: { id: string }) => call<void>(`/quick-replies/${id(p.id)}`, { method: 'DELETE' }),

  listSchedules: (p: { status?: OutboundStatus; limit?: number; offset?: number } = {}) => call<Page<ROutbound>>(`/schedules${q(p)}`),
  createSchedule: (p: { contact_id: string; send_at: string; text?: string; template_id?: string; recurrence?: Recurrence }) => call<ROutbound>('/schedules', {
    method: 'POST', body: { contact_id: p.contact_id, ...content(p), send_at: p.send_at, ...recurrenceBody(p.recurrence) },
  }),
  getSchedule: (p: { id: string }) => call<ROutbound>(`/schedules/${id(p.id)}`),
  cancelSchedule: (p: { id: string }) => call<ROutbound>(`/schedules/${id(p.id)}/cancel`, { method: 'POST' }),

  // grupos (só texto, sem variáveis; o grupo é conferido no WhatsApp conectado)
  listGroups: () => call<RGroup[]>('/whatsapp/groups', { timeoutMs: 30_000 }),
  createGroupSchedule: (p: { group_jid: string; text: string; send_at: string; recurrence?: Recurrence }) =>
    call<ROutbound>('/schedules', { method: 'POST', body: { group_jid: p.group_jid, text: p.text, send_at: p.send_at, ...recurrenceBody(p.recurrence) }, timeoutMs: 30_000 }),

  listCampaigns: () => call<RCampaign[]>('/campaigns'),
  createCampaign: (p: { name: string; text?: string; template_id?: string; tag_ids?: string[]; contact_ids?: string[]; start_at?: string; interval_seconds?: number }) =>
    call<RCampaign>('/campaigns', {
      method: 'POST',
      body: {
        name: p.name, ...content(p),
        ...(p.tag_ids?.length ? { tag_ids: p.tag_ids } : {}),
        ...(p.contact_ids?.length ? { contact_ids: p.contact_ids } : {}),
        ...(p.start_at ? { start_at: p.start_at } : {}),
        ...(p.interval_seconds ? { interval_seconds: p.interval_seconds } : {}),
      },
    }),
  getCampaign: (p: { id: string }) => call<RCampaign>(`/campaigns/${id(p.id)}`),
  cancelCampaign: (p: { id: string }) => call<RCampaign>(`/campaigns/${id(p.id)}/cancel`, { method: 'POST' }),
  campaignMessages: (p: { id: string; status?: OutboundStatus; limit?: number; offset?: number }) =>
    call<Page<ROutbound>>(`/campaigns/${id(p.id)}/messages${q({ status: p.status, limit: p.limit, offset: p.offset })}`),

  // respostas automáticas (rodam no servidor, mesmo com o navegador fechado)
  listAutoReplies: () => call<RAutoReplyRule[]>('/auto-replies'),
  createAutoReply: (p: RAutoReplyRuleInput) => call<RAutoReplyRule>('/auto-replies', { method: 'POST', body: ruleBody(p) }),
  updateAutoReply: (p: RAutoReplyRuleInput & { id: string }) => call<RAutoReplyRule>(`/auto-replies/${id(p.id)}`, { method: 'PUT', body: ruleBody(p) }),
  deleteAutoReply: (p: { id: string }) => call<void>(`/auto-replies/${id(p.id)}`, { method: 'DELETE' }),
  reorderAutoReplies: (p: { ids: string[] }) => call<RAutoReplyRule[]>('/auto-replies/order', { method: 'PUT', body: { ids: p.ids } }),
  autoReplyHistory: (p: { status?: OutboundStatus; limit?: number; offset?: number } = {}) => call<Page<ROutboundAutoReply>>(`/auto-replies/history${q(p)}`),
  getSettings: () => call<RSettings>('/settings'),
  updateSettings: (p: { timezone?: string; business_hours?: RBusinessHour[]; max_per_hour?: number; reject_calls?: boolean; reject_call_message?: string }) =>
    call<RSettings>('/settings', {
      method: 'PUT',
      body: {
        ...(p.timezone !== undefined ? { timezone: p.timezone } : {}),
        ...(p.business_hours !== undefined ? { business_hours: p.business_hours.map((b) => ({ weekday: b.weekday, start: b.start, end: b.end })) } : {}),
        ...(p.max_per_hour !== undefined ? { max_per_hour: p.max_per_hour } : {}),
        ...(p.reject_calls !== undefined ? { reject_calls: p.reject_calls } : {}),
        ...(p.reject_call_message !== undefined ? { reject_call_message: p.reject_call_message } : {}),
      },
    }),
  listInbound: (p: { since?: string; contact_id?: string; limit?: number; offset?: number } = {}) => call<Page<RInbound>>(`/messages/inbound${q(p)}`),

  // catálogo de produtos/serviços (enviado pelas regras com action = 'catalog' e usado nos catálogos digitais)
  listCatalog: () => call<RCatalogItem[]>('/catalog/items'),
  createCatalogItem: (p: RCatalogItemInput) => call<RCatalogItem>('/catalog/items', { method: 'POST', body: catalogBody(p) }),
  updateCatalogItem: (p: RCatalogItemInput & { id: string }) => call<RCatalogItem>(`/catalog/items/${id(p.id)}`, { method: 'PUT', body: catalogBody(p) }),
  deleteCatalogItem: (p: { id: string }) => call<void>(`/catalog/items/${id(p.id)}`, { method: 'DELETE' }),
  reorderCatalog: (p: { ids: string[] }) => call<RCatalogItem[]>('/catalog/items/order', { method: 'PUT', body: { ids: p.ids } }),
  previewCatalog: (p: { intro?: string } = {}) => call<{ messages: string[] }>(`/catalog/preview${q({ intro: p.intro || undefined })}`),

  // imagens e variações de produto
  uploadProductImage: async (p: { product_id: string; data_url: string; filename?: string; alt_text?: string }) => {
    const fd = await dataUrlToFormData(p.data_url, p.filename ?? 'image.jpg', p.alt_text ? { alt_text: p.alt_text } : undefined);
    return call<RProductImage>(`/catalog/items/${id(p.product_id)}/images`, { method: 'POST', formData: fd, timeoutMs: 45_000 });
  },
  deleteProductImage: (p: { product_id: string; image_id: string }) =>
    call<void>(`/catalog/items/${id(p.product_id)}/images/${id(p.image_id)}`, { method: 'DELETE' }),
  reorderProductImages: (p: { product_id: string; ids: string[] }) =>
    call<RProductImage[]>(`/catalog/items/${id(p.product_id)}/images/order`, { method: 'PUT', body: { ids: p.ids } }),
  createProductVariant: (p: RProductVariantInput & { product_id: string }) =>
    call<RProductVariant>(`/catalog/items/${id(p.product_id)}/variants`, { method: 'POST', body: variantBody(p) }),
  updateProductVariant: (p: RProductVariantInput & { product_id: string; variant_id: string }) =>
    call<RProductVariant>(`/catalog/items/${id(p.product_id)}/variants/${id(p.variant_id)}`, { method: 'PUT', body: variantBody(p) }),
  deleteProductVariant: (p: { product_id: string; variant_id: string }) =>
    call<void>(`/catalog/items/${id(p.product_id)}/variants/${id(p.variant_id)}`, { method: 'DELETE' }),

  // catálogos digitais (links públicos personalizados)
  listDigitalCatalogs: () => call<RDigitalCatalog[]>('/digital-catalogs'),
  getDigitalCatalog: (p: { id: string }) => call<RDigitalCatalog>(`/digital-catalogs/${id(p.id)}`),
  createDigitalCatalog: (p: RDigitalCatalogInput) => call<RDigitalCatalog>('/digital-catalogs', { method: 'POST', body: digitalCatalogBody(p) }),
  updateDigitalCatalog: (p: RDigitalCatalogInput & { id: string }) => call<RDigitalCatalog>(`/digital-catalogs/${id(p.id)}`, { method: 'PUT', body: digitalCatalogBody(p) }),
  deleteDigitalCatalog: (p: { id: string }) => call<void>(`/digital-catalogs/${id(p.id)}`, { method: 'DELETE' }),
  uploadCatalogCover: async (p: { id: string; data_url: string; filename?: string }) => {
    const fd = await dataUrlToFormData(p.data_url, p.filename ?? 'cover.jpg');
    return call<RDigitalCatalog>(`/digital-catalogs/${id(p.id)}/cover`, { method: 'POST', formData: fd, timeoutMs: 45_000 });
  },
  publishDigitalCatalog: (p: { id: string; published: boolean }) =>
    call<RDigitalCatalog>(`/digital-catalogs/${id(p.id)}/publish`, { method: 'PATCH', body: { published: p.published } }),
  setDigitalCatalogItems: (p: { id: string; items: RDigitalCatalogItemInput[] }) =>
    call<RDigitalCatalog>(`/digital-catalogs/${id(p.id)}/items`, { method: 'PUT', body: { items: p.items } }),

  // pedidos e dashboard de catálogo/pedidos
  listOrders: (p: { status?: string; payment_status?: string; catalog_id?: string; contact_id?: string; assigned_to?: string; search?: string; from?: string; to?: string; limit?: number; offset?: number } = {}) =>
    call<Page<ROrder>>(`/orders${q(p)}`),
  getOrder: (p: { id: string }) => call<ROrder>(`/orders/${id(p.id)}`),
  createOrder: (p: RCreateOrderInput) => call<ROrder>('/orders', { method: 'POST', body: p }),
  updateOrderStatus: (p: { id: string; status: ROrderStatus; note?: string; notify_whatsapp?: boolean }) =>
    call<ROrder>(`/orders/${id(p.id)}/status`, { method: 'PATCH', body: { status: p.status, ...(p.note ? { note: p.note } : {}), ...(p.notify_whatsapp !== undefined ? { notify_whatsapp: p.notify_whatsapp } : {}) } }),
  updateOrderPayment: (p: { id: string; payment_status: ROrderPaymentStatus; payment_method?: string; note?: string }) =>
    call<ROrder>(`/orders/${id(p.id)}/payment`, { method: 'PATCH', body: { payment_status: p.payment_status, ...(p.payment_method !== undefined ? { payment_method: p.payment_method } : {}), ...(p.note ? { note: p.note } : {}) } }),
  assignOrderOperator: (p: { id: string; assigned_to: string; note?: string }) =>
    call<ROrder>(`/orders/${id(p.id)}/assign`, { method: 'PATCH', body: { assigned_to: p.assigned_to, ...(p.note ? { note: p.note } : {}) } }),
  updateOrderDelivery: (p: { id: string; delivery_type: ROrderDeliveryType; delivery_address?: string; delivery_notes?: string }) =>
    call<ROrder>(`/orders/${id(p.id)}/delivery`, { method: 'PATCH', body: { delivery_type: p.delivery_type, delivery_address: p.delivery_address ?? '', delivery_notes: p.delivery_notes ?? '' } }),
  downloadOrderPDF: async (p: { id: string }) => {
    const blob = await call<Blob>(`/orders/${id(p.id)}/pdf`, { binary: true, timeoutMs: 30_000 });
    return { data_url: await blobToDataUrl(blob) };
  },
  orderDashboard: (p: { from?: string; to?: string; catalog_id?: string } = {}) =>
    call<ROrderDashboard>(`/orders/dashboard${q(p)}`),

  // agendamentos de prestação de serviço, agenda, disponibilidade, lembretes e dashboard
  listAppointments: (p: { from?: string; to?: string; status?: RAppointmentStatus; contact_id?: string; service_id?: string; professional_id?: string; limit?: number; offset?: number } = {}) =>
    call<Page<RAppointment>>(`/appointments${q(p)}`),
  getAppointment: (p: { id: string }) => call<RAppointment>(`/appointments/${id(p.id)}`),
  createAppointment: (p: RAppointmentInput) => call<RAppointment>('/appointments', { method: 'POST', body: appointmentBody(p) }),
  updateAppointment: (p: RAppointmentInput & { id: string }) => call<RAppointment>(`/appointments/${id(p.id)}`, { method: 'PUT', body: appointmentBody(p) }),
  updateAppointmentStatus: (p: { id: string; status: RAppointmentStatus; note?: string }) =>
    call<RAppointment>(`/appointments/${id(p.id)}/status`, { method: 'PATCH', body: { status: p.status, ...(p.note ? { note: p.note } : {}) } }),
  cancelAppointment: (p: { id: string }) => call<RAppointment>(`/appointments/${id(p.id)}/cancel`, { method: 'POST' }),
  sendAppointmentReminderNow: (p: { id: string; text?: string; template_id?: string }) =>
    call<RAppointment>(`/appointments/${id(p.id)}/send-reminder`, {
      method: 'POST',
      body: { ...(p.text ? { text: p.text } : {}), ...(p.template_id ? { template_id: p.template_id } : {}) },
    }),
  retryAppointmentNotification: (p: { id: string; notification_id: string }) =>
    call<RAppointment>(`/appointments/${id(p.id)}/notifications/${id(p.notification_id)}/retry`, { method: 'POST' }),
  deleteAppointment: (p: { id: string }) => call<void>(`/appointments/${id(p.id)}`, { method: 'DELETE' }),
  appointmentSlots: (p: { date: string; service_id?: string; professional_id?: string; duration_minutes?: number; exclude_appointment_id?: string }) =>
    call<RAvailableSlot[]>(`/appointments/slots${q(p)}`),
  appointmentDashboard: (p: { from?: string; to?: string } = {}) =>
    call<RAppointmentDashboard>(`/appointments/dashboard${q(p)}`),

  getBookingSettings: () => call<RBookingSettings>('/booking/settings'),
  updateBookingSettings: (p: RBookingSettings) => call<RBookingSettings>('/booking/settings', { method: 'PUT', body: p }),
  listBookingServices: () => call<RBookingService[]>('/booking/services'),
  createBookingService: (p: RBookingServiceInput) => call<RBookingService>('/booking/services', { method: 'POST', body: p }),
  updateBookingService: (p: RBookingServiceInput & { id: string }) => call<RBookingService>(`/booking/services/${id(p.id)}`, { method: 'PUT', body: p }),
  deleteBookingService: (p: { id: string }) => call<void>(`/booking/services/${id(p.id)}`, { method: 'DELETE' }),
  uploadBookingServiceImage: async (p: { service_id: string; data_url: string; filename?: string; alt_text?: string }) => {
    const fd = await dataUrlToFormData(p.data_url, p.filename ?? 'service.jpg', p.alt_text ? { alt_text: p.alt_text } : undefined);
    return call<RBookingServiceImage>(`/booking/services/${id(p.service_id)}/images`, { method: 'POST', formData: fd, timeoutMs: 45_000 });
  },
  deleteBookingServiceImage: (p: { service_id: string; image_id: string }) =>
    call<void>(`/booking/services/${id(p.service_id)}/images/${id(p.image_id)}`, { method: 'DELETE' }),
  listBookingProfessionals: () => call<RBookingProfessional[]>('/booking/professionals'),
  createBookingProfessional: (p: RBookingProfessionalInput) => call<RBookingProfessional>('/booking/professionals', { method: 'POST', body: p }),
  updateBookingProfessional: (p: RBookingProfessionalInput & { id: string }) => call<RBookingProfessional>(`/booking/professionals/${id(p.id)}`, { method: 'PUT', body: p }),
  deleteBookingProfessional: (p: { id: string }) => call<void>(`/booking/professionals/${id(p.id)}`, { method: 'DELETE' }),
  listBookingBlocks: (p: { from?: string; to?: string; professional_id?: string } = {}) => call<RBookingBlock[]>(`/booking/blocks${q(p)}`),
  createBookingBlock: (p: RBookingBlockInput) => call<RBookingBlock>('/booking/blocks', { method: 'POST', body: p }),
  deleteBookingBlock: (p: { id: string }) => call<void>(`/booking/blocks/${id(p.id)}`, { method: 'DELETE' }),
  listBookingReminders: () => call<RBookingReminderRule[]>('/booking/reminders'),
  createBookingReminder: (p: RBookingReminderRuleInput) => call<RBookingReminderRule>('/booking/reminders', { method: 'POST', body: p }),
  updateBookingReminder: (p: RBookingReminderRuleInput & { id: string }) => call<RBookingReminderRule>(`/booking/reminders/${id(p.id)}`, { method: 'PUT', body: p }),
  deleteBookingReminder: (p: { id: string }) => call<void>(`/booking/reminders/${id(p.id)}`, { method: 'DELETE' }),
  listNotifications: (p: { kind?: ROperatorNotificationKind; unread_only?: boolean; limit?: number } = {}) =>
    call<ROperatorNotificationList>(`/notifications${q({ kind: p.kind, unread_only: p.unread_only ? 'true' : undefined, limit: p.limit })}`),
  unreadNotificationsCount: () => call<{ unread_count: number }>('/notifications/unread-count'),
  markNotificationRead: (p: { id: string }) => call<void>(`/notifications/${id(p.id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: (p: { kind?: ROperatorNotificationKind } = {}) =>
    call<void>(`/notifications/read-all${q(p)}`, { method: 'POST' }),
  rbacMyAccess: () => call<RRbacEffectiveAccess>('/rbac/me'),
  rbacAdminListFeatures: () => call<RRbacFeature[]>('/rbac/admin/features'),
  rbacAdminCreateFeature: (p: { code: string; name: string; description?: string; category?: string; icon?: string; active?: boolean; permissions?: { code: string; name: string; description?: string }[] }) =>
    call<RRbacFeature>('/rbac/admin/features', { method: 'POST', body: p }),
  rbacAdminUpdateFeature: (p: { id: string; name: string; description?: string; category?: string; icon?: string; active: boolean }) =>
    call<RRbacFeature>(`/rbac/admin/features/${id(p.id)}`, { method: 'PUT', body: { name: p.name, description: p.description ?? '', category: p.category ?? '', icon: p.icon ?? '', active: p.active } }),
  rbacAdminAddPermission: (p: { feature_id: string; code: string; name: string; description?: string }) =>
    call<RRbacPermission>(`/rbac/admin/features/${id(p.feature_id)}/permissions`, { method: 'POST', body: { code: p.code, name: p.name, description: p.description ?? '' } }),
  rbacAdminListOwnerFeatures: (p: { owner_id: string }) =>
    call<RRbacOwnerFeature[]>(`/rbac/admin/owners/${id(p.owner_id)}/features`),
  rbacAdminSetOwnerFeature: (p: { owner_id: string; feature_id: string; authorized: boolean }) =>
    call<RRbacOwnerFeature>(`/rbac/admin/owners/${id(p.owner_id)}/features/${id(p.feature_id)}`, { method: 'PUT', body: { authorized: p.authorized } }),
  rbacAdminListAudit: (p: { owner_id?: string; limit?: number } = {}) =>
    call<RRbacAuditLog[]>(`/rbac/admin/audit${q(p)}`),
  rbacOwnerListFeatures: () => call<RRbacOwnerFeature[]>('/rbac/owner/features'),
  rbacOwnerSetFeatureEnabled: (p: { feature_id: string; enabled: boolean }) =>
    call<RRbacOwnerFeature>(`/rbac/owner/features/${id(p.feature_id)}`, { method: 'PUT', body: { enabled: p.enabled } }),
  rbacOwnerGetOperatorPermissions: (p: { user_id: string }) =>
    call<RRbacOperatorFeatureAccess[]>(`/rbac/owner/operators/${id(p.user_id)}/permissions`),
  rbacOwnerSetOperatorPermissions: (p: { user_id: string; permission_id?: string; granted?: boolean; permission_ids?: string[] }) =>
    call<RRbacOperatorFeatureAccess[]>(`/rbac/owner/operators/${id(p.user_id)}/permissions`, {
      method: 'PUT',
      body: p.permission_id ? { permission_id: p.permission_id, granted: p.granted } : { permission_ids: p.permission_ids ?? [] },
    }),
  rbacOwnerListAudit: (p: { limit?: number } = {}) =>
    call<RRbacAuditLog[]>(`/rbac/owner/audit${q(p)}`),
};

function appointmentBody(p: RAppointmentInput) {
  return {
    contact_id: p.contact_id,
    ...(p.catalog_item_id ? { catalog_item_id: p.catalog_item_id } : {}),
    ...(p.service_id ? { service_id: p.service_id } : {}),
    ...(p.professional_id ? { professional_id: p.professional_id } : {}),
    ...(p.service_name ? { service_name: p.service_name } : {}),
    ...(p.notes ? { notes: p.notes } : {}),
    starts_at: p.starts_at,
    ...(p.ends_at ? { ends_at: p.ends_at } : {}),
    ...(p.duration_minutes ? { duration_minutes: p.duration_minutes } : {}),
    ...(p.reminder ? {
      reminder: {
        enabled: p.reminder.enabled,
        ...(p.reminder.minutes_before !== undefined ? { minutes_before: p.reminder.minutes_before } : {}),
        ...(p.reminder.send_at ? { send_at: p.reminder.send_at } : {}),
        ...(p.reminder.text ? { text: p.reminder.text } : {}),
        ...(p.reminder.template_id ? { template_id: p.reminder.template_id } : {}),
      },
    } : {}),
  };
}

function catalogBody(p: RCatalogItemInput) {
  return {
    kind: p.kind, name: p.name, description: p.description ?? '', category: p.category ?? '',
    ...(p.sku !== undefined ? { sku: p.sku } : {}),
    ...(p.price_cents != null ? { price_cents: p.price_cents } : {}),
    ...(p.promo_price_cents != null ? { promo_price_cents: p.promo_price_cents } : {}),
    ...(p.track_stock !== undefined ? { track_stock: p.track_stock } : {}),
    ...(p.stock_quantity !== undefined ? { stock_quantity: p.stock_quantity } : {}),
    ...(p.featured !== undefined ? { featured: p.featured } : {}),
    ...(p.active !== undefined ? { active: p.active } : {}),
  };
}

function variantBody(p: RProductVariantInput) {
  return {
    sku: p.sku ?? '', size: p.size ?? '', color: p.color ?? '', model: p.model ?? '', label: p.label ?? '',
    ...(p.price_override_cents != null ? { price_override_cents: p.price_override_cents } : {}),
    stock_quantity: p.stock_quantity ?? 0,
    ...(p.active !== undefined ? { active: p.active } : {}),
  };
}

function digitalCatalogBody(p: RDigitalCatalogInput) {
  return {
    ...(p.slug !== undefined ? { slug: p.slug } : {}),
    name: p.name,
    description: p.description ?? '',
    ...(p.published !== undefined ? { published: p.published } : {}),
    ...(p.starts_at ? { starts_at: p.starts_at } : {}),
    ...(p.expires_at ? { expires_at: p.expires_at } : {}),
    ...(p.whatsapp_phone !== undefined ? { whatsapp_phone: p.whatsapp_phone } : {}),
    ...(p.theme_color ? { theme_color: p.theme_color } : {}),
    ...(p.confirm_template_id ? { confirm_template_id: p.confirm_template_id } : {}),
    ...(p.status_template_id ? { status_template_id: p.status_template_id } : {}),
    ...(p.default_operator_id ? { default_operator_id: p.default_operator_id } : {}),
    ...(p.auto_create_task !== undefined ? { auto_create_task: p.auto_create_task } : {}),
    ...(p.auto_notify_whatsapp !== undefined ? { auto_notify_whatsapp: p.auto_notify_whatsapp } : {}),
  };
}

async function dataUrlToFormData(dataUrl: string, filename: string, extra?: Record<string, string>) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const fd = new FormData();
  fd.append('file', blob, filename);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  }
  return fd;
}

/** Só os campos que a API aceita (ela rejeita campos desconhecidos). */
function ruleBody(p: RAutoReplyRuleInput) {
  return {
    name: p.name, trigger: p.trigger, action: p.action, cooldown_minutes: p.cooldown_minutes,
    ...(p.trigger === 'keyword' ? { keywords: p.keywords ?? [] } : {}),
    ...(p.action === 'webhook' ? { webhook_url: p.webhook_url ?? '' } : { content: p.content ?? '' }),
    ...(p.enabled !== undefined ? { enabled: p.enabled } : {}),
  };
}

/** Variáveis de um texto que a API não aceita (ela só aceita nome, primeiro_nome e telefone). */
export function unsupportedVars(text: string): string[] {
  const found = [...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1].toLowerCase());
  return [...new Set(found.filter((v) => !API_TEMPLATE_VARS.includes(v)))];
}

export type WaApiAction = keyof typeof waApi;
export type WaDataAction = keyof typeof waData;

export const ROLE_LABEL: Record<Role, string> = { admin: 'Administrador', owner: 'Dono (empresa)', user: 'Atendente' };
