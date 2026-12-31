// Indicadores do dashboard, agenda do dia e busca global (funções puras sobre os dados).
import type { Contact, Interaction, MessageTemplate, Note, ScheduledMessage, Tag, Task } from '../domain/types';
import { ACTIVE_CLIENT_STATUSES, NEGOTIATION_STATUSES } from '../domain/labels';
import { addDays, daysBetween, endOfDay, normalizeText, startOfDay } from '../utils';

export interface DataSnapshot {
  contacts: Contact[];
  tasks: Task[];
  scheduled: ScheduledMessage[];
  interactions: Interaction[];
}

const open = (t: Task) => t.status === 'pending' || t.status === 'in_progress';

export function computeStats(d: DataSnapshot, staleDays: number) {
  const now = new Date();
  const sod = startOfDay(now).toISOString();
  const eod = endOfDay(now).toISOString();
  const weekAgo = addDays(now, -7).toISOString();
  const nowIso = now.toISOString();

  const followOpen = d.tasks.filter(open);
  const overdueTasks = followOpen.filter((t) => t.dueAt && t.dueAt < nowIso);
  const pendingMsgs = d.scheduled.filter((m) => ['scheduled', 'sending', 'ready', 'awaiting_confirmation'].includes(m.status));
  const overdueMsgs = pendingMsgs.filter((m) => m.scheduledAt < nowIso);
  const todayMsgs = d.scheduled.filter((m) => m.scheduledAt >= sod && m.scheduledAt <= eod && m.status !== 'cancelled');

  const stale = d.contacts.filter((c) => {
    if (c.blocked || c.consentStatus === 'opted_out' || c.status === 'lost' || c.status === 'inactive') return false;
    const last = c.lastInteractionAt ?? c.createdAt;
    return daysBetween(new Date(last), now) >= staleDays;
  });

  return {
    totalContacts: d.contacts.length,
    newContacts: d.contacts.filter((c) => c.createdAt >= weekAgo).length,
    activeClients: d.contacts.filter((c) => ACTIVE_CLIENT_STATUSES.includes(c.status)).length,
    negotiating: d.contacts.filter((c) => NEGOTIATION_STATUSES.includes(c.status)).length,
    negotiatingValue: d.contacts
      .filter((c) => NEGOTIATION_STATUSES.includes(c.status))
      .reduce((s, c) => s + (c.potentialValue ?? 0), 0),
    sales: d.contacts.filter((c) => c.status === 'won' || c.status === 'post_sale').length,
    pendingFollowUps: followOpen.length + pendingMsgs.length,
    overdueFollowUps: overdueTasks.length + overdueMsgs.length,
    todayMessages: todayMsgs.length,
    overdueTasks,
    todayTasks: followOpen.filter((t) => t.dueAt && t.dueAt >= nowIso && t.dueAt <= eod), // vencidas ficam só em overdueTasks
    upcomingTasks: followOpen
      .filter((t) => t.dueAt && t.dueAt > eod)
      .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))
      .slice(0, 6),
    todayMsgs: todayMsgs.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
    readyMsgs: d.scheduled.filter((m) => m.status === 'ready' || m.status === 'sending' || m.status === 'awaiting_confirmation'),
    stale: stale.sort((a, b) => (a.lastInteractionAt ?? a.createdAt).localeCompare(b.lastInteractionAt ?? b.createdAt)),
    needsReturn: d.contacts
      .filter((c) => c.nextFollowUpAt && c.nextFollowUpAt <= eod)
      .sort((a, b) => a.nextFollowUpAt!.localeCompare(b.nextFollowUpAt!)),
  };
}

export type Stats = ReturnType<typeof computeStats>;

// ---------- Busca global ----------

export type SearchKind = 'contact' | 'note' | 'tag' | 'template' | 'task' | 'scheduled';
export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string;
  contactId?: string;
  score: number;
}

export interface SearchData {
  contacts: Contact[];
  notes: Note[];
  tags: Tag[];
  templates: MessageTemplate[];
  tasks: Task[];
  scheduled: ScheduledMessage[];
}

export function globalSearch(q: string, d: SearchData, limit = 30): SearchHit[] {
  const nq = normalizeText(q.trim());
  const digits = q.replace(/\D/g, '');
  if (!nq) return [];
  const byId = new Map(d.contacts.map((c) => [c.id, c]));
  const score = (text: string) => {
    const t = normalizeText(text);
    if (t.startsWith(nq)) return 3;
    if (t.split(/\s+/).some((w) => w.startsWith(nq))) return 2;
    return t.includes(nq) ? 1 : 0;
  };
  const hits: SearchHit[] = [];
  for (const c of d.contacts) {
    const s = Math.max(score(c.name), score(c.company ?? ''), digits.length >= 3 && c.phone.includes(digits) ? 3 : 0);
    if (s) hits.push({ kind: 'contact', id: c.id, title: c.name, subtitle: c.company ?? c.phone, contactId: c.id, score: s + 1 });
  }
  for (const n of d.notes) {
    const s = score(n.content);
    if (s) hits.push({ kind: 'note', id: n.id, title: n.content.slice(0, 90), subtitle: byId.get(n.contactId)?.name, contactId: n.contactId, score: s });
  }
  for (const t of d.tags) {
    const s = score(t.name);
    if (s) hits.push({ kind: 'tag', id: t.id, title: t.name, subtitle: 'Tag', score: s });
  }
  for (const t of d.templates) {
    const s = Math.max(score(t.name), score(t.content) ? 1 : 0);
    if (s) hits.push({ kind: 'template', id: t.id, title: t.name, subtitle: t.content.slice(0, 70), score: s });
  }
  for (const t of d.tasks) {
    const s = score(t.title);
    if (s) hits.push({ kind: 'task', id: t.id, title: t.title, subtitle: t.contactId ? byId.get(t.contactId)?.name : 'Tarefa', contactId: t.contactId, score: s });
  }
  for (const m of d.scheduled) {
    const s = score(m.content);
    if (s) hits.push({ kind: 'scheduled', id: m.id, title: m.content.slice(0, 80), subtitle: byId.get(m.contactId)?.name, contactId: m.contactId, score: s });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
