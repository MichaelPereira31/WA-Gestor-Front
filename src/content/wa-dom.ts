/**
 * Camada de acesso ao DOM do WhatsApp Web — TODOS os seletores ficam aqui.
 * Quando o WhatsApp mudar a interface, ajuste só este arquivo (e confira em Recursos › Diagnóstico).
 *
 * Mapeado no WhatsApp Web em dez/2026:
 *  - Ícones não têm mais `data-icon`; botões são identificados por aria-label/data-testid.
 *  - Conversas/contatos só abrem com eventos de PONTEIRO (pointerdown/up) com coordenadas.
 *  - `data-id` das mensagens é um hash: não contém mais "true_/false_" nem o número.
 *    Direção: mensagens suas têm o ícone de status (aria-label "Lida/Entregue/Enviada") ou `tail-out`.
 *    Número: título da conversa (não salvos) ou painel "Dados do contato".
 *  - Editor (Lexical): "selecionar tudo" via execCommand não funciona; usar Range + beforeinput.
 * Os seletores antigos continuam como reserva.
 */

export const PHONE_RE = /^\+?[\d\s().-]{8,}$/;
export const PHONE_TEXT = /^\+\d{1,3}[\d\s().-]{7,}$/;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const first = (sels: string[], root: ParentNode = document) => {
  for (const s of sels) {
    const el = root.querySelector<HTMLElement>(s);
    if (el) return el;
  }
  return null;
};

/**
 * Espera uma condição reagindo a mudanças na página (MutationObserver).
 * Importante: em abas em segundo plano o Chrome limita timers encadeados a 1 execução/minuto
 * ("intensive throttling"); observadores de DOM não sofrem esse limite, então o envio
 * continua rápido mesmo com o WhatsApp fora de vista. O intervalo é só uma rede de segurança.
 */
export function waitFor<T>(fn: () => T | null | undefined | false, timeout: number, step = 400): Promise<T | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: T | null) => {
      if (done) return;
      done = true;
      obs.disconnect();
      clearTimeout(deadline);
      clearInterval(backup);
      resolve(v);
    };
    const check = () => {
      if (done) return;
      let v: T | null | undefined | false = null;
      try { v = fn(); } catch { v = null; }
      if (v) finish(v as T);
    };
    const obs = new MutationObserver(check);
    obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    const deadline = setTimeout(() => { let v: T | null | undefined | false = null; try { v = fn(); } catch { /* */ } finish((v || null) as T | null); }, timeout);
    const backup = setInterval(check, step);
    check();
  });
}

/** Mesmo número? Ignora o 9º dígito de celulares BR (o WhatsApp às vezes mostra sem ele). */
export function samePhone(a?: string, b?: string) {
  const k = (p?: string) => {
    const d = (p ?? '').replace(/\D/g, '');
    return d.startsWith('55') && d.length === 13 && d[4] === '9' ? d.slice(0, 4) + d.slice(5) : d;
  };
  return !!a && !!b && k(a) === k(b);
}

/** Elementos da própria extensão ou de áreas que não são painéis laterais. */
export const isOurs = (el: Element) => !!(el.closest('#wa-gestor-toolbar') || el.closest('#wa-gestor-crm-host'));
const outsideChatAndList = (el: Element) => !el.closest('#pane-side') && !el.closest('#main') && !isOurs(el);

/** "Clique" que o WhatsApp aceita: ponteiro + mouse, com coordenadas no centro do elemento. */
export function press(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const base = { bubbles: true, cancelable: true, view: window, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0 };
  const ptr = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  el.dispatchEvent(new PointerEvent('pointerdown', { ...ptr, buttons: 1 }));
  el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
  el.dispatchEvent(new PointerEvent('pointerup', { ...ptr, buttons: 0 }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
  el.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 }));
}

// ---------------- App / conversa aberta ----------------

export const appLoaded = () => !!($('#pane-side') || $('#side'));

export const headerTitle = () =>
  (first([
    '#main [data-testid="conversation-info-header-chat-title-name"]',
    '#main [data-testid="conversation-info-header-chat-title"]',
    '#main header span[dir="auto"]',
  ])?.innerText ?? '').trim();

export const headerInfoButton = () =>
  first(['#main [data-testid="conversation-info-header-button"]', '#main header [role="button"]', '#main header button']);

/** Grupo? (cabeçalho "Dados do grupo" ou IDs antigos @g.us) */
export function isGroupChat(): boolean {
  const aria = headerInfoButton()?.getAttribute('aria-label') ?? '';
  if (/grupo|group|comunidade|community/i.test(aria)) return true;
  return !!document.querySelector('#main [data-id*="@g.us"]');
}

/** Número a partir do título (contato não salvo) ou dos IDs antigos. */
export function phoneFromHeaderOrIds(title: string): string | undefined {
  if (title && PHONE_RE.test(title)) return title.replace(/\D/g, '');
  const ids = Array.from(document.querySelectorAll('#main [data-id]'), (el) => el.getAttribute('data-id') ?? '').reverse();
  for (const id of ids) {
    const m = id.match(/(?:true|false)_(\d{8,15})@c\.us/);
    if (m) return m[1];
  }
  return undefined;
}

// ---------------- Mensagens ----------------

export const messageEls = () => Array.from(document.querySelectorAll<HTMLElement>('#main [data-id]'));
const STATUS_ARIA = /^\s*(lida|entregue|enviada|pendente|read|delivered|sent|pending)\s*$/i;
export function isOutgoing(el: HTMLElement): boolean {
  const id = el.getAttribute('data-id') ?? '';
  if (id.startsWith('true_')) return true;
  if (id.startsWith('false_')) return false;
  if (el.querySelector('[data-testid="tail-out"], .message-out') || el.closest('.message-out')) return true;
  if (el.querySelector('[data-testid="tail-in"], .message-in') || el.closest('.message-in')) return false;
  return Array.from(el.querySelectorAll('[aria-label]')).some((a) => {
    const l = a.getAttribute('aria-label') ?? '';
    return STATUS_ARIA.test(l) || /^\s*(você|you):\s*$/i.test(l);
  });
}
export const messageText = (el: HTMLElement) =>
  (first(['[data-testid="selectable-text"]', '.selectable-text', '.copyable-text'], el) ?? el).innerText.trim();
export const lastMessageEl = () => messageEls().pop() ?? null;
export const outgoingCount = () => messageEls().filter(isOutgoing).length;

// ---------------- Caixa de mensagem ----------------

export const composer = () =>
  first(['#main footer [contenteditable="true"][role="textbox"]', '#main footer div[contenteditable="true"]', '#main [contenteditable="true"][role="textbox"]']);

export const sendButton = (): HTMLElement | null => {
  const el = first([
    '#main footer button[aria-label="Enviar"]', '#main footer button[aria-label="Send"]',
    '#main footer [data-testid="send"]', '#main footer [data-icon="send"]', '#main footer [data-icon="wds-ic-send-filled"]',
  ]);
  return el ? ((el.closest('button') as HTMLElement | null) ?? el) : null;
};

function selectAllIn(box: HTMLElement) {
  box.focus();
  const sel = window.getSelection();
  const rng = document.createRange();
  rng.selectNodeContents(box);
  sel?.removeAllRanges();
  sel?.addRange(rng);
}

/** Apaga o conteúdo do editor (sem enviar). */
export async function clearComposer(box: HTMLElement) {
  selectAllIn(box);
  await sleep(50);
  const before = box.innerText.length;
  box.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
  await sleep(150);
  const worked = box.innerText.length < before; // editor do WhatsApp (Lexical) responde a beforeinput
  for (let i = 0; worked && i < 400 && box.innerText.trim(); i++) {
    box.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));
  }
  if (box.innerText.trim()) { selectAllIn(box); document.execCommand('delete'); }
}

/** Insere texto (paste preserva quebras de linha; insertText como reserva). */
export async function insertText(box: HTMLElement, text: string) {
  box.focus();
  const dt = new DataTransfer();
  dt.setData('text/plain', text);
  box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  await sleep(250);
  if (!box.innerText.trim()) {
    document.execCommand('insertText', false, text);
    await sleep(250);
  }
}

/** Substitui todo o texto do editor. */
export async function replaceComposerText(text: string) {
  const box = composer();
  if (!box) return false;
  if (box.innerText.trim()) await clearComposer(box);
  if (text) await insertText(box, text);
  return true;
}

export const invalidNumberPopup = () => {
  const d = $('[data-animate-modal-popup="true"], div[role="dialog"]');
  const t = d?.textContent?.toLowerCase() ?? '';
  return t.includes('inválido') || t.includes('invalid') || t.includes('não está no whatsapp') || t.includes("isn't on whatsapp") ? d : null;
};

// ---------------- Lista de conversas ----------------

export const chatRows = () => Array.from(document.querySelectorAll<HTMLElement>('#pane-side [role="row"], #pane-side [role="listitem"]'));
export const rowTitle = (r: HTMLElement) =>
  (r.querySelector('[data-testid="cell-frame-title"] span[title]') ?? r.querySelector('span[title]'))?.getAttribute('title')?.trim() ?? '';
/** Na lista não há mais marcação de grupo; só ícones antigos. Grupos são detectados ao abrir (isGroupChat). */
export const rowIsGroup = (r: HTMLElement) => !!r.querySelector('[data-icon*="group" i]');
export const rowUnread = (r: HTMLElement) => !!r.querySelector('[aria-label*="não lida" i], [aria-label*="nao lida" i], [aria-label*="unread" i]');
const rowTarget = (r: HTMLElement) => r.querySelector<HTMLElement>('[data-testid="cell-frame-container"]') ?? r.querySelector<HTMLElement>('[role="gridcell"]') ?? r;

/** Abre a conversa de uma linha e espera o cabeçalho mostrar o título. */
export async function openRow(r: HTMLElement, title: string) {
  r.scrollIntoView({ block: 'nearest' });
  await sleep(60);
  press(rowTarget(r));
  return waitFor(() => (headerTitle() === title && composer() ? true : null), 6000, 200);
}

// ---------------- Painel "Dados do contato" ----------------

export function closeInfoPanel() {
  const btn = Array.from(document.querySelectorAll<HTMLElement>('button[aria-label="Fechar"], button[aria-label="Close"], [role="button"][aria-label="Fechar"]'))
    .find(outsideChatAndList);
  btn?.click();
}

/** Número pelo painel do contato (abre e fecha o painel). */
export async function phoneFromInfoPanel(): Promise<string | undefined> {
  const b = headerInfoButton();
  if (!b) return undefined;
  press(b);
  const found = await waitFor(() => {
    const sec = $('[data-testid="contact-info-secondary-title"]')?.innerText.trim();
    if (sec && PHONE_TEXT.test(sec)) return sec.replace(/\D/g, '');
    for (const el of document.querySelectorAll<HTMLElement>('span, div')) {
      if (el.childElementCount || !outsideChatAndList(el)) continue;
      const t = el.textContent?.trim() ?? '';
      if (t.length < 40 && PHONE_TEXT.test(t)) return t.replace(/\D/g, '');
    }
    return null;
  }, 5000, 300);
  closeInfoPanel();
  await sleep(350);
  return found ?? undefined;
}

// ---------------- Gaveta "Nova conversa" (agenda do celular) ----------------

const NON_CONTACT_ROW = /^(novo grupo|novo contato|nova comunidade|new group|new contact|new community|contatos no whatsapp|contacts on whatsapp|frequentemente contatados|frequently contacted|grupos|groups|conversas|chats|comunidades|communities|convidar|invite|número de telefone|phone number)/i;

export const newChatButton = () =>
  first(['button[aria-label="Nova conversa"]', 'button[aria-label="New chat"]', '[title="Nova conversa"]', '[data-icon="new-chat-outline"]', '[data-icon="new-chat"]']);
export const newChatDrawer = () => $('[data-testid="new-chat-drawer"]');

export const drawerRows = (): HTMLElement[] => {
  const d = newChatDrawer();
  const rows = d
    ? Array.from(d.querySelectorAll<HTMLElement>('[role="listitem"]'))
    : Array.from(document.querySelectorAll<HTMLElement>('[role="listitem"],[role="row"]')).filter(outsideChatAndList);
  return rows.filter((r) => r.querySelector('span[title]'));
};
export const drawerRowTitle = (r: HTMLElement) => r.querySelector('span[title]')?.getAttribute('title')?.trim() ?? '';

export async function openNewChatDrawer(): Promise<boolean> {
  if (newChatDrawer() && drawerRows().length) return true;
  const b = newChatButton();
  if (!b) return false;
  ((b.closest('button,[role="button"]') as HTMLElement | null) ?? b).click();
  return !!(await waitFor(() => drawerRows().length > 0, 8000, 250));
}

export function closeNewChatDrawer() {
  const d = newChatDrawer();
  const back = d?.querySelector<HTMLElement>('button[aria-label="Voltar"], button[aria-label="Back"]')
    ?? Array.from(document.querySelectorAll<HTMLElement>('button[aria-label="Voltar"], button[aria-label="Back"]')).find(outsideChatAndList);
  if (back) back.click();
  else document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
}

function scrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let p = el?.parentElement ?? null;
  while (p && p !== document.body) {
    const st = getComputedStyle(p);
    if (/(auto|scroll)/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 10) return p;
    p = p.parentElement;
  }
  return null;
}

/** Lê todos os nomes da agenda (rolando a lista virtualizada até o fim). */
export async function collectAddressBookNames(shouldStop: () => boolean): Promise<string[] | null> {
  if (!(await openNewChatDrawer())) return null;
  await sleep(600);
  const names = new Set<string>();
  const list = scrollableAncestor(drawerRows()[0] ?? null);
  if (list) list.scrollTop = 0;
  for (let guard = 0; guard < 1500; guard++) {
    if (shouldStop()) break;
    for (const r of drawerRows()) {
      const t = drawerRowTitle(r);
      if (!t || NON_CONTACT_ROW.test(t) || /\((você|you)\)$/i.test(t) || /^(você|you)$/i.test(t)) continue;
      names.add(t);
    }
    if (!list) break;
    const prev = list.scrollTop;
    list.scrollTop += list.clientHeight * 0.8;
    await sleep(280);
    if (list.scrollTop === prev) break;
  }
  closeNewChatDrawer();
  await sleep(400);
  return [...names];
}

/** Campo de busca da gaveta "Nova conversa" (pelo data-testid ou o input mais próximo da lista). */
function drawerInput(): HTMLInputElement | null {
  const inDrawer = newChatDrawer()?.querySelector<HTMLInputElement>('input[role="textbox"], input');
  if (inDrawer) return inDrawer;
  let p: HTMLElement | null = drawerRows()[0] ?? null;
  while (p && p !== document.body) {
    const i = p.querySelector<HTMLInputElement>('input');
    if (i && outsideChatAndList(i)) return i;
    p = p.parentElement;
  }
  return null;
}

function setInputValue(input: HTMLInputElement, value: string) {
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Abre a conversa de um contato da agenda pela busca da gaveta "Nova conversa". */
export async function openAddressBookContact(name: string): Promise<boolean> {
  if (!(await openNewChatDrawer())) return false;
  const input = drawerInput();
  if (input) { setInputValue(input, name); await sleep(900); }
  const row = await waitFor(() => drawerRows().find((r) => drawerRowTitle(r) === name), 4000, 250);
  if (!row) { closeNewChatDrawer(); return false; }
  press(row.querySelector<HTMLElement>('[data-testid="cell-frame-container"]') ?? row);
  return !!(await waitFor(() => (headerTitle() === name ? true : null), 6000, 200));
}

// ---------------- Abrir conversa pelo número (sem recarregar a página) ----------------

/** Número da conversa aberta: título/IDs ou painel "Dados do contato". */
export async function currentChatPhone(): Promise<string | undefined> {
  if (isGroupChat()) return undefined;
  return phoneFromHeaderOrIds(headerTitle()) ?? (await phoneFromInfoPanel());
}

/**
 * Abre a conversa de um número pela busca da gaveta "Nova conversa" e CONFERE o número
 * no painel do contato antes de devolver ok — nunca envia para a pessoa errada.
 * Busca pelos últimos 8 dígitos (o WhatsApp pode guardar o número sem o 9º dígito).
 */
export async function openChatByPhone(phone: string): Promise<'ok' | 'not_found'> {
  // já está aberta?
  if ($('#main') && composer()) {
    const cur = phoneFromHeaderOrIds(headerTitle());
    if (cur && samePhone(cur, phone)) return 'ok';
  }
  const tail = phone.replace(/\D/g, '').slice(-8);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!(await openNewChatDrawer())) return 'not_found';
    const input = drawerInput();
    if (!input) { closeNewChatDrawer(); return 'not_found'; }
    // a lista só muda depois que o WhatsApp aplica a busca: compara com a lista de antes
    const snapshot = () => drawerRows().map(drawerRowTitle).join('|');
    const before = snapshot();
    setInputValue(input, tail);
    await waitFor(() => (snapshot() !== before ? true : null), 5000);
    await waitFor(() => null, 400); // deixa a lista assentar
    const results = drawerRows().filter((r) => !NON_CONTACT_ROW.test(drawerRowTitle(r)));
    const row = results[attempt];
    if (!row) { setInputValue(input, ''); closeNewChatDrawer(); return 'not_found'; }
    const title = drawerRowTitle(row);
    press(row.querySelector<HTMLElement>('[data-testid="cell-frame-container"]') ?? row);
    const opened = await waitFor(() => (headerTitle() === title && composer() ? true : null), 6000);
    if (!opened) continue;
    const got = await currentChatPhone();
    if (samePhone(got, phone)) return 'ok';
  }
  return 'not_found';
}

/** Escreve e envia na conversa aberta; confirma pelo WhatsApp (mensagem nova sua ou caixa limpa). */
export async function sendInOpenChat(text: string): Promise<{ ok: boolean; reason?: string }> {
  const box = await waitFor(composer, 5000);
  if (!box) return { ok: false, reason: 'Caixa de mensagem não encontrada' };
  if (box.innerText.trim() !== text.trim()) {
    if (box.innerText.trim()) await clearComposer(box);
    await insertText(box, text);
  }
  if (!(await waitFor(() => (box.innerText.trim() ? true : null), 2000))) return { ok: false, reason: 'Não foi possível preencher a mensagem' };
  const before = outgoingCount();
  // se falhar, tira da caixa o texto que a extensão colocou (senão parece rascunho seu e trava os próximos envios)
  const cleanup = async () => { const b = composer(); if (b && b.innerText.trim() === text.trim()) await clearComposer(b); };
  const btn = await waitFor(sendButton, 5000);
  if (!btn) { await cleanup(); return { ok: false, reason: 'Botão de enviar não encontrado (o WhatsApp pode ter mudado)' }; }
  press(btn);
  const ok = await waitFor(() => (outgoingCount() > before || !composer()?.innerText.trim() ? true : null), 15_000);
  if (!ok) await cleanup();
  return ok ? { ok: true } : { ok: false, reason: 'O WhatsApp não confirmou o envio' };
}

// ---------------- Diagnóstico ----------------

/** Verifica cada peça usada pela extensão (sem ler conteúdo de mensagens). */
export function diagnose() {
  const rows = chatRows();
  return {
    'App carregado (#pane-side)': appLoaded(),
    'Lista de conversas (linhas)': rows.length,
    'Título nas linhas': rows.length ? rows.filter((r) => rowTitle(r)).length : 0,
    'Marcador de não lida': rows.filter(rowUnread).length,
    'Botão “Nova conversa”': !!newChatButton(),
    'Conversa aberta (#main)': !!$('#main'),
    'Título da conversa': !!headerTitle(),
    'Botão de dados do contato': !!headerInfoButton(),
    'Caixa de mensagem': !!composer(),
    'Mensagens visíveis': messageEls().length,
    'Mensagens suas identificadas': outgoingCount(),
  };
}
