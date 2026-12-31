// Assistente de IA com a chave do próprio usuário (BYOK).
// Provedores: OpenAI, Anthropic, Google Gemini e qualquer API compatível com OpenAI
// (OpenRouter, Groq, DeepSeek, Ollama/LM Studio local etc.).
// A chave fica só neste navegador (chrome.storage.local, chave separada das configurações)
// e as chamadas saem direto daqui para o provedor — nada passa por servidor nosso.
import type { AiProvider, Contact } from '../domain/types';
import { CONTACT_STATUS, NOTE_TYPES } from '../domain/labels';
import { getSettings } from '../storage/settings';
import { db } from '../storage/db';
import { DomainError } from './contacts';

export const AI_KEY_STORAGE = 'aiApiKey';

export const AI_PROVIDERS: Record<AiProvider, { label: string; baseUrl: string; keyHint: string; docs: string }> = {
  openai: { label: 'OpenAI (ChatGPT)', baseUrl: 'https://api.openai.com/v1', keyHint: 'sk-…', docs: 'https://platform.openai.com/api-keys' },
  anthropic: { label: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com/v1', keyHint: 'sk-ant-…', docs: 'https://console.anthropic.com/settings/keys' },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', keyHint: 'AIza…', docs: 'https://aistudio.google.com/apikey' },
  openai_compatible: { label: 'Compatível com OpenAI (OpenRouter, Groq, Ollama…)', baseUrl: '', keyHint: 'chave do serviço', docs: '' },
};

// ---------- chave ----------

const hasChrome = () => typeof chrome !== 'undefined' && !!chrome.storage?.local;
export async function getAiKey(): Promise<string> {
  if (hasChrome()) return ((await chrome.storage.local.get(AI_KEY_STORAGE))[AI_KEY_STORAGE] as string) ?? '';
  return localStorage.getItem(AI_KEY_STORAGE) ?? '';
}
export async function setAiKey(key: string) {
  if (hasChrome()) {
    if (key) await chrome.storage.local.set({ [AI_KEY_STORAGE]: key.trim() });
    else await chrome.storage.local.remove(AI_KEY_STORAGE);
  } else if (key) localStorage.setItem(AI_KEY_STORAGE, key.trim());
  else localStorage.removeItem(AI_KEY_STORAGE);
}
export const maskKey = (k: string) => (k.length > 10 ? `${k.slice(0, 6)}…${k.slice(-4)}` : k ? '••••' : '');

export async function aiReady(): Promise<boolean> {
  const s = await getSettings();
  return !!(await getAiKey()) && !!s.ai.model && (s.ai.provider !== 'openai_compatible' || !!s.ai.baseUrl);
}

export function aiBaseUrl(provider: AiProvider, custom: string) {
  return (provider === 'openai_compatible' ? custom : AI_PROVIDERS[provider].baseUrl).replace(/\/+$/, '');
}

// ---------- chamada ----------

export interface AiChatInput { system: string; user: string; maxTokens?: number; temperature?: number }
interface Cfg { provider: AiProvider; model: string; baseUrl: string; key: string }

async function cfg(): Promise<Cfg> {
  const s = await getSettings();
  const key = await getAiKey();
  if (!key) throw new DomainError('Configure sua API key em Recursos › Assistente de IA.');
  if (!s.ai.model) throw new DomainError('Escolha um modelo em Recursos › Assistente de IA.');
  const baseUrl = aiBaseUrl(s.ai.provider, s.ai.baseUrl);
  if (!baseUrl) throw new DomainError('Informe a URL base da API.');
  return { provider: s.ai.provider, model: s.ai.model, baseUrl, key };
}

async function http(url: string, init: RequestInit, timeoutMs = 60_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await r.text();
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = undefined; }
    if (!r.ok) {
      const j = json as { error?: { message?: string } | string; message?: string } | undefined;
      const msg = (typeof j?.error === 'string' ? j.error : j?.error?.message) ?? j?.message ?? text.slice(0, 200);
      if (r.status === 401 || r.status === 403) throw new DomainError(`API key recusada pelo provedor (${r.status}). ${msg}`);
      if (r.status === 429) throw new DomainError('Limite de uso/créditos do provedor atingido (429). Tente mais tarde.');
      throw new DomainError(`Erro do provedor (${r.status}): ${msg}`);
    }
    return json as Record<string, unknown>;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new DomainError('A IA demorou demais para responder.');
    if (e instanceof DomainError) throw e;
    throw new DomainError(`Não foi possível acessar o provedor de IA: ${(e as Error).message}. Verifique a URL e a permissão do domínio.`);
  } finally {
    clearTimeout(t);
  }
}

/** `config` permite testar uma configuração ainda não salva. */
export async function aiChat(input: AiChatInput, config?: { provider: AiProvider; model: string; baseUrl: string; key: string }): Promise<string> {
  const c: Cfg = config ? { ...config, baseUrl: aiBaseUrl(config.provider, config.baseUrl) } : await cfg();
  const max = input.maxTokens ?? 800;
  const temperature = input.temperature ?? 0.5;
  let out = '';
  if (c.provider === 'anthropic') {
    const j = await http(`${c.baseUrl}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: c.model, max_tokens: max, temperature, system: input.system, messages: [{ role: 'user', content: input.user }] }),
    });
    out = ((j.content as { type: string; text?: string }[]) ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  } else if (c.provider === 'gemini') {
    const j = await http(`${c.baseUrl}/models/${encodeURIComponent(c.model.replace(/^models\//, ''))}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents: [{ role: 'user', parts: [{ text: input.user }] }],
        generationConfig: { maxOutputTokens: max, temperature },
      }),
    });
    const cand = (j.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined)?.[0];
    out = (cand?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  } else {
    const j = await http(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${c.key}` },
      body: JSON.stringify({ model: c.model, max_tokens: max, temperature, messages: [{ role: 'system', content: input.system }, { role: 'user', content: input.user }] }),
    });
    out = ((j.choices as { message?: { content?: string } }[] | undefined)?.[0]?.message?.content) ?? '';
  }
  out = out.trim().replace(/^["“](.*)["”]$/s, '$1').trim();
  if (!out) throw new DomainError('A IA não retornou texto. Tente outro modelo.');
  return out;
}

/** Lista modelos disponíveis para a chave informada (evita nomes de modelo desatualizados). */
export async function listModels(provider: AiProvider, key: string, customBase = ''): Promise<string[]> {
  const base = aiBaseUrl(provider, customBase);
  if (!base) throw new DomainError('Informe a URL base.');
  if (provider === 'anthropic') {
    const j = await http(`${base}/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' } }, 20_000);
    return ((j.data as { id: string }[]) ?? []).map((m) => m.id);
  }
  if (provider === 'gemini') {
    const j = await http(`${base}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } }, 20_000);
    return ((j.models as { name: string; supportedGenerationMethods?: string[] }[]) ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''));
  }
  const j = await http(`${base}/models`, { headers: { authorization: `Bearer ${key}` } }, 20_000);
  const ids = ((j.data as { id: string }[]) ?? []).map((m) => m.id);
  return provider === 'openai' ? ids.filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|transcribe|tts|image|search|embedding)/.test(id)) : ids;
}

// ---------- ações do assistente ----------

export type AiAction =
  | 'suggest_reply'
  | 'improve'
  | 'fix'
  | 'formal'
  | 'friendly'
  | 'shorten'
  | 'expand'
  | 'translate'
  | 'summarize'
  | 'custom';

export const AI_ACTIONS: Record<AiAction, { label: string; needsText: boolean; needsConversation: boolean }> = {
  suggest_reply: { label: 'Sugerir resposta', needsText: false, needsConversation: true },
  improve: { label: 'Melhorar texto', needsText: true, needsConversation: false },
  fix: { label: 'Corrigir ortografia', needsText: true, needsConversation: false },
  formal: { label: 'Mais formal', needsText: true, needsConversation: false },
  friendly: { label: 'Mais amigável', needsText: true, needsConversation: false },
  shorten: { label: 'Encurtar', needsText: true, needsConversation: false },
  expand: { label: 'Detalhar mais', needsText: true, needsConversation: false },
  translate: { label: 'Traduzir', needsText: true, needsConversation: false },
  summarize: { label: 'Resumir conversa', needsText: false, needsConversation: true },
  custom: { label: 'Pedir à IA…', needsText: false, needsConversation: false },
};

export interface ConversationLine { fromMe: boolean; text: string }

export interface AiAssistInput {
  action: AiAction;
  text?: string; // texto atual (rascunho)
  conversation?: ConversationLine[];
  contactId?: string;
  instruction?: string; // pedido livre (custom) ou idioma (translate)
}

async function contactContext(contactId?: string): Promise<string> {
  if (!contactId) return '';
  const c = await db.contacts.get(contactId);
  if (!c) return '';
  const notes = (await db.notes.where('contactId').equals(contactId).toArray())
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
  const tags = (await db.tags.bulkGet(c.tagIds)).filter(Boolean).map((t) => t!.name);
  return [
    `Cliente: ${c.name}${c.company ? ` (${c.company})` : ''} — status no CRM: ${CONTACT_STATUS[c.status].label}${tags.length ? `; tags: ${tags.join(', ')}` : ''}.`,
    notes.length ? `Anotações sobre o cliente:\n${notes.map((n) => `- [${NOTE_TYPES[n.type].label}] ${n.content}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

const fmtConversation = (lines: ConversationLine[], name = 'Cliente') =>
  lines.map((l) => `${l.fromMe ? 'Atendente' : name}: ${l.text}`).join('\n');

export async function aiAssist(input: AiAssistInput): Promise<string> {
  const s = await getSettings();
  const contact: Contact | undefined = input.contactId ? await db.contacts.get(input.contactId) : undefined;
  const meta = AI_ACTIONS[input.action];
  if (meta.needsText && !input.text?.trim()) throw new DomainError('Escreva algo na caixa de mensagem primeiro.');
  if (meta.needsConversation && !input.conversation?.length) throw new DomainError('Abra uma conversa com mensagens para a IA ler.');

  const system = [
    `Você é um assistente de atendimento e vendas que ajuda ${s.sellerName || 'o atendente'} a conversar com clientes pelo WhatsApp.`,
    s.ai.businessContext ? `Contexto do negócio (siga sempre):\n${s.ai.businessContext}` : '',
    `Escreva em ${s.ai.language}, em tom natural de WhatsApp: frases curtas, sem formalidade excessiva, sem markdown, sem aspas em volta.`,
    'Nunca invente preços, prazos, políticas ou informações que não estejam no contexto; se faltar informação, escreva de forma que o atendente possa completar (ex.: "[valor]").',
    'Responda APENAS com o texto final pedido, sem explicações.',
  ].filter(Boolean).join('\n\n');

  const ctx = await contactContext(input.contactId);
  const conv = input.conversation?.length ? `Conversa recente:\n${fmtConversation(input.conversation.slice(-s.ai.contextMessages), contact?.name.split(' ')[0])}` : '';
  const draft = input.text?.trim() ? `Rascunho atual do atendente:\n${input.text.trim()}` : '';

  const task: Record<AiAction, string> = {
    suggest_reply: `Escreva a próxima mensagem do atendente para o cliente, respondendo à última mensagem dele e conduzindo a conversa para o próximo passo.${draft ? ' Use o rascunho como base.' : ''}`,
    improve: 'Reescreva o rascunho deixando-o mais claro, persuasivo e cordial, mantendo o sentido e o tamanho aproximado.',
    fix: 'Corrija apenas ortografia, acentuação, pontuação e concordância do rascunho. Não mude o estilo nem o conteúdo.',
    formal: 'Reescreva o rascunho num tom mais formal e profissional, mantendo o conteúdo.',
    friendly: 'Reescreva o rascunho num tom mais caloroso e próximo, mantendo o conteúdo.',
    shorten: 'Reescreva o rascunho bem mais curto e direto, mantendo o essencial.',
    expand: 'Reescreva o rascunho com um pouco mais de detalhe e contexto, sem enrolar.',
    translate: `Traduza o rascunho para ${input.instruction || 'inglês'}, mantendo tom e emojis.`,
    summarize: 'Resuma a conversa em até 5 tópicos curtos (use "- " no início de cada linha): o que o cliente quer, o que já foi combinado, pendências e o próximo passo sugerido.',
    custom: input.instruction?.trim() || 'Ajude o atendente com o rascunho.',
  };

  const user = [ctx, conv, draft, `Tarefa: ${task[input.action]}`].filter(Boolean).join('\n\n');
  return aiChat({ system, user, temperature: input.action === 'fix' ? 0 : 0.6 });
}

/** Análise do contato no dashboard: resumo do relacionamento + próximo passo + mensagem sugerida. */
export async function aiAnalyzeContact(contactId: string): Promise<string> {
  const c = await db.contacts.get(contactId);
  if (!c) throw new DomainError('Contato não encontrado.');
  const s = await getSettings();
  const timeline = (await db.interactions.where('contactId').equals(contactId).toArray())
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 25)
    .map((i) => `- ${new Date(i.createdAt).toLocaleDateString('pt-BR')}: ${i.description}`).join('\n');
  const tasks = (await db.tasks.where('contactId').equals(contactId).toArray()).filter((t) => t.status === 'pending' || t.status === 'in_progress')
    .map((t) => `- ${t.title}${t.dueAt ? ` (até ${new Date(t.dueAt).toLocaleDateString('pt-BR')})` : ''}`).join('\n');
  const system = [
    'Você é um consultor de vendas analisando o histórico de um cliente num CRM.',
    s.ai.businessContext ? `Contexto do negócio:\n${s.ai.businessContext}` : '',
    `Responda em ${s.ai.language}, sem markdown pesado, em três blocos com estes títulos exatos: "Resumo:", "Próximo passo:", "Mensagem sugerida:". Não invente fatos.`,
  ].filter(Boolean).join('\n\n');
  const user = [
    await contactContext(contactId),
    c.potentialValue != null ? `Valor potencial: R$ ${c.potentialValue}` : '',
    c.lastInteractionAt ? `Último contato: ${new Date(c.lastInteractionAt).toLocaleDateString('pt-BR')}` : '',
    tasks ? `Tarefas abertas:\n${tasks}` : '',
    timeline ? `Histórico (mais recente primeiro):\n${timeline}` : '',
  ].filter(Boolean).join('\n\n');
  return aiChat({ system, user, maxTokens: 900 });
}

export async function testAi(config: { provider: AiProvider; model: string; baseUrl: string; key: string }) {
  if (!config.key) throw new DomainError('Informe a API key.');
  if (!config.model) throw new DomainError('Escolha um modelo.');
  return aiChat({ system: 'Responda apenas com: OK', user: 'Teste de conexão.', maxTokens: 10, temperature: 0 }, config);
}
