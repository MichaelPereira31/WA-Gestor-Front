// Campanhas: a mesma mensagem (personalizada por contato) agendada para um público,
// espaçada por intervalo e encaixada no horário comercial. O envio usa o mesmo motor
// (assistido ou automático), então limites, opt-out e bloqueios continuam valendo.
import { db } from '../storage/db';
import type { Campaign, Contact, ScheduledMessage } from '../domain/types';
import { getSettings } from '../storage/settings';
import { nowISO, uid, renderTemplate } from '../utils';
import { DomainError } from './contacts';
import { templateVarsFor } from './entities';
import { contactBlockReason, scheduleMessage } from './scheduling';
import { audit } from './log';

export interface CampaignInput {
  name: string;
  content: string;
  templateId?: string;
  contactIds: string[];
  startAt: string;
  intervalMinutes: number;
  extraVars: Record<string, string>;
  onlyConsented: boolean;
}

export interface CampaignPreviewItem { contact: Contact; text?: string; skip?: string; at?: string }

/** Próximo horário válido dentro do horário comercial a partir de `d`. */
async function nextBusinessSlot(d: Date): Promise<Date> {
  const { businessHours: bh } = await getSettings();
  const [sh, sm] = bh.start.split(':').map(Number);
  const [eh, em] = bh.end.split(':').map(Number);
  const x = new Date(d);
  for (let i = 0; i < 14; i++) {
    const startM = sh * 60 + sm, endM = eh * 60 + em, nowM = x.getHours() * 60 + x.getMinutes();
    if (bh.days.includes(x.getDay())) {
      if (nowM < startM) { x.setHours(sh, sm, 0, 0); return x; }
      if (nowM < endM) return x;
    }
    x.setDate(x.getDate() + 1);
    x.setHours(sh, sm, 0, 0);
    if (bh.days.includes(x.getDay())) return x;
  }
  return d;
}

export async function previewCampaign(input: Omit<CampaignInput, 'name'>): Promise<CampaignPreviewItem[]> {
  const s = await getSettings();
  const contacts = (await db.contacts.bulkGet(input.contactIds)).filter(Boolean) as Contact[];
  const interval = Math.max(1, input.intervalMinutes, Math.ceil(s.sending.minIntervalSeconds / 60));
  let t = await nextBusinessSlot(new Date(input.startAt));
  const out: CampaignPreviewItem[] = [];
  for (const c of contacts) {
    const block = contactBlockReason(c);
    if (block) { out.push({ contact: c, skip: c.blocked ? 'Bloqueado' : 'Não contatar' }); continue; }
    if (input.onlyConsented && c.consentStatus !== 'granted') { out.push({ contact: c, skip: 'Sem consentimento' }); continue; }
    const text = renderTemplate(input.content, { ...(await templateVarsFor(c)), ...input.extraVars });
    if (/\{\{\s*\w+\s*\}\}/.test(text)) { out.push({ contact: c, text, skip: 'Variável sem valor' }); continue; }
    out.push({ contact: c, text, at: t.toISOString() });
    t = await nextBusinessSlot(new Date(t.getTime() + interval * 60_000));
  }
  return out;
}

export async function createCampaign(input: CampaignInput) {
  if (!input.name.trim()) throw new DomainError('Dê um nome à campanha.');
  if (!input.content.trim()) throw new DomainError('Escreva a mensagem ou escolha um template.');
  if (!input.contactIds.length) throw new DomainError('Selecione o público.');
  const items = (await previewCampaign(input)).filter((i) => !i.skip);
  if (!items.length) throw new DomainError('Nenhum contato elegível (verifique consentimento, bloqueios e variáveis).');
  const now = nowISO();
  const camp: Campaign = {
    id: uid(), name: input.name.trim(), content: input.content, templateId: input.templateId, contactIds: items.map((i) => i.contact.id),
    startAt: items[0].at!, intervalMinutes: input.intervalMinutes, status: 'active', createdAt: now, updatedAt: now,
  };
  await db.campaigns.add(camp);
  for (const i of items) await scheduleMessage({ contactId: i.contact.id, content: i.text!, scheduledAt: i.at!, templateId: input.templateId, sequenceId: camp.id, priority: 'low' });
  await audit('schedule', 'create', `Campanha “${camp.name}” criada com ${items.length} mensagem(ns)`, camp.id);
  return { campaign: camp, scheduled: items.length };
}

const PENDING: ScheduledMessage['status'][] = ['scheduled', 'ready', 'paused'];

export async function pauseCampaign(id: string) {
  await db.scheduled.where('sequenceId').equals(id).filter((m) => m.status === 'scheduled' || m.status === 'ready').modify({ status: 'paused', updatedAt: nowISO() });
  await db.campaigns.update(id, { status: 'paused', updatedAt: nowISO() });
}

export async function resumeCampaign(id: string) {
  const now = nowISO();
  const msgs = await db.scheduled.where('sequenceId').equals(id).filter((m) => m.status === 'paused').toArray();
  for (const m of msgs) await db.scheduled.update(m.id, { status: m.scheduledAt <= now ? 'ready' : 'scheduled', updatedAt: now });
  await db.campaigns.update(id, { status: 'active', updatedAt: now });
}

export async function cancelCampaign(id: string) {
  await db.scheduled.where('sequenceId').equals(id).filter((m) => PENDING.includes(m.status)).modify({ status: 'cancelled', failureReason: 'Campanha cancelada', updatedAt: nowISO() });
  await db.campaigns.update(id, { status: 'cancelled', updatedAt: nowISO() });
}

export async function deleteCampaign(id: string) {
  await cancelCampaign(id);
  await db.campaigns.delete(id);
}

export function campaignStats(msgs: ScheduledMessage[]) {
  const by = (s: ScheduledMessage['status'][]) => msgs.filter((m) => s.includes(m.status)).length;
  return {
    total: msgs.length,
    sent: by(['sent']),
    pending: by(['scheduled', 'ready', 'sending', 'awaiting_confirmation']),
    paused: by(['paused']),
    failed: by(['failed']),
    cancelled: by(['cancelled']),
  };
}
