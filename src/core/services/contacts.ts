import { db } from '../storage/db';
import type { Contact, ContactStatus, Interaction, Note, ScheduledMessage, Task } from '../domain/types';
import { CONTACT_STATUS } from '../domain/labels';
import { isValidPhone, normalizePhone, normalizeText, nowISO, phoneKey, uid } from '../utils';
import { audit, logInteraction } from './log';
import { getSettings } from '../storage/settings';

export class DomainError extends Error {}

/** Registra exclusões de itens que existem no servidor (o service worker apaga lá depois). */
export async function tombstone(entity: 'contact' | 'tag' | 'template' | 'task' | 'note' | 'task_column', rows: { remoteId?: string }[]) {
  const items = rows.filter((r) => r.remoteId).map((r) => ({ id: `${entity}:${r.remoteId}`, entity, remoteId: r.remoteId!, createdAt: nowISO() }));
  if (items.length) await db.syncTomb.bulkPut(items);
}

export type ContactInput = Partial<Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>> & { name: string; phone: string };

export async function findByPhone(rawPhone: string): Promise<Contact | undefined> {
  const { defaultCountryCode } = await getSettings();
  const phone = normalizePhone(rawPhone, defaultCountryCode);
  if (!phone) return undefined;
  const exact = await db.contacts.where('phone').equals(phone).first();
  if (exact) return exact;
  const key = phoneKey(phone);
  return db.contacts.filter((c) => phoneKey(c.phone) === key).first();
}

export async function createContact(input: ContactInput): Promise<Contact> {
  const { defaultCountryCode } = await getSettings();
  const phone = normalizePhone(input.phone, defaultCountryCode);
  if (!input.name.trim()) throw new DomainError('Informe o nome do contato.');
  if (!isValidPhone(phone)) throw new DomainError('Telefone inválido. Use DDD + número (ex.: 88 99999-9999).');
  const dup = await findByPhone(phone);
  if (dup) throw new DomainError(`Já existe um contato com este telefone: ${dup.name}.`);
  const now = nowISO();
  const c: Contact = {
    tagIds: [],
    status: 'lead',
    consentStatus: 'unknown',
    blocked: false,
    ...input,
    name: input.name.trim(),
    phone,
    id: uid(),
    createdAt: now,
    updatedAt: now,
    statusChangedAt: now,
  };
  await db.contacts.add(c);
  await logInteraction(c.id, 'contact_created', 'Contato cadastrado', undefined, c.isDemo);
  await audit('contact', 'create', `Contato criado: ${c.name}`, c.id);
  return c;
}

export async function updateContact(id: string, patch: Partial<Contact>): Promise<Contact> {
  const cur = await db.contacts.get(id);
  if (!cur) throw new DomainError('Contato não encontrado.');
  const next: Contact = { ...cur, ...patch, id, updatedAt: nowISO() };

  if (patch.phone !== undefined && patch.phone !== cur.phone) {
    const { defaultCountryCode } = await getSettings();
    next.phone = normalizePhone(patch.phone, defaultCountryCode);
    if (!isValidPhone(next.phone)) throw new DomainError('Telefone inválido.');
    const dup = await findByPhone(next.phone);
    if (dup && dup.id !== id) throw new DomainError(`Telefone já usado por ${dup.name}.`);
  }
  if (patch.name !== undefined && !patch.name.trim()) throw new DomainError('Nome não pode ficar vazio.');

  if (patch.status && patch.status !== cur.status) {
    next.statusChangedAt = nowISO();
    await logInteraction(
      id,
      patch.status === 'won' ? 'sale' : 'status_changed',
      `Status: ${CONTACT_STATUS[cur.status].label} → ${CONTACT_STATUS[patch.status].label}`,
      { from: cur.status, to: patch.status, value: next.potentialValue },
      cur.isDemo,
    );
  }
  if (patch.consentStatus === 'opted_out' && cur.consentStatus !== 'opted_out') {
    await cancelPendingMessages(id, 'Contato pediu para não ser contatado');
    await logInteraction(id, 'opt_out', 'Marcado como "não contatar" — agendamentos cancelados', undefined, cur.isDemo);
  }
  if (patch.blocked && !cur.blocked) await cancelPendingMessages(id, 'Contato bloqueado');

  await db.contacts.put(next);
  await audit('contact', 'update', `Contato atualizado: ${next.name}`, id);
  return next;
}

async function cancelPendingMessages(contactId: string, reason: string) {
  await db.scheduled
    .where('contactId')
    .equals(contactId)
    .filter((m) => ['scheduled', 'sending', 'ready', 'paused', 'awaiting_confirmation'].includes(m.status))
    .modify({ status: 'cancelled', failureReason: reason, updatedAt: nowISO() });
}

export async function setStatus(id: string, status: ContactStatus) {
  return updateContact(id, { status });
}

export async function touchContact(id: string, description = 'Interação registrada') {
  const c = await db.contacts.get(id);
  if (!c) return;
  await db.contacts.update(id, { lastInteractionAt: nowISO(), updatedAt: nowISO() });
  await logInteraction(id, 'manual_interaction', description, undefined, c.isDemo);
}

// ---------- Exclusão com undo ----------

export interface ContactSnapshot {
  contacts: Contact[];
  notes: Note[];
  tasks: Task[];
  scheduled: ScheduledMessage[];
  interactions: Interaction[];
}

export async function deleteContacts(ids: string[]): Promise<ContactSnapshot> {
  return db.transaction('rw', [db.contacts, db.notes, db.tasks, db.scheduled, db.interactions, db.audit, db.syncTomb], async () => {
    const snap: ContactSnapshot = {
      contacts: (await db.contacts.bulkGet(ids)).filter(Boolean) as Contact[],
      notes: await db.notes.where('contactId').anyOf(ids).toArray(),
      tasks: await db.tasks.where('contactId').anyOf(ids).toArray(),
      scheduled: await db.scheduled.where('contactId').anyOf(ids).toArray(),
      interactions: await db.interactions.where('contactId').anyOf(ids).toArray(),
    };
    await tombstone('contact', snap.contacts);
    await db.contacts.bulkDelete(ids);
    await db.notes.where('contactId').anyOf(ids).delete();
    await db.tasks.where('contactId').anyOf(ids).delete();
    await db.scheduled.where('contactId').anyOf(ids).delete();
    await db.interactions.where('contactId').anyOf(ids).delete();
    await audit('contact', 'delete', `${ids.length} contato(s) excluído(s)`);
    return snap;
  });
}

export async function restoreContacts(s: ContactSnapshot) {
  await db.transaction('rw', [db.contacts, db.notes, db.tasks, db.scheduled, db.interactions, db.syncTomb], async () => {
    await db.syncTomb.bulkDelete(s.contacts.filter((c) => c.remoteId).map((c) => `contact:${c.remoteId}`)); // desfazer: não apagar no servidor
    await db.contacts.bulkPut(s.contacts);
    await db.notes.bulkPut(s.notes);
    await db.tasks.bulkPut(s.tasks);
    await db.scheduled.bulkPut(s.scheduled);
    await db.interactions.bulkPut(s.interactions);
  });
}

// ---------- Tags em lote ----------

export async function addTagToContacts(contactIds: string[], tagId: string) {
  const tag = await db.tags.get(tagId);
  for (const id of contactIds) {
    const c = await db.contacts.get(id);
    if (!c || c.tagIds.includes(tagId)) continue;
    await db.contacts.update(id, { tagIds: [...c.tagIds, tagId], updatedAt: nowISO() });
    await logInteraction(id, 'tag_added', `Tag adicionada: ${tag?.name ?? ''}`, { tagId }, c.isDemo);
  }
}

export async function removeTagFromContacts(contactIds: string[], tagId: string) {
  const tag = await db.tags.get(tagId);
  for (const id of contactIds) {
    const c = await db.contacts.get(id);
    if (!c || !c.tagIds.includes(tagId)) continue;
    await db.contacts.update(id, { tagIds: c.tagIds.filter((t) => t !== tagId), updatedAt: nowISO() });
    await logInteraction(id, 'tag_removed', `Tag removida: ${tag?.name ?? ''}`, { tagId }, c.isDemo);
  }
}

export async function bulkSetStatus(ids: string[], status: ContactStatus) {
  for (const id of ids) await updateContact(id, { status });
}

// ---------- Filtros (puros) ----------

export interface ContactFilters {
  q?: string;
  tagIds?: string[];
  tagMode?: 'all' | 'any';
  statuses?: ContactStatus[];
  sources?: string[];
  sort?: 'lastInteraction' | 'name' | 'createdAt' | 'nextFollowUp' | 'value';
}

export function filterContacts(list: Contact[], f: ContactFilters): Contact[] {
  const q = f.q ? normalizeText(f.q.trim()) : '';
  const qDigits = f.q?.replace(/\D/g, '') ?? '';
  let out = list.filter((c) => {
    if (q) {
      const hay = normalizeText(`${c.name} ${c.company ?? ''} ${c.email ?? ''}`);
      const phoneHit = qDigits.length >= 3 && c.phone.includes(qDigits);
      if (!hay.includes(q) && !phoneHit) return false;
    }
    if (f.tagIds?.length) {
      const ok = f.tagMode === 'any' ? f.tagIds.some((t) => c.tagIds.includes(t)) : f.tagIds.every((t) => c.tagIds.includes(t));
      if (!ok) return false;
    }
    if (f.statuses?.length && !f.statuses.includes(c.status)) return false;
    if (f.sources?.length && !f.sources.includes(c.source ?? '')) return false;
    return true;
  });
  const t = (s?: string) => (s ? new Date(s).getTime() : 0);
  switch (f.sort ?? 'lastInteraction') {
    case 'name':
      out = out.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      break;
    case 'createdAt':
      out = out.sort((a, b) => t(b.createdAt) - t(a.createdAt));
      break;
    case 'nextFollowUp':
      out = out.sort((a, b) => (t(a.nextFollowUpAt) || Infinity) - (t(b.nextFollowUpAt) || Infinity));
      break;
    case 'value':
      out = out.sort((a, b) => (b.potentialValue ?? 0) - (a.potentialValue ?? 0));
      break;
    default:
      out = out.sort((a, b) => t(b.lastInteractionAt ?? b.createdAt) - t(a.lastInteractionAt ?? a.createdAt));
  }
  return out;
}

/** Grupos de contatos com o mesmo telefone (considerando o 9º dígito). */
export function findDuplicateGroups(list: Contact[]): Contact[][] {
  const map = new Map<string, Contact[]>();
  for (const c of list) {
    const k = phoneKey(c.phone);
    map.set(k, [...(map.get(k) ?? []), c]);
  }
  return [...map.values()].filter((g) => g.length > 1);
}

/** Mescla duplicados no contato mais antigo, movendo notas, tarefas, agendamentos e histórico. */
export async function mergeContacts(keepId: string, removeIds: string[]) {
  await db.transaction('rw', [db.contacts, db.notes, db.tasks, db.scheduled, db.interactions, db.audit, db.syncTomb], async () => {
    const keep = await db.contacts.get(keepId);
    if (!keep) throw new DomainError('Contato principal não encontrado.');
    const others = (await db.contacts.bulkGet(removeIds)).filter(Boolean) as Contact[];
    const tagIds = Array.from(new Set([keep.tagIds, ...others.map((o) => o.tagIds)].flat()));
    const obs = [keep.observations, ...others.map((o) => o.observations)].filter(Boolean).join('\n');
    await db.contacts.update(keepId, {
      tagIds,
      observations: obs || undefined,
      email: keep.email ?? others.find((o) => o.email)?.email,
      company: keep.company ?? others.find((o) => o.company)?.company,
      updatedAt: nowISO(),
    });
    for (const t of [db.notes, db.tasks, db.scheduled, db.interactions] as const) {
      await (t as typeof db.notes).where('contactId').anyOf(removeIds).modify({ contactId: keepId });
    }
    await tombstone('contact', others);
    await db.contacts.bulkDelete(removeIds);
    await audit('contact', 'update', `Mesclados ${removeIds.length} duplicado(s) em ${keep.name}`, keepId);
  });
}
