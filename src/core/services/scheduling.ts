import { db } from '../storage/db';
import type { Contact, Priority, Recurrence, ScheduledMessage } from '../domain/types';
import { getSettings } from '../storage/settings';
import { isWithinHours, nowISO, startOfDay, uid } from '../utils';
import { DomainError } from './contacts';
import { nextOccurrence } from './recurrence';
import { logInteraction } from './log';
import { markTemplateUsed, syncNextFollowUp } from './entities';
import { messaging } from '../integrations/messaging';
import { waApi, WaApiException, type SentMessage } from '../integrations/waapi';

export const PENDING_STATUSES: ScheduledMessage['status'][] = ['scheduled', 'sending', 'awaiting_confirmation', 'ready', 'paused'];

/** Regras de compliance: quem pode receber mensagem. */
export function contactBlockReason(c: Contact): string | null {
  if (c.blocked) return 'Contato está na lista de bloqueados.';
  if (c.consentStatus === 'opted_out') return 'Contato pediu para não ser contatado (opt-out).';
  return null;
}

export interface ScheduleInput {
  contactId: string;
  content: string;
  scheduledAt: string;
  priority?: Priority;
  templateId?: string;
  sequenceId?: string;
  /** Repetição; a data original é o próprio scheduledAt. */
  recurrence?: Omit<Recurrence, 'anchor'>;
}

function checkUntil(until: string | undefined, scheduledAt: string) {
  if (until && until < scheduledAt) throw new DomainError('O fim da repetição precisa ser depois do primeiro envio.');
}

export interface ScheduleWarning {
  outsideBusinessHours: boolean;
  inQuietHours: boolean;
}

export async function checkScheduleWindow(iso: string): Promise<ScheduleWarning> {
  const s = await getSettings();
  const d = new Date(iso);
  const outside =
    !s.businessHours.days.includes(d.getDay()) || !isWithinHours(d, s.businessHours.start, s.businessHours.end);
  const quiet = s.quietHours.enabled && isWithinHours(d, s.quietHours.start, s.quietHours.end);
  return { outsideBusinessHours: outside, inQuietHours: quiet };
}

export async function scheduleMessage(input: ScheduleInput): Promise<ScheduledMessage> {
  const c = await db.contacts.get(input.contactId);
  if (!c) throw new DomainError('Selecione um contato.');
  const block = contactBlockReason(c);
  if (block) throw new DomainError(block);
  if (!input.content.trim()) throw new DomainError('A mensagem está vazia.');
  if (/\{\{\s*\w+\s*\}\}/.test(input.content)) throw new DomainError('Preencha todas as variáveis {{...}} antes de agendar.');
  if (!input.scheduledAt) throw new DomainError('Defina data e horário.');
  checkUntil(input.recurrence?.until, input.scheduledAt);
  const now = nowISO();
  const m: ScheduledMessage = {
    id: uid(),
    contactId: c.id,
    content: input.content.trim(),
    scheduledAt: input.scheduledAt,
    templateId: input.templateId,
    sequenceId: input.sequenceId,
    priority: input.priority ?? 'medium',
    ...(input.recurrence ? { recurrence: { ...input.recurrence, anchor: input.scheduledAt } } : {}),
    status: new Date(input.scheduledAt) <= new Date() ? 'ready' : 'scheduled',
    createdAt: now,
    updatedAt: now,
  };
  await db.scheduled.add(m);
  if (input.templateId) await markTemplateUsed(input.templateId);
  await logInteraction(c.id, 'message_scheduled', `Mensagem agendada para ${new Date(m.scheduledAt).toLocaleString('pt-BR')}`, { scheduledId: m.id });
  await syncNextFollowUp(c.id);
  return m;
}

/** Agenda a mesma mensagem (já renderizada por contato) para vários contatos com intervalo entre elas. */
export async function scheduleBatch(
  items: { contactId: string; content: string }[],
  firstAt: string,
  intervalMinutes: number,
  priority: Priority,
  templateId?: string,
) {
  const s = await getSettings();
  if (items.length > s.sending.dailyLimit)
    throw new DomainError(`Limite diário configurado: ${s.sending.dailyLimit} mensagens. Reduza a seleção.`);
  const minGap = Math.max(intervalMinutes, Math.ceil(s.sending.minIntervalSeconds / 60));
  const results: { ok: number; skipped: string[] } = { ok: 0, skipped: [] };
  let t = new Date(firstAt).getTime();
  for (const it of items) {
    try {
      await scheduleMessage({ contactId: it.contactId, content: it.content, scheduledAt: new Date(t).toISOString(), priority, templateId });
      results.ok++;
      t += minGap * 60_000;
    } catch (e) {
      const c = await db.contacts.get(it.contactId);
      results.skipped.push(`${c?.name ?? it.contactId}: ${(e as Error).message}`);
    }
  }
  return results;
}

async function setStatus(id: string, status: ScheduledMessage['status'], extra: Partial<ScheduledMessage> = {}) {
  const m = await db.scheduled.get(id);
  if (!m) throw new DomainError('Agendamento não encontrado.');
  await db.scheduled.update(id, { status, updatedAt: nowISO(), ...extra });
  await syncNextFollowUp(m.contactId);
  return m;
}

export async function cancelScheduled(id: string) {
  const m = await setStatus(id, 'cancelled');
  await logInteraction(m.contactId, 'message_cancelled', 'Agendamento cancelado');
}
export const pauseScheduled = (id: string) => setStatus(id, 'paused');
export async function resumeScheduled(id: string) {
  const m = await db.scheduled.get(id);
  if (!m) return;
  // repetição pausada além do horário: retoma na próxima data, sem mandar a atrasada
  const next = m.recurrence && new Date(m.scheduledAt) <= new Date() ? nextOccurrence(m.recurrence, new Date()) : undefined;
  if (next) return void (await setStatus(id, 'scheduled', { scheduledAt: next }));
  await setStatus(id, new Date(m.scheduledAt) <= new Date() ? 'ready' : 'scheduled');
}
/**
 * recurrence: undefined mantém a repetição como está (muda só esta ocorrência), null remove,
 * objeto troca a repetição e passa a contar a partir de scheduledAt.
 */
export async function rescheduleMessage(id: string, scheduledAt: string, content?: string, recurrence?: Omit<Recurrence, 'anchor'> | null) {
  if (recurrence) checkUntil(recurrence.until, scheduledAt);
  await setStatus(id, new Date(scheduledAt) <= new Date() ? 'ready' : 'scheduled', {
    scheduledAt,
    ...(content ? { content } : {}),
    ...(recurrence === undefined ? {} : { recurrence: recurrence ? { ...recurrence, anchor: scheduledAt } : undefined }),
    failureReason: undefined,
    attempts: 0,
  });
}

/** Pula esta ocorrência: a mensagem passa para a próxima data da repetição. */
export async function skipOccurrence(id: string) {
  const m = await db.scheduled.get(id);
  if (!m?.recurrence) throw new DomainError('Este agendamento não se repete.');
  const next = nextOccurrence(m.recurrence, new Date(Math.max(Date.now(), new Date(m.scheduledAt).getTime())));
  if (!next) throw new DomainError('Esta é a última ocorrência. Use “Cancelar” para não enviar.');
  await rescheduleMessage(id, next);
}

/**
 * Cria a próxima ocorrência de uma mensagem que terminou FORA da fila do servidor (“Enviar agora”,
 * envio assistido). As que terminam na fila do servidor são repetidas pela própria API.
 */
async function advanceRecurrence(id: string) {
  await db.transaction('rw', db.scheduled, async () => {
    const m = await db.scheduled.get(id);
    if (!m?.recurrence || m.remoteId || m.recurrenceAdvanced) return;
    await db.scheduled.update(id, { recurrenceAdvanced: true });
    const next = nextOccurrence(m.recurrence, new Date(Math.max(Date.now(), new Date(m.scheduledAt).getTime())));
    if (!next) return;
    const now = nowISO();
    await db.scheduled.add({
      id: uid(), contactId: m.contactId, content: m.content, scheduledAt: next, templateId: m.templateId, priority: m.priority,
      status: 'scheduled', recurrence: m.recurrence, createdAt: now, updatedAt: now,
    });
  });
}

/** Quantas mensagens foram marcadas como enviadas hoje (para respeitar o limite diário). */
export async function sentToday() {
  const since = startOfDay().toISOString();
  return db.scheduled.where('status').equals('sent').filter((m) => (m.sentAt ?? '') >= since).count();
}

/**
 * Abre a conversa com a mensagem preenchida (envio assistido) e marca "aguardando confirmação".
 * O usuário confirma no painel depois de apertar Enter no WhatsApp.
 */
export async function openForSending(id: string) {
  const m = await db.scheduled.get(id);
  if (!m) throw new DomainError('Agendamento não encontrado.');
  const c = await db.contacts.get(m.contactId);
  if (!c) throw new DomainError('Contato não encontrado.');
  const block = contactBlockReason(c);
  if (block) {
    await setStatus(id, 'failed', { failureReason: block });
    throw new DomainError(block);
  }
  const s = await getSettings();
  if ((await sentToday()) >= s.sending.dailyLimit) throw new DomainError('Limite diário de envios atingido.');
  const lastSent = await db.scheduled.where('status').equals('sent').reverse().sortBy('sentAt');
  const last = lastSent[0]?.sentAt;
  if (last && Date.now() - new Date(last).getTime() < s.sending.minIntervalSeconds * 1000)
    throw new DomainError(`Aguarde ${s.sending.minIntervalSeconds}s entre envios.`);
  const r = await messaging.send({ contact: c, text: m.content });
  if (!r.ok) {
    await setStatus(id, 'failed', { failureReason: r.reason });
    throw new DomainError(r.reason);
  }
  await setStatus(id, 'awaiting_confirmation');
}

export async function confirmSent(id: string) {
  const m = await setStatus(id, 'sent', { sentAt: nowISO() });
  await db.contacts.update(m.contactId, { lastInteractionAt: nowISO() });
  await logInteraction(m.contactId, 'message_sent', `Mensagem enviada: ${m.content.slice(0, 80)}`);
  await advanceRecurrence(id);
  await syncNextFollowUp(m.contactId);
}

/** Chamado pelo background: move agendadas vencidas para "pronta para envio". */
export async function promoteDue(): Promise<ScheduledMessage[]> {
  const now = nowISO();
  // mensagens na fila do servidor seguem o status de lá
  const due = await db.scheduled.where('status').equals('scheduled').filter((m) => m.scheduledAt <= now && !m.remoteId).toArray();
  for (const m of due) {
    const c = await db.contacts.get(m.contactId);
    const block = c ? contactBlockReason(c) : 'Contato excluído';
    await db.scheduled.update(m.id, block ? { status: 'failed', failureReason: block, updatedAt: now } : { status: 'ready', updatedAt: now });
  }
  return due;
}

// ======================= Envio automático (opt-in) =======================

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 } as const;
export const MAX_AUTO_ATTEMPTS = 2;

/** Por que o envio automático não pode rodar agora (ou null se pode). */
export async function autoSendBlockedReason(now = new Date()): Promise<string | null> {
  const s = await getSettings();
  if (!s.autoSend.enabled) return 'Envio automático desligado.';
  if (s.quietHours.enabled && isWithinHours(now, s.quietHours.start, s.quietHours.end)) return 'Horário silencioso.';
  if (s.autoSend.onlyBusinessHours && (!s.businessHours.days.includes(now.getDay()) || !isWithinHours(now, s.businessHours.start, s.businessHours.end)))
    return 'Fora do horário comercial.';
  if ((await sentToday()) >= s.sending.dailyLimit) return 'Limite diário atingido.';
  const sent = await db.scheduled.where('status').equals('sent').toArray();
  const last = sent.map((m) => m.sentAt ?? '').sort().pop();
  if (last && now.getTime() - new Date(last).getTime() < s.sending.minIntervalSeconds * 1000) return 'Aguardando intervalo mínimo.';
  if ((await db.scheduled.where('status').equals('sending').count()) > 0) return 'Outro envio em andamento.';
  return null;
}

/** Próxima mensagem "pronta" elegível para envio automático (prioridade alta primeiro, depois a mais antiga). */
export async function nextAutoSendCandidate(): Promise<{ message: ScheduledMessage; contact: Contact } | null> {
  const s = await getSettings();
  const ready = await db.scheduled.where('status').equals('ready').toArray();
  ready.sort((a, b) => PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.scheduledAt.localeCompare(b.scheduledAt));
  for (const m of ready) {
    if ((m.attempts ?? 0) >= MAX_AUTO_ATTEMPTS) continue; // fica para envio manual
    const c = await db.contacts.get(m.contactId);
    if (!c) continue;
    const block = contactBlockReason(c);
    if (block) {
      await setStatus(m.id, 'failed', { failureReason: block });
      continue;
    }
    if (s.autoSend.requireConsent && c.consentStatus !== 'granted') continue; // fica "pronta" para envio manual
    return { message: m, contact: c };
  }
  return null;
}

export async function markSending(id: string) {
  const m = await db.scheduled.get(id);
  await db.scheduled.update(id, { status: 'sending', attempts: (m?.attempts ?? 0) + 1, sendingStartedAt: nowISO(), updatedAt: nowISO() });
}

export async function finishAutoSend(id: string, ok: boolean, reason?: string) {
  const m = await db.scheduled.get(id);
  if (!m || m.status !== 'sending') return;
  if (ok) {
    await db.scheduled.update(id, { status: 'sent', sentAt: nowISO(), autoSent: true, failureReason: undefined, autoWaitReason: undefined, updatedAt: nowISO() });
    await db.contacts.update(m.contactId, { lastInteractionAt: nowISO() });
    await logInteraction(m.contactId, 'message_sent', `Mensagem enviada automaticamente: ${m.content.slice(0, 80)}`, { scheduledId: id, auto: true });
    await advanceRecurrence(id);
  } else {
    const giveUp = (m.attempts ?? 1) >= MAX_AUTO_ATTEMPTS;
    // Após as tentativas, volta para "pronta" (envio manual) — não some da fila.
    await db.scheduled.update(id, { status: 'ready', failureReason: `${reason ?? 'Falha no envio automático'}${giveUp ? ' · envie manualmente' : ''}`, updatedAt: nowISO() });
    await logInteraction(m.contactId, 'message_failed', `Falha no envio automático: ${reason ?? 'erro'}`, { scheduledId: id, reason });
  }
  await syncNextFollowUp(m.contactId);
}

/** Envio travado (aba fechada, recarregada etc.) há mais de 3 min volta para a fila. */
export async function recoverStuckSending() {
  const limit = new Date(Date.now() - 3 * 60_000).toISOString();
  const stuck = await db.scheduled.where('status').equals('sending').filter((m) => (m.sendingStartedAt ?? '') < limit).toArray();
  for (const m of stuck) await finishAutoSend(m.id, false, 'Tempo esgotado ao enviar');
}

/** Por que ESTA mensagem não vai sair sozinha (null = elegível). Usado na interface. */
export function autoSendSkipReason(m: ScheduledMessage, c: Contact | undefined, s: import('../domain/types').Settings): string | null {
  if (!s.autoSend.enabled) return null;
  if (!c) return 'Contato excluído.';
  const block = contactBlockReason(c);
  if (block) return block;
  if ((m.attempts ?? 0) >= MAX_AUTO_ATTEMPTS) return 'O envio automático falhou 2 vezes — envie manualmente.';
  if (s.autoSend.requireConsent && c.consentStatus !== 'granted')
    return 'Não sai sozinha: o contato não está com consentimento “Autorizado”. Mude na ficha do contato ou desligue essa exigência em Configurações › Envio automático.';
  return null;
}


// ======================= Envio pela API wa-gerencia =======================

export type WaApiSendOutcome =
  | { result: 'sent'; message: SentMessage }
  | { result: 'retry_later'; retryAfter: number; reason: string } // 429: volta para a fila
  | { result: 'not_sent'; reason: string } // nada foi enviado (desconectado, sessão, permissão): fica na fila
  | { result: 'failed'; reason: string }; // erro definitivo ou envio não confirmado: NÃO reenviar sozinho

async function markSentFromApi(id: string, msg: SentMessage, auto: boolean) {
  const m = await db.scheduled.get(id);
  if (!m) return;
  await db.scheduled.update(id, {
    status: 'sent', sentAt: nowISO(), autoSent: auto, externalId: msg.id, deliveryStatus: 'sent',
    failureReason: undefined, autoWaitReason: undefined, updatedAt: nowISO(),
  });
  await db.contacts.update(m.contactId, { lastInteractionAt: nowISO() });
  const to = msg.to ? ` (para ${msg.to})` : '';
  await logInteraction(m.contactId, 'message_sent', `${auto ? 'Mensagem enviada automaticamente' : 'Mensagem enviada'} pela API${to}: ${m.content.slice(0, 80)}`, { scheduledId: id, messageId: msg.id, via: 'api' });
  if (m.templateId) await markTemplateUsed(m.templateId);
  await advanceRecurrence(id);
}

/** Envia AGORA uma mensagem agendada pela API. Nunca reenvia sozinho após erro ou tempo esgotado. */
export async function sendViaWaApi(id: string, auto = true): Promise<WaApiSendOutcome> {
  const m = await db.scheduled.get(id);
  if (!m) return { result: 'failed', reason: 'Agendamento não encontrado.' };
  const c = await db.contacts.get(m.contactId);
  if (!c) { await setStatus(id, 'failed', { failureReason: 'Contato não encontrado.' }); return { result: 'failed', reason: 'Contato não encontrado.' }; }
  const block = contactBlockReason(c);
  if (block) { await setStatus(id, 'failed', { failureReason: block }); return { result: 'failed', reason: block }; }
  // Está na fila do servidor: tira de lá antes de enviar agora (evita mensagem duplicada)
  if (m.remoteId && (m.remoteStatus === 'pending' || m.remoteStatus === 'processing')) {
    try {
      await waApi.cancelRemoteSchedule(m.remoteId);
    } catch (e) {
      const x = e as WaApiException;
      if (x.code === 'conflict') return { result: 'not_sent', reason: 'O servidor já está enviando esta mensagem — aguarde o status atualizar.' };
      if (x.code !== 'not_found') return { result: 'not_sent', reason: x.message };
    }
    await db.scheduled.update(id, { remoteId: undefined, remoteStatus: undefined, dirty: 0 });
  }
  const prevAttempts = m.attempts ?? 0;
  await markSending(id);
  const backToQueue = async (reason: string) => {
    await db.scheduled.update(id, { status: 'ready', sendingStartedAt: undefined, attempts: prevAttempts, autoWaitReason: reason, updatedAt: nowISO() });
  };
  const fail = async (reason: string): Promise<WaApiSendOutcome> => {
    await setStatus(id, 'failed', { failureReason: reason, sendingStartedAt: undefined, autoWaitReason: undefined });
    await logInteraction(m.contactId, 'message_failed', `Falha no envio pela API: ${reason}`, { scheduledId: id });
    await advanceRecurrence(id);
    return { result: 'failed', reason };
  };
  try {
    const sent = await waApi.sendText({ to: c.phone, text: m.content });
    await markSentFromApi(id, sent, auto);
    return { result: 'sent', message: sent };
  } catch (e) {
    const x = e instanceof WaApiException ? e : new WaApiException({ code: 'unknown', message: (e as Error).message });
    switch (x.code) {
      case 'rate_limited': {
        const reason = `Limite de envios da API — tentando de novo em ${x.retryAfter ?? 60} s.`;
        await backToQueue(reason);
        return { result: 'retry_later', retryAfter: x.retryAfter ?? 60, reason };
      }
      case 'conflict': { // 409: WhatsApp não conectado
        const reason = `${x.message} — a mensagem continua na fila e sai quando o WhatsApp da empresa estiver conectado.`;
        await backToQueue(reason);
        return { result: 'not_sent', reason };
      }
      case 'not_logged_in': case 'unauthorized': case 'inactive': case 'forbidden': case 'unreachable': {
        // nada saiu: a requisição não chegou ou foi recusada antes do envio
        const reason = x.code === 'forbidden' ? `Seu usuário não pode enviar: ${x.message}` : x.message;
        await backToQueue(reason);
        return { result: 'not_sent', reason };
      }
      case 'invalid': // 400: telefone ou texto
        return fail(x.field === 'to' ? `Telefone inválido: ${x.message}. Confira se tem DDI + DDD.` : x.field ? `${x.field}: ${x.message}` : x.message);
      case 'unprocessable': // 422: número sem WhatsApp
        return fail(x.message || 'Este número não possui WhatsApp.');
      default:
        // tempo esgotado ou erro do servidor: pode ter saído. Sem consulta por id nesta API → não reenviar.
        return fail(`Envio não confirmado (${x.message}). Não foi reenviado para evitar mensagem duplicada — confira no WhatsApp e, se preciso, reagende.`);
    }
  }
}
