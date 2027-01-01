// Runtime web: executa no navegador o mesmo contrato do service worker (src/background/waapi.ts).
// Assim todas as telas do dashboard (Agendamentos, Catálogo, Tarefas, Vendas, Notas, Campanhas, etc.)
// funcionam em uma URL web comum sem depender de chrome.runtime ou service worker.
import {
  waApi, waAuth, waData, getAuthUser, WaApiException, sendViaWaApi, nowISO,
  runRemoteSync, ensureAccountScope, createRemoteCampaign, upsertRemoteCampaign, getRemoteSyncState, db,
  type WhatsAppSession, type WaApiAction, type WaDataAction, type RCampaign,
} from '@/core';
import { storageGet, storageSet } from '@/shared/runtime';

export const WA_STATE_KEY = 'waApiState';
export interface WebWaApiState { status: WhatsAppSession | null; error?: { code: string; message: string } | null; updatedAt: string }

const toErr = (e: unknown) => {
  const x = e instanceof WaApiException ? e : new WaApiException({ code: 'unknown', message: (e as Error).message });
  return { code: x.code, message: x.message, status: x.status, field: x.field, retryAfter: x.retryAfter };
};

let stateQueue: Promise<unknown> = Promise.resolve();
function patchState(p: Partial<WebWaApiState>) {
  stateQueue = stateQueue.then(async () => {
    const cur = (await storageGet<WebWaApiState>('session', WA_STATE_KEY)) ?? { status: null, updatedAt: '' };
    await storageSet('session', WA_STATE_KEY, { ...cur, ...p, updatedAt: nowISO() });
  }).catch(() => {});
  return stateQueue;
}

async function getState() {
  return storageGet<WebWaApiState>('session', WA_STATE_KEY);
}

async function refreshStatus(): Promise<WhatsAppSession | null> {
  const u = await getAuthUser();
  if (!u || u.role === 'admin') {
    await patchState({ status: null, error: null });
    return null;
  }
  try {
    const status = await waApi.status();
    await patchState({ status, error: null });
    return status;
  } catch (e) {
    await patchState({ status: null, error: toErr(e) });
    return null;
  }
}

const ALLOWED: WaApiAction[] = [
  'health', 'me', 'status', 'connect', 'qr', 'disconnect', 'unlink', 'sendText',
  'listUsers', 'getUser', 'createUser', 'setUserLimit', 'activateUser', 'deactivateUser',
  'changePassword', 'updateUser', 'resetUserPassword', 'deleteUser',
];
const AFTER_STATUS: WaApiAction[] = ['connect', 'disconnect', 'unlink'];
const DATA_ALLOWED: WaDataAction[] = [
  'listQuickReplies', 'createQuickReply', 'updateQuickReply', 'deleteQuickReply', 'listTemplates', 'campaignMessages', 'listContacts', 'listTags',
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

let initialized = false;
export function initWebRuntime() {
  if (initialized) return;
  initialized = true;
  void (async () => {
    const u = await getAuthUser();
    if (u && u.role !== 'admin') {
      void refreshStatus();
      void runRemoteSync({ full: true }).catch(() => {});
    }
  })();
  // Mantém status e dados sincronizados enquanto a aba web estiver aberta.
  window.setInterval(() => {
    void (async () => {
      const u = await getAuthUser();
      if (!u || u.role === 'admin') return;
      void refreshStatus();
      void runRemoteSync().catch(() => {});
    })();
  }, 30_000);
}

export async function dispatchWebWaApi<T = unknown>(action: string, params?: unknown): Promise<T> {
  const p = (params ?? {}) as Record<string, unknown>;
  try {
    switch (action) {
      case 'login': {
        const r = await waAuth.login(p as { email: string; password: string; remember?: boolean });
        await ensureAccountScope(r.user);
        void refreshStatus();
        void runRemoteSync({ full: true }).catch(() => {});
        return r.user as T;
      }
      case 'sync': {
        await runRemoteSync({ full: true });
        return (await getRemoteSyncState()) as T;
      }
      case 'syncState':
        return (await getRemoteSyncState()) as T;
      case 'syncContactsNow': {
        const r = await waData.syncContacts();
        await runRemoteSync({ full: true });
        return { synced: r.synced, state: await getRemoteSyncState() } as T;
      }
      case 'createCampaign':
        return (await createRemoteCampaign(p as Parameters<typeof createRemoteCampaign>[0])) as T;
      case 'cancelCampaign':
      case 'refreshCampaign': {
        const c = await db.campaigns.get(String(p.localId ?? ''));
        if (!c?.remoteId) throw new WaApiException({ code: 'not_found', message: 'Campanha não está no servidor.' });
        let r: RCampaign;
        try {
          r = action === 'cancelCampaign' ? await waData.cancelCampaign({ id: c.remoteId }) : await waData.getCampaign({ id: c.remoteId });
        } catch (e) {
          if (action === 'cancelCampaign' && e instanceof WaApiException && e.code === 'conflict') r = await waData.getCampaign({ id: c.remoteId });
          else throw e;
        }
        await upsertRemoteCampaign(r);
        return r as T;
      }
      case 'data': {
        const op = p.op as WaDataAction;
        if (!DATA_ALLOWED.includes(op)) throw new WaApiException({ code: 'unknown_action', message: 'Ação desconhecida.' });
        const fn = waData[op] as (a?: unknown) => Promise<unknown>;
        const data = await fn(p.args);
        if (op.endsWith('QuickReply')) void runRemoteSync({ full: true }).catch(() => {});
        return data as T;
      }
      case 'logout': {
        await waAuth.logout();
        await patchState({ status: null, error: null });
        return undefined as T;
      }
      case 'getState':
        return (await getState()) as T;
      case 'refresh':
        await refreshStatus();
        return (await getState()) as T;
      case 'sendScheduledNow':
        return (await sendViaWaApi(String(p.id ?? ''), false)) as T;
      default: {
        if (!ALLOWED.includes(action as WaApiAction)) throw new WaApiException({ code: 'unknown_action', message: 'Ação desconhecida.' });
        const fn = waApi[action as WaApiAction] as (a?: unknown) => Promise<unknown>;
        const data = await fn(params);
        if (action === 'connect' || action === 'disconnect') await patchState({ status: data as WhatsAppSession, error: null });
        if (AFTER_STATUS.includes(action as WaApiAction)) void refreshStatus();
        return data as T;
      }
    }
  } catch (e) {
    const err = toErr(e);
    if (err.code === 'conflict' && AFTER_STATUS.includes(action as WaApiAction)) void refreshStatus();
    throw new WaApiException(err);
  }
}
