/**
 * Sincronização com a API wa-gerencia (roda SÓ no service worker).
 *
 * A API é a fonte da verdade dos dados compartilhados com a equipe, incluindo tarefas e CRM.
 * O IndexedDB local funciona como cache e armazena dados específicos do navegador.
 *
 *  - push: o que foi alterado aqui (dirty = 1) e exclusões (syncTomb) vão para a API.
 *  - pull: o que a equipe alterou volta para cá (registros locais com alteração pendente não são sobrescritos).
 *  - Agendamentos vão para a FILA DO SERVIDOR: saem no horário mesmo com o navegador fechado.
 */
import { db } from '../storage/db';
import { getSettings, saveSettings } from '../storage/settings';
import { storageGet, storageSet } from '../../shared/runtime';
import type { Contact, Recurrence, ScheduledMessage, Campaign, Tag, MessageTemplate, Task, Note } from '../domain/types';
import { extractVariables, nowISO, phoneKey, uid } from '../utils';
import { contactBlockReason } from './scheduling';
import { recurrenceKey } from './recurrence';
import { logInteraction } from './log';
import {
  waData, WaApiException, unsupportedVars, getAuthUser, CAMPAIGN_INTERVAL,
  type RContact, type ROutbound, type RRecurrence, type RCampaign, type WaUser, type RTask, type RNote,
} from '../integrations/waapi';

export const REMOTE_SYNC_KEY = 'remoteSync'; // chrome.storage.session
export const QUICK_REPLIES_KEY = 'apiQuickReplies'; // chrome.storage.local (sem segredos)
const SCOPE_KEY = 'remoteScope'; // chrome.storage.local: { ownerId, initialPushDone }
const FULL_PULL_EVERY = 24 * 60 * 60_000;
const MAX_OPS = 150; // por rodada, para não segurar o service worker

export interface RemoteSyncState {
  running: boolean; lastAt?: string; lastFullAt?: string; lastDeltaAt?: string; error?: string | null;
  pushed: number; pulled: number; pendingLocal?: number;
}

const isX = (e: unknown, ...codes: string[]) => e instanceof WaApiException && codes.includes(e.code);
const ex = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sortedIds = (ids: string[]) => [...ids].sort().join(',');
const crmKey = (c: Pick<RContact, 'email' | 'company' | 'business_name' | 'status' | 'consent_status' | 'blocked' | 'potential_value' | 'last_interaction_at' | 'next_follow_up_at' | 'status_changed_at'>) => JSON.stringify({ email: c.email ?? '', company: c.company ?? c.business_name ?? '', status: c.status ?? 'lead', consent: c.consent_status ?? 'unknown', blocked: !!c.blocked, value: c.potential_value ?? null, last: c.last_interaction_at ?? null, next: c.next_follow_up_at ?? null, changed: c.status_changed_at ?? null });

async function setState(p: Partial<RemoteSyncState>) {
  const cur = (await storageGet<RemoteSyncState>('session', REMOTE_SYNC_KEY)) ?? { running: false, pushed: 0, pulled: 0 };
  await storageSet('session', REMOTE_SYNC_KEY, { ...cur, ...p });
}
export async function getRemoteSyncState(): Promise<RemoteSyncState | undefined> {
  return storageGet<RemoteSyncState>('session', REMOTE_SYNC_KEY);
}

// ---------------- escopo da conta ----------------

const ownerIdOf = (u: WaUser) => (u.role === 'owner' ? u.id : u.owner_id ?? u.id);

/**
 * Chamado após o login. Se a conta (empresa) mudou, desliga os vínculos com a anterior:
 * os dados locais continuam aqui, mas não são enviados para a empresa nova.
 */
export async function ensureAccountScope(u: WaUser) {
  if (u.role === 'admin') return;
  const scope = await storageGet<{ ownerId: string; initialPushDone?: boolean }>('local', SCOPE_KEY);
  const ownerId = ownerIdOf(u);
  if (scope?.ownerId === ownerId) return;
  if (scope) {
    for (const t of [db.contacts, db.tags, db.templates, db.scheduled] as const) {
      await (t as typeof db.contacts).filter((x) => !!x.remoteId || x.dirty === 1).modify({ remoteId: undefined, dirty: 0 } as Partial<Contact>);
    }
    await db.campaigns.filter((c) => !!c.remoteId).delete();
    await db.tasks.toCollection().modify((t) => { t.remoteId = undefined; t.dirty = 0; });
    await db.notes.toCollection().modify((n) => { n.remoteId = undefined; n.dirty = 0; });
    await saveSettings({ taskColumns: (await getSettings()).taskColumns.map(({ remoteId: _remoteId, ...c }) => c) });
    await db.syncTomb.clear();
    await storageSet('local', SCOPE_KEY, { ownerId, initialPushDone: true }); // empresa nova: não envia os dados da anterior
  } else {
    await storageSet('local', SCOPE_KEY, { ownerId, initialPushDone: false }); // 1º login: envia o que já existe aqui
  }
  await setState({ lastFullAt: undefined });
}

/** Primeiro login: depois do 1º pull (que vincula por telefone/nome), marca o que é só local para subir. */
async function initialPushIfNeeded() {
  const scope = await storageGet<{ ownerId: string; initialPushDone?: boolean }>('local', SCOPE_KEY);
  if (!scope || scope.initialPushDone) return;
  const mark = { dirty: 1 } as const;
  await db.tags.filter((t) => !t.remoteId && !t.isDemo).modify(mark);
  await db.contacts.filter((c) => !c.remoteId && !c.isDemo).modify(mark);
  await db.templates.filter((t) => !t.remoteId && !t.isDemo).modify(mark);
  await db.tasks.filter((t) => !t.remoteId && !t.isDemo).modify(mark);
  await db.notes.filter((n) => !n.remoteId && !n.isDemo).modify(mark);
  await db.scheduled.filter((m) => !m.remoteId && !m.isDemo && (m.status === 'scheduled' || m.status === 'ready')).modify(mark);
  await storageSet('local', SCOPE_KEY, { ...scope, initialPushDone: true });
}

// ---------------- orquestração ----------------

let running: Promise<void> | null = null;

/** Uma rodada: pull incremental e push; reconcilia tudo a cada 24 horas. Nunca roda duas ao mesmo tempo. */
export function runRemoteSync(opts: { full?: boolean } = {}): Promise<void> {
  running ??= (async () => {
    const u = await getAuthUser();
    if (!u || u.role === 'admin') return;
    // quem já estava logado antes desta versão ainda não tem escopo: cria agora (e sobe os dados locais)
    if (!(await storageGet('local', SCOPE_KEY))) await ensureAccountScope(u);
    await setState({ running: true });
    let pushed = 0, pulled = 0;
    try {
      const st = await getRemoteSyncState();
      const full = opts.full || !st?.lastFullAt || Date.now() - new Date(st.lastFullAt).getTime() > FULL_PULL_EVERY;
      const deltaSince = full ? undefined : st?.lastDeltaAt;
      if (full) {
        pulled += await pullTags();
        pulled += await pullTemplates();
        await pullQuickReplies();
        await initialPushIfNeeded();
      }
      pulled += await pullTaskColumns();
      pulled += await pullContacts(deltaSince);
      pulled += await pullTasks();
      pulled += await pullNotes();
      pulled += await pullDeletions(deltaSince ?? nowISO());
      pushed += await pushTombs();
      pushed += await pushTags();
      pushed += await pushContacts();
      pushed += await pushTemplates();
      pushed += await pushTasksAndNotes();
      pushed += await pushSchedules();
      pulled += await pullSchedules();
      await pullCampaigns();
      const pendingLocal = (await db.contacts.where('dirty').equals(1).count()) + (await db.scheduled.where('dirty').equals(1).count());
      await setState({ running: false, lastAt: nowISO(), lastDeltaAt: nowISO(), ...(full ? { lastFullAt: nowISO() } : {}), error: null, pushed, pulled, pendingLocal });
    } catch (e) {
      await setState({ running: false, lastAt: nowISO(), error: ex(e), pushed, pulled });
    }
  })().finally(() => { running = null; });
  return running;
}

// ---------------- tags ----------------

async function pullTags(): Promise<number> {
  const remote = await waData.listTags();
  const locals = await db.tags.toArray();
  const byRemote = new Map(locals.filter((t) => t.remoteId).map((t) => [t.remoteId!, t]));
  const byName = new Map(locals.map((t) => [t.name.toLowerCase(), t]));
  const seen = new Set<string>();
  let n = 0;
  for (const r of remote) {
    seen.add(r.id);
    const l = byRemote.get(r.id) ?? (byName.get(r.name.toLowerCase())?.remoteId ? undefined : byName.get(r.name.toLowerCase()));
    if (l) {
      if (l.dirty === 1 && l.remoteId === r.id) continue; // alteração local pendente vence
      if (l.remoteId !== r.id || l.name !== r.name || (r.color && l.color !== r.color)) {
        await db.tags.update(l.id, { remoteId: r.id, name: r.name, color: r.color || l.color, dirty: 0 });
        n++;
      }
    } else {
      await db.tags.add({ id: uid(), name: r.name, color: r.color || '#64748B', createdAt: r.created_at, remoteId: r.id, dirty: 0 } satisfies Tag).catch(() => {});
      n++;
    }
  }
  // excluídas por alguém da equipe
  for (const l of locals) {
    if (l.remoteId && !seen.has(l.remoteId) && l.dirty !== 1) {
      await db.contacts.where('tagIds').equals(l.id).modify((c) => { c.tagIds = c.tagIds.filter((x) => x !== l.id); });
      await db.tags.delete(l.id);
      n++;
    }
  }
  return n;
}

async function pushTags(): Promise<number> {
  let n = 0;
  for (const t of await db.tags.where('dirty').equals(1).toArray()) {
    if (t.isDemo) { await db.tags.update(t.id, { dirty: 0 }); continue; }
    try {
      if (!t.remoteId) {
        try {
          const r = await waData.createTag({ name: t.name, color: t.color });
          await db.tags.update(t.id, { remoteId: r.id, dirty: 0 });
        } catch (e) {
          if (!isX(e, 'conflict')) throw e;
          const r = (await waData.listTags()).find((x) => x.name.toLowerCase() === t.name.toLowerCase());
          if (r) await db.tags.update(t.id, { remoteId: r.id, dirty: r.color === t.color ? 0 : 1 });
        }
      } else {
        await waData.updateTag({ id: t.remoteId, name: t.name, color: t.color });
        await db.tags.update(t.id, { dirty: 0 });
      }
      n++;
    } catch (e) {
      if (isX(e, 'not_found')) await db.tags.update(t.id, { remoteId: undefined }); // apagada lá: recria na próxima
      else if (isX(e, 'invalid')) await db.tags.update(t.id, { dirty: 0 }); // nome/cor que a API não aceita: fica só aqui
      else throw e;
    }
  }
  return n;
}

// ---------------- contatos ----------------

async function remoteTagIds(c: Contact): Promise<string[]> {
  const tags = (await db.tags.bulkGet(c.tagIds)).filter(Boolean) as Tag[];
  return tags.filter((t) => t.remoteId).map((t) => t.remoteId!);
}

async function pullContacts(updatedSince?: string): Promise<number> {
  const tagByRemote = new Map((await db.tags.toArray()).filter((t) => t.remoteId).map((t) => [t.remoteId!, t]));
  const locals = await db.contacts.toArray();
  const byRemote = new Map(locals.filter((c) => c.remoteId).map((c) => [c.remoteId!, c]));
  const byPhone = new Map(locals.map((c) => [phoneKey(c.phone), c]));
  const seen = new Set<string>();
  let n = 0, offset = 0, total = Infinity, complete = false;
  for (let guard = 0; guard < 100 && offset < total; guard++) {
    const page = await waData.listContacts({ limit: 200, offset, updated_since: updatedSince });
    total = page.total;
    for (const r of page.items) { seen.add(r.id); if (await applyRemoteContact(r, byRemote, byPhone, tagByRemote)) n++; }
    offset += page.items.length;
    if (!page.items.length) break;
  }
  complete = offset >= total;
  if (complete && !updatedSince) {
    // excluídos por alguém da equipe: some daqui se não tiver nada do CRM; com notas/tarefas, só desvincula
    for (const l of locals) {
      if (!l.remoteId || seen.has(l.remoteId) || l.dirty === 1) continue;
      const extras = (await db.notes.where('contactId').equals(l.id).count()) + (await db.tasks.where('contactId').equals(l.id).count());
      if (extras) await db.contacts.update(l.id, { remoteId: undefined, dirty: 0, syncError: 'Excluído na API por alguém da equipe — mantido aqui por ter notas/tarefas.' });
      else {
        await db.scheduled.where('contactId').equals(l.id).delete();
        await db.interactions.where('contactId').equals(l.id).delete();
        await db.contacts.delete(l.id);
      }
      n++;
    }
  }
  return n;
}

async function applyRemoteContact(r: RContact, byRemote: Map<string, Contact>, byPhone: Map<string, Contact>, tagByRemote: Map<string, Tag>): Promise<boolean> {
  const remoteLocalTags = r.tags.map((t) => tagByRemote.get(t.id)?.id).filter(Boolean) as string[];
  const rTags = sortedIds(r.tags.map((t) => t.id));
  const info = { whatsappName: r.whatsapp_name, pushName: r.push_name };
  let l = byRemote.get(r.id);
  const firstLink = !l;
  if (!l) { const p = byPhone.get(phoneKey(r.phone)); if (p && !p.remoteId) l = p; }
  if (l) {
    if (l.dirty === 1 && !firstLink) { // alteração local pendente: só atualiza informações
      await db.contacts.update(l.id, { ...info, remoteName: r.name, remoteTags: rTags, dirty: 1 });
      return false;
    }
    const localOnly = (await db.tags.bulkGet(l.tagIds)).filter((t) => t && !t.remoteId).map((t) => t!.id);
    const keepLocalName = firstLink && l.name && /^\+?\d[\d\s()-]*$/.test(r.name) && !/^\+?\d[\d\s()-]*$/.test(l.name);
    // 1º vínculo: une as tags locais às do servidor (e envia se ficou diferente)
    const union = firstLink ? [...new Set([...l.tagIds, ...remoteLocalTags])] : [...new Set([...localOnly, ...remoteLocalTags])];
    const needsPush = firstLink && (keepLocalName || sortedIds(union) !== sortedIds([...localOnly, ...remoteLocalTags]));
    const patch: Partial<Contact> = {
      remoteId: r.id, remoteName: r.name, remoteTags: rTags, ...info, syncError: undefined,
      name: keepLocalName ? l.name : r.name, tagIds: union, dirty: needsPush ? 1 : 0,
      email:r.email ?? '',company:r.company ?? r.business_name ?? '',status:(r.status as Contact['status']) ?? 'lead',
      consentStatus:(r.consent_status as Contact['consentStatus']) ?? 'unknown',blocked:!!r.blocked,potentialValue:r.potential_value,
      lastInteractionAt:r.last_interaction_at,nextFollowUpAt:r.next_follow_up_at,statusChangedAt:r.status_changed_at,
      remoteCrm:crmKey(r),
    };
    const changed = firstLink || l.name !== patch.name || sortedIds(l.tagIds) !== sortedIds(union) || l.remoteTags !== rTags || l.remoteCrm !== crmKey(r);
    if (changed || l.whatsappName !== r.whatsapp_name || l.pushName !== r.push_name) await db.contacts.update(l.id, patch);
    return changed;
  }
  const now = nowISO();
  const c: Contact = {
    id: uid(), name: r.name || r.phone, phone: r.phone, tagIds: remoteLocalTags,
    source: r.source === 'whatsapp' ? 'WhatsApp (agenda)' : 'API', company: r.company || r.business_name, createdAt: r.created_at || now, updatedAt: now,
    email:r.email ?? '',status:(r.status as Contact['status']) ?? 'lead',consentStatus:(r.consent_status as Contact['consentStatus']) ?? 'unknown',blocked:!!r.blocked,potentialValue:r.potential_value,
    lastInteractionAt:r.last_interaction_at,nextFollowUpAt:r.next_follow_up_at,statusChangedAt:r.status_changed_at,
    remoteId: r.id, remoteName: r.name, remoteTags: rTags, remoteCrm:crmKey(r), dirty: 0, ...info,
  };
  try { await db.contacts.add(c); byPhone.set(phoneKey(c.phone), c); byRemote.set(r.id, c); return true; } catch { return false; }
}

async function pushContacts(): Promise<number> {
  let n = 0;
  const dirty = (await db.contacts.where('dirty').equals(1).toArray()).slice(0, MAX_OPS);
  for (const c of dirty) {
    if (c.isDemo) { await db.contacts.update(c.id, { dirty: 0 }); continue; }
    const tags = await remoteTagIds(c);
    try {
      if (!c.remoteId) {
        let r: RContact | undefined;
        try {
          r = await waData.createContact({ phone: c.phone, name: c.name, tag_ids: tags });
        } catch (e) {
          if (!isX(e, 'conflict')) throw e;
          // já existe lá (ex.: veio da agenda): vincula pelo telefone
          const found = (await waData.listContacts({ search: c.phone, limit: 20 })).items.find((x) => phoneKey(x.phone) === phoneKey(c.phone));
          if (!found) throw e;
          r = found;
          if (found.name !== c.name) r = await waData.renameContact({ id: found.id, name: c.name });
          if (sortedIds(found.tags.map((t) => t.id)) !== sortedIds([...new Set([...found.tags.map((t) => t.id), ...tags])])) r = await waData.setContactTags({ id: found.id, tag_ids: [...new Set([...found.tags.map((t) => t.id), ...tags])] });
        }
        const crm = await waData.updateContactCRM({id:r.id,email:c.email??'',company:c.company??'',status:c.status,consent_status:c.consentStatus,blocked:c.blocked,potential_value:c.potentialValue,last_interaction_at:c.lastInteractionAt,next_follow_up_at:c.nextFollowUpAt,status_changed_at:c.statusChangedAt});
        await db.contacts.update(c.id, { remoteId: r.id, remoteName: r.name, remoteTags: sortedIds(r.tags.map((t) => t.id)), remoteCrm:crmKey(crm), whatsappName: r.whatsapp_name, pushName: r.push_name, syncError: undefined, dirty: 0 });
      } else {
        let rn = c.remoteName, rt = c.remoteTags;
        if (c.name.trim() && c.name !== c.remoteName) rn = (await waData.renameContact({ id: c.remoteId, name: c.name.slice(0, 100) })).name;
        if (sortedIds(tags) !== c.remoteTags) rt = sortedIds((await waData.setContactTags({ id: c.remoteId, tag_ids: tags.slice(0, 50) })).tags.map((t) => t.id));
        let rc = c.remoteCrm;
        const currentCrm = JSON.stringify({ email: c.email ?? '', company: c.company ?? '', status: c.status, consent: c.consentStatus, blocked: !!c.blocked, value: c.potentialValue ?? null, last: c.lastInteractionAt ?? null, next: c.nextFollowUpAt ?? null, changed: c.statusChangedAt ?? null });
        if (currentCrm !== c.remoteCrm) {
          const r = await waData.updateContactCRM({ id: c.remoteId, email: c.email ?? '', company: c.company ?? '', status: c.status, consent_status: c.consentStatus, blocked: c.blocked, potential_value: c.potentialValue, last_interaction_at: c.lastInteractionAt, next_follow_up_at: c.nextFollowUpAt, status_changed_at: c.statusChangedAt });
          rc = crmKey(r);
        }
        await db.contacts.update(c.id, { remoteName: rn, remoteTags: rt, remoteCrm: rc, syncError: undefined, dirty: 0 });
      }
      n++;
    } catch (e) {
      if (isX(e, 'not_found')) await db.contacts.update(c.id, { remoteId: undefined, dirty: 1 }); // apagado lá: recria
      else if (isX(e, 'invalid')) await db.contacts.update(c.id, { syncError: (e as Error).message, dirty: 0 }); // fica só aqui
      else throw e;
    }
  }
  return n;
}

// ---------------- templates ----------------

async function pullTemplates(): Promise<number> {
  const remote = await waData.listTemplates();
  const locals = await db.templates.toArray();
  const byRemote = new Map(locals.filter((t) => t.remoteId).map((t) => [t.remoteId!, t]));
  const byName = new Map(locals.filter((t) => !t.remoteId).map((t) => [t.name.toLowerCase(), t]));
  const seen = new Set<string>();
  let n = 0;
  for (const r of remote) {
    seen.add(r.id);
    const l = byRemote.get(r.id) ?? byName.get(r.name.toLowerCase());
    if (l) {
      if (l.dirty === 1 && l.remoteId === r.id) continue;
      if (l.remoteId !== r.id || l.name !== r.name || l.content !== r.content) {
        await db.templates.update(l.id, { remoteId: r.id, name: r.name, content: r.content, variables: extractVariables(r.content), remoteSkip: undefined, dirty: 0 });
        n++;
      }
    } else {
      await db.templates.add({
        id: uid(), name: r.name, category: 'custom', content: r.content, variables: extractVariables(r.content), favorite: false, usageCount: 0,
        createdAt: r.created_at, updatedAt: r.updated_at, remoteId: r.id, dirty: 0,
      } satisfies MessageTemplate);
      n++;
    }
  }
  for (const l of locals) if (l.remoteId && !seen.has(l.remoteId) && l.dirty !== 1) { await db.templates.delete(l.id); n++; }
  return n;
}

async function pushTemplates(): Promise<number> {
  let n = 0;
  for (const t of await db.templates.where('dirty').equals(1).toArray()) {
    if (t.isDemo) { await db.templates.update(t.id, { dirty: 0 }); continue; }
    const bad = unsupportedVars(t.content);
    if (bad.length) {
      await db.templates.update(t.id, { dirty: 0, remoteSkip: `Usa ${bad.map((v) => `{{${v}}}`).join(', ')} — a API só aceita {{nome}}, {{primeiro_nome}} e {{telefone}}.` });
      continue;
    }
    try {
      if (!t.remoteId) {
        try {
          const r = await waData.createTemplate({ name: t.name.slice(0, 100), content: t.content });
          await db.templates.update(t.id, { remoteId: r.id, remoteSkip: undefined, dirty: 0 });
        } catch (e) {
          if (!isX(e, 'conflict')) throw e;
          const r = (await waData.listTemplates()).find((x) => x.name.toLowerCase() === t.name.toLowerCase());
          if (!r) throw e;
          if (r.content !== t.content) await waData.updateTemplate({ id: r.id, name: r.name, content: t.content });
          await db.templates.update(t.id, { remoteId: r.id, remoteSkip: undefined, dirty: 0 });
        }
      } else {
        await waData.updateTemplate({ id: t.remoteId, name: t.name.slice(0, 100), content: t.content });
        await db.templates.update(t.id, { remoteSkip: undefined, dirty: 0 });
      }
      n++;
    } catch (e) {
      if (isX(e, 'not_found')) await db.templates.update(t.id, { remoteId: undefined });
      else if (isX(e, 'invalid', 'conflict')) await db.templates.update(t.id, { dirty: 0, remoteSkip: (e as Error).message });
      else throw e;
    }
  }
  return n;
}

async function pullQuickReplies() {
  const items = await waData.listQuickReplies();
  await storageSet('local', QUICK_REPLIES_KEY, items.map((x) => ({ id: x.id, shortcut: x.shortcut, content: x.content })));
}

// ---------------- tarefas e notas compartilhadas ----------------

const taskStatus = (s: Task['status']): Task['status'] => s;
const columnKind = (s: Task['status']) => s;

async function pullTaskColumns(): Promise<number> {
  const remote = await waData.listTaskColumns();
  const settings = await getSettings();
  const local = settings.taskColumns;
  const mapped = [...local];
  const seenColumns=new Set(remote.map((c)=>c.id));
  for (const col of remote) {
    const hit = mapped.findIndex((x) => x.remoteId === col.id);
    if (hit >= 0) {
      const current=mapped[hit];
      if(current.dirty===1){const updated=await waData.updateTaskColumn({id:col.id,name:current.name,color:current.color,kind:current.status,position:hit});mapped[hit]={...current,remoteId:updated.id,dirty:0}}
      else mapped[hit] = { ...current, name: col.name, color: col.color, status: col.kind, remoteId: col.id, dirty:0 };
      continue;
    }
    const same = mapped.findIndex((x) => !x.remoteId && x.status === col.kind && x.name.toLowerCase() === col.name.toLowerCase());
    if (same >= 0) mapped[same] = { ...mapped[same], remoteId: col.id, dirty:0 };
    else mapped.push({ id: uid(), name: col.name, color: col.color, status: col.kind, remoteId: col.id });
  }
  for(let i=mapped.length-1;i>=0;i--)if(mapped[i].remoteId&&!seenColumns.has(mapped[i].remoteId!))mapped.splice(i,1);
  for (const col of mapped.filter((x) => !x.remoteId)) {
    const created = await waData.createTaskColumn({ name: col.name, color: col.color, kind: columnKind(col.status), position: mapped.indexOf(col) });
    col.remoteId = created.id;
  }
  await waData.reorderTaskColumns({ ids: mapped.map((x) => x.remoteId).filter((x): x is string => !!x) });
  for (const col of mapped) col.dirty = 0;
  await saveSettings({ taskColumns: mapped });
  return remote.length;
}

function taskFromRemote(r: RTask, contactId?: string, columnId?: string): Task {
  return { id: uid(), remoteId: r.id, contactId, columnId, assignedTo: r.assigned_to, title: r.title, description: r.description, category: r.category, value: r.value, paymentMethod: r.payment_method as Task['paymentMethod'], dueAt: r.due_at, priority: r.priority, status: taskStatus(r.status), completedAt: r.completed_at, createdAt: r.created_at, updatedAt: r.updated_at, dirty: 0 };
}

async function pullTasks(): Promise<number> {
  const remoteColumns = await getSettings();
  const remoteColumnToLocal = new Map(remoteColumns.taskColumns.filter((x) => x.remoteId).map((x) => [x.remoteId!, x.id]));
  const localContacts = new Map((await db.contacts.toArray()).filter((x) => x.remoteId).map((x) => [x.remoteId!, x.id]));
  const locals = await db.tasks.toArray();
  const byRemote = new Map(locals.filter((x) => x.remoteId).map((x) => [x.remoteId!, x]));
  const seen=new Set<string>();
  let offset = 0, total = Infinity, count = 0;
  for (let guard = 0; guard < 100 && offset < total; guard++) {
    const page = await waData.listTasks({ limit: 200, offset }); total = page.total;
    for (const r of page.items) {
      seen.add(r.id);
      const l = byRemote.get(r.id);
      if (l?.dirty === 1) continue;
      const contactId = r.contact_id ? localContacts.get(r.contact_id) : undefined;
      const columnId = r.column_id ? remoteColumnToLocal.get(r.column_id) : undefined;
      if (l) { await db.tasks.update(l.id, { ...taskFromRemote(r, contactId, columnId), id: l.id }); }
      else await db.tasks.add(taskFromRemote(r, contactId, columnId));
      count++;
    }
    offset += page.items.length; if (!page.items.length) break;
  }
  for(const old of locals)if(old.remoteId&&!seen.has(old.remoteId)&&old.dirty!==1){await db.tasks.delete(old.id);count++}
  return count;
}

async function pullNotes(): Promise<number> {
  const contacts = await db.contacts.filter((c) => !!c.remoteId).toArray();
  const localByRemote = new Map(contacts.map((c) => [c.remoteId!, c.id]));
  const existing = new Map((await db.notes.toArray()).filter((n) => n.remoteId).map((n) => [n.remoteId!, n]));
  const seen=new Set<string>();
  let count = 0;
  for (const c of contacts) {
    const remoteNotes: RNote[] = await waData.listNotes({ contact_id: c.remoteId! });
    for (const r of remoteNotes) {
      seen.add(r.id);
      const old = existing.get(r.id); if (old?.dirty === 1) continue;
      const next: Note = { id: old?.id ?? uid(), remoteId: r.id, contactId: localByRemote.get(r.contact_id) ?? c.id, content: r.content, type: r.type as Note['type'], pinned: r.pinned, history: r.history.map((h) => ({ content: h.content, type: h.type as Note['type'], editedAt: h.edited_at })), createdAt: r.created_at, updatedAt: r.updated_at, dirty: 0 };
      await db.notes.put(next); count++;
    }
  }
  for(const old of existing.values())if(!seen.has(old.remoteId!)&&old.dirty!==1){await db.notes.delete(old.id);count++}
  return count;
}

async function pushTasksAndNotes(): Promise<number> {
  const settings = await getSettings();
  const localColumnToRemote = new Map(settings.taskColumns.filter((x) => x.remoteId).map((x) => [x.id, x.remoteId!]));
  let count = 0;
  for (const t of (await db.tasks.where('dirty').equals(1).toArray()).slice(0, MAX_OPS)) {
    if (t.isDemo) { await db.tasks.update(t.id, { dirty: 0 }); continue; }
    const c = t.contactId ? await db.contacts.get(t.contactId) : undefined;
    if (t.contactId && !c?.remoteId) continue;
    const body = { ...(c?.remoteId ? { contact_id: c.remoteId } : {}), ...(t.columnId && localColumnToRemote.get(t.columnId) ? { column_id: localColumnToRemote.get(t.columnId) } : {}), ...(t.assignedTo ? { assigned_to: t.assignedTo } : {}), title: t.title, description: t.description ?? '', category: t.category ?? '', value: t.value, payment_method: t.paymentMethod, due_at: t.dueAt, priority: t.priority, status: t.status };
    try {
      const r = t.remoteId ? await waData.updateTask({ id: t.remoteId, ...body }) : await waData.createTask(body as Omit<RTask, 'id' | 'created_at' | 'updated_at'>);
      await db.tasks.update(t.id, { remoteId: r.id, dirty: 0 }); count++;
    } catch (e) { if (isX(e, 'not_found')) await db.tasks.update(t.id, { remoteId: undefined }); else throw e; }
  }
  for (const n of (await db.notes.where('dirty').equals(1).toArray()).slice(0, MAX_OPS)) {
    if (n.isDemo) { await db.notes.update(n.id, { dirty: 0 }); continue; }
    const c = await db.contacts.get(n.contactId); if (!c?.remoteId) continue;
    const payload = { content: n.content, type: n.type, pinned: n.pinned };
    const r = n.remoteId ? await waData.updateNote({ id: n.remoteId, ...payload }) : await waData.createNote({ contact_id: c.remoteId, ...payload });
    await db.notes.update(n.id, { remoteId: r.id, dirty: 0 }); count++;
  }
  return count;
}

async function pullDeletions(since: string): Promise<number> {
  let count = 0;
  for (const d of await waData.listDeleted({ since })) {
    if (d.entity === 'contact') {
      const c = await db.contacts.where('remoteId').equals(d.id).first();
      if (c) { const extras = await db.notes.where('contactId').equals(c.id).count() + await db.tasks.where('contactId').equals(c.id).count(); if (extras) await db.contacts.update(c.id, { remoteId: undefined, dirty: 0, syncError: 'Removido do servidor; registros locais mantidos.' }); else await db.contacts.delete(c.id); count++; }
    } else if (d.entity === 'task') { const t = await db.tasks.where('remoteId').equals(d.id).first(); if (t) { await db.tasks.delete(t.id); count++; } }
    else if (d.entity === 'note') { const n = await db.notes.where('remoteId').equals(d.id).first(); if (n) { await db.notes.delete(n.id); count++; } }
    else if (d.entity === 'task_column') { const current=await getSettings();const next=current.taskColumns.filter((c)=>c.remoteId!==d.id);if(next.length!==current.taskColumns.length){await saveSettings({taskColumns:next});count++;} }
    else if (d.entity === 'tag') { const t=await db.tags.where('remoteId').equals(d.id).first();if(t){await db.contacts.where('tagIds').equals(t.id).modify((c)=>{c.tagIds=c.tagIds.filter((x)=>x!==t.id)});await db.tags.delete(t.id);count++;} }
    else if (d.entity === 'template') { const t=await db.templates.where('remoteId').equals(d.id).first();if(t){await db.templates.delete(t.id);count++;} }
  }
  return count;
}

// ---------------- exclusões ----------------

async function pushTombs(): Promise<number> {
  let n = 0;
  for (const t of await db.syncTomb.toArray()) {
    try {
      if (t.entity === 'contact') await waData.deleteContact({ id: t.remoteId });
      else if (t.entity === 'tag') await waData.deleteTag({ id: t.remoteId });
      else if(t.entity==='template') await waData.deleteTemplate({ id: t.remoteId });
      else if(t.entity==='task') await waData.deleteTask({ id: t.remoteId });
      else if(t.entity==='task_column') await waData.deleteTaskColumn({id:t.remoteId});
      else await waData.deleteNote({ id: t.remoteId });
      n++;
    } catch (e) {
      if (!isX(e, 'not_found')) throw e; // já não existe lá: ok
    }
    await db.syncTomb.delete(t.id);
  }
  return n;
}

// ---------------- agendamentos (fila do servidor) ----------------

const LOCAL_FROM_REMOTE: Record<string, ScheduledMessage['status']> = {
  pending: 'scheduled', processing: 'sending', sent: 'sent', failed: 'failed', canceled: 'cancelled',
};

const fromRemoteRecurrence = (r: RRecurrence | undefined, sendAt: string): Recurrence | undefined =>
  (r ? { frequency: r.frequency, anchor: new Date(r.anchor ?? sendAt).toISOString(), ...(r.until ? { until: new Date(r.until).toISOString() } : {}) } : undefined);

async function createRemoteSchedule(m: ScheduledMessage, c: Contact) {
  // a API exige horário no futuro: atrasadas saem em ~15 s
  const sendAt = new Date(Math.max(new Date(m.scheduledAt).getTime(), Date.now() + 15_000)).toISOString();
  const r = await waData.createSchedule({ contact_id: c.remoteId!, text: m.content, send_at: sendAt, recurrence: m.recurrence });
  await db.scheduled.update(m.id, {
    remoteId: r.id, remoteStatus: r.status, remoteContent: m.content, remoteSendAt: m.scheduledAt, remoteRecurrence: recurrenceKey(m.recurrence),
    status: LOCAL_FROM_REMOTE[r.status] ?? 'scheduled', autoWaitReason: undefined, failureReason: undefined, dirty: 0,
  });
}

async function cancelRemote(m: ScheduledMessage): Promise<boolean> {
  try {
    const r = await waData.cancelSchedule({ id: m.remoteId! });
    await db.scheduled.update(m.id, { remoteStatus: r.status });
    return true;
  } catch (e) {
    if (isX(e, 'conflict')) { await applyRemoteSchedule(await waData.getSchedule({ id: m.remoteId! }), true); return false; } // já saiu da fila
    if (isX(e, 'not_found')) return true;
    throw e;
  }
}

async function pushSchedules(): Promise<number> {
  const s = await getSettings();
  let n = 0;
  // contato bloqueado ou que pediu para sair: encerra as repetições dele na fila do servidor
  for (const m of await db.scheduled.filter((x) => !!x.recurrence && x.remoteStatus === 'pending' && x.status === 'scheduled').toArray()) {
    const c = await db.contacts.get(m.contactId);
    const block = c && contactBlockReason(c);
    if (block) await db.scheduled.update(m.id, { status: 'cancelled', failureReason: `Repetição encerrada: ${block}` });
  }
  const dirty = (await db.scheduled.where('dirty').equals(1).toArray()).slice(0, MAX_OPS);
  for (const m of dirty) {
    if (m.isDemo || m.remoteCampaignId) { await db.scheduled.update(m.id, { dirty: 0 }); continue; }
    const c = await db.contacts.get(m.contactId);
    if (!c) { await db.scheduled.update(m.id, { dirty: 0 }); continue; }
    const active = m.status === 'scheduled' || m.status === 'ready';
    try {
      if (m.remoteId && m.remoteStatus === 'pending') {
        const edited = active && (m.content !== m.remoteContent || m.scheduledAt !== m.remoteSendAt || recurrenceKey(m.recurrence) !== (m.remoteRecurrence ?? ''));
        if (m.status === 'cancelled' || m.status === 'paused' || m.status === 'failed' || edited) {
          const ok = await cancelRemote(m);
          if (!ok && m.status === 'cancelled' && m.recurrence) await db.scheduled.update(m.id, { recurrenceEnded: true, dirty: 0 });
          if (!ok) continue; // servidor já está enviando/enviou: o status de lá vale
          // pausado/editado: desvincula; editado é recriado logo abaixo
          await db.scheduled.update(m.id, m.status === 'cancelled' ? { remoteStatus: 'canceled', dirty: 0 } : { remoteId: undefined, remoteStatus: undefined, dirty: edited ? 1 : 0 });
          if (!edited) { n++; continue; }
          m.remoteId = undefined;
        } else { await db.scheduled.update(m.id, { dirty: 0 }); continue; }
      }
      if (!m.remoteId && active) {
        const block = contactBlockReason(c);
        if (block) { await db.scheduled.update(m.id, { status: 'failed', failureReason: block, dirty: 0 }); continue; }
        if (s.autoSend.requireConsent && c.consentStatus !== 'granted') {
          await db.scheduled.update(m.id, { autoWaitReason: 'Contato sem consentimento “Autorizado” — não foi para a fila do servidor (use “Enviar agora” ou ajuste o consentimento).', dirty: 0 });
          continue;
        }
        if (!c.remoteId) {
          await db.scheduled.update(m.id, { autoWaitReason: c.syncError ? `Contato não sincronizado com a API: ${c.syncError}` : 'Aguardando o contato ser enviado para a API…' });
          continue; // continua dirty: tenta de novo na próxima rodada
        }
        await createRemoteSchedule(m, c);
        n++;
        continue;
      }
      await db.scheduled.update(m.id, { dirty: 0 });
    } catch (e) {
      if (isX(e, 'invalid', 'unprocessable')) await db.scheduled.update(m.id, { status: 'failed', failureReason: (e as Error).message, dirty: 0 });
      else if (isX(e, 'not_found')) { await db.contacts.update(c.id, { remoteId: undefined, dirty: 1 }); } // contato sumiu lá: recria e tenta de novo
      else throw e;
    }
  }
  return n;
}

/** Aplica o status do servidor (e registra no histórico quando sai ou falha). */
async function applyRemoteSchedule(r: ROutbound, force = false, local?: ScheduledMessage): Promise<boolean> {
  const l = local ?? (await db.scheduled.where('remoteId').equals(r.id).first());
  if (l) {
    if (l.dirty === 1 && !force) return false;
    if (l.remoteStatus === r.status && l.content === r.content) return false;
    const status = LOCAL_FROM_REMOTE[r.status] ?? l.status;
    await db.scheduled.update(l.id, {
      remoteStatus: r.status, status, content: r.content, remoteContent: r.content, failureReason: r.error, autoWaitReason: undefined,
      ...(r.status === 'sent' ? { sentAt: r.sent_at ?? nowISO(), autoSent: true, externalId: r.whatsapp_message_id, deliveryStatus: 'sent' } : {}),
      dirty: 0,
    });
    if (r.status === 'sent' && l.remoteStatus !== 'sent') {
      await db.contacts.update(l.contactId, { lastInteractionAt: r.sent_at ?? nowISO() });
      await logInteraction(l.contactId, 'message_sent', `Mensagem enviada pela fila do servidor: ${r.content.slice(0, 80)}`, { scheduledId: l.id, via: 'api' });
    }
    if (r.status === 'failed' && l.remoteStatus !== 'failed') await logInteraction(l.contactId, 'message_failed', `Falha no envio pelo servidor: ${r.error ?? ''}`, { scheduledId: l.id });
    return true;
  }
  // criado por alguém da equipe
  if (!r.contact_id) return false;
  const c = await db.contacts.where('remoteId').equals(r.contact_id).first();
  if (!c) return false;
  const recent = Date.now() - new Date(r.updated_at).getTime() < 7 * 86_400_000;
  if (!['pending', 'processing'].includes(r.status) && !recent) return false;
  const now = nowISO();
  const recurrence = fromRemoteRecurrence(r.recurrence, r.send_at);
  const key = recurrenceKey(recurrence);
  // série cancelada enquanto o servidor enviava a ocorrência anterior: cancela esta na próxima rodada
  const ended = r.status === 'pending' && !!recurrence && (await db.scheduled.where('contactId').equals(c.id)
    .filter((m) => !!m.recurrenceEnded && recurrenceKey(m.recurrence) === key && m.content === r.content).count()) > 0;
  await db.scheduled.add({
    id: uid(), contactId: c.id, content: r.content, scheduledAt: r.send_at, status: ended ? 'cancelled' : LOCAL_FROM_REMOTE[r.status] ?? 'scheduled', priority: 'medium',
    failureReason: r.error, sentAt: r.sent_at, createdAt: r.created_at || now, updatedAt: now,
    remoteId: r.id, remoteStatus: r.status, remoteContent: r.content, remoteSendAt: r.send_at, remoteRecurrence: key, recurrence, dirty: ended ? 1 : 0,
  } satisfies ScheduledMessage);
  return true;
}

async function pullSchedules(): Promise<number> {
  let n = 0;
  const page = await waData.listSchedules({ limit: 200 });
  const seen = new Set<string>();
  for (const r of page.items) { seen.add(r.id); if (await applyRemoteSchedule(r)) n++; }
  // os nossos ainda pendentes que não vieram na página (muitos agendamentos mais novos)
  const open = await db.scheduled.filter((m) => !!m.remoteId && !seen.has(m.remoteId) && (m.remoteStatus === 'pending' || m.remoteStatus === 'processing')).limit(30).toArray();
  for (const m of open) {
    try { if (await applyRemoteSchedule(await waData.getSchedule({ id: m.remoteId! }), false, m)) n++; }
    catch (e) { if (isX(e, 'not_found')) await db.scheduled.update(m.id, { status: 'cancelled', remoteStatus: 'canceled', failureReason: 'Removido do servidor (contato excluído?)', dirty: 0 }); else throw e; }
  }
  return n;
}

// ---------------- campanhas ----------------

const LOCAL_CAMPAIGN: Record<string, Campaign['status']> = { scheduled: 'active', running: 'active', completed: 'done', canceled: 'cancelled' };

export async function upsertRemoteCampaign(r: RCampaign, contactIds?: string[]) {
  const l = await db.campaigns.where('remoteId').equals(r.id).first();
  const tpl = r.template_id ? await db.templates.where('remoteId').equals(r.template_id).first() : undefined;
  const base = {
    name: r.name, content: r.content, templateId: tpl?.id, startAt: r.start_at, intervalMinutes: Math.max(1, Math.round(r.interval_seconds / 60)),
    intervalSeconds: r.interval_seconds, status: LOCAL_CAMPAIGN[r.status] ?? 'active', remoteStatus: r.status, stats: r.stats, updatedAt: nowISO(),
  };
  if (l) await db.campaigns.update(l.id, { ...base, ...(contactIds ? { contactIds } : {}) });
  else await db.campaigns.add({ id: uid(), contactIds: contactIds ?? [], createdAt: r.created_at || nowISO(), remoteId: r.id, ...base } satisfies Campaign);
}

async function pullCampaigns() {
  const list = await waData.listCampaigns();
  for (const r of list) await upsertRemoteCampaign(r);
}

/**
 * Cria a campanha NA FILA DO SERVIDOR. Só para conteúdo com variáveis aceitas pela API;
 * o resto vira agendamentos individuais (que também vão para o servidor).
 */
export async function createRemoteCampaign(p: { name: string; content: string; templateId?: string; contactIds: string[]; startAt?: string; intervalSeconds: number; onlyConsented: boolean }) {
  if (unsupportedVars(p.content).length) throw new WaApiException({ code: 'invalid', message: 'A mensagem usa variáveis que a API não aceita.' });
  await runRemoteSync(); // garante que os contatos selecionados já existem lá
  const contacts = (await db.contacts.bulkGet(p.contactIds)).filter(Boolean) as Contact[];
  const eligible = contacts.filter((c) => !contactBlockReason(c) && (!p.onlyConsented || c.consentStatus === 'granted'));
  const linked = eligible.filter((c) => c.remoteId);
  if (!linked.length) throw new WaApiException({ code: 'invalid', message: 'Nenhum contato elegível está sincronizado com a API ainda. Tente “Sincronizar agora” e crie de novo.' });
  if (linked.length > 5000) throw new WaApiException({ code: 'invalid', message: 'A API aceita no máximo 5000 contatos por campanha.' });
  const tpl = p.templateId ? await db.templates.get(p.templateId) : undefined;
  const useTemplate = tpl?.remoteId && tpl.content === p.content && tpl.dirty !== 1;
  const startAt = p.startAt && new Date(p.startAt).getTime() > Date.now() + 5_000 ? new Date(p.startAt).toISOString() : undefined;
  const r = await waData.createCampaign({
    name: p.name.trim().slice(0, 100),
    ...(useTemplate ? { template_id: tpl!.remoteId! } : { text: p.content }),
    contact_ids: linked.map((c) => c.remoteId!),
    start_at: startAt,
    interval_seconds: Math.min(CAMPAIGN_INTERVAL.max, Math.max(CAMPAIGN_INTERVAL.min, Math.round(p.intervalSeconds) || CAMPAIGN_INTERVAL.default)),
  });
  await upsertRemoteCampaign(r, linked.map((c) => c.id));
  return { campaign: r, skipped: contacts.length - linked.length };
}

/** Nome comparável: sem maiúsculas, acentos, espaços extras e variações de emoji (U+FE0F etc.). */
export const nameKey = (s?: string) =>
  (s ?? '').normalize('NFKD').replace(/[̀-ͯ︀-️‍]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Procura na API (agenda do celular sincronizada) um contato com exatamente este nome e o traz para cá.
 * Usado quando o WhatsApp Web não mostra o número da conversa (contatos com LID). Só devolve se for único.
 */
export async function findRemoteContactByName(name: string): Promise<Contact | undefined> {
  const key = nameKey(name);
  const u = await getAuthUser();
  if (!key || !u || u.role === 'admin') return undefined;
  let items: RContact[];
  try { items = (await waData.listContacts({ search: name.trim().slice(0, 100), limit: 20 })).items; } catch { return undefined; }
  const hits = items.filter((r) => [r.name, r.whatsapp_name, r.push_name].some((n) => n && nameKey(n) === key));
  if (new Set(hits.map((r) => phoneKey(r.phone))).size !== 1) return undefined; // nenhum ou ambíguo
  const r = hits[0];
  const locals = await db.contacts.toArray();
  const byRemote = new Map(locals.filter((c) => c.remoteId).map((c) => [c.remoteId!, c]));
  const byPhone = new Map(locals.map((c) => [phoneKey(c.phone), c]));
  const tagByRemote = new Map((await db.tags.toArray()).filter((t) => t.remoteId).map((t) => [t.remoteId!, t]));
  await applyRemoteContact(r, byRemote, byPhone, tagByRemote);
  return db.contacts.where('remoteId').equals(r.id).first();
}
