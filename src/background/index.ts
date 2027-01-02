// Service Worker (MV3): motor de agendamento, notificações, badge e ponte com o content script.
import {
  db, ensureInitialData, getSettings, promoteDue, rescheduleMessage, findByPhone, sendViaWaApi, applyRetention, computeStats,
  isWithinHours, CONTACT_STATUS, fmtTime,
  autoSendBlockedReason, nextAutoSendCandidate, recoverStuckSending,
  flushOutbox, templateVarsFor, renderTemplate,
  aiReady, aiAssist, addNote, createTask, updateTask, createContact, scheduleMessage, normalizePhone, formatPhone, syncWhatsAppContacts, rememberChat, applySync,
  type AiAction, type Contact, type NoteType,
} from '@/core';
import { automationTab } from '@/shared/tabs';
import { registerWaApiRouter, apiSendStep, refreshStatus as refreshWaApiStatus } from './waapi';
import { runRemoteSync, QUICK_REPLIES_KEY, nameKey, findRemoteContactByName, getChatIndex, waData, getAuthUser, WaApiException, type RGroup, type ROperatorNotificationKind } from '@/core';
import { webDashboardUrl } from '@/config';

registerWaApiRouter();
import { ACTIVE_CHAT_KEY, SYNC_RUN_KEY, type SyncRun, type ActiveChat, type ImportChatsResult, type LookupResult, type QuickReplyItem, type ChatActionResult, type RuntimeMessage, type TabMessage, type WidgetFeedResult } from '@/shared/messages';

const TICK = 'tick';
const DIGEST = 'daily-digest';
const WA_SYNC = 'wa-sync';

chrome.runtime.onInstalled.addListener(async () => {
  await ensureInitialData();
  await setupAlarms();
  await refreshBadge();
});
chrome.runtime.onStartup.addListener(async () => {
  await setupAlarms();
  await tick();
});

async function setupAlarms() {
  await chrome.alarms.create(TICK, { periodInMinutes: 0.5 }); // 30 s (mínimo do Chrome)
  const next = new Date();
  next.setHours(9, 0, 0, 0);
  if (next.getTime() < Date.now()) next.setDate(next.getDate() + 1);
  await chrome.alarms.create(DIGEST, { when: next.getTime(), periodInMinutes: 24 * 60 });
  await setupSyncAlarm();
}

async function setupSyncAlarm() {
  const s = await getSettings();
  await chrome.alarms.clear(WA_SYNC);
  if (s.sync.auto) await chrome.alarms.create(WA_SYNC, { delayInMinutes: 1, periodInMinutes: Math.max(10, s.sync.intervalMinutes) });
}
chrome.storage.onChanged.addListener((c, area) => {
  if (area !== 'local' || !c.settings) return;
  const wa = (x: unknown) => JSON.stringify((x as { waApi?: unknown } | undefined)?.waApi);
  if (wa(c.settings.oldValue) !== wa(c.settings.newValue)) { void refreshWaApiStatus(); }
  const a = (c.settings.oldValue as { sync?: unknown } | undefined)?.sync;
  const b = (c.settings.newValue as { sync?: unknown } | undefined)?.sync;
  if (JSON.stringify(a) !== JSON.stringify(b)) void setupSyncAlarm();
});

/** Sincronização em segundo plano: só com o WhatsApp aberto e você sem usá-lo; abre no máx. 15 conversas novas por rodada. */
async function backgroundSync(maxOpen = 15) {
  const tab = await whatsappTab();
  if (!tab?.id) return null;
  return syncWhatsAppContacts((m) => toTab<ImportChatsResult>(tab.id!, m), { maxOpen, respectIdle: true }).catch(() => null);
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === TICK) await tick();
  if (a.name === DIGEST) { await digest(); await applyRetention(); }
  if (a.name === WA_SYNC) await backgroundSync();
});

async function quiet() {
  const s = await getSettings();
  return s.quietHours.enabled && isWithinHours(new Date(), s.quietHours.start, s.quietHours.end);
}

/** Roda a cada minuto. */
async function tick() {
  const s = await getSettings();
  const isQuiet = await quiet();
  // 1) Mensagens agendadas que chegaram no horário → "Pronta para envio"
  void refreshWaApiStatus(); // sem WebSocket nesta API: status por consulta a cada ciclo
  const due = await promoteDue();
  await recoverStuckSending();
  // Logado: agendamentos vão para a fila do servidor (sincronização). Sem login: motor local (fica aguardando).
  if (s.waApi.enabled) await runRemoteSync().catch(() => {});
  else await autoSendStep();
  if (s.notifications.scheduled && !isQuiet) {
    // inclui as que ficaram prontas durante o horário silencioso e ainda não foram notificadas
    const ready = await db.scheduled.where('status').equals('ready').toArray();
    const notified = (await chrome.storage.local.get('notifiedMsgs')).notifiedMsgs as string[] | undefined ?? [];
    for (const m of ready.filter((r) => !notified.includes(r.id) || due.some((d) => d.id === r.id))) {
      const c = await db.contacts.get(m.contactId);
      if (!c) continue;
      // se o envio automático vai cuidar desta mensagem, não incomoda com notificação
      if (s.autoSend.enabled && s.waApi.enabled && (!s.autoSend.requireConsent || c.consentStatus === 'granted') && (m.attempts ?? 0) < 2) continue;
      notify(`msg:${m.id}`, `Mensagem pronta para ${c.name}`, m.content.slice(0, 120), [{ title: 'Enviar agora pela API' }, { title: 'Adiar 1 hora' }], m.priority === 'high');
      notified.push(m.id);
    }
    await chrome.storage.local.set({ notifiedMsgs: notified.slice(-500) });
  }
  // 2) Tarefas que vencem nos próximos 15 min (ou já vencidas e nunca notificadas)
  if (s.notifications.tasks && !isQuiet) {
    const limit = new Date(Date.now() + 15 * 60_000).toISOString();
    const tasks = await db.tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && !!t.dueAt && t.dueAt <= limit && !t.notifiedAt).toArray();
    for (const t of tasks) {
      const c = t.contactId ? await db.contacts.get(t.contactId) : undefined;
      const late = t.dueAt! < new Date().toISOString();
      notify(`task:${t.id}`, `${late ? 'Tarefa vencida' : 'Tarefa às ' + fmtTime(t.dueAt)}: ${t.title}`, c ? `Contato: ${c.name}` : 'Abra o painel para ver detalhes', [{ title: 'Concluir' }], t.priority === 'high');
      await db.tasks.update(t.id, { notifiedAt: new Date().toISOString() });
    }
  }
  // 3) Notificações internas do servidor (agendamentos, compras/pedidos, vendas e tarefas)
  if (s.waApi.enabled) {
    await pollOperatorNotifications(s.notifications, isQuiet);
  }
  await refreshBadge();
}

function opNotifEnabled(prefs: { appointments?: boolean; orders?: boolean; sales?: boolean; tasks?: boolean }, kind: ROperatorNotificationKind) {
  switch (kind) {
    case 'appointment': return prefs.appointments !== false;
    case 'order': return prefs.orders !== false;
    case 'sale': return prefs.sales !== false;
    case 'task': return prefs.tasks !== false;
  }
}

async function pollOperatorNotifications(
  prefs: { appointments?: boolean; orders?: boolean; sales?: boolean; tasks?: boolean },
  isQuiet: boolean,
) {
  const u = await getAuthUser();
  if (!u || u.role === 'admin') return;
  try {
    const res = await waData.listNotifications({ unread_only: true, limit: 25 });
    const stored = await chrome.storage.local.get(['notifiedOpIds', 'opNotifRoutes']);
    const notified = (stored.notifiedOpIds as string[] | undefined) ?? [];
    const routes = (stored.opNotifRoutes as Record<string, string> | undefined) ?? {};
    let changed = false;

    if (!isQuiet) {
      for (const n of [...res.items].reverse()) {
        if (notified.includes(n.id)) continue;
        if (!opNotifEnabled(prefs, n.kind)) continue;
        notify(
          `op:${n.id}`,
          n.title,
          n.message || 'Nova atualização no WA-Gerencia',
          [{ title: 'Abrir' }, { title: 'Marcar como lida' }],
          n.kind === 'order' || n.kind === 'appointment',
        );
        notified.push(n.id);
        routes[n.id] = n.route || '#/home';
        changed = true;
      }
    }

    const keptIds = notified.slice(-300);
    const keptRoutes: Record<string, string> = {};
    for (const id of keptIds) if (routes[id]) keptRoutes[id] = routes[id];
    await chrome.storage.local.set({
      unreadOpNotifs: res.unread_count,
      ...(changed ? { notifiedOpIds: keptIds, opNotifRoutes: keptRoutes } : {}),
    });
  } catch {
    // offline ou token expirado — tenta de novo no próximo tick
  }
}

// ---------- Envio automático ----------

/** Aba onde as automações rodam: a sessão dedicada (janela anônima), se existir. */
async function whatsappTab() {
  const t = await automationTab();
  return t && t.status === 'complete' && t.id != null ? t : undefined;
}


const toTab = <T>(tabId: number, m: TabMessage) =>
  new Promise<T | undefined>((res) => {
    chrome.tabs.sendMessage(tabId, m, (r) => {
      void chrome.runtime.lastError; // aba sem content script (ex.: aberta antes da instalação)
      res(r as T | undefined);
    });
  });

/** Uma mensagem por ciclo (30 s), respeitando limites e horários. */
async function autoSendStep() {
  const s = await getSettings();
  if (!s.autoSend.enabled) return;
  const cand = await nextAutoSendCandidate();
  if (!cand) return;
  const wait = async (reason: string) => {
    if (cand.message.autoWaitReason !== reason) await db.scheduled.update(cand.message.id, { autoWaitReason: reason });
  };
  const blocked = await autoSendBlockedReason();
  if (blocked) return wait(blocked);

  // Envio SOMENTE pela sua WhatsApp API (service worker). O WhatsApp Web não envia mais nada.
  if (!s.waApi.enabled) return wait('Entre na extensão com um usuário dono ou atendente — os envios saem só pelo WhatsApp da empresa (API).');
  const reason = await apiSendStep(cand.message.id);
  if (reason) {
    const cur = await db.scheduled.get(cand.message.id);
    if (cur && cur.status === 'ready' && cur.autoWaitReason !== reason) await db.scheduled.update(cand.message.id, { autoWaitReason: reason });
  }
  await refreshBadge();
}

/** Resumo diário: follow-ups atrasados e clientes sem retorno. */
async function digest() {
  const s = await getSettings();
  if (await quiet()) return;
  const [contacts, tasks, scheduled] = await Promise.all([db.contacts.toArray(), db.tasks.toArray(), db.scheduled.toArray()]);
  const st = computeStats({ contacts, tasks, scheduled, interactions: [] }, s.staleDays);
  const parts: string[] = [];
  if (s.notifications.overdueFollowUps && st.overdueFollowUps) parts.push(`${st.overdueFollowUps} follow-up(s) atrasado(s)`);
  if (s.notifications.overdueFollowUps && st.todayTasks.length) parts.push(`${st.todayTasks.length} tarefa(s) para hoje`);
  if (s.notifications.staleContacts && st.stale.length) parts.push(`${st.stale.length} cliente(s) sem contato há ${s.staleDays}+ dias`);
  if (st.readyMsgs.length) parts.push(`${st.readyMsgs.length} mensagem(ns) prontas para envio`);
  if (parts.length) notify('digest', 'Sua agenda de hoje', parts.join(' · '));
}

function notify(id: string, title: string, message: string, buttons?: { title: string }[], high = false) {
  chrome.notifications.create(id, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, buttons, priority: high ? 2 : 0, requireInteraction: high,
  });
}

async function refreshBadge() {
  const now = new Date().toISOString();
  const ready = await db.scheduled.where('status').anyOf('ready', 'sending', 'awaiting_confirmation').count();
  const overdue = await db.tasks.filter((t) => (t.status === 'pending' || t.status === 'in_progress') && !!t.dueAt && t.dueAt < now).count();
  const unreadOp = ((await chrome.storage.local.get('unreadOpNotifs')).unreadOpNotifs as number | undefined) ?? 0;
  const n = ready + overdue + unreadOp;
  await chrome.action.setBadgeText({ text: n ? String(n > 99 ? '99+' : n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: overdue || unreadOp > 0 ? '#EF4444' : '#22C55E' });
}

// ---------- sincronização completa: estado serializado (lotes e progresso chegam intercalados) ----------

let runQueue: Promise<unknown> = Promise.resolve();
function updateRun(fn: (r: SyncRun) => Promise<SyncRun>) {
  runQueue = runQueue.then(async () => {
    const cur = ((await chrome.storage.local.get(SYNC_RUN_KEY))[SYNC_RUN_KEY] as SyncRun | undefined) ?? {
      running: true, phase: 'chats', done: 0, total: 0, created: 0, updated: 0, existing: 0, noPhone: 0, startedAt: new Date().toISOString(), updatedAt: '',
    };
    const next = await fn(cur);
    await chrome.storage.local.set({ [SYNC_RUN_KEY]: { ...next, updatedAt: new Date().toISOString() } });
  }).catch(() => {});
  return runQueue;
}

// ---------- contato da conversa aberta ----------

/** Ligação nome da conversa → contato, para as próximas vezes serem instantâneas. */
async function linkName(name: string | undefined, contactId: string) {
  if (!name || /^\+?[\d\s().-]+$/.test(name)) return;
  const links = ((await chrome.storage.local.get('nameLinks')).nameLinks ?? {}) as Record<string, string>;
  if (links[name] === contactId) return;
  await chrome.storage.local.set({ nameLinks: { ...links, [name]: contactId } });
}

const remoteMiss = new Map<string, number>(); // nome → quando a API não achou (evita consultar a cada troca de conversa)

/**
 * Contato da conversa aberta. Com os IDs novos do WhatsApp (LID) o número muitas vezes não aparece,
 * então tenta, nesta ordem: número · vínculo salvo · nome/nome na agenda/nome do perfil · índice da
 * sincronização (nome → número) · agenda do celular na API.
 */
async function contactForChat(phone?: string, name?: string, opts: { remote?: boolean } = {}): Promise<Contact | undefined> {
  if (phone) { const c = await findByPhone(phone); if (c) return c; }
  if (!name) return undefined;
  const links = ((await chrome.storage.local.get('nameLinks')).nameLinks ?? {}) as Record<string, string>;
  if (links[name]) { const c = await db.contacts.get(links[name]); if (c) return c; }
  const key = nameKey(name);
  if (key) {
    const hits = await db.contacts.filter((x) => [x.name, x.whatsappName, x.pushName].some((n) => !!n && nameKey(n) === key)).toArray();
    const phones = new Set(hits.map((h) => normalizePhone(h.phone)));
    if (hits.length && phones.size === 1) { await linkName(name, hits[0].id); return hits[0]; } // vários números com o mesmo nome: não adivinha
  }
  const indexed = (await getChatIndex())[name];
  if (indexed) { const c = await findByPhone(indexed); if (c) { await linkName(name, c.id); return c; } }
  if (opts.remote === false) return undefined;
  const missAt = remoteMiss.get(key);
  if (missAt && Date.now() - missAt < 5 * 60_000) return undefined;
  const r = await findRemoteContactByName(name);
  if (r) { remoteMiss.delete(key); await linkName(name, r.id); return r; }
  remoteMiss.set(key, Date.now());
  return undefined;
}

/** Número conhecido para o nome da conversa (índice da sincronização), mesmo sem contato no CRM. */
async function phoneForName(name?: string) {
  return name ? (await getChatIndex())[name] : undefined;
}

/** Para nota/agendamento/tarefa: usa o contato existente ou cadastra automaticamente quando o número é conhecido. */
async function contactForChatOrCreate(phone?: string, name?: string): Promise<{ contact: Contact; created: boolean }> {
  const c = await contactForChat(phone, name);
  if (c) { if (phone) await linkName(name, c.id); return { contact: c, created: false }; }
  const ph = phone ?? (await phoneForName(name));
  if (!ph) throw new NeedPhone();
  const contact = await createContact({ name: name && !/^\+?[\d\s().-]+$/.test(name) ? name : formatPhone(normalizePhone(ph)), phone: ph, source: 'WhatsApp' });
  await linkName(name, contact.id);
  return { contact, created: true };
}

// ---------- grupos (agendamento pela fila do servidor) ----------

let groupsCache: { at: number; items: RGroup[] } | null = null;

/** Grupo da conversa aberta, achado pelo nome na lista de grupos do WhatsApp conectado à API. */
async function groupForChat(name?: string): Promise<RGroup> {
  const u = await getAuthUser();
  if (!u) throw new Error('Entre na extensão (login) para agendar mensagens para grupos.');
  if (u.role === 'admin') throw new Error('O administrador não tem WhatsApp. Entre com um usuário dono ou atendente.');
  if (!name) throw new Error('Não consegui ler o nome deste grupo.');
  const key = nameKey(name);
  const find = (items: RGroup[]) => items.filter((g) => nameKey(g.name) === key);
  let hits = groupsCache && Date.now() - groupsCache.at < 60_000 ? find(groupsCache.items) : [];
  if (!hits.length) {
    try {
      groupsCache = { at: Date.now(), items: await waData.listGroups() };
    } catch (e) {
      if (e instanceof WaApiException && e.code === 'conflict') throw new Error('O WhatsApp da empresa está desconectado — conecte na tela WhatsApp para agendar em grupos.');
      throw e;
    }
    hits = find(groupsCache.items);
  }
  if (!hits.length) throw new Error(`O WhatsApp conectado à API não participa de um grupo chamado “${name}”. Se este WhatsApp Web for de outro número, agende pelo painel (Agenda › Agendar para grupo).`);
  if (hits.length > 1) throw new Error(`Há ${hits.length} grupos chamados “${name}”. Agende pelo painel (Agenda › Agendar para grupo) e escolha o certo.`);
  if (!hits[0].can_send) throw new Error('Só administradores podem enviar mensagens neste grupo.');
  return hits[0];
}

class NeedPhone extends Error {
  code = 'need_phone' as const;
  constructor() { super('O WhatsApp não mostrou o número desta conversa e não achei este nome nos seus contatos. Informe o número abaixo.'); }
}
const actionError = (e: unknown): ChatActionResult => ({ ok: false, error: (e as Error).message, code: e instanceof NeedPhone ? 'need_phone' : undefined });

const dashboardUrl = (hash = '') => webDashboardUrl(hash);

chrome.notifications.onClicked.addListener(async (id) => {
  chrome.notifications.clear(id);
  const [kind, ref] = id.split(':');
  if (kind === 'op' && ref) {
    const routes = ((await chrome.storage.local.get('opNotifRoutes')).opNotifRoutes as Record<string, string> | undefined) ?? {};
    const target = routes[ref] || '#/home';
    await waData.markNotificationRead({ id: ref }).catch(() => {});
    const cur = ((await chrome.storage.local.get('unreadOpNotifs')).unreadOpNotifs as number | undefined) ?? 0;
    await chrome.storage.local.set({ unreadOpNotifs: Math.max(0, cur - 1) });
    await refreshBadge();
    await chrome.tabs.create({ url: dashboardUrl(target) });
  } else if (kind === 'task') {
    const t = await db.tasks.get(ref);
    await chrome.tabs.create({ url: dashboardUrl(t?.contactId ? `#/contacts/${t.contactId}` : '#/tasks') });
  } else if (kind === 'msg') {
    const m = await db.scheduled.get(ref);
    await chrome.tabs.create({ url: dashboardUrl(m ? `#/agenda?c=${m.contactId}` : '#/agenda') });
  } else await chrome.tabs.create({ url: dashboardUrl('#/home') });
});

chrome.notifications.onButtonClicked.addListener(async (id, btn) => {
  chrome.notifications.clear(id);
  const [kind, ref] = id.split(':');
  try {
    if (kind === 'op' && ref) {
      await waData.markNotificationRead({ id: ref }).catch(() => {});
      const cur = ((await chrome.storage.local.get('unreadOpNotifs')).unreadOpNotifs as number | undefined) ?? 0;
      await chrome.storage.local.set({ unreadOpNotifs: Math.max(0, cur - 1) });
      if (btn === 0) {
        const routes = ((await chrome.storage.local.get('opNotifRoutes')).opNotifRoutes as Record<string, string> | undefined) ?? {};
        await chrome.tabs.create({ url: dashboardUrl(routes[ref] || '#/home') });
      }
    }
    if (kind === 'msg' && btn === 0) await sendViaWaApi(ref, false);
    if (kind === 'msg' && btn === 1) await rescheduleMessage(ref, new Date(Date.now() + 3_600_000).toISOString());
    if (kind === 'task' && btn === 0) await db.tasks.update(ref, { status: 'done', completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  } catch (e) {
    notify(`err:${Date.now()}`, 'Não foi possível concluir a ação', (e as Error).message);
  }
  await refreshBadge();
});

chrome.commands.onCommand.addListener((cmd) => {
  if (cmd === 'open-dashboard') chrome.tabs.create({ url: dashboardUrl() });
});

// Side panel disponível em qualquer aba; no WhatsApp Web ele mostra o contexto da conversa.
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false }).catch(() => {});

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, sender, reply) => {
  (async () => {
    switch (msg.type) {
      case 'WA_CHAT_CHANGED': {
        const chat: ActiveChat = { ...msg.chat, tabId: sender.tab?.id };
        await chrome.storage.session.set({ [ACTIVE_CHAT_KEY]: chat });
        await rememberChat(chat.name, chat.phone);
        reply({ ok: true });
        break;
      }
      case 'OPEN_SIDE_PANEL': {
        if (sender.tab?.windowId != null) await chrome.sidePanel.open({ windowId: sender.tab.windowId });
        reply({ ok: true });
        break;
      }
      case 'LOOKUP_PHONE': {
        const c = await contactForChat(msg.phone, msg.name);
        if (!c) return reply({ found: false } satisfies LookupResult);
        const tags = (await db.tags.bulkGet(c.tagIds)).filter(Boolean).map((t) => ({ name: t!.name, color: t!.color }));
        const open = await db.tasks.where('contactId').equals(c.id).filter((t) => t.status === 'pending' || t.status === 'in_progress').toArray();
        // aviso de prazo: vencidas ou que vencem dentro da antecedência configurada
        const lead = (await getSettings()).notifications.taskBadgeMinutes ?? 60;
        const now = Date.now();
        const urgent = lead > 0
          ? open.filter((t) => t.dueAt && new Date(t.dueAt).getTime() - now <= lead * 60_000).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))
          : [];
        const taskAlert = urgent.length
          ? { title: urgent[0].title, dueAt: urgent[0].dueAt!, overdue: new Date(urgent[0].dueAt!).getTime() < now, more: urgent.length - 1 }
          : undefined;
        reply({ found: true, name: c.name, status: CONTACT_STATUS[c.status].label, tags, openTasks: open.length, taskAlert, optedOut: c.consentStatus === 'opted_out' || c.blocked } satisfies LookupResult);
        break;
      }
      case 'FLUSH_OUTBOX':
        await flushOutbox();
        reply({ ok: true });
        break;
      case 'QUICK_REPLIES': {
        const c = await contactForChat(msg.phone, msg.name, { remote: false });
        const vars = await templateVarsFor(c);
        // respostas rápidas da equipe (API) primeiro, depois os templates
        const api = (((await chrome.storage.local.get(QUICK_REPLIES_KEY))[QUICK_REPLIES_KEY] ?? []) as { id: string; shortcut: string; content: string }[])
          .map((q) => ({ id: `qr:${q.id}`, name: q.shortcut, favorite: true, text: renderTemplate(q.content, vars) }));
        const items: QuickReplyItem[] = [...api, ...(await db.templates.toArray())
          .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.usageCount - a.usageCount || a.name.localeCompare(b.name))
          .map((t) => ({ id: t.id, name: t.name, favorite: t.favorite, text: renderTemplate(t.content, vars) }))];
        reply({ items });
        break;
      }
      case 'SYNC_PROGRESS':
        await updateRun(async (r) => ({ ...r, ...msg.progress, ...(msg.progress.phase === 'done' ? { finishedAt: new Date().toISOString() } : {}) }));
        reply({ ok: true });
        break;
      case 'SYNC_BATCH':
        await updateRun(async (r) => {
          const s = await applySync(msg.chats);
          return { ...r, created: r.created + s.created, updated: r.updated + s.updated, existing: r.existing + s.existing, noPhone: r.noPhone + s.noPhone };
        });
        reply({ ok: true });
        break;
      case 'SYNC_NOW':
        reply(await backgroundSync(50));
        break;
      case 'AI_STATUS':
        reply({ ready: await aiReady() });
        break;
      case 'AI_ASSIST': {
        try {
          const c = await contactForChat(msg.phone, msg.name);
          const text = await aiAssist({ action: msg.input.action as AiAction, text: msg.input.text, instruction: msg.input.instruction, conversation: msg.input.conversation, contactId: c?.id });
          reply({ ok: true, text });
        } catch (e) { reply({ ok: false, error: (e as Error).message }); }
        break;
      }
      case 'CHAT_SCHEDULE': {
        try {
          const { contact, created } = await contactForChatOrCreate(msg.phone, msg.name);
          await scheduleMessage({ contactId: contact.id, content: msg.text, scheduledAt: msg.at, recurrence: msg.recurrence });
          reply({ ok: true, created });
        } catch (e) { reply(actionError(e)); }
        break;
      }
      case 'CHAT_SCHEDULE_GROUP': {
        try {
          if (/\{\{\s*[\w.]+\s*\}\}/.test(msg.text)) throw new Error('Mensagens para grupos não aceitam variáveis como {{nome}}.');
          const g = await groupForChat(msg.name);
          await waData.createGroupSchedule({ group_jid: g.jid, text: msg.text, send_at: msg.at, recurrence: msg.recurrence && { ...msg.recurrence, anchor: msg.at } });
          reply({ ok: true, text: g.name } satisfies ChatActionResult);
        } catch (e) {
          if (e instanceof WaApiException && e.code === 'not_found') groupsCache = null; // saiu do grupo: relê na próxima
          reply({ ok: false, error: (e as Error).message } satisfies ChatActionResult);
        }
        break;
      }
      case 'CHAT_CATALOG_ITEMS': {
        try {
          const items = await waData.listCatalog();
          reply({ items });
        } catch {
          reply({ items: [] });
        }
        break;
      }
      case 'CHAT_APPOINTMENT': {
        try {
          const u = await getAuthUser();
          if (!u) throw new Error('Entre na extensão (login) para agendar serviços.');
          if (u.role === 'admin') throw new Error('O administrador não possui agenda de serviços. Entre com um usuário dono ou atendente.');
          const { contact, created } = await contactForChatOrCreate(msg.phone, msg.name);
          let remoteId = contact.remoteId;
          if (!remoteId) {
            const digits = normalizePhone(contact.phone);
            const found = await waData.listContacts({ search: digits, limit: 10 });
            const exact = found.items.find((x) => normalizePhone(x.phone) === digits);
            if (exact) remoteId = exact.id;
            else remoteId = (await waData.createContact({ phone: digits, name: contact.name })).id;
            await db.contacts.update(contact.id, { remoteId });
          }
          const saved = await waData.createAppointment({
            contact_id: remoteId,
            catalog_item_id: msg.catalogItemId,
            service_name: msg.serviceName,
            notes: msg.notes,
            starts_at: msg.startsAt,
            duration_minutes: msg.durationMinutes,
            reminder: msg.reminder?.enabled
              ? {
                  enabled: true,
                  ...(msg.reminder.minutesBefore !== undefined ? { minutes_before: msg.reminder.minutesBefore } : {}),
                  ...(msg.reminder.sendAt ? { send_at: msg.reminder.sendAt } : {}),
                  ...(msg.reminder.text ? { text: msg.reminder.text } : {}),
                }
              : { enabled: false },
          });
          reply({ ok: true, created, text: saved.service_name } satisfies ChatActionResult);
        } catch (e) { reply(actionError(e)); }
        break;
      }
      case 'CHAT_NOTE': {
        try {
          const { contact, created } = await contactForChatOrCreate(msg.phone, msg.name);
          await addNote(contact.id, msg.content, msg.noteType as NoteType);
          reply({ ok: true, created });
        } catch (e) { reply(actionError(e)); }
        break;
      }
      case 'CHAT_TASK': {
        try {
          const { contact, created } = await contactForChatOrCreate(msg.phone, msg.name);
          await createTask({ title: msg.title, description: msg.description, dueAt: msg.dueAt, priority: msg.priority, status: msg.status, columnId: msg.columnId, contactId: contact.id, value: msg.value, paymentMethod: msg.paymentMethod, category: msg.category });
          reply({ ok: true, created });
        } catch (e) { reply(actionError(e)); }
        break;
      }
      case 'CHAT_TASKS': {
        const c = await contactForChat(msg.phone, msg.name, { remote: false });
        const items = c ? (await db.tasks.where('contactId').equals(c.id).toArray())
          .filter((t) => t.status === 'pending' || t.status === 'in_progress')
          .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
          .map((t) => ({ id: t.id, title: t.title, dueAt: t.dueAt, priority: t.priority, status: t.status })) : [];
        reply({ items });
        break;
      }
      case 'CHAT_TASK_STATUS': {
        try { await updateTask(msg.id, { status: msg.status }); reply({ ok: true }); } catch (e) { reply({ ok: false, error: (e as Error).message }); }
        break;
      }
      case 'OPEN_DASHBOARD':
        await chrome.tabs.create({ url: dashboardUrl(msg.hash) });
        reply({ ok: true });
        break;
      case 'WIDGET_FEED': {
        const u = await getAuthUser();
        const loggedIn = !!u && u.role !== 'admin';
        const contactsMap = new Map((await db.contacts.toArray()).map((c) => [c.id, c.name]));
        const openTasks = (await db.tasks.toArray())
          .filter((t) => t.status === 'pending' || t.status === 'in_progress')
          .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
          .slice(0, 30)
          .map((t) => ({
            id: t.id,
            title: t.title,
            contactName: t.contactId ? contactsMap.get(t.contactId) : undefined,
            dueAt: t.dueAt,
            priority: t.priority,
            status: t.status,
            value: t.value,
          }));

        let notifications: WidgetFeedResult['notifications'] = [];
        let unreadCount = 0;
        let appointments: WidgetFeedResult['appointments'] = [];
        let orders: WidgetFeedResult['orders'] = [];

        if (loggedIn) {
          const from = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
          const [notifRes, apptRes, ordRes] = await Promise.allSettled([
            waData.listNotifications({ limit: 40 }),
            waData.listAppointments({ from, limit: 25 }),
            waData.listOrders({ limit: 25 }),
          ]);
          if (notifRes.status === 'fulfilled') {
            unreadCount = notifRes.value.unread_count;
            notifications = notifRes.value.items.map((n) => ({
              id: n.id,
              kind: n.kind,
              title: n.title,
              message: n.message,
              route: n.route,
              contactName: n.contact_name,
              amountCents: n.amount_cents,
              read: n.read,
              createdAt: n.created_at,
            }));
            await chrome.storage.local.set({ unreadOpNotifs: unreadCount });
            void refreshBadge();
          }
          if (apptRes.status === 'fulfilled') {
            appointments = apptRes.value.items.map((a) => ({
              id: a.id,
              contactName: a.contact_name,
              serviceName: a.service_name,
              professionalName: a.professional_name,
              startsAt: a.starts_at,
              status: a.status,
              priceCents: a.price_cents,
            }));
          }
          if (ordRes.status === 'fulfilled') {
            orders = ordRes.value.items.map((o) => ({
              id: o.id,
              code: o.code,
              customerName: o.customer_name,
              totalCents: o.total_cents,
              status: o.status,
              paymentStatus: o.payment_status,
              itemsCount: o.items?.length ?? 0,
              createdAt: o.created_at,
            }));
          }
        }
        reply({ loggedIn, unreadCount, notifications, tasks: openTasks, appointments, orders } satisfies WidgetFeedResult);
        break;
      }
      case 'WIDGET_MARK_READ': {
        try {
          if (msg.id) {
            await waData.markNotificationRead({ id: msg.id });
          } else {
            await waData.markAllNotificationsRead(msg.kind ? { kind: msg.kind } : {});
          }
          const cnt = await waData.unreadNotificationsCount().catch(() => null);
          if (cnt) {
            await chrome.storage.local.set({ unreadOpNotifs: cnt.unread_count });
            await refreshBadge();
          }
          reply({ ok: true, unreadCount: cnt?.unread_count });
        } catch {
          reply({ ok: false });
        }
        break;
      }
      case 'WIDGET_COMPLETE_TASK': {
        try {
          await updateTask(msg.id, { status: 'done' });
          await refreshBadge();
          reply({ ok: true });
        } catch (e) {
          reply({ ok: false, error: (e as Error).message });
        }
        break;
      }
    }
  })();
  return true; // resposta assíncrona
});
