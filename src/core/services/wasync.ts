// Sincronização de contatos com as conversas do WhatsApp Web.
// - Conversas com número visível (não salvos na agenda) → cadastro direto.
// - Contatos salvos (só nome) → o content script abre a conversa uma única vez para descobrir o número;
//   o resultado fica num índice local (nome → telefone) e as próximas sincronizações não reabrem.
// Grupos são ignorados. Nada é apagado do CRM.
import { db } from '../storage/db';
import type { Contact } from '../domain/types';
import { getSettings } from '../storage/settings';
import { formatPhone, normalizePhone, nowISO } from '../utils';
import { createContact, findByPhone } from './contacts';
import { audit } from './log';
import type { ImportChatsResult, ImportedChat, TabMessage } from '../../shared/messages';

const INDEX_KEY = 'waChatIndex'; // { [título da conversa]: telefone | null }
const STATE_KEY = 'waSyncState';
const LINKS_KEY = 'nameLinks'; // { [título]: contactId } — usado quando o WhatsApp esconde o número

export interface SyncSummary {
  at: string;
  scanned: number;
  created: number;
  updated: number;
  existing: number;
  noPhone: number;
  interrupted?: boolean;
  error?: string;
}

const store = () => (typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null);
async function getKey<T>(k: string, def: T): Promise<T> {
  const s = store();
  if (!s) return def;
  return ((await s.get(k))[k] as T) ?? def;
}
const setKey = async (k: string, v: unknown) => { await store()?.set({ [k]: v }); };

export const getChatIndex = () => getKey<Record<string, string | null>>(INDEX_KEY, {});
export const getSyncState = () => getKey<SyncSummary | null>(STATE_KEY, null);

const looksLikePhone = (s: string) => /^\+?[\d\s().-]{8,}$/.test(s.trim());

/** Aplica no CRM o resultado da leitura das conversas. */
export async function applySync(chats: ImportedChat[], extra: Partial<SyncSummary> = {}): Promise<SyncSummary> {
  const { defaultCountryCode } = await getSettings();
  const index = await getChatIndex();
  const links = await getKey<Record<string, string>>(LINKS_KEY, {});
  const sum: SyncSummary = { at: nowISO(), scanned: chats.length, created: 0, updated: 0, existing: 0, noPhone: 0, ...extra };

  for (const ch of chats) {
    if (ch.group) { if (ch.name) index[ch.name] = null; continue; } // grupo: lembra para não reabrir
    let phone = ch.phone ? normalizePhone(ch.phone, defaultCountryCode) : undefined;
    const name = ch.name?.trim();
    if (!phone && name && index[name]) phone = index[name]!; // conhecido de sincronizações anteriores
    if (name) index[name] = phone ?? index[name] ?? null;
    if (!phone) {
      if (!(name && links[name])) sum.noPhone++;
      else sum.existing++;
      continue;
    }
    let c: Contact | undefined = await findByPhone(phone);
    if (c) {
      const patch: Partial<Contact> = {};
      if (name && looksLikePhone(c.name) && !looksLikePhone(name)) patch.name = name;
      if (c.consentStatus === 'unknown') patch.consentStatus = 'granted'; // quem pediu opt-out continua fora
      if (Object.keys(patch).length) {
        await db.contacts.update(c.id, { ...patch, updatedAt: nowISO() });
        sum.updated++;
      } else sum.existing++;
    } else {
      try {
        c = await createContact({ name: name && !looksLikePhone(name) ? name : formatPhone(phone), phone, source: 'WhatsApp', consentStatus: 'granted' });
        sum.created++;
      } catch {
        sum.existing++;
      }
    }
    if (name && c) links[name] = c.id;
  }
  await setKey(INDEX_KEY, index);
  await setKey(LINKS_KEY, links);
  await setKey(STATE_KEY, sum);
  if (sum.created || sum.updated) await audit('data', 'import', `Sincronização com WhatsApp: ${sum.created} novo(s), ${sum.updated} atualizado(s)`);
  return sum;
}

/**
 * Executa a sincronização completa. `sendToTab` entrega a mensagem ao content script da aba do WhatsApp
 * (chrome.tabs.sendMessage), permitindo rodar tanto do dashboard quanto do service worker.
 */
export async function syncWhatsAppContacts(
  sendToTab: (m: TabMessage) => Promise<ImportChatsResult | undefined>,
  opts: { limit?: number; maxOpen?: number; respectIdle?: boolean; openSaved?: boolean } = {},
): Promise<SyncSummary> {
  const s = await getSettings();
  const index = await getChatIndex();
  const known = Object.keys(index); // títulos já resolvidos (com ou sem número) não são reabertos
  const r = await sendToTab({
    type: 'IMPORT_CHATS', limit: opts.limit ?? 1000, openNamed: opts.openSaved ?? s.sync.openSavedChats,
    skipTitles: known, maxOpen: opts.maxOpen, respectIdle: opts.respectIdle,
  });
  if (!r) throw new Error('O WhatsApp Web não respondeu. Recarregue a aba do WhatsApp e tente de novo.');
  if (r.error) throw new Error(r.error);
  return applySync(r.chats, { interrupted: r.interrupted });
}

/** Esquece o índice (força reabrir conversas na próxima sincronização). */
export async function resetChatIndex() {
  await setKey(INDEX_KEY, {});
}

/** Conversas conhecidas que ainda não estão no CRM (para autocompletar o cadastro). */
export async function chatSuggestions(): Promise<{ name: string; phone: string }[]> {
  const index = await getChatIndex();
  const out: { name: string; phone: string }[] = [];
  for (const [name, phone] of Object.entries(index)) {
    if (!phone || looksLikePhone(name)) continue;
    if (!(await findByPhone(phone))) out.push({ name, phone });
  }
  return out;
}

/** Memoriza nome → número quando você abre uma conversa (alimenta sugestões e sincronização). */
export async function rememberChat(name?: string, phone?: string) {
  if (!name || !phone || looksLikePhone(name)) return;
  const index = await getChatIndex();
  if (index[name] === phone) return;
  index[name] = phone;
  await setKey(INDEX_KEY, index);
}
