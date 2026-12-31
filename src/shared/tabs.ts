// Escolha da aba do WhatsApp Web.
// Sessão dedicada ("robô"): WhatsApp Web aberto numa JANELA ANÔNIMA, conectado como outro aparelho.
// Quando ela existe, todas as automações rodam nela; a aba normal fica livre para você.
export const WA_URL = 'https://web.whatsapp.com/*';
export const ROBOT_KEY = 'robotSession'; // chrome.storage.local: { active, tabId, windowId, since }

export interface RobotSession { active: boolean; tabId?: number; windowId?: number; since?: string }

export const whatsappTabs = () => chrome.tabs.query({ url: WA_URL });

/** Aba para automações: a sessão dedicada (anônima), senão a aba normal carregada. */
export async function automationTab(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = (await whatsappTabs()).filter((t) => t.id != null);
  return tabs.find((t) => t.incognito) ?? tabs.find((t) => t.status === 'complete') ?? tabs[0];
}

/** Aba que VOCÊ usa (para abrir conversas e enviar manualmente): a normal, nunca a sessão dedicada. */
export async function userTab(): Promise<chrome.tabs.Tab | undefined> {
  const tabs = (await whatsappTabs()).filter((t) => t.id != null);
  return tabs.find((t) => !t.incognito) ?? tabs[0];
}
