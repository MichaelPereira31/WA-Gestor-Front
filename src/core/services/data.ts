// Importação/exportação CSV, backup JSON, exclusão de dados, retenção e dados de demonstração.
import { db } from '../storage/db';
import type { Contact, ContactStatus } from '../domain/types';
import { CONTACT_STATUS } from '../domain/labels';
import { getSettings, saveSettings } from '../storage/settings';
import { isValidPhone, normalizePhone, normalizeText, nowISO, parseCSV, phoneKey, toCSV, uid, addDays } from '../utils';
import { audit } from './log';
import { ensureTag } from './entities';

// ---------- CSV ----------

const HEADER_ALIASES: Record<string, keyof Contact | 'tags'> = {
  nome: 'name', name: 'name',
  telefone: 'phone', phone: 'phone', celular: 'phone', whatsapp: 'phone', numero: 'phone',
  email: 'email', 'e-mail': 'email',
  empresa: 'company', company: 'company',
  origem: 'source', source: 'source',
  responsavel: 'owner', owner: 'owner',
  categoria: 'category', category: 'category',
  status: 'status',
  tags: 'tags',
  valor: 'potentialValue', 'valor potencial': 'potentialValue', value: 'potentialValue',
  observacoes: 'observations', obs: 'observations', notes: 'observations',
};

export interface ImportPreview {
  rows: Partial<Contact & { tags: string }>[];
  invalid: { line: number; reason: string }[];
  duplicates: { line: number; name: string; existing: string }[];
  mapped: string[];
}

export async function previewCSV(text: string): Promise<ImportPreview> {
  const { defaultCountryCode } = await getSettings();
  const [head, ...body] = parseCSV(text);
  if (!head) return { rows: [], invalid: [], duplicates: [], mapped: [] };
  const cols = head.map((h) => HEADER_ALIASES[normalizeText(h.trim())]);
  const existing = await db.contacts.toArray();
  const known = new Map(existing.map((c) => [phoneKey(c.phone), c.name]));
  const out: ImportPreview = { rows: [], invalid: [], duplicates: [], mapped: cols.filter(Boolean) as string[] };
  body.forEach((r, i) => {
    const line = i + 2;
    const o: Record<string, string> = {};
    cols.forEach((k, j) => k && (o[k] = (r[j] ?? '').trim()));
    const phone = normalizePhone(o.phone ?? '', defaultCountryCode);
    if (!o.name && !phone) return;
    if (!isValidPhone(phone)) return void out.invalid.push({ line, reason: `Telefone inválido: "${o.phone ?? ''}"` });
    const k = phoneKey(phone);
    if (known.has(k)) return void out.duplicates.push({ line, name: o.name || phone, existing: known.get(k)! });
    known.set(k, o.name || phone);
    out.rows.push({ ...o, name: o.name || phone, phone, potentialValue: o.potentialValue ? Number(o.potentialValue.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3})/g, '').replace(',', '.')) || undefined : undefined } as Partial<Contact & { tags: string }>);
  });
  return out;
}

const statusFromLabel = (v?: string): ContactStatus => {
  if (!v) return 'lead';
  const n = normalizeText(v);
  const hit = (Object.keys(CONTACT_STATUS) as ContactStatus[]).find((k) => k === v || normalizeText(CONTACT_STATUS[k].label) === n);
  return hit ?? 'lead';
};

export async function commitImport(p: ImportPreview): Promise<number> {
  const now = nowISO();
  const contacts: Contact[] = [];
  for (const r of p.rows) {
    const tagIds: string[] = [];
    for (const name of (r.tags ?? '').split(/[|;,]/).map((s) => s.trim()).filter(Boolean)) tagIds.push((await ensureTag(name)).id);
    contacts.push({
      id: uid(),
      name: r.name!,
      phone: r.phone!,
      email: r.email || undefined,
      company: r.company || undefined,
      source: r.source || 'Importação CSV',
      owner: r.owner || undefined,
      category: r.category || undefined,
      status: statusFromLabel(r.status as string | undefined),
      potentialValue: r.potentialValue,
      observations: r.observations || undefined,
      tagIds,
      consentStatus: 'unknown',
      blocked: false,
      createdAt: now,
      updatedAt: now,
      statusChangedAt: now,
    });
  }
  await db.contacts.bulkAdd(contacts);
  await audit('data', 'import', `${contacts.length} contato(s) importado(s) via CSV`);
  return contacts.length;
}

export async function exportContactsCSV(ids?: string[]): Promise<string> {
  const [contacts, tags] = await Promise.all([ids ? db.contacts.bulkGet(ids) : db.contacts.toArray(), db.tags.toArray()]);
  const tagName = new Map(tags.map((t) => [t.id, t.name]));
  const rows: (string | number | undefined)[][] = [
    ['Nome', 'Telefone', 'Email', 'Empresa', 'Origem', 'Responsável', 'Categoria', 'Status', 'Tags', 'Valor potencial', 'Último contato', 'Próximo contato', 'Consentimento', 'Observações', 'Cadastro'],
  ];
  for (const c of contacts) {
    if (!c) continue;
    rows.push([c.name, c.phone, c.email, c.company, c.source, c.owner, c.category, CONTACT_STATUS[c.status].label, c.tagIds.map((t) => tagName.get(t)).filter(Boolean).join('|'), c.potentialValue, c.lastInteractionAt, c.nextFollowUpAt, c.consentStatus, c.observations, c.createdAt]);
  }
  await audit('data', 'export', `${rows.length - 1} contato(s) exportado(s) em CSV`);
  return toCSV(rows);
}

// ---------- Backup completo ----------

const TABLES = ['contacts', 'tags', 'notes', 'tasks', 'templates', 'scheduled', 'interactions', 'automations', 'audit', 'webhooks', 'outbox', 'campaigns', 'autoReplyRules', 'autoReplyLog'] as const;

export async function exportBackup(): Promise<string> {
  const data: Record<string, unknown> = { app: 'wa-gerencia-crm', version: 1, exportedAt: nowISO(), settings: await getSettings() };
  for (const t of TABLES) data[t] = await db.table(t).toArray();
  await audit('data', 'export', 'Backup completo exportado');
  return JSON.stringify(data, null, 2);
}

export async function importBackup(json: string) {
  const data = JSON.parse(json) as Record<string, unknown>;
  if (data.app !== 'wa-gerencia-crm' && data.app !== 'wa-gestor-crm') throw new Error('Arquivo de backup inválido.');
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      await db.table(t).clear();
      if (Array.isArray(data[t])) await db.table(t).bulkPut(data[t] as object[]);
    }
  });
  // backup de versão anterior: tabelas novas simplesmente ficam vazias
  await audit('data', 'import', 'Backup restaurado');
}

export async function wipeAllData() {
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) await db.table(t).clear();
  });
  await saveSettings({ demoSeeded: true });
  await audit('data', 'wipe', 'Todos os dados foram excluídos');
}

export async function removeDemoData() {
  await db.transaction('rw', TABLES.filter((t) => t !== 'automations' && t !== 'audit').map((t) => db.table(t)), async () => {
    for (const t of ['contacts', 'tags', 'notes', 'tasks', 'templates', 'scheduled', 'interactions'] as const)
      await db.table(t).filter((r: { isDemo?: boolean }) => !!r.isDemo).delete();
  });
  await audit('data', 'wipe', 'Dados de demonstração removidos');
}

export async function countDemo() {
  return db.contacts.filter((c) => !!c.isDemo).count();
}

/** Remove histórico de interações mais antigo que a retenção configurada. */
export async function applyRetention() {
  const { retentionDays } = await getSettings();
  if (!retentionDays) return 0;
  const cutoff = addDays(new Date(), -retentionDays).toISOString();
  const n = await db.interactions.where('createdAt').below(cutoff).delete();
  await db.audit.where('createdAt').below(cutoff).delete();
  return n;
}
