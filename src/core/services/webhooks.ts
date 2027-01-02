// Webhooks de saída: eventos do CRM → POST JSON para URLs do usuário (n8n, Make, Zapier, backend próprio).
// Entrega via fila (outbox) no IndexedDB com retentativas; assinatura HMAC-SHA256 no header.
import { db } from '../storage/db';
import type { Contact, InteractionType, OutboxItem, Webhook, WebhookEvent } from '../domain/types';
import { nowISO, uid } from '../utils';
import { DomainError } from './contacts';

const EVENT_BY_INTERACTION: Partial<Record<InteractionType, WebhookEvent>> = {
  contact_created: 'contact.created',
  status_changed: 'contact.status_changed',
  sale: 'contact.status_changed',
  opt_out: 'contact.opted_out',
  note_added: 'note.created',
  task_created: 'task.created',
  task_done: 'task.completed',
  message_scheduled: 'message.scheduled',
  message_sent: 'message.sent',
  message_failed: 'message.failed',
  auto_reply: 'autoreply.sent',
  message_received: 'message.received',
};

export const eventForInteraction = (t: InteractionType) => EVENT_BY_INTERACTION[t];

const BACKOFF_MIN = [1, 5, 15, 60, 360];

async function contactPayload(c?: Contact) {
  if (!c) return undefined;
  const tags = (await db.tags.bulkGet(c.tagIds)).filter(Boolean).map((t) => t!.name);
  return {
    id: c.id, name: c.name, phone: c.phone, email: c.email, company: c.company, status: c.status, tags,
    source: c.source, potentialValue: c.potentialValue, consentStatus: c.consentStatus,
    lastInteractionAt: c.lastInteractionAt, nextFollowUpAt: c.nextFollowUpAt, isDemo: !!c.isDemo,
  };
}

/** Enfileira o evento para todos os webhooks ativos inscritos nele. */
export async function enqueueEvent(event: WebhookEvent, data: Record<string, unknown>, contactId?: string) {
  const hooks = (await db.webhooks.toArray()).filter((w) => w.active && w.events.includes(event));
  if (!hooks.length) return;
  const contact = contactId ? await contactPayload(await db.contacts.get(contactId)) : undefined;
  const payload = { event, occurredAt: nowISO(), data, contact };
  const items: OutboxItem[] = hooks.map((w) => ({
    id: uid(), webhookId: w.id, event, payload, status: 'pending', attempts: 0, nextAttemptAt: nowISO(), createdAt: nowISO(),
  }));
  await db.outbox.bulkAdd(items);
  requestFlush();
}

/** Nas páginas pede ao service worker para entregar já; no SW entrega direto. */
export function requestFlush() {
  const inServiceWorker = typeof window === 'undefined';
  if (inServiceWorker) setTimeout(() => void flushOutbox(), 50);
  else if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage)
    chrome.runtime.sendMessage({ type: 'FLUSH_OUTBOX' }, () => void chrome.runtime.lastError);
}

async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function post(w: Pick<Webhook, 'url' | 'secret'>, event: string, payload: unknown, deliveryId: string) {
  const body = JSON.stringify(payload);
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetch(w.url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-WAGestor-Event': event,
        'X-WAGestor-Delivery': deliveryId,
        'X-WAGestor-Signature': `sha256=${await hmacHex(w.secret, body)}`,
      },
      body,
    });
    return { ok: r.ok, status: r.status, error: r.ok ? undefined : `HTTP ${r.status}` };
  } catch (e) {
    const msg = (e as Error).name === 'AbortError' ? 'Tempo esgotado (15s)' : (e as Error).message;
    return { ok: false, status: 0, error: msg.includes('Failed to fetch') ? 'Sem acesso à URL (permissão do domínio ou rede)' : msg };
  } finally {
    clearTimeout(t);
  }
}

let flushing = false;
let again = false;
export async function flushOutbox(): Promise<void> {
  if (flushing) { again = true; return; } // entrega de novo ao terminar a atual
  flushing = true;
  again = false;
  try {
    const due = await db.outbox.where('status').equals('pending').filter((o) => o.nextAttemptAt <= nowISO()).limit(50).toArray();
    for (const o of due) {
      const w = await db.webhooks.get(o.webhookId);
      if (!w || !w.active) {
        await db.outbox.update(o.id, { status: 'failed', lastError: 'Webhook removido ou desativado' });
        continue;
      }
      const r = await post(w, o.event, o.payload, o.id);
      const attempts = o.attempts + 1;
      if (r.ok) await db.outbox.update(o.id, { status: 'delivered', attempts, responseStatus: r.status, deliveredAt: nowISO(), lastError: undefined });
      else {
        const giveUp = attempts >= BACKOFF_MIN.length;
        await db.outbox.update(o.id, {
          status: giveUp ? 'failed' : 'pending', attempts, responseStatus: r.status, lastError: r.error,
          nextAttemptAt: new Date(Date.now() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000).toISOString(),
        });
      }
      await db.webhooks.update(w.id, { lastStatus: r.status, lastDeliveryAt: nowISO() });
    }
    // mantém o log enxuto
    const old = new Date(Date.now() - 7 * 86_400_000).toISOString();
    await db.outbox.where('createdAt').below(old).filter((o) => o.status !== 'pending').delete();
  } finally {
    flushing = false;
  }
  if (again) return flushOutbox();
}

export async function saveWebhook(input: Pick<Webhook, 'name' | 'url' | 'events' | 'active'> & { secret?: string }, id?: string) {
  let u: URL;
  try {
    u = new URL(input.url);
  } catch {
    throw new DomainError('URL inválida.');
  }
  if (!/^https?:$/.test(u.protocol)) throw new DomainError('Use uma URL http(s).');
  if (!input.events.length) throw new DomainError('Escolha pelo menos um evento.');
  if (id) {
    await db.webhooks.update(id, { ...input, secret: input.secret || (await db.webhooks.get(id))?.secret });
    return (await db.webhooks.get(id))!;
  }
  const w: Webhook = { id: uid(), name: input.name.trim() || u.host, url: input.url, events: input.events, active: input.active, secret: input.secret || uid().replace(/-/g, ''), createdAt: nowISO() };
  await db.webhooks.add(w);
  return w;
}

export async function deleteWebhook(id: string) {
  await db.webhooks.delete(id);
  await db.outbox.where('webhookId').equals(id).delete();
}

export async function testWebhook(id: string) {
  const w = await db.webhooks.get(id);
  if (!w) throw new DomainError('Webhook não encontrado.');
  const r = await post(w, 'test', { event: 'test', occurredAt: nowISO(), data: { message: 'Teste do WA-Gerencia' } }, uid());
  await db.webhooks.update(id, { lastStatus: r.status, lastDeliveryAt: nowISO() });
  if (!r.ok) throw new DomainError(`Falhou: ${r.error}`);
  return r.status;
}

export async function retryDelivery(id: string) {
  await db.outbox.update(id, { status: 'pending', nextAttemptAt: nowISO(), attempts: 0 });
  requestFlush();
}

/** Pede permissão de acesso ao domínio da URL (necessário para o fetch da extensão). */
export async function ensureHostPermission(url: string): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions) return true;
  const origins = [`${new URL(url).origin}/*`];
  if (await chrome.permissions.contains({ origins })) return true;
  return chrome.permissions.request({ origins });
}
