import Dexie, { type Table } from 'dexie';
import type {
  SyncTomb,
  AuditEntry,
  Automation,
  AutoReplyLog,
  AutoReplyRule,
  Campaign,
  OutboxItem,
  Webhook,
  Contact,
  Interaction,
  MessageTemplate,
  Note,
  ScheduledMessage,
  Tag,
  Task,
} from '../domain/types';

/**
 * Banco local (IndexedDB). Todas as páginas da extensão e o service worker
 * compartilham a mesma origem (chrome-extension://<id>), logo o mesmo banco.
 * Content scripts NÃO acessam este banco diretamente: falam com o background via mensagens.
 */
export class CrmDB extends Dexie {
  contacts!: Table<Contact, string>;
  tags!: Table<Tag, string>;
  notes!: Table<Note, string>;
  tasks!: Table<Task, string>;
  templates!: Table<MessageTemplate, string>;
  scheduled!: Table<ScheduledMessage, string>;
  interactions!: Table<Interaction, string>;
  automations!: Table<Automation, string>;
  audit!: Table<AuditEntry, string>;
  webhooks!: Table<Webhook, string>;
  outbox!: Table<OutboxItem, string>;
  campaigns!: Table<Campaign, string>;
  autoReplyRules!: Table<AutoReplyRule, string>;
  autoReplyLog!: Table<AutoReplyLog, string>;
  /** Segredos (chave da API etc.): só páginas da extensão e o service worker acessam este banco. */
  secrets!: Table<{ id: string; value: string }, string>;
  syncTomb!: Table<SyncTomb, string>;

  constructor() {
    super('wa-gestor-crm');
    this.version(1).stores({
      contacts: 'id, &phone, name, status, source, *tagIds, createdAt, updatedAt, lastInteractionAt, nextFollowUpAt, isDemo',
      tags: 'id, &name, isDemo',
      notes: 'id, contactId, type, pinned, createdAt, updatedAt, isDemo',
      tasks: 'id, contactId, status, dueAt, priority, createdAt, isDemo',
      templates: 'id, name, category, favorite, updatedAt, isDemo',
      scheduled: 'id, contactId, status, scheduledAt, sequenceId, isDemo',
      interactions: 'id, contactId, type, createdAt, isDemo',
      automations: 'id, active',
      audit: 'id, entity, createdAt',
    });
    // v2: integrações, campanhas e respostas automáticas (migração aditiva)
    this.version(2).stores({
      webhooks: 'id, active',
      outbox: 'id, webhookId, status, nextAttemptAt, createdAt',
      campaigns: 'id, status, createdAt',
      autoReplyRules: 'id, active, priority',
      autoReplyLog: 'id, ruleId, phone, contactId, createdAt',
    });
    this.version(3).stores({ secrets: 'id' });
    // v4: sincronização com a API wa-gerencia
    this.version(4).stores({
      contacts: 'id, &phone, name, status, source, *tagIds, createdAt, updatedAt, lastInteractionAt, nextFollowUpAt, isDemo, remoteId, dirty',
      tags: 'id, &name, isDemo, remoteId, dirty',
      templates: 'id, name, category, favorite, updatedAt, isDemo, remoteId, dirty',
      scheduled: 'id, contactId, status, scheduledAt, sequenceId, isDemo, remoteId, dirty',
      campaigns: 'id, status, createdAt, remoteId',
      syncTomb: 'id, entity',
    }).upgrade(async (tx) => {
      // antes {{nome}} era o primeiro nome; agora segue a API ({{nome}} = completo, {{primeiro_nome}} = primeiro)
      const fix = (s?: string) => s?.replace(/\{\{\s*nome\s*\}\}/gi, '{{primeiro_nome}}');
      await tx.table('templates').toCollection().modify((t: { content: string }) => { t.content = fix(t.content)!; });
      await tx.table('autoReplyRules').toCollection().modify((r: { content?: string }) => { r.content = fix(r.content); });
    });
    markDirtyOnLocalChanges(this);
  }
}

export const db = new CrmDB();

/**
 * Alterações locais nos campos compartilhados com a API ficam com dirty = 1 até o service worker enviá-las.
 * Quem grava dados vindos do servidor passa `dirty: 0` explicitamente (e o hook não mexe).
 */
function markDirtyOnLocalChanges(d: CrmDB) {
  const watch: [Table<any, string>, string[]][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    [d.contacts, ['name', 'phone', 'tagIds', 'email', 'company', 'status', 'consentStatus', 'blocked', 'potentialValue', 'lastInteractionAt', 'nextFollowUpAt', 'statusChangedAt']],
    [d.tags, ['name', 'color']],
    [d.templates, ['name', 'content']],
    [d.scheduled, ['status', 'content', 'scheduledAt', 'recurrence']],
    [d.notes, ['content', 'type', 'pinned', 'history']],
    [d.tasks, ['contactId', 'columnId', 'assignedTo', 'title', 'description', 'category', 'value', 'paymentMethod', 'dueAt', 'priority', 'status', 'completedAt']],
  ];
  for (const [t, keys] of watch) {
    t.hook('creating', (_pk, obj: { dirty?: 0 | 1; isDemo?: boolean }) => { if (obj.dirty === undefined && !obj.isDemo) obj.dirty = 1; });
    t.hook('updating', (mods: object, _pk: unknown, obj: { isDemo?: boolean }) => {
      if ('dirty' in mods || obj.isDemo) return undefined;
      return Object.keys(mods).some((k) => keys.includes(k.split('.')[0])) ? { dirty: 1 } : undefined;
    });
  }
}
