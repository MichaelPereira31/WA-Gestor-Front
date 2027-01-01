// Service worker: tudo que fala com a API wa-gerencia passa por aqui. As telas pedem por mensagem.
import {
  waApi, waAuth, waData, getAuthUser, WaApiException, sendViaWaApi, nowISO, runRemoteSync, ensureAccountScope, createRemoteCampaign,
  upsertRemoteCampaign, getRemoteSyncState, db,
  type WhatsAppSession, type WaApiAction, type WaDataAction, type RCampaign,
} from '@/core';

export const WA_STATE_KEY = 'waApiState'; // chrome.storage.session (só contextos da extensão leem)
export interface WaApiState { status: WhatsAppSession | null; error?: { code: string; message: string } | null; updatedAt: string }

// ---------------- estado compartilhado com as telas ----------------

let stateQueue: Promise<unknown> = Promise.resolve();
export function patchState(p: Partial<WaApiState>) {
  stateQueue = stateQueue.then(async () => {
    const cur = ((await chrome.storage.session.get(WA_STATE_KEY))[WA_STATE_KEY] as WaApiState | undefined) ?? { status: null, updatedAt: '' };
    await chrome.storage.session.set({ [WA_STATE_KEY]: { ...cur, ...p, updatedAt: nowISO() } });
  }).catch(() => {});
  return stateQueue;
}
export async function getState(): Promise<WaApiState | undefined> {
  return (await chrome.storage.session.get(WA_STATE_KEY))[WA_STATE_KEY] as WaApiState | undefined;
}

const toErr = (e: unknown) => {
  const x = e instanceof WaApiException ? e : new WaApiException({ code: 'unknown', message: (e as Error).message });
  return { code: x.code, message: x.message, status: x.status, field: x.field, retryAfter: x.retryAfter };
};

/** Consulta o status do WhatsApp (owner/user) e publica para as telas. Sem WebSocket nesta API: é por consulta. */
export async function refreshStatus(): Promise<WhatsAppSession | null> {
  const u = await getAuthUser();
  if (!u || u.role === 'admin') { await patchState({ status: null, error: null }); return null; }
  try {
    const status = await waApi.status();
    await patchState({ status, error: null });
    return status;
  } catch (e) {
    await patchState({ status: null, error: toErr(e) });
    return null;
  }
}

// ---------------- motor de envio ----------------

let retryAt = 0; // 429: aguardar Retry-After

const WAIT: Record<string, string> = {
  pairing: 'WhatsApp da empresa aguardando a leitura do QR code (tela WhatsApp).',
  connecting: 'WhatsApp da empresa conectando…',
  disconnected: 'WhatsApp da empresa desconectado — o dono da conta precisa conectar na tela WhatsApp.',
};

/** Um envio por ciclo pela API. Devolve o motivo de espera (ou null se enviou/nada a fazer). */
export async function apiSendStep(messageId: string): Promise<string | null> {
  if (Date.now() < retryAt) return `Limite de envios da API — aguardando ${Math.ceil((retryAt - Date.now()) / 1000)} s.`;
  const u = await getAuthUser();
  if (!u) return 'Entre na extensão (login) para enviar.';
  if (u.role === 'admin') return 'Administrador não envia mensagens — entre com um usuário dono ou atendente.';
  const cur = await getState();
  const fresh = cur?.status && Date.now() - new Date(cur.updatedAt).getTime() < 60_000 ? cur.status : await refreshStatus();
  if (!fresh) return (await getState())?.error?.message ?? 'API indisponível.';
  if (fresh.status !== 'connected') return WAIT[fresh.status] ?? `WhatsApp: ${fresh.status}`;
  const out = await sendViaWaApi(messageId, true);
  if (out.result === 'retry_later') { retryAt = Date.now() + out.retryAfter * 1000; return out.reason; }
  if (out.result === 'not_sent') { await refreshStatus(); return out.reason; }
  if (out.result === 'failed') {
    chrome.notifications.create(`msg:${messageId}`, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title: 'Envio pela API não concluído', message: out.reason.slice(0, 200) });
  }
  return null;
}

// ---------------- pedidos das telas ----------------

const ALLOWED: WaApiAction[] = ['health', 'me', 'status', 'connect', 'qr', 'disconnect', 'unlink', 'sendText', 'listUsers', 'getUser', 'createUser', 'updateUser', 'resetUserPassword', 'deleteUser', 'changePassword', 'setUserLimit', 'activateUser', 'deactivateUser'];
const AFTER_STATUS: WaApiAction[] = ['connect', 'disconnect', 'unlink'];

// dados que as telas podem chamar direto (o resto passa pela sincronização)
const DATA_ALLOWED: WaDataAction[] = [
  'listQuickReplies', 'createQuickReply', 'updateQuickReply', 'deleteQuickReply', 'listTemplates', 'campaignMessages', 'listContacts', 'listTags', 'updateContactCRM','listDeleted',
  'listTasks','createTask','updateTask','deleteTask','listTaskColumns','createTaskColumn','updateTaskColumn','deleteTaskColumn','reorderTaskColumns','listNotes','createNote','updateNote','deleteNote',
  'listAutoReplies', 'createAutoReply', 'updateAutoReply', 'deleteAutoReply', 'reorderAutoReplies', 'autoReplyHistory',
  'getSettings', 'updateSettings', 'listInbound',
  'listCatalog', 'createCatalogItem', 'updateCatalogItem', 'deleteCatalogItem', 'reorderCatalog', 'previewCatalog',
  'uploadProductImage', 'deleteProductImage', 'reorderProductImages', 'createProductVariant', 'updateProductVariant', 'deleteProductVariant',
  'listDigitalCatalogs', 'getDigitalCatalog', 'createDigitalCatalog', 'updateDigitalCatalog', 'deleteDigitalCatalog', 'uploadCatalogCover', 'publishDigitalCatalog', 'setDigitalCatalogItems',
  'listOrders', 'getOrder', 'createOrder', 'updateOrderStatus', 'updateOrderPayment', 'assignOrderOperator', 'updateOrderDelivery', 'downloadOrderPDF', 'orderDashboard',
  'listAppointments', 'getAppointment', 'createAppointment', 'updateAppointment', 'updateAppointmentStatus', 'cancelAppointment', 'sendAppointmentReminderNow', 'retryAppointmentNotification', 'deleteAppointment', 'appointmentSlots', 'appointmentDashboard',
  'getBookingSettings', 'updateBookingSettings', 'listBookingServices', 'createBookingService', 'updateBookingService', 'deleteBookingService', 'uploadBookingServiceImage', 'deleteBookingServiceImage',
  'listBookingProfessionals', 'createBookingProfessional', 'updateBookingProfessional', 'deleteBookingProfessional',
  'listBookingBlocks', 'createBookingBlock', 'deleteBookingBlock',
  'listBookingReminders', 'createBookingReminder', 'updateBookingReminder', 'deleteBookingReminder',
  'listTasks', 'createTask', 'updateTask', 'deleteTask', 'salesSummary', 'listTaskColumns', 'createTaskColumn', 'updateTaskColumn', 'deleteTaskColumn', 'reorderTaskColumns',
  'listNotes', 'createNote', 'updateNote', 'deleteNote',
  'listNotifications', 'unreadNotificationsCount', 'markNotificationRead', 'markAllNotificationsRead',
  'rbacMyAccess', 'rbacAdminListFeatures', 'rbacAdminCreateFeature', 'rbacAdminUpdateFeature', 'rbacAdminAddPermission',
  'rbacAdminListOwnerFeatures', 'rbacAdminSetOwnerFeature', 'rbacAdminListAudit',
  'rbacOwnerListFeatures', 'rbacOwnerSetFeatureEnabled', 'rbacOwnerGetOperatorPermissions', 'rbacOwnerSetOperatorPermissions', 'rbacOwnerListAudit',
  'listGroups', 'createGroupSchedule', 'listSchedules', 'cancelSchedule',
];

type UiRequest =
  | { kind: 'waapi'; action: WaApiAction; params?: Record<string, unknown> }
  | { kind: 'waapi'; action: 'data'; params: { op: WaDataAction; args?: Record<string, unknown> } }
  | { kind: 'waapi'; action: 'sync' | 'syncContactsNow' | 'syncState' }
  | { kind: 'waapi'; action: 'createCampaign'; params: Parameters<typeof createRemoteCampaign>[0] }
  | { kind: 'waapi'; action: 'cancelCampaign' | 'refreshCampaign'; params: { localId: string } }
  | { kind: 'waapi'; action: 'login'; params: { email: string; password: string; remember?: boolean } }
  | { kind: 'waapi'; action: 'logout' | 'getState' | 'refresh' }
  | { kind: 'waapi'; action: 'sendScheduledNow'; params: { id: string } };

export function registerWaApiRouter() {
  chrome.runtime.onMessage.addListener((msg: UiRequest, sender, reply) => {
    if (msg?.kind !== 'waapi') return false;
    // Só telas da extensão (nunca content scripts em páginas da web)
    if (sender.tab && !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`)) {
      reply({ ok: false, error: { code: 'forbidden', message: 'Pedido não permitido a partir desta página.' } });
      return false;
    }
    (async () => {
      try {
        switch (msg.action) {
          case 'login': {
            const r = await waAuth.login(msg.params);
            await ensureAccountScope(r.user);
            void refreshStatus();
            void runRemoteSync({ full: true });
            return reply({ ok: true, data: r.user });
          }
          case 'sync': { await runRemoteSync({ full: true }); return reply({ ok: true, data: await getRemoteSyncState() }); }
          case 'syncState': return reply({ ok: true, data: await getRemoteSyncState() });
          case 'syncContactsNow': {
            // pede ao servidor para reler a agenda do celular e depois traz para cá
            const r = await waData.syncContacts();
            await runRemoteSync({ full: true });
            return reply({ ok: true, data: { synced: r.synced, state: await getRemoteSyncState() } });
          }
          case 'createCampaign': return reply({ ok: true, data: await createRemoteCampaign(msg.params) });
          case 'cancelCampaign': case 'refreshCampaign': {
            const c = await db.campaigns.get(msg.params.localId);
            if (!c?.remoteId) throw new WaApiException({ code: 'not_found', message: 'Campanha não está no servidor.' });
            let r: RCampaign;
            try {
              r = msg.action === 'cancelCampaign' ? await waData.cancelCampaign({ id: c.remoteId }) : await waData.getCampaign({ id: c.remoteId });
            } catch (e) {
              if (msg.action === 'cancelCampaign' && e instanceof WaApiException && e.code === 'conflict') r = await waData.getCampaign({ id: c.remoteId });
              else throw e;
            }
            await upsertRemoteCampaign(r);
            return reply({ ok: true, data: r });
          }
          case 'data': {
            if (!DATA_ALLOWED.includes(msg.params.op)) return reply({ ok: false, error: { code: 'unknown_action', message: 'Ação desconhecida.' } });
            const fn = waData[msg.params.op] as (p?: unknown) => Promise<unknown>;
            const data = await fn(msg.params.args);
            if (msg.params.op.endsWith('QuickReply')) void runRemoteSync({ full: true }); // atualiza o cache usado no WhatsApp Web
            return reply({ ok: true, data });
          }
          case 'logout': {
            await waAuth.logout();
            await patchState({ status: null, error: null });
            return reply({ ok: true });
          }
          case 'getState': return reply({ ok: true, data: await getState() });
          case 'refresh': { await refreshStatus(); return reply({ ok: true, data: await getState() }); }
          case 'sendScheduledNow': return reply({ ok: true, data: await sendViaWaApi(msg.params.id, false) });
          default: {
            if (!ALLOWED.includes(msg.action)) return reply({ ok: false, error: { code: 'unknown_action', message: 'Ação desconhecida.' } });
            const fn = waApi[msg.action] as (p?: unknown) => Promise<unknown>;
            const data = await fn(msg.params);
            if (msg.action === 'connect' || msg.action === 'disconnect') await patchState({ status: data as WhatsAppSession, error: null });
            if (AFTER_STATUS.includes(msg.action)) void refreshStatus();
            return reply({ ok: true, data });
          }
        }
      } catch (e) {
        const err = toErr(e);
        if (err.code === 'conflict' && AFTER_STATUS.includes(msg.action as WaApiAction)) void refreshStatus();
        reply({ ok: false, error: err });
      }
    })();
    return true; // resposta assíncrona
  });
}
