import type { MessagingProvider, OutgoingMessage, SendResult } from '../ports';
import { whatsappUrl } from '../utils';
import { userTab } from '../../shared/tabs';

/**
 * Envio ASSISTIDO: abre/reaproveita a aba do WhatsApp Web com a conversa e o texto preenchidos.
 * Não clica em "enviar", não automatiza a interface, não usa APIs privadas.
 */
export class WhatsAppWebAssistedProvider implements MessagingProvider {
  readonly id = 'whatsapp-web-assisted';
  readonly requiresUserAction = true;

  async send({ contact, text }: OutgoingMessage): Promise<SendResult> {
    const url = whatsappUrl(contact.phone, text);
    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tab = await userTab();
        if (tab?.id) {
          await chrome.tabs.update(tab.id, { url, active: true });
          if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
        } else await chrome.tabs.create({ url });
      } else window.open(url, '_blank');
      return { ok: true, mode: 'opened_chat' };
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
  }
}

/** Placeholder para a WhatsApp Business Cloud API (via backend próprio). */
export class OfficialApiProvider implements MessagingProvider {
  readonly id = 'whatsapp-cloud-api';
  readonly requiresUserAction = false;
  constructor(private readonly endpoint: string, private readonly token: string) {}
  async send({ contact, text }: OutgoingMessage): Promise<SendResult> {
    const r = await fetch(`${this.endpoint}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ to: contact.phone, text }),
    });
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}` };
    const j = (await r.json()) as { id?: string };
    return { ok: true, mode: 'delivered', externalId: j.id };
  }
}

export const messaging: MessagingProvider = new WhatsAppWebAssistedProvider();
