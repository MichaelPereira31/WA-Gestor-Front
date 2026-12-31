// Tags, notas, tarefas e templates.
import { db } from '../storage/db';
import type { Contact, MessageTemplate, Note, NoteType, Tag, Task } from '../domain/types';
import { NOTE_TYPES } from '../domain/labels';
import { extractVariables, fmtDate, fmtMoney, nowISO, renderTemplate, uid } from '../utils';
import { audit, logInteraction } from './log';
import { DomainError, tombstone } from './contacts';
import { getSettings } from '../storage/settings';

// ================= Tags =================

export async function createTag(name: string, color: string): Promise<Tag> {
  const n = name.trim();
  if (!n) throw new DomainError('Informe o nome da tag.');
  const exists = await db.tags.filter((t) => t.name.toLowerCase() === n.toLowerCase()).first();
  if (exists) throw new DomainError('Já existe uma tag com esse nome.');
  const tag: Tag = { id: uid(), name: n, color, createdAt: nowISO() };
  await db.tags.add(tag);
  await audit('tag', 'create', `Tag criada: ${n}`, tag.id);
  return tag;
}

export async function updateTag(id: string, patch: Partial<Pick<Tag, 'name' | 'color'>>) {
  if (patch.name !== undefined && !patch.name.trim()) throw new DomainError('Nome inválido.');
  await db.tags.update(id, patch);
}

export async function deleteTag(id: string) {
  await db.transaction('rw', [db.tags, db.contacts, db.audit, db.syncTomb], async () => {
    const tag = await db.tags.get(id);
    if (tag) await tombstone('tag', [tag]);
    await db.contacts
      .where('tagIds')
      .equals(id)
      .modify((c) => {
        c.tagIds = c.tagIds.filter((t) => t !== id);
      });
    await db.tags.delete(id);
    await audit('tag', 'delete', 'Tag excluída', id);
  });
}

/** Busca ou cria tag por nome (usado no import CSV e no fluxo "Requer atenção"). */
export async function ensureTag(name: string, color = '#64748B'): Promise<Tag> {
  const found = await db.tags.filter((t) => t.name.toLowerCase() === name.trim().toLowerCase()).first();
  return found ?? createTag(name, color);
}

// ================= Notas =================

export async function addNote(contactId: string, content: string, type: NoteType = 'conversation', pinned = false) {
  if (!content.trim()) throw new DomainError('A anotação está vazia.');
  const c = await db.contacts.get(contactId);
  if (!c) throw new DomainError('Contato não encontrado.');
  const now = nowISO();
  const note: Note = { id: uid(), contactId, content: content.trim(), type, pinned, history: [], createdAt: now, updatedAt: now, dirty: 1 };
  await db.notes.add(note);
  await db.contacts.update(contactId, { lastInteractionAt: now, updatedAt: now });
  await logInteraction(contactId, 'note_added', `${NOTE_TYPES[type].label}: ${truncate(note.content, 80)}`, { noteId: note.id }, c.isDemo);
  return note;
}

export async function editNote(id: string, patch: { content?: string; type?: NoteType }) {
  const n = await db.notes.get(id);
  if (!n) throw new DomainError('Anotação não encontrada.');
  const content = patch.content?.trim() ?? n.content;
  if (!content) throw new DomainError('A anotação está vazia.');
  if (content === n.content && (patch.type ?? n.type) === n.type) return n;
  const next: Note = {
    ...n,
    content,
    type: patch.type ?? n.type,
    history: [...n.history, { content: n.content, type: n.type, editedAt: nowISO() }],
    updatedAt: nowISO(),
    dirty: 1,
  };
  await db.notes.put(next);
  await logInteraction(n.contactId, 'note_edited', `Anotação editada: ${truncate(content, 80)}`, { noteId: id }, n.isDemo);
  return next;
}

export const toggleNotePin = async (id: string) => {
  const n = await db.notes.get(id);
  if (n) await db.notes.update(id, { pinned: !n.pinned, updatedAt: nowISO(), dirty: 1 });
};

export async function deleteNote(id: string): Promise<Note | undefined> {
  const n = await db.notes.get(id);
  if (n?.remoteId) await tombstone('note', [n]);
  await db.notes.delete(id);
  return n;
}

// ================= Tarefas =================

export type TaskInput = Partial<Omit<Task, 'id' | 'createdAt' | 'updatedAt'>> & { title: string };

export async function createTask(input: TaskInput): Promise<Task> {
  if (!input.title.trim()) throw new DomainError('Informe o título da tarefa.');
  const now = nowISO();
  const t: Task = { priority: 'medium', status: 'pending', ...input, title: input.title.trim(), id: uid(), createdAt: now, updatedAt: now, dirty: 1 };
  await db.tasks.add(t);
  if (t.contactId) {
    await logInteraction(t.contactId, 'task_created', `Tarefa: ${t.title}`, { taskId: t.id });
    await syncNextFollowUp(t.contactId);
  }
  await audit('task', 'create', `Tarefa criada: ${t.title}`, t.id);
  return t;
}

export async function updateTask(id: string, patch: Partial<Task>) {
  const cur = await db.tasks.get(id);
  if (!cur) throw new DomainError('Tarefa não encontrada.');
  if (patch.title !== undefined && !patch.title.trim()) throw new DomainError('Título não pode ficar vazio.');
  const next: Task = { ...cur, ...patch, updatedAt: nowISO(), dirty: 1 };
  if (patch.dueAt !== undefined && patch.dueAt !== cur.dueAt) next.notifiedAt = undefined;
  if (patch.status === 'done' && cur.status !== 'done') {
    next.completedAt = nowISO();
    if (cur.contactId) {
      await logInteraction(cur.contactId, 'task_done', `Tarefa concluída: ${cur.title}`, { taskId: id });
      await db.contacts.update(cur.contactId, { lastInteractionAt: nowISO() });
    }
  }
  await db.tasks.put(next);
  for (const cid of new Set([cur.contactId, next.contactId])) if (cid) await syncNextFollowUp(cid);
  return next;
}

export async function deleteTask(id: string): Promise<Task | undefined> {
  const t = await db.tasks.get(id);
  if (t?.remoteId) await tombstone('task', [t]);
  await db.tasks.delete(id);
  if (t?.contactId) await syncNextFollowUp(t.contactId);
  return t;
}

export async function restoreTask(t: Task) {
  await db.tasks.put({ ...t, dirty: 1, updatedAt: nowISO() });
  if (t.contactId) await syncNextFollowUp(t.contactId);
}

/** "Próximo contato" = menor data entre tarefas abertas e mensagens agendadas. */
export async function syncNextFollowUp(contactId: string) {
  const tasks = await db.tasks
    .where('contactId')
    .equals(contactId)
    .filter((t) => (t.status === 'pending' || t.status === 'in_progress') && !!t.dueAt)
    .toArray();
  const msgs = await db.scheduled
    .where('contactId')
    .equals(contactId)
    .filter((m) => ['scheduled', 'sending', 'ready', 'awaiting_confirmation'].includes(m.status))
    .toArray();
  const dates = [...tasks.map((t) => t.dueAt!), ...msgs.map((m) => m.scheduledAt)].sort();
  await db.contacts.update(contactId, { nextFollowUpAt: dates[0] });
}

// ================= Templates =================

export type TemplateInput = Pick<MessageTemplate, 'name' | 'category' | 'content'> & { favorite?: boolean };

export async function saveTemplate(input: TemplateInput, id?: string): Promise<MessageTemplate> {
  if (!input.name.trim()) throw new DomainError('Dê um nome ao template.');
  if (!input.content.trim()) throw new DomainError('O conteúdo do template está vazio.');
  const now = nowISO();
  const variables = extractVariables(input.content);
  if (id) {
    const cur = await db.templates.get(id);
    if (!cur) throw new DomainError('Template não encontrado.');
    const next = { ...cur, ...input, variables, updatedAt: now };
    await db.templates.put(next);
    return next;
  }
  const t: MessageTemplate = { favorite: false, usageCount: 0, ...input, variables, id: uid(), createdAt: now, updatedAt: now };
  await db.templates.add(t);
  await audit('template', 'create', `Template criado: ${t.name}`, t.id);
  return t;
}

export async function duplicateTemplate(id: string) {
  const t = await db.templates.get(id);
  if (!t) return;
  return saveTemplate({ name: `${t.name} (cópia)`, category: t.category, content: t.content });
}

export const toggleTemplateFavorite = async (id: string) => {
  const t = await db.templates.get(id);
  if (t) await db.templates.update(id, { favorite: !t.favorite });
};

export async function deleteTemplate(id: string) {
  const t = await db.templates.get(id);
  if (t) await tombstone('template', [t]);
  await db.templates.delete(id);
  return t;
}

export const markTemplateUsed = async (id: string) => {
  const t = await db.templates.get(id);
  if (t) await db.templates.update(id, { usageCount: t.usageCount + 1 });
};

/** Variáveis automáticas a partir do contato + configurações; o resto vem do usuário. */
export async function templateVarsFor(contact?: Contact, extra: Record<string, string> = {}) {
  const s = await getSettings();
  return {
    // mesmas variáveis da API wa-gerencia (nome completo, primeiro nome, telefone) + extras locais
    nome: contact?.name,
    primeiro_nome: contact?.name.split(' ')[0],
    telefone: contact?.phone,
    empresa: contact?.company,
    valor: contact?.potentialValue != null ? fmtMoney(contact.potentialValue) : undefined,
    vendedor: s.sellerName || undefined,
    data: fmtDate(new Date().toISOString()),
    ...extra,
  } as Record<string, string | undefined>;
}

export { renderTemplate };

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
