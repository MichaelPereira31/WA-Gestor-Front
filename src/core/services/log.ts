import { db } from '../storage/db';
import type { AuditEntry, Interaction, InteractionType } from '../domain/types';
import { nowISO, uid } from '../utils';
import { enqueueEvent, eventForInteraction } from './webhooks';

export async function logInteraction(
  contactId: string,
  type: InteractionType,
  description: string,
  meta?: Record<string, unknown>,
  isDemo?: boolean,
): Promise<Interaction> {
  const it: Interaction = { id: uid(), contactId, type, description, meta, createdAt: nowISO(), isDemo };
  await db.interactions.add(it);
  // Toda interação relevante vira evento de webhook (sem bloquear quem chamou)
  const ev = eventForInteraction(type);
  if (ev) enqueueEvent(ev, { type, description, ...meta }, contactId).catch(() => {});
  return it;
}

export async function audit(
  entity: AuditEntry['entity'],
  action: AuditEntry['action'],
  summary: string,
  entityId?: string,
): Promise<void> {
  await db.audit.add({ id: uid(), entity, action, summary, entityId, createdAt: nowISO() });
}
