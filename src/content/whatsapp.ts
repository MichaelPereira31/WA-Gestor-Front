/**
 * Content script do WhatsApp Web.
 * - Lê o DOM para identificar a conversa aberta (nome/telefone).
 * - NÃO envia mensagens: envios (agendamentos e respostas automáticas) saem só pela sua WhatsApp API.
 * - Aqui ficam CRM (badge, categorias, notas), sincronização de contatos, templates/IA no composer.
 * - Injeta um botão discreto (Shadow DOM, sem afetar o layout do WhatsApp) que abre o painel lateral.
 * Seletores do WhatsApp mudam com frequência: tudo aqui é tolerante a falhas.
 */
import type { ActiveChat, ChatActionResult, ChatRecurrence, ChatTaskItem, ImportChatsResult, ImportedChat, LookupResult, QuickReplyItem, RuntimeMessage, SyncRun, TabMessage, WidgetFeedResult } from '../shared/messages';

import {
  $, PHONE_RE, sleep, appLoaded, headerTitle, isGroupChat, phoneFromHeaderOrIds, messageEls, isOutgoing, messageText,
  composer, replaceComposerText, chatRows, rowTitle,
  
  rowIsGroup, openRow, phoneFromInfoPanel, collectAddressBookNames, openAddressBookContact, diagnose,
} from './wa-dom';

const send = <T = unknown>(m: RuntimeMessage) =>
  new Promise<T | undefined>((res) => {
    try {
      chrome.runtime.sendMessage(m, (r) => {
        void chrome.runtime.lastError;
        res(r as T);
      });
    } catch {
      res(undefined); // extensão recarregada: contexto inválido
    }
  });

function detectChat(): ActiveChat {
  const now = new Date().toISOString();
  if (!$('#main')) return { detectedAt: now, source: 'none' };
  const title = headerTitle();
  if (title && PHONE_RE.test(title)) return { phone: title.replace(/\D/g, ''), detectedAt: now, source: 'header' };
  const name = title || undefined;
  if (isGroupChat()) return { name, detectedAt: now, source: 'header' }; // grupo: sem telefone único
  const phone = phoneFromHeaderOrIds(title);
  return { phone, name, detectedAt: now, source: phone ? 'message-id' : name ? 'header' : 'none' };
}

let last = '';
let timer: number | undefined;
function check() {
  if (timer) return; // throttle: o WhatsApp gera muitas mutações por segundo
  timer = window.setTimeout(async () => {
    timer = undefined;
    const chat = detectChat();
    const key = `${chat.phone ?? ''}|${chat.name ?? ''}`;
    if (key === last) return;
    last = key;
    await send({ type: 'WA_CHAT_CHANGED', chat });
    updateBadge(chat);
  }, 400);
}

// ---------- Posição do selo e da barra (arrastável, salva por navegador) ----------
// Posição personalizada = deslocamento a partir do canto superior esquerdo da área da conversa (#main),
// para continuar no lugar certo quando a janela ou a lista de conversas mudam de tamanho.
type Pos = { dx: number; dy: number };
type LayoutPrefs = { toolbar?: 'bottom' | 'top'; badge?: 'bottom-right' | 'top-right'; compact?: boolean; display?: 'bar' | 'expandable' | 'side'; orientation?: 'horizontal' | 'vertical'; side?: 'right' | 'left' };
const LAYOUT_KEY = 'waLayoutPos';
let layoutPos: { toolbar?: Pos; badge?: Pos } = {};
let dragging = false; // enquanto arrasta, as mudanças da página não reposicionam nada
chrome.storage.local.get(LAYOUT_KEY).then((r) => { layoutPos = (r[LAYOUT_KEY] ?? {}) as typeof layoutPos; mount(); }).catch(() => {});
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c[LAYOUT_KEY]) { layoutPos = (c[LAYOUT_KEY].newValue ?? {}) as typeof layoutPos; mount(); } });

const chatRect = () => $('#main')?.getBoundingClientRect();
const viewportRect = () => new DOMRect(0, 0, window.innerWidth, window.innerHeight);
function clampTo(area: DOMRect, w: number, h: number, left: number, top: number) {
  return {
    left: Math.round(Math.min(Math.max(left, area.left + 4), Math.max(area.left + 4, area.right - w - 4))),
    top: Math.round(Math.min(Math.max(top, area.top + 4), Math.max(area.top + 4, area.bottom - h - 4))),
  };
}
function setXY(el: HTMLElement, p: { left: number; top: number }) { el.style.left = `${p.left}px`; el.style.top = `${p.top}px`; }

/** Arrastar pela alça; salva a posição ao soltar. Devolve `consume()`: true se o último gesto foi arrasto (para não contar como clique). */
function makeDraggable(el: HTMLElement, handle: HTMLElement, key: 'toolbar' | 'badge') {
  let start: { x: number; y: number; left: number; top: number } | null = null;
  let moved = false, justDragged = false;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    moved = false;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    dragging = true;
    el.style.cursor = 'grabbing';
    const r = el.getBoundingClientRect();
    setXY(el, clampTo(chatRect() ?? viewportRect(), r.width, r.height, start.left + dx, start.top + dy));
  });
  const end = () => {
    if (!start) return;
    start = null;
    dragging = false;
    el.style.cursor = '';
    if (!moved) return;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    const m = chatRect();
    if (!m) return;
    const r = el.getBoundingClientRect();
    layoutPos = { ...layoutPos, [key]: { dx: Math.round(r.left - m.left), dy: Math.round(r.top - m.top) } };
    void chrome.storage.local.set({ [LAYOUT_KEY]: layoutPos });
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  return { consume: () => justDragged };
}
/** Volta o elemento para a posição escolhida nas configurações. */
function resetPos(key: 'toolbar' | 'badge') {
  const { [key]: _, ...rest } = layoutPos;
  layoutPos = rest;
  void chrome.storage.local.set({ [LAYOUT_KEY]: layoutPos });
}

// ---------- Botão flutuante (Shadow DOM isolado) ----------
const host = document.createElement('div');
host.id = 'wa-gestor-crm-host';
host.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;z-index:2147483000;';
const root = host.attachShadow({ mode: 'closed' });
root.innerHTML = `
<style>
  :host{all:initial}
  button{all:unset;cursor:pointer;display:flex;align-items:center;gap:8px;max-width:260px;padding:7px 12px 7px 8px;border-radius:999px;
    background:#11212F;border:1px solid #1E3446;color:#EAF2F7;font:500 12px/1.2 Inter,system-ui,Segoe UI,Roboto,sans-serif;
    box-shadow:0 8px 24px rgba(0,0,0,.38);transition:transform .15s ease,border-color .15s ease;opacity:.94}
  button:hover{transform:translateY(-1px);border-color:#20B277;opacity:1}
  .dot{width:22px;height:22px;border-radius:50%;background:#20B27724;display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .dot svg{width:13px;height:13px;stroke:#20B277}
  .txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sub{color:#88A1B4;font-weight:400}
  .tag{display:inline-block;width:7px;height:7px;border-radius:50%;margin-left:3px}
  .warn{color:#EF4444}
  .alert{display:flex;align-items:center;gap:5px;margin-top:3px;font-size:11px;font-weight:600}
  .alert svg{width:12px;height:12px;flex-shrink:0}
  .body{display:flex;flex-direction:column;min-width:0}
  .ubadge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#EF4444;color:#fff;font-size:10px;font-weight:700;line-height:1;flex-shrink:0}
  .ubadge[hidden]{display:none}
  button.soon{border-color:#F59E0B;box-shadow:0 0 0 1px #F59E0B55,0 8px 24px rgba(0,0,0,.35);opacity:1}
  button.soon .alert{color:#F59E0B}
  button.soon .dot{background:#F59E0B22}
  button.soon .dot svg{stroke:#F59E0B}
  button.late{border-color:#EF4444;opacity:1;animation:pulse 1.6s ease-in-out infinite}
  button.late .alert{color:#EF4444}
  button.late .dot{background:#EF444422}
  button.late .dot svg{stroke:#EF4444}
  @keyframes pulse{0%,100%{box-shadow:0 0 0 0 #EF444466,0 8px 24px rgba(0,0,0,.35)}50%{box-shadow:0 0 0 6px #EF444400,0 8px 24px rgba(0,0,0,.35)}}
  @media (prefers-reduced-motion:reduce){button.late{animation:none;box-shadow:0 0 0 2px #EF444488}}
  /* compacto: só o ícone até passar o mouse (avisos de prazo continuam visíveis) */
  button.compact:not(:hover):not(.soon):not(.late){padding:6px;gap:0}
  button.compact:not(:hover):not(.soon):not(.late) .body{display:none}
</style>
<button title="Abrir central de notificações e atividades (WA-Gerencia) · arraste para mover">
  <span class="dot"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg></span>
  <span class="body"><span class="txt">CRM</span><span class="alert" hidden></span></span>
  <span class="ubadge" hidden>0</span>
</button>`;
const btn = root.querySelector('button')!;
const txt = root.querySelector('.txt')!;
const alertEl = root.querySelector('.alert') as HTMLElement;
const unreadBadgeEl = root.querySelector('.ubadge') as HTMLElement;
const badgeDrag = makeDraggable(host, btn, 'badge');
btn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!badgeDrag.consume()) toggleWidget();
});
btn.addEventListener('dblclick', (e) => { e.preventDefault(); resetPos('badge'); });

function setUnreadPill(count: number) {
  unreadBadgeEl.hidden = count <= 0;
  unreadBadgeEl.textContent = count > 99 ? '99+' : String(count);
  placeBadge();
}
chrome.storage.local.get('unreadOpNotifs').then((r) => setUnreadPill((r.unreadOpNotifs as number | undefined) ?? 0)).catch(() => {});
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'local' && c.unreadOpNotifs) {
    setUnreadPill((c.unreadOpNotifs.newValue as number | undefined) ?? 0);
    if (widgetOpen) void loadWidgetFeed(true);
  }
});

// ---------- Central flutuante estilo chat (Notificações, Tarefas, Agendamentos e Vendas) ----------
type WidgetTab = 'notifications' | 'tasks' | 'appointments' | 'orders';
const widgetHost = document.createElement('div');
widgetHost.id = 'wa-gestor-widget-host';
widgetHost.style.cssText = 'position:fixed;left:0;top:0;display:none;z-index:2147483002;';
const widgetRoot = widgetHost.attachShadow({ mode: 'closed' });
widgetRoot.innerHTML = `
<style>
  :host{all:initial}
  *{box-sizing:border-box;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  .card{width:376px;max-width:calc(100vw - 24px);height:min(540px, calc(100vh - 110px));display:flex;flex-direction:column;
    background:#0D1A26;border:1px solid #1E3446;border-radius:14px;color:#EAF2F7;
    box-shadow:0 20px 50px rgba(0,0,0,.6);overflow:hidden;animation:wpop .16s ease-out}
  @keyframes wpop{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
  .hd{display:flex;align-items:center;gap:8px;padding:11px 12px;background:#11212F;border-bottom:1px solid #1E3446}
  .logo{width:24px;height:24px;border-radius:8px;background:#20B27724;color:#20B277;display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .logo svg{width:14px;height:14px}
  .ttl{font-size:13px;font-weight:700;letter-spacing:-.01em}
  .subttl{font-size:10.5px;color:#88A1B4}
  .hd-info{flex:1;min-width:0}
  .ic{all:unset;cursor:pointer;width:26px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;color:#88A1B4;transition:background .12s,color .12s}
  .ic:hover{background:#1E3446;color:#EAF2F7}
  .ic.on{background:#20B27724;color:#34D399}
  .ic svg{width:14px;height:14px}
  .srch{padding:8px 10px;border-bottom:1px solid #1E3446;background:#09131C;display:none}
  .srch.show{display:block}
  .srch input{width:100%;background:#11212F;border:1px solid #1E3446;border-radius:8px;color:#EAF2F7;padding:7px 10px;font-size:12px;outline:none}
  .srch input:focus{border-color:#20B277}
  .tabs{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:7px 8px;background:#09131C;border-bottom:1px solid #1E3446}
  .tab{all:unset;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:4px;padding:6px 4px;border-radius:8px;
    font-size:11px;font-weight:600;color:#88A1B4;transition:background .12s,color .12s;white-space:nowrap}
  .tab:hover{background:#11212F;color:#EAF2F7}
  .tab.on{background:#132B3D;color:#EAF2F7;box-shadow:inset 0 0 0 1px #20B27766}
  .cnt{padding:1px 5px;border-radius:999px;font-size:9.5px;font-weight:700;background:#1E3446;color:#CBD5E1}
  .cnt.red{background:#EF4444;color:#fff}
  .subbar{display:flex;align-items:center;justify-content:space-between;padding:6px 12px;font-size:11px;color:#88A1B4;border-bottom:1px solid #182C3D;background:#0D1A26}
  .lnk{all:unset;cursor:pointer;color:#34D399;font-weight:600;font-size:11px}
  .lnk:hover{text-decoration:underline}
  .list{flex:1;min-height:0;overflow-y:auto;padding:8px;display:flex;flex-direction:column;gap:7px}
  .list::-webkit-scrollbar{width:6px}
  .list::-webkit-scrollbar-thumb{background:#1E3446;border-radius:999px}
  .item{padding:10px;border-radius:10px;border:1px solid #1A2F40;background:#11212F;transition:border-color .12s,background .12s}
  .item:hover{border-color:#294963;background:#15293A}
  .item.unread{border-color:#20B27766;background:#112E38}
  .item.clickable{cursor:pointer}
  .row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
  .pill{display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.01em}
  .p-blue{background:#08778533;color:#38BDF8}
  .p-amber{background:#F59E0B22;color:#FBBF24}
  .p-green{background:#20B27726;color:#34D399}
  .p-red{background:#EF444422;color:#F87171}
  .p-gray{background:#64748B22;color:#94A3B8}
  .udot{width:7px;height:7px;border-radius:50%;background:#EF4444;margin-left:auto;flex-shrink:0}
  .it-ttl{margin-top:5px;font-size:12.5px;font-weight:600;line-height:1.3;color:#F1F5F9}
  .it-msg{margin-top:3px;font-size:11.5px;line-height:1.4;color:#9AB3C4;word-break:break-word}
  .it-ft{margin-top:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10.5px;color:#6E8BA0}
  .act{all:unset;cursor:pointer;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:600;background:#20B27726;color:#34D399;border:1px solid #20B27744}
  .act:hover{background:#20B27738}
  .act.sec{background:#162A3A;color:#CBD5E1;border-color:#244056}
  .act.sec:hover{background:#1E364A}
  .empty{margin:auto;padding:28px 18px;text-align:center;color:#88A1B4}
  .empty-ic{width:44px;height:44px;margin:0 auto 10px;border-radius:12px;background:#11212F;border:1px solid #1E3446;display:flex;align-items:center;justify-content:center;color:#6E8BA0}
  .empty-ic svg{width:20px;height:20px}
  .empty b{display:block;color:#E2E8F0;font-size:13px;margin-bottom:4px}
  .empty span{font-size:11.5px;line-height:1.45}
  .ft{display:flex;align-items:center;gap:6px;padding:8px 10px;background:#11212F;border-top:1px solid #1E3446}
  .ft-btn{all:unset;cursor:pointer;flex:1;text-align:center;padding:6px 8px;border-radius:8px;font-size:11.5px;font-weight:600;background:#09131C;border:1px solid #1E3446;color:#CBD5E1}
  .ft-btn:hover{border-color:#20B277;color:#fff}
  .ft-btn.pri{background:#12937D;border-color:#12937D;color:#fff}
  .ft-btn.pri:hover{filter:brightness(1.1)}
  .spin{animation:wspin .8s linear infinite}
  @keyframes wspin{to{transform:rotate(360deg)}}
</style>
<div class="card">
  <div class="hd">
    <div class="logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg></div>
    <div class="hd-info">
      <div class="ttl">Central WA-Gerencia</div>
      <div class="subttl" data-sub>Notificações, tarefas, agendamentos e vendas</div>
    </div>
    <button class="ic" data-act="search" title="Buscar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></button>
    <button class="ic" data-act="refresh" title="Atualizar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg></button>
    <button class="ic" data-act="sidepanel" title="Abrir painel lateral do CRM"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/></svg></button>
    <button class="ic" data-act="close" title="Fechar (Esc)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button>
  </div>
  <div class="srch"><input type="search" placeholder="Filtrar por cliente, serviço, pedido ou tarefa…" /></div>
  <div class="tabs">
    <button class="tab on" data-tab="notifications">Avisos <span class="cnt red" data-cnt="notifications" hidden>0</span></button>
    <button class="tab" data-tab="tasks">Tarefas <span class="cnt" data-cnt="tasks" hidden>0</span></button>
    <button class="tab" data-tab="appointments">Agenda <span class="cnt" data-cnt="appointments" hidden>0</span></button>
    <button class="tab" data-tab="orders">Vendas <span class="cnt" data-cnt="orders" hidden>0</span></button>
  </div>
  <div class="subbar" data-subbar hidden>
    <span data-subbar-txt></span>
    <button class="lnk" data-act="mark-all">Marcar todas como lidas</button>
  </div>
  <div class="list" data-list></div>
  <div class="ft">
    <button class="ft-btn" data-act="sidepanel">Painel lateral</button>
    <button class="ft-btn pri" data-act="dashboard">Abrir no Dashboard</button>
  </div>
</div>`;

let widgetOpen = false;
let widgetTab: WidgetTab = 'notifications';
let widgetSearch = '';
let widgetFeed: WidgetFeedResult | null = null;
let widgetLoading = false;

const wList = widgetRoot.querySelector('[data-list]') as HTMLElement;
const wSub = widgetRoot.querySelector('[data-sub]') as HTMLElement;
const wSubbar = widgetRoot.querySelector('[data-subbar]') as HTMLElement;
const wSubbarTxt = widgetRoot.querySelector('[data-subbar-txt]') as HTMLElement;
const wSrchWrap = widgetRoot.querySelector('.srch') as HTMLElement;
const wSrchInput = widgetRoot.querySelector('.srch input') as HTMLInputElement;
const wSrchBtn = widgetRoot.querySelector('[data-act="search"]') as HTMLElement;
const wRefBtn = widgetRoot.querySelector('[data-act="refresh"]') as HTMLElement;

const wEsc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const wMoney = (cents?: number | null) => (cents && cents > 0 ? (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '');
const wAgo = (iso: string) => {
  const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return 'agora';
  const m = Math.floor(sec / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const wNorm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function placeWidget() {
  if (!widgetOpen) return;
  if (!document.body.contains(widgetHost)) document.body.appendChild(widgetHost);
  const br = host.getBoundingClientRect();
  const w = Math.min(376, window.innerWidth - 24);
  const h = Math.min(540, window.innerHeight - 110);
  let left = br.right - w;
  if (left < 12) left = 12;
  if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
  // Abre acima do botão CRM (estilo chat flutuante); se não couber em cima, abre abaixo
  let top = br.top - h - 10;
  if (top < 12) top = Math.min(br.bottom + 10, Math.max(12, window.innerHeight - h - 12));
  widgetHost.style.left = `${Math.round(left)}px`;
  widgetHost.style.top = `${Math.round(top)}px`;
}

function closeWidget() {
  widgetOpen = false;
  widgetHost.style.display = 'none';
}

function toggleWidget() {
  if (widgetOpen) { closeWidget(); return; }
  widgetOpen = true;
  if (!document.body.contains(widgetHost)) document.body.appendChild(widgetHost);
  widgetHost.style.display = 'block';
  placeWidget();
  renderWidget();
  void loadWidgetFeed(false);
}

async function loadWidgetFeed(silent: boolean) {
  if (!silent) {
    widgetLoading = true;
    wRefBtn.querySelector('svg')?.classList.add('spin');
    if (!widgetFeed) renderWidget();
  }
  const res = await send<WidgetFeedResult>({ type: 'WIDGET_FEED' });
  widgetLoading = false;
  wRefBtn.querySelector('svg')?.classList.remove('spin');
  if (res) {
    widgetFeed = res;
    setUnreadPill(res.unreadCount);
  }
  renderWidget();
}

const APPT_STATUS_LABEL: Record<string, [string, string]> = {
  scheduled: ['Agendado', 'p-blue'],
  confirmed: ['Confirmado', 'p-green'],
  in_progress: ['Em atendimento', 'p-amber'],
  completed: ['Concluído', 'p-green'],
  canceled: ['Cancelado', 'p-red'],
  no_show: ['Faltou', 'p-gray'],
};
const ORD_STATUS_LABEL: Record<string, [string, string]> = {
  pending: ['Novo', 'p-amber'],
  confirmed: ['Confirmado', 'p-blue'],
  preparing: ['Preparando', 'p-blue'],
  ready: ['Pronto', 'p-green'],
  shipped: ['Enviado', 'p-blue'],
  delivered: ['Entregue', 'p-green'],
  canceled: ['Cancelado', 'p-red'],
};
const PAY_STATUS_LABEL: Record<string, [string, string]> = {
  pending: ['Pgto pendente', 'p-amber'],
  paid: ['Pago', 'p-green'],
  failed: ['Falhou', 'p-red'],
  refunded: ['Estornado', 'p-gray'],
};
const NOTIF_KIND_META: Record<string, [string, string]> = {
  appointment: ['Agendamento', 'p-blue'],
  order: ['Compra', 'p-amber'],
  sale: ['Venda', 'p-green'],
  task: ['Tarefa', 'p-gray'],
};

function renderWidget() {
  const f = widgetFeed;
  const setCnt = (tab: WidgetTab, n: number) => {
    const el = widgetRoot.querySelector(`[data-cnt="${tab}"]`) as HTMLElement | null;
    if (!el) return;
    el.hidden = n <= 0;
    el.textContent = n > 99 ? '99+' : String(n);
  };
  setCnt('notifications', f?.unreadCount ?? 0);
  setCnt('tasks', f?.tasks.length ?? 0);
  setCnt('appointments', f?.appointments.length ?? 0);
  setCnt('orders', f?.orders.length ?? 0);

  widgetRoot.querySelectorAll<HTMLElement>('.tab').forEach((t) => {
    t.classList.toggle('on', t.dataset.tab === widgetTab);
  });

  if (f) {
    wSub.textContent = f.unreadCount > 0 ? `${f.unreadCount} notificação(ões) não lida(s)` : 'Tudo em dia · sem precisar sair do WhatsApp';
  }

  const q = wNorm(widgetSearch.trim());
  const matches = (...fields: (string | undefined)[]) => !q || fields.some((v) => v && wNorm(v).includes(q));

  wSubbar.hidden = true;
  if (!f && widgetLoading) {
    wList.innerHTML = `<div class="empty"><b>Carregando atualizações…</b><span>Buscando notificações, tarefas, agendamentos e vendas.</span></div>`;
    return;
  }
  if (!f) {
    wList.innerHTML = `<div class="empty"><b>Não foi possível carregar</b><span>Tente clicar em atualizar acima.</span></div>`;
    return;
  }

  if (widgetTab === 'notifications') {
    const items = f.notifications.filter((n) => matches(n.title, n.message, n.contactName));
    if (f.unreadCount > 0) {
      wSubbar.hidden = false;
      wSubbarTxt.textContent = `${f.unreadCount} não lida(s)`;
    }
    if (!items.length) {
      wList.innerHTML = `<div class="empty"><div class="empty-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg></div><b>${q ? 'Nenhuma notificação encontrada' : 'Nenhuma notificação ainda'}</b><span>${f.loggedIn ? 'Quando um cliente finalizar agendamento, compra, venda ou tarefa, o aviso aparece aqui na hora.' : 'Faça login na extensão para receber notificações em tempo real.'}</span></div>`;
      return;
    }
    wList.innerHTML = items.map((n) => {
      const [kLbl, kCls] = NOTIF_KIND_META[n.kind] ?? ['Aviso', 'p-gray'];
      const money = wMoney(n.amountCents);
      return `<div class="item clickable ${n.read ? '' : 'unread'}" data-notif-id="${wEsc(n.id)}" data-route="${wEsc(n.route || '#/home')}">
        <div class="row">
          <span class="pill ${kCls}">${kLbl}</span>
          ${money ? `<span class="pill p-green">${wEsc(money)}</span>` : ''}
          ${n.read ? '' : '<span class="udot" title="Não lida"></span>'}
        </div>
        <div class="it-ttl">${wEsc(n.title)}</div>
        ${n.message ? `<div class="it-msg">${wEsc(n.message)}</div>` : ''}
        <div class="it-ft">
          <span>${wEsc(wAgo(n.createdAt))}</span>
          <button class="act sec" data-open-route="${wEsc(n.route || '#/home')}" data-read-id="${wEsc(n.id)}">Abrir</button>
        </div>
      </div>`;
    }).join('');
    return;
  }

  if (widgetTab === 'tasks') {
    const items = f.tasks.filter((t) => matches(t.title, t.contactName));
    if (!items.length) {
      wList.innerHTML = `<div class="empty"><b>${q ? 'Nenhuma tarefa encontrada' : 'Nenhuma tarefa aberta'}</b><span>Suas tarefas pendentes e lembretes aparecem aqui.</span></div>`;
      return;
    }
    const now = Date.now();
    wList.innerHTML = items.map((t) => {
      const late = !!t.dueAt && new Date(t.dueAt).getTime() < now;
      const dueStr = t.dueAt ? new Date(t.dueAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'Sem prazo';
      const val = t.value && t.value > 0 ? t.value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '';
      return `<div class="item">
        <div class="row">
          <span class="pill ${late ? 'p-red' : 'p-blue'}">${late ? 'Atrasada' : t.status === 'in_progress' ? 'Em andamento' : 'Pendente'}</span>
          ${val ? `<span class="pill p-green">${wEsc(val)}</span>` : ''}
        </div>
        <div class="it-ttl">${wEsc(t.title)}</div>
        ${t.contactName ? `<div class="it-msg">Cliente: ${wEsc(t.contactName)}</div>` : ''}
        <div class="it-ft">
          <span>${wEsc(dueStr)}</span>
          <button class="act" data-done-task="${wEsc(t.id)}">✓ Concluir</button>
        </div>
      </div>`;
    }).join('');
    return;
  }

  if (widgetTab === 'appointments') {
    const items = f.appointments.filter((a) => matches(a.contactName, a.serviceName, a.professionalName));
    if (!items.length) {
      wList.innerHTML = `<div class="empty"><b>${q ? 'Nenhum agendamento encontrado' : 'Sem agendamentos próximos'}</b><span>${f.loggedIn ? 'Novos agendamentos feitos pelos clientes aparecem aqui.' : 'Faça login na extensão para acompanhar seus agendamentos.'}</span></div>`;
      return;
    }
    wList.innerHTML = items.map((a) => {
      const [sLbl, sCls] = APPT_STATUS_LABEL[a.status] ?? [a.status, 'p-gray'];
      const when = new Date(a.startsAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      const money = wMoney(a.priceCents);
      return `<div class="item clickable" data-open-route="#/appointments">
        <div class="row">
          <span class="pill ${sCls}">${wEsc(sLbl)}</span>
          <span class="pill p-gray">${wEsc(when)}</span>
          ${money ? `<span class="pill p-green">${wEsc(money)}</span>` : ''}
        </div>
        <div class="it-ttl">${wEsc(a.serviceName || 'Agendamento')}</div>
        <div class="it-msg">Cliente: ${wEsc(a.contactName)}${a.professionalName ? ` · ${wEsc(a.professionalName)}` : ''}</div>
      </div>`;
    }).join('');
    return;
  }

  // Vendas / Compras (orders)
  const items = f.orders.filter((o) => matches(o.code, o.customerName));
  if (!items.length) {
    wList.innerHTML = `<div class="empty"><b>${q ? 'Nenhuma venda encontrada' : 'Nenhum pedido recente'}</b><span>${f.loggedIn ? 'Compras feitas na loja digital e pedidos aparecem aqui.' : 'Faça login na extensão para acompanhar compras e vendas.'}</span></div>`;
    return;
  }
  wList.innerHTML = items.map((o) => {
    const [sLbl, sCls] = ORD_STATUS_LABEL[o.status] ?? [o.status, 'p-gray'];
    const [pLbl, pCls] = PAY_STATUS_LABEL[o.paymentStatus] ?? [o.paymentStatus, 'p-gray'];
    const money = wMoney(o.totalCents) || 'R$ 0,00';
    return `<div class="item clickable" data-open-route="#/orders">
      <div class="row">
        <span class="pill ${sCls}">${wEsc(sLbl)}</span>
        <span class="pill ${pCls}">${wEsc(pLbl)}</span>
        <span class="pill p-green">${wEsc(money)}</span>
      </div>
      <div class="it-ttl">Pedido ${wEsc(o.code)} · ${wEsc(o.customerName)}</div>
      <div class="it-ft">
        <span>${o.itemsCount} item(ns)</span>
        <span>${wEsc(wAgo(o.createdAt))}</span>
      </div>
    </div>`;
  }).join('');
}

widgetRoot.addEventListener('click', (e) => {
  e.stopPropagation();
  const target = e.target as HTMLElement;
  const tabBtn = target.closest<HTMLElement>('[data-tab]');
  if (tabBtn?.dataset.tab) {
    widgetTab = tabBtn.dataset.tab as WidgetTab;
    renderWidget();
    return;
  }
  const doneTask = target.closest<HTMLElement>('[data-done-task]');
  if (doneTask?.dataset.doneTask) {
    const id = doneTask.dataset.doneTask;
    if (widgetFeed) {
      widgetFeed = { ...widgetFeed, tasks: widgetFeed.tasks.filter((t) => t.id !== id) };
      renderWidget();
    }
    void send({ type: 'WIDGET_COMPLETE_TASK', id }).then(() => void loadWidgetFeed(true));
    return;
  }
  const openRoute = target.closest<HTMLElement>('[data-open-route]');
  if (openRoute?.dataset.openRoute) {
    const readId = openRoute.dataset.readId;
    if (readId && widgetFeed) {
      const targetNotif = widgetFeed.notifications.find((n) => n.id === readId);
      if (targetNotif && !targetNotif.read) {
        targetNotif.read = true;
        widgetFeed.unreadCount = Math.max(0, widgetFeed.unreadCount - 1);
        setUnreadPill(widgetFeed.unreadCount);
        renderWidget();
      }
      void send({ type: 'WIDGET_MARK_READ', id: readId });
    }
    void send({ type: 'OPEN_DASHBOARD', hash: openRoute.dataset.openRoute });
    closeWidget();
    return;
  }
  const notifCard = target.closest<HTMLElement>('[data-notif-id]');
  if (notifCard?.dataset.notifId && widgetFeed) {
    const id = notifCard.dataset.notifId;
    const item = widgetFeed.notifications.find((n) => n.id === id);
    if (item && !item.read) {
      item.read = true;
      widgetFeed.unreadCount = Math.max(0, widgetFeed.unreadCount - 1);
      setUnreadPill(widgetFeed.unreadCount);
      renderWidget();
      void send({ type: 'WIDGET_MARK_READ', id });
    }
    return;
  }
  const actBtn = target.closest<HTMLElement>('[data-act]');
  const act = actBtn?.dataset.act;
  if (act === 'close') closeWidget();
  else if (act === 'refresh') void loadWidgetFeed(false);
  else if (act === 'search') {
    const show = !wSrchWrap.classList.contains('show');
    wSrchWrap.classList.toggle('show', show);
    wSrchBtn.classList.toggle('on', show);
    if (show) wSrchInput.focus();
    else { widgetSearch = ''; wSrchInput.value = ''; renderWidget(); }
  } else if (act === 'sidepanel') {
    closeWidget();
    void send({ type: 'OPEN_SIDE_PANEL' });
  } else if (act === 'dashboard') {
    const hashMap: Record<WidgetTab, string> = { notifications: '#/home', tasks: '#/tasks', appointments: '#/appointments', orders: '#/orders' };
    closeWidget();
    void send({ type: 'OPEN_DASHBOARD', hash: hashMap[widgetTab] });
  } else if (act === 'mark-all') {
    if (widgetFeed) {
      widgetFeed.notifications.forEach((n) => { n.read = true; });
      widgetFeed.unreadCount = 0;
      setUnreadPill(0);
      renderWidget();
    }
    void send({ type: 'WIDGET_MARK_READ' });
  }
});

wSrchInput.addEventListener('input', () => {
  widgetSearch = wSrchInput.value;
  renderWidget();
});

document.addEventListener('mousedown', (e) => {
  if (!widgetOpen) return;
  const path = e.composedPath();
  if (!path.includes(widgetHost) && !path.includes(host)) closeWidget();
});
window.addEventListener('keydown', (e) => { if (widgetOpen && e.key === 'Escape') closeWidget(); });
window.addEventListener('resize', () => { if (widgetOpen) placeWidget(); });
setInterval(() => { if (widgetOpen && document.visibilityState === 'visible') void loadWidgetFeed(true); }, 20_000);

/** "em 25 min", "em 2 h", "há 10 min"… */
function relTime(iso: string) {
  const diff = new Date(iso).getTime() - Date.now();
  const m = Math.round(Math.abs(diff) / 60_000);
  const v = m < 1 ? 'menos de 1 min' : m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} dia(s)`;
  return diff >= 0 ? `em ${v}` : `há ${v}`;
}

function setTaskAlert(a?: LookupResult['taskAlert']) {
  btn.classList.toggle('soon', !!a && !a.overdue);
  btn.classList.toggle('late', !!a?.overdue);
  if (!a) { alertEl.hidden = true; btn.title = 'Abrir painel do CRM (WA-Gerencia) · arraste para mover · duplo clique: posição padrão'; placeBadge(); return; }
  const when = new Date(a.dueAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const head = a.overdue ? `Tarefa atrasada (venceu ${relTime(a.dueAt)})` : `Tarefa vence ${relTime(a.dueAt)}`;
  alertEl.hidden = false;
  alertEl.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3"/></svg><span class="txt"></span>`;
  (alertEl.querySelector('.txt') as HTMLElement).textContent = `${head}: ${a.title}${a.more ? ` (+${a.more})` : ''}`;
  btn.title = `${a.overdue ? 'Atrasada' : 'Vence'} ${when} — ${a.title}${a.more ? `\n+${a.more} outra(s) tarefa(s) perto do prazo` : ''}\nClique para abrir o painel do CRM · arraste para mover`;
  placeBadge();
}

/** Posiciona o selo: posição arrastada, ou a escolhida nas configurações. */
let badgeRaf = 0;
function placeBadge() {
  cancelAnimationFrame(badgeRaf);
  badgeRaf = requestAnimationFrame(placeBadgeNow);
}
function placeBadgeNow() {
  if (dragging || host.style.display === 'none') return;
  const prefs = settingsRef().layout ?? {};
  btn.classList.toggle('compact', !!prefs.compact);
  const r = host.getBoundingClientRect();
  const m = chatRect();
  let p: { left: number; top: number };
  if (!m) p = { left: window.innerWidth - r.width - 18, top: window.innerHeight - r.height - 84 };
  else if (layoutPos.badge) p = { left: m.left + layoutPos.badge.dx, top: m.top + layoutPos.badge.dy };
  else if (prefs.badge === 'top-right') p = { left: m.right - r.width - 18, top: ($('#main header')?.getBoundingClientRect().bottom ?? m.top) + 10 };
  else p = { left: m.right - r.width - 18, top: window.innerHeight - r.height - 84 };
  setXY(host, clampTo(m ?? viewportRect(), r.width, r.height, p.left, p.top));
  host.style.visibility = 'visible';
  if (widgetOpen) placeWidget();
}

async function updateBadge(chat: ActiveChat) {
  if (!chat.phone && !chat.name) { txt.innerHTML = 'CRM'; setTaskAlert(); return; }
  const r = await send<LookupResult>({ type: 'LOOKUP_PHONE', phone: chat.phone, name: chat.name });
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  if (!r?.found) { txt.innerHTML = `CRM <span class="sub">· não cadastrado</span>`; setTaskAlert(); return; }
  const dots = (r.tags ?? []).slice(0, 4).map((t) => `<span class="tag" style="background:${esc(t.color)}"></span>`).join('');
  txt.innerHTML = `${esc(r.status ?? '')}${dots}${r.openTasks ? ` <span class="sub">· ${r.openTasks} tarefa(s)</span>` : ''}${r.optedOut ? ' <span class="warn">· não contatar</span>' : ''}`;
  setTaskAlert(r.taskAlert);
}

// O prazo se aproxima com o tempo (e tarefas mudam em outras telas): reconsulta a conversa aberta.
setInterval(() => { if (document.visibilityState === 'visible') void updateBadge(detectChat()); }, 30_000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void updateBadge(detectChat()); });

// definido na seção da barra de ferramentas (evita uso antes da inicialização)
let placeToolbarFn: () => void = () => {};
function mount() {
  if (!document.body.contains(host)) document.body.appendChild(host);
  host.style.display = settingsRef().features?.crmBadge === false || isRobotTab() ? 'none' : '';
  placeBadge();
  placeToolbarFn();
}
// declaração de função (içada): pode ser usada antes das constantes abaixo
function isRobotTab() { return !!chrome.extension?.inIncognitoContext; }
// leitura tardia das configurações (a variável é declarada mais abaixo)
function settingsRef(): { features?: Record<string, boolean>; layout?: LayoutPrefs } {
  try { return settings; } catch { return {}; }
}

const obs = new MutationObserver(() => { mount(); check(); });
obs.observe(document.body, { childList: true, subtree: true });
mount();
check();


// =================== Atividade do usuário ===================
// Envio de mensagens (agendamentos, respostas automáticas) é feito SÓ pela sua WhatsApp API,
// pelo service worker. No WhatsApp Web a extensão apenas lê e organiza (CRM, sincronização, notas…).

let lastUserInput = 0; // qualquer interação real (para pausar sincronizações longas)
for (const ev of ['keydown', 'mousedown', 'wheel', 'touchstart'])
  window.addEventListener(ev, (e) => { if (e.isTrusted) lastUserInput = Date.now(); }, true);

chrome.runtime.onMessage.addListener((msg: TabMessage, _sender, reply) => {
  if (msg.type === 'IMPORT_CHATS') {
    if (workerBusy) { reply({ chats: [], error: 'O WhatsApp está ocupado com outra tarefa da extensão. Tente em instantes.' }); return; }
    if (msg.respectIdle && Date.now() - lastUserInput < 20_000) { reply({ chats: [], interrupted: true }); return; }
    importChats(msg).then(reply).catch((e) => reply({ chats: [], error: String(e) }));
    return true; // resposta assíncrona
  }
});

let workerBusy = false; // importação/sincronização em andamento

type Settings = { taskColumns?: { id: string; name: string; status: string }[]; quickReplies?: boolean; features?: Record<string, boolean>; modules?: Record<string, boolean>; ai?: { contextMessages?: number }; layout?: LayoutPrefs };
let settings: Settings = {};
const loadSettings = () => chrome.storage.local.get('settings').then((r) => { settings = (r.settings ?? {}) as Settings; }).catch(() => {});
loadSettings();
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.settings) { settings = (c.settings.newValue ?? {}) as Settings; renderToolbarFn(); mount(); } if (area === 'local' && c.aiApiKey) aiReadyCache = null; });

let renderToolbarFn: () => void = () => {};

// =================== Importar conversas ===================

/**
 * Lê a lista de conversas (rolando). Números visíveis vêm direto da lista; para contatos salvos
 * (só nome), abre a conversa para descobrir o número — exceto os títulos já conhecidos (skipTitles).
 */
async function importChats(
  opts: { limit: number; openNamed: boolean; skipTitles?: string[]; maxOpen?: number; respectIdle?: boolean },
  hooks: { onItem?: (c: ImportedChat, title: string, seen: number) => void; shouldStop?: () => boolean } = {},
): Promise<ImportChatsResult> {
  const { limit, openNamed, maxOpen = Infinity, respectIdle = false } = opts;
  const skip = new Set(opts.skipTitles ?? []);
  const pane = $('#pane-side');
  if (!pane) throw new Error('Lista de conversas não encontrada');
  workerBusy = true;
  const seen = new Map<string, ImportedChat>();
  const startScroll = pane.scrollTop;
  let opened = 0;
  let interrupted = false;
  try {
    pane.scrollTop = 0;
    await sleep(500);
    outer: for (let guard = 0; guard < 400 && seen.size < limit; guard++) {
      for (const r of chatRows()) {
        const title = rowTitle(r);
        if (!title || seen.has(title) || rowIsGroup(r)) continue;
        if ((respectIdle && Date.now() - lastUserInput < 20_000) || hooks.shouldStop?.()) { interrupted = true; break outer; }
        if (PHONE_RE.test(title)) { seen.set(title, { phone: title.replace(/\D/g, '') }); }
        else if (skip.has(title)) { seen.set(title, { name: title }); } // já conhecido: não abre de novo
        else if (openNamed && opened < maxOpen) {
          opened++;
          if (await openRow(r, title)) {
            await sleep(500);
            seen.set(title, isGroupChat() ? { name: title, group: true } : { name: title, phone: await phoneOfOpenChat() });
            await sleep(600); // ritmo humano
          } else seen.set(title, { name: title });
        } else seen.set(title, { name: title });
        hooks.onItem?.(seen.get(title)!, title, seen.size);
        if (seen.size >= limit) break;
      }
      const prev = pane.scrollTop;
      pane.scrollTop += pane.clientHeight * 0.8;
      await sleep(600);
      if (pane.scrollTop === prev) break; // fim da lista
    }
  } finally {
    pane.scrollTop = startScroll;
    workerBusy = false;
  }
  return { chats: [...seen.values()], interrupted, opened };
}

// =================== Respostas rápidas ("/") ===================

const qrHost = document.createElement('div');
qrHost.style.cssText = 'position:fixed;z-index:2147483001;display:none;';
const qrRoot = qrHost.attachShadow({ mode: 'closed' });
qrRoot.innerHTML = `<style>
  .box{width:340px;max-height:280px;overflow:auto;background:#12161C;border:1px solid #262D36;border-radius:10px;padding:4px;
    box-shadow:0 12px 32px rgba(0,0,0,.45);font:13px/1.35 Inter,system-ui,Segoe UI,Roboto,sans-serif;color:#E8EDF3}
  .hd{padding:6px 8px 4px;color:#8B98A9;font-size:11px;display:flex;justify-content:space-between}
  .it{padding:7px 8px;border-radius:7px;cursor:pointer}
  .it.on{background:#171C23;outline:1px solid #3B82F655}
  .nm{font-weight:600} .tx{color:#8B98A9;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .em{padding:10px 8px;color:#8B98A9}
</style><div class="box"><div class="hd"><span>Respostas rápidas</span><span>↑↓ · Enter · Esc</span></div><div class="list"></div></div>`;
const qrList = qrRoot.querySelector('.list') as HTMLElement;
let qrItems: QuickReplyItem[] = [];
let qrFiltered: QuickReplyItem[] = [];
let qrIdx = 0;
let qrOpen = false;
let qrCacheKey = '';
let qrCacheAt = 0;

const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function qrRender() {
  qrList.innerHTML = '';
  if (!qrFiltered.length) { qrList.innerHTML = '<div class="em">Nenhum template. Crie em Templates no dashboard.</div>'; return; }
  qrFiltered.forEach((t, i) => {
    const d = document.createElement('div');
    d.className = 'it' + (i === qrIdx ? ' on' : '');
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = (t.favorite ? '★ ' : '') + t.name;
    const tx = document.createElement('div'); tx.className = 'tx'; tx.textContent = t.text.replace(/\n/g, ' ');
    d.append(nm, tx);
    d.addEventListener('mousedown', (e) => { e.preventDefault(); qrIdx = i; void qrPick(); });
    qrList.appendChild(d);
  });
  (qrList.children[qrIdx] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
}
function qrClose() { qrOpen = false; qrHost.style.display = 'none'; }
async function qrPick() {
  const t = qrFiltered[qrIdx];
  const box = composer();
  qrClose();
  if (!t || !box) return;
  await replaceComposerText(t.text);
}
async function qrUpdate() {
  const box = composer();
  if (settings.quickReplies === false || !box) return qrClose();
  const m = box.innerText.trim().match(/^\/(\S*)$/);
  if (!m) return qrClose();
  const chat = detectChat();
  const key = `${chat.phone ?? ''}|${chat.name ?? ''}`;
  if (key !== qrCacheKey || Date.now() - qrCacheAt > 30_000) {
    const r = await send<{ items: QuickReplyItem[] }>({ type: 'QUICK_REPLIES', phone: chat.phone, name: chat.name });
    qrItems = r?.items ?? [];
    qrCacheKey = key;
    qrCacheAt = Date.now();
  }
  const q = slug(m[1]);
  qrFiltered = qrItems.filter((t) => !q || slug(t.name).includes(q) || slug(t.text).includes(q)).slice(0, 8);
  qrIdx = Math.min(qrIdx, Math.max(0, qrFiltered.length - 1));
  const rect = box.getBoundingClientRect();
  qrHost.style.left = `${Math.max(8, rect.left)}px`;
  if (rect.top > 300) { qrHost.style.bottom = `${window.innerHeight - rect.top + 10}px`; qrHost.style.top = ''; }
  else { qrHost.style.top = `${rect.bottom + 10}px`; qrHost.style.bottom = ''; }
  qrHost.style.display = 'block';
  if (!document.body.contains(qrHost)) document.body.appendChild(qrHost);
  qrOpen = true;
  qrRender();
}
document.addEventListener('input', (e) => { if ((e.target as HTMLElement)?.closest?.('#main footer')) void qrUpdate(); }, true);
window.addEventListener('keydown', (e) => {
  if (!qrOpen || !e.isTrusted) return;
  const keys = ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'];
  if (!keys.includes(e.key)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.key === 'ArrowDown') { qrIdx = Math.min(qrIdx + 1, qrFiltered.length - 1); qrRender(); }
  else if (e.key === 'ArrowUp') { qrIdx = Math.max(qrIdx - 1, 0); qrRender(); }
  else if (e.key === 'Escape') qrClose();
  else void qrPick();
}, true);


// =================== Barra de ferramentas do chat (Recursos) ===================

const ICONS: Record<string, string> = {
  ai: '<path d="m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72"/><path d="m14 7 3 3"/><path d="M5 6v4"/><path d="M19 14v4"/><path d="M10 2v2"/><path d="M7 8H3"/><path d="M21 16h-4"/><path d="M11 3H9"/>',
  templates: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  schedule: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  appointment: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="m9 16 2 2 4-4"/>',
  note: '<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/>',
  task: '<rect x="3" y="5" width="6" height="6" rx="1"/><path d="m3 17 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
};
const svg = (name: string, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const tbHost = document.createElement('div');
tbHost.id = 'wa-gestor-toolbar';
tbHost.style.cssText = 'position:fixed;z-index:2147482999;display:none;';
const tb = tbHost.attachShadow({ mode: 'open' });
tb.innerHTML = `<style>
  :host{all:initial} *{box-sizing:border-box;font-family:Inter,system-ui,Segoe UI,Roboto,sans-serif}
  .grip{display:flex;align-items:center;justify-content:center;width:14px;cursor:grab;color:#4B5563;font-size:13px;letter-spacing:-2px;user-select:none;touch-action:none}
  .grip:hover{color:#8B98A9}
  .bar.compact .b span{display:none} .bar.compact .b{padding:0 7px}
  .bar{display:flex;gap:2px;padding:3px;background:#0D1A26ee;border:1px solid #1E3446;border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.35);backdrop-filter:blur(6px)}
  .b{all:unset;cursor:pointer;display:flex;align-items:center;gap:5px;height:26px;padding:0 8px;border-radius:7px;color:#88A1B4;font-size:12px;font-weight:500}
  .b:hover,.b.on{background:#15293A;color:#EAF2F7} .b.ai{color:#5EEAD4} .b.ai:hover,.b.ai.on{color:#99F6E4}
  .bar.vertical{flex-direction:column;align-items:stretch} .bar.vertical .grip{width:auto;height:12px;letter-spacing:0}
  .bar.vertical .b{justify-content:flex-start}
  .t{all:unset;cursor:pointer;display:flex;align-items:center;gap:5px;height:26px;padding:0 8px;border-radius:7px;color:#20B277;font-size:12px;font-weight:700}
  .t:hover,.t.open{background:#15293A} .t .chev{display:flex;transition:transform .15s;color:#88A1B4}
  .t.open .chev{transform:rotate(180deg)} .bar.vertical .t .chev{transform:rotate(90deg)} .bar.vertical .t.open .chev{transform:rotate(-90deg)}
  .bar.collapsed .b{display:none}
  .ttl{display:flex;align-items:center;justify-content:center;padding:0 6px;color:#20B277;font-size:11px;font-weight:700;letter-spacing:.06em}
  .bar.vertical .ttl{padding:2px 0 4px;border-bottom:1px solid #1E3446;margin-bottom:2px}
  .bar.compact .ttl{display:none} .bar.compact .t span{display:none}
  .pop{color-scheme:dark;position:absolute;bottom:38px;left:0;width:380px;max-height:min(520px, calc(100vh - 140px));overflow:auto;background:#0D1A26;border:1px solid #1E3446;border-radius:12px;
    box-shadow:0 16px 40px rgba(0,0,0,.55);color:#EAF2F7;font-size:13px;padding:12px;display:none}
  .pop.show{display:block}
  .hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-weight:600}
  .x{all:unset;cursor:pointer;color:#88A1B4;display:flex}
  .chips{display:flex;flex-wrap:wrap;gap:6px}
  .chip{all:unset;cursor:pointer;padding:5px 9px;border:1px solid #1E3446;border-radius:999px;font-size:12px;color:#EAF2F7;background:#11212F}
  .chip:hover{border-color:#20B277} .chip.pri{border-color:#20B27766;background:#20B27722}
  .chip[disabled]{opacity:.4;pointer-events:none}
  textarea,input,select{width:100%;background:#09131C;border:1px solid #1E3446;border-radius:8px;color:#EAF2F7;padding:8px;font-size:13px;outline:none;resize:vertical;color-scheme:dark}
  textarea:focus,input:focus,select:focus{border-color:#20B277}
  .row{display:flex;gap:6px;margin-top:8px;align-items:center}
  .btn{all:unset;cursor:pointer;padding:6px 11px;border-radius:7px;font-size:12px;font-weight:600;background:#11212F;border:1px solid #1E3446;color:#EAF2F7}
  .btn.pri{background:#12937D;border-color:#12937D;color:#fff} .btn:hover{filter:brightness(1.1)}
  .muted{color:#88A1B4;font-size:11px} .err{color:#EF4444;font-size:12px;margin-top:8px} .ok{color:#20B277;font-size:12px;margin-top:8px}
  .sp{flex:1} .lbl{color:#88A1B4;font-size:11px;margin:10px 0 4px}
  .it{padding:7px 8px;border-radius:7px;cursor:pointer} .it:hover{background:#11212F}
  .nm{font-weight:600;font-size:12px} .tx{color:#88A1B4;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .spin{display:inline-block;width:12px;height:12px;border:2px solid #88A1B4;border-top-color:transparent;border-radius:50%;animation:s .7s linear infinite;vertical-align:-2px;margin-right:6px}
  @keyframes s{to{transform:rotate(360deg)}}
  a{color:#20B277}
</style><div class="bar"></div><div class="pop"></div>`;
const tbBar = tb.querySelector('.bar') as HTMLElement;
const pop = tb.querySelector('.pop') as HTMLElement;
let openPanel: string | null = null;
let aiReadyCache: boolean | null = null;

const moduleForFeature: Record<string, string> = {
  aiAssistant: 'features',
  templatesButton: 'templates',
  scheduleButton: 'agenda',
  appointmentButton: 'appointments',
  taskButton: 'tasks',
};
const feat = (k: string) => settings.features?.[k] !== false && settings.modules?.[moduleForFeature[k] ?? 'features'] !== false;

/** Estilo atual dos botões no chat (ver Configurações → Funcionalidades → Posição no WhatsApp Web). */
const tbDisplay = () => settings.layout?.display ?? 'bar';
const tbVertical = () => tbDisplay() !== 'bar' && settings.layout?.orientation === 'vertical';
let tbExpanded = false; // só no modo "botão CRM expansível"
let tbHasButtons = false;

function renderToolbar() {
  const btns: [string, string, string][] = [];
  if (feat('aiAssistant')) btns.push(['ai', 'ai', 'IA']);
  if (feat('templatesButton')) btns.push(['templates', 'templates', 'Templates']);
  if (feat('scheduleButton')) btns.push(['schedule', 'schedule', 'Agendar']);
  if (feat('appointmentButton')) btns.push(['appointment', 'appointment', 'Serviço']);
  if (feat('noteButton')) btns.push(['note', 'note', 'Nota']);
  if (feat('taskButton')) btns.push(['task', 'task', 'Tarefa']);
  tbHasButtons = btns.length > 0;
  const mode = tbDisplay();
  const expandable = mode === 'expandable';
  if (!expandable) tbExpanded = false;
  if (expandable && !tbExpanded && openPanel) closePanel();
  tbBar.classList.toggle('compact', !!settings.layout?.compact);
  tbBar.classList.toggle('vertical', tbVertical());
  tbBar.classList.toggle('collapsed', expandable && !tbExpanded);
  const chev = '<i class="chev"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg></i>';
  tbBar.innerHTML = `<span class="grip" title="Arraste para mover · duplo clique: posição padrão">⠿</span>`
    + (expandable ? `<button class="t ${tbExpanded ? 'open' : ''}" title="${tbExpanded ? 'Recolher ações do CRM' : 'Abrir ações do CRM'}">${svg('task', 14)}<span>CRM</span>${chev}</button>` : '')
    + (mode === 'side' ? '<span class="ttl">CRM</span>' : '')
    + btns.map(([id, icon, label]) => `<button class="b ${id === 'ai' ? 'ai' : ''} ${openPanel === id ? 'on' : ''}" data-id="${id}" title="${label}">${svg(icon, 15)}<span>${label}</span></button>`).join('');
  tbBar.querySelectorAll<HTMLElement>('.b').forEach((b) => b.addEventListener('click', () => togglePanel(b.dataset.id!)));
  tbBar.querySelector('.t')?.addEventListener('click', () => {
    tbExpanded = !tbExpanded;
    if (!tbExpanded) closePanel();
    renderToolbar();
  });
  const grip = tbBar.querySelector('.grip') as HTMLElement;
  makeDraggable(tbHost, grip, 'toolbar');
  grip.addEventListener('dblclick', () => resetPos('toolbar'));
  placeToolbar();
}

let placeRaf = 0;
function placeToolbar() {
  cancelAnimationFrame(placeRaf);
  placeRaf = requestAnimationFrame(() => {
    if (dragging) return;
    const footer = $('#main footer');
    const show = !!footer && feat('toolbar') && tbHasButtons && !isRobotTab();
    if (!show) { tbHost.style.display = 'none'; closePanel(); return; }
    if (!document.body.contains(tbHost)) document.body.appendChild(tbHost);
    const f = footer!.getBoundingClientRect();
    tbHost.style.display = 'block';
    const m = chatRect() ?? viewportRect();
    const own = tbHost.getBoundingClientRect();
    const headerBottom = ($('#main header')?.getBoundingClientRect().bottom ?? m.top) + 8;
    const L = settings.layout;
    let p: { left: number; top: number };
    if (layoutPos.toolbar) p = { left: m.left + layoutPos.toolbar.dx, top: m.top + layoutPos.toolbar.dy };
    else if (tbDisplay() === 'side') {
      // painel lateral: encostado na borda da conversa; vertical fica centralizado na altura
      const left = L?.side === 'left' ? m.left + 12 : m.right - own.width - 12;
      const top = tbVertical() ? headerBottom + Math.max(0, (f.top - headerBottom - own.height) / 2) : headerBottom;
      p = { left, top };
    } else if (L?.toolbar === 'top') p = { left: m.left + 12, top: headerBottom };
    else p = { left: f.left + 12, top: f.top - own.height - 8 };
    setXY(tbHost, clampTo(m, own.width, own.height, p.left, p.top));
  });
}
window.addEventListener('resize', () => { placeToolbar(); placeBadge(); });
placeToolbarFn = placeToolbar;

function closePanel() { openPanel = null; pop.classList.remove('show'); tbBar.querySelectorAll('.b').forEach((b) => b.classList.remove('on')); }
function togglePanel(id: string) {
  if (openPanel === id) return closePanel();
  openPanel = id;
  tbBar.querySelectorAll<HTMLElement>('.b').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
  const r = tbHost.getBoundingClientRect();
  const gap = 8;
  pop.style.top = pop.style.bottom = pop.style.left = pop.style.right = 'auto';
  if (tbVertical()) {
    // barra vertical: o painel abre ao lado, do lado que tiver espaço
    if (r.right + gap + 390 <= window.innerWidth) pop.style.left = `${r.width + gap}px`; else pop.style.right = `${r.width + gap}px`;
    if (r.top + 530 <= window.innerHeight) pop.style.top = '0'; else pop.style.bottom = '0';
  } else {
    // barra horizontal: abre para cima (padrão) ou para baixo se não couber
    if (r.top < 460) pop.style.top = `${r.height + gap}px`; else pop.style.bottom = `${r.height + gap}px`;
    if (r.left + 390 > window.innerWidth) pop.style.right = '0'; else pop.style.left = '0';
  }
  pop.classList.add('show');
  ({ ai: panelAi, templates: panelTemplates, schedule: panelSchedule, appointment: panelAppointment, note: panelNote, task: panelTask } as Record<string, () => void>)[id]?.();
}
// cliques simulados (ex.: abrir “Dados do contato” para ler o número) não fecham o painel
document.addEventListener('mousedown', (e) => { if (e.isTrusted && openPanel && !e.composedPath().includes(tbHost)) closePanel(); }, true);
window.addEventListener('keydown', (e) => { if (openPanel && e.key === 'Escape') closePanel(); }, true);

const header = (title: string) => `<div class="hd"><span>${title}</span><button class="x" data-close>${svg('close', 14)}</button></div>`;
function bindClose() { pop.querySelector('[data-close]')?.addEventListener('click', closePanel); }
const chatId = () => { const c = detectChat(); return { phone: c.phone, name: c.name }; };

/**
 * Envia uma ação da conversa (nota, tarefa, agendamento). Se o número da conversa não for conhecido
 * (contatos com LID), lê em “Dados do contato”; se nem lá aparecer, pede o número no próprio painel.
 */
async function chatAction(msg: HTMLElement, build: (id: { phone?: string; name?: string }) => RuntimeMessage, onOk: (r: ChatActionResult) => void) {
  const id = chatId();
  const finish = (r?: ChatActionResult) => {
    if (r?.ok) { onOk(r); return true; }
    if (r?.code !== 'need_phone') msg.innerHTML = `<p class="err">${escapeHtml(r?.error ?? 'Sem resposta da extensão. Recarregue a página.')}</p>`;
    return false;
  };
  const first = await send<ChatActionResult>(build(id));
  if (finish(first) || first?.code !== 'need_phone') return;

  if (isGroupChat()) {
    msg.innerHTML = '<p class="err">Notas e tarefas ficam na ficha de um contato, e grupos não são contatos. Abra a conversa individual da pessoa. (Para mensagens, use “Agendar”: ele funciona em grupos.)</p>';
    return;
  }
  {
    msg.innerHTML = '<p class="muted"><span class="spin"></span>Procurando o número em “Dados do contato”…</p>';
    const phone = await phoneFromInfoPanel();
    if (phone && finish(await send<ChatActionResult>(build({ ...id, phone })))) return;
  }

  msg.innerHTML = `<p class="err">${escapeHtml(first.error ?? '')}</p>
    <div class="row"><input data-phone inputmode="tel" placeholder="Ex.: 85 99999-9999 ou +55 85 99999-9999" style="flex:1"/>
    <button class="btn pri" data-phone-go>Salvar número</button></div>
    <p class="muted">O contato é cadastrado com este número e o nome “${escapeHtml(id.name ?? '')}”, e fica vinculado a esta conversa.</p>`;
  const input = msg.querySelector('[data-phone]') as HTMLInputElement;
  const go = msg.querySelector('[data-phone-go]') as HTMLButtonElement;
  input.focus();
  const submit = async () => {
    const digits = input.value.replace(/\D/g, '');
    if (digits.length < 10) { input.style.borderColor = '#EF4444'; input.focus(); return; }
    go.disabled = true;
    const r = await send<ChatActionResult>(build({ name: id.name, phone: digits }));
    go.disabled = false;
    if (!r?.ok) { const p = msg.querySelector('.err'); if (p) p.textContent = r?.error ?? 'Erro'; return; }
    onOk(r);
  };
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); void submit(); } });
  go.addEventListener('click', () => void submit());
}
const draft = () => composer()?.innerText.trim() ?? '';
const replaceComposer = (text: string) => replaceComposerText(text);
function conversation() {
  const n = settings.ai?.contextMessages ?? 20;
  return messageEls()
    .map((el) => ({ fromMe: isOutgoing(el), text: messageText(el) }))
    .filter((m) => m.text)
    .slice(-n);
}
const dashboardLink = (hash: string, label: string) => `<a href="#" data-dash="${hash}">${label}</a>`;
function bindDash() { pop.querySelectorAll<HTMLElement>('[data-dash]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); send({ type: 'OPEN_DASHBOARD', hash: a.dataset.dash }); })); }

// ---------- IA ----------
async function panelAi() {
  if (aiReadyCache === null) aiReadyCache = !!(await send<{ ready: boolean }>({ type: 'AI_STATUS' }))?.ready;
  if (!aiReadyCache) {
    pop.innerHTML = `${header('Assistente de IA')}<p>Para usar a IA, adicione sua API key (OpenAI, Claude, Gemini…) e escolha um modelo.</p><div class="row"><button class="btn pri" data-dash="#/features">Configurar IA</button></div>`;
    bindClose(); pop.querySelector('[data-dash]')!.addEventListener('click', () => send({ type: 'OPEN_DASHBOARD', hash: '#/features' }));
    return;
  }
  const hasDraft = !!draft();
  const chips: [string, string, boolean][] = [
    ['suggest_reply', '✨ Sugerir resposta', true], ['summarize', 'Resumir conversa', true],
    ['improve', 'Melhorar', hasDraft], ['fix', 'Corrigir', hasDraft], ['formal', 'Mais formal', hasDraft], ['friendly', 'Mais amigável', hasDraft],
    ['shorten', 'Encurtar', hasDraft], ['expand', 'Detalhar', hasDraft], ['translate', 'Traduzir p/ inglês', hasDraft],
  ];
  pop.innerHTML = `${header('Assistente de IA')}
    <div class="chips">${chips.map(([a, l, en]) => `<button class="chip ${a === 'suggest_reply' ? 'pri' : ''}" data-a="${a}" ${en ? '' : 'disabled title="Escreva algo na caixa de mensagem"'}>${l}</button>`).join('')}</div>
    <div class="lbl">Ou peça qualquer coisa</div>
    <div class="row" style="margin-top:0"><input data-custom placeholder="Ex.: responda oferecendo 10% de desconto à vista"/><button class="btn" data-go>Gerar</button></div>
    <div data-out></div>
    <p class="muted" style="margin-top:10px">A IA recebe ${hasDraft ? 'seu rascunho, ' : ''}as últimas mensagens desta conversa e as anotações do contato no CRM, enviadas direto ao seu provedor.</p>`;
  bindClose();
  pop.querySelectorAll<HTMLElement>('[data-a]').forEach((b) => b.addEventListener('click', () => runAi(b.dataset.a!)));
  const inp = pop.querySelector('[data-custom]') as HTMLInputElement;
  const go = () => inp.value.trim() && runAi('custom', inp.value.trim());
  pop.querySelector('[data-go]')!.addEventListener('click', go);
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); });
}

async function runAi(action: string, instruction?: string) {
  const out = pop.querySelector('[data-out]') as HTMLElement;
  out.innerHTML = `<p class="muted" style="margin-top:12px"><span class="spin"></span>Pensando…</p>`;
  const needsConv = action === 'suggest_reply' || action === 'summarize' || action === 'custom';
  const r = await send<ChatActionResult>({
    type: 'AI_ASSIST', ...chatId(),
    input: { action, text: draft(), instruction: action === 'translate' ? 'inglês' : instruction, conversation: needsConv ? conversation() : undefined },
  });
  if (!r?.ok) { out.innerHTML = `<p class="err">${escapeHtml(r?.error ?? 'Sem resposta da extensão. Recarregue a página.')}</p>`; return; }
  const isSummary = action === 'summarize';
  out.innerHTML = `<div class="lbl">${isSummary ? 'Resumo' : 'Sugestão (você pode editar)'}</div><textarea rows="${isSummary ? 7 : 5}" data-res></textarea>
    <div class="row">${isSummary ? '<button class="btn pri" data-save>Salvar como nota</button>' : '<button class="btn pri" data-ins>Inserir na mensagem</button>'}<button class="btn" data-copy>Copiar</button><span class="sp"></span><button class="btn" data-redo>Refazer</button></div><div data-msg></div>`;
  const ta = out.querySelector('[data-res]') as HTMLTextAreaElement;
  ta.value = r.text ?? '';
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  out.querySelector('[data-ins]')?.addEventListener('click', async () => { const v = ta.value; closePanel(); await replaceComposer(v); });
  out.querySelector('[data-copy]')!.addEventListener('click', async () => { await navigator.clipboard.writeText(ta.value).catch(() => {}); (out.querySelector('[data-msg]') as HTMLElement).innerHTML = '<p class="ok">Copiado.</p>'; });
  out.querySelector('[data-redo]')!.addEventListener('click', () => runAi(action, instruction));
  out.querySelector('[data-save]')?.addEventListener('click', async () => {
    const msg = out.querySelector('[data-msg]') as HTMLElement;
    const content = `Resumo da conversa (IA):\n${ta.value}`;
    await chatAction(msg, (id) => ({ type: 'CHAT_NOTE', ...id, content, noteType: 'conversation' }), (s) => {
      msg.innerHTML = `<p class="ok">Nota salva${s.created ? ' (contato criado no CRM)' : ''}.</p>`;
    });
  });
}

// ---------- Templates ----------
async function panelTemplates() {
  pop.innerHTML = `${header('Templates')}<input data-q placeholder="Buscar template"/><div data-list style="margin-top:8px"><p class="muted"><span class="spin"></span>Carregando…</p></div>
    <p class="muted" style="margin-top:8px">Dica: digite “/” na caixa de mensagem. ${dashboardLink('#/templates', 'Gerenciar templates')}</p>`;
  bindClose(); bindDash();
  const r = await send<{ items: QuickReplyItem[] }>({ type: 'QUICK_REPLIES', ...chatId() });
  const items = r?.items ?? [];
  const list = pop.querySelector('[data-list]') as HTMLElement;
  const q = pop.querySelector('[data-q]') as HTMLInputElement;
  const draw = () => {
    const f = items.filter((t) => !q.value || slug(t.name + t.text).includes(slug(q.value)));
    list.innerHTML = f.length ? f.map((t) => `<div class="it" data-i="${items.indexOf(t)}"><div class="nm">${t.favorite ? '★ ' : ''}${escapeHtml(t.name)}</div><div class="tx">${escapeHtml(t.text)}</div></div>`).join('') : '<p class="muted">Nenhum template.</p>';
    list.querySelectorAll<HTMLElement>('.it').forEach((el) => el.addEventListener('click', async () => { const t = items[Number(el.dataset.i)].text; closePanel(); await replaceComposer(t); }));
  };
  q.addEventListener('input', draw);
  q.addEventListener('keydown', (e) => e.stopPropagation());
  draw();
  q.focus();
}

// ---------- Agendar ----------
function localInput(d: Date) { const off = d.getTimezoneOffset(); return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16); }
function panelSchedule() {
  const text = draft();
  const t = new Date(Date.now() + 86_400_000); t.setHours(9, 0, 0, 0);
  const group = isGroupChat();
  pop.innerHTML = `${header(group ? 'Agendar mensagem neste grupo' : 'Agendar esta mensagem')}
    ${text ? `<div class="lbl" style="margin-top:0">Mensagem</div><textarea rows="4" data-text></textarea>` : '<p class="muted">Escreva a mensagem na caixa do WhatsApp e clique em Agendar de novo — ou digite aqui:</p><textarea rows="4" data-text></textarea>'}
    <div style="margin-top:6px"><button class="chip" data-tpl>Usar template</button></div>
    <div data-tplbox style="display:none;margin-top:6px"><input data-tplq placeholder="Buscar template"/><div data-tpllist style="margin-top:6px;max-height:160px;overflow:auto"></div></div>
    <div class="lbl">Quando</div><input type="datetime-local" data-at value="${localInput(t)}"/>
    <div class="chips" style="margin-top:6px">${[['Em 1 hora', 1 / 24], ['Amanhã 9h', 1], ['Em 3 dias', 3], ['Em 7 dias', 7]].map(([l, d]) => `<button class="chip" data-d="${d}">${l}</button>`).join('')}</div>
    <div class="row" style="align-items:flex-end">
      <div style="flex:1"><div class="lbl">Repetir</div><select data-rep><option value="">Não repetir</option><option value="daily">Todo dia</option><option value="weekly">Toda semana</option><option value="monthly">Todo mês</option><option value="yearly">Todo ano</option></select></div>
      <div style="flex:1;visibility:hidden" data-untilbox><div class="lbl">Até (opcional)</div><input type="date" data-until/></div>
    </div>
    ${group ? '<p class="muted" style="margin-top:8px">Sai pelo WhatsApp da empresa (fila do servidor), no horário, mesmo com o navegador fechado. Sem variáveis como {{nome}}.</p>' : ''}
    <div class="row"><span class="sp"></span><button class="btn pri" data-go>Agendar</button></div><div data-msg></div>`;
  bindClose();
  const ta = pop.querySelector('[data-text]') as HTMLTextAreaElement;
  ta.value = text;
  ta.addEventListener('keydown', (e) => e.stopPropagation());
  const at = pop.querySelector('[data-at]') as HTMLInputElement;
  const rep = pop.querySelector('[data-rep]') as HTMLSelectElement;
  const until = pop.querySelector('[data-until]') as HTMLInputElement;
  rep.addEventListener('change', () => { (pop.querySelector('[data-untilbox]') as HTMLElement).style.visibility = rep.value ? 'visible' : 'hidden'; if (!rep.value) until.value = ''; });
  // templates: preenchem a mensagem (com os dados do contato, quando houver)
  const tplBox = pop.querySelector('[data-tplbox]') as HTMLElement;
  const tplQ = pop.querySelector('[data-tplq]') as HTMLInputElement;
  const tplList = pop.querySelector('[data-tpllist]') as HTMLElement;
  let tpls: QuickReplyItem[] | null = null;
  const drawTpls = () => {
    const all = tpls ?? [];
    const f = all.filter((x) => !tplQ.value || slug(x.name + x.text).includes(slug(tplQ.value)));
    tplList.innerHTML = f.length ? f.map((x) => `<div class="it" data-i="${all.indexOf(x)}"><div class="nm">${x.favorite ? '★ ' : ''}${escapeHtml(x.name)}</div><div class="tx">${escapeHtml(x.text)}</div></div>`).join('') : '<p class="muted">Nenhum template.</p>';
    tplList.querySelectorAll<HTMLElement>('.it').forEach((el) => el.addEventListener('click', () => { ta.value = all[Number(el.dataset.i)].text; tplBox.style.display = 'none'; ta.focus(); }));
  };
  tplQ.addEventListener('input', drawTpls);
  tplQ.addEventListener('keydown', (e) => e.stopPropagation());
  pop.querySelector('[data-tpl]')!.addEventListener('click', async () => {
    const show = tplBox.style.display === 'none';
    tplBox.style.display = show ? 'block' : 'none';
    if (!show) return;
    tplQ.focus();
    if (!tpls) {
      tplList.innerHTML = '<p class="muted"><span class="spin"></span>Carregando…</p>';
      tpls = (await send<{ items: QuickReplyItem[] }>({ type: 'QUICK_REPLIES', ...(group ? {} : chatId()) }))?.items ?? [];
      drawTpls();
    }
  });
  pop.querySelectorAll<HTMLElement>('[data-d]').forEach((b) => b.addEventListener('click', () => {
    const days = Number(b.dataset.d);
    const d = days < 1 ? new Date(Date.now() + days * 86_400_000) : (() => { const x = new Date(Date.now() + days * 86_400_000); x.setHours(days === 1 ? 9 : 10, 0, 0, 0); return x; })();
    at.value = localInput(d);
  }));
  pop.querySelector('[data-go]')!.addEventListener('click', async () => {
    const msg = pop.querySelector('[data-msg]') as HTMLElement;
    if (!ta.value.trim()) { msg.innerHTML = '<p class="err">Escreva a mensagem.</p>'; return; }
    if (!at.value) { msg.innerHTML = '<p class="err">Defina data e horário.</p>'; return; }
    if (/\{\{\s*[\w.]+\s*\}\}/.test(ta.value)) { msg.innerHTML = '<p class="err">Troque as variáveis {{…}} pelo texto que deve aparecer.</p>'; ta.focus(); return; }
    const textValue = ta.value.trim(), when = new Date(at.value).toISOString();
    const recurrence = rep.value ? { frequency: rep.value as ChatRecurrence['frequency'], ...(until.value ? { until: new Date(`${until.value}T23:59:59`).toISOString() } : {}) } : undefined;
    if (recurrence?.until && recurrence.until < when) { msg.innerHTML = '<p class="err">O fim da repetição precisa ser depois do primeiro envio.</p>'; return; }
    const repLabel = recurrence ? ` · repete ${rep.selectedOptions[0].text.toLowerCase()}` : '';
    const whenLabel = new Date(at.value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (group) {
      const go = pop.querySelector('[data-go]') as HTMLButtonElement;
      go.disabled = true;
      msg.innerHTML = '<p class="muted"><span class="spin"></span>Procurando o grupo no WhatsApp da empresa…</p>';
      const r = await send<ChatActionResult>({ type: 'CHAT_SCHEDULE_GROUP', name: detectChat().name, text: textValue, at: when, recurrence });
      go.disabled = false;
      if (!r?.ok) { msg.innerHTML = `<p class="err">${escapeHtml(r?.error ?? 'Sem resposta da extensão. Recarregue a página.')}</p>`; return; }
      msg.innerHTML = `<p class="ok">Agendada no grupo “${escapeHtml(r.text ?? '')}” para ${whenLabel}${repLabel}.</p>`;
      if (text && draft() === text) await replaceComposerText('');
      setTimeout(closePanel, 1600);
      return;
    }
    await chatAction(msg, (id) => ({ type: 'CHAT_SCHEDULE', ...id, text: textValue, at: when, recurrence }), async (r) => {
      msg.innerHTML = `<p class="ok">Agendada para ${new Date(at.value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${repLabel}${r.created ? ' · contato criado no CRM' : ''}.</p>`;
      if (text && draft() === text) await replaceComposerText('');
      setTimeout(closePanel, 1400);
    });
  });
}

// ---------- Agendar serviço (com lembrete automático na API) ----------
interface ChatCatalogItem { id: string; kind: 'product' | 'service'; name: string; price_label?: string; position: number }
const DEFAULT_REMINDER_MSG = 'Olá {{primeiro_nome}}! Lembramos do seu agendamento de *{{servico}}* em {{data}} às {{hora}}. Qualquer dúvida, estamos à disposição!';

function panelAppointment() {
  if (isGroupChat()) {
    pop.innerHTML = `${header('Agendar serviço')}<p class="err">Agendamentos de serviço ficam vinculados a um cliente individual. Abra a conversa da pessoa para agendar.</p>`;
    bindClose();
    return;
  }
  const t = new Date(Date.now() + 2 * 60 * 60_000); t.setMinutes(0, 0, 0);
  pop.innerHTML = `${header('Agendar serviço para este cliente')}
    <div class="lbl" style="margin-top:0">Item do catálogo (opcional)</div>
    <select data-cat><option value="">— Carregando catálogo… —</option></select>
    <div class="lbl">Serviço *</div>
    <input data-service maxlength="120" placeholder="Ex.: Corte masculino, Consulta, Manutenção…"/>
    <div class="row" style="align-items:flex-end">
      <div style="flex:1"><div class="lbl" style="margin-top:0">Data e hora *</div><input type="datetime-local" data-at value="${localInput(t)}"/></div>
      <div style="width:92px"><div class="lbl" style="margin-top:0">Duração</div><input type="number" data-dur min="5" max="1440" value="60" title="Minutos"/></div>
    </div>
    <div class="chips" style="margin-top:6px">
      ${[['Em 2h', '2h'], [new Date().getHours() < 17 ? 'Hoje 17h' : 'Amanhã 17h', 'today17'], ['Amanhã 9h', '1'], ['Em 3 dias', '3']].map(([l, d]) => `<button class="chip" data-d="${d}">${l}</button>`).join('')}
      ${[30, 60, 90].map((m) => `<button class="chip" data-dur-q="${m}">${m}m</button>`).join('')}
    </div>
    <div class="lbl">Observações (opcional)</div>
    <input data-notes maxlength="1000" placeholder="Detalhes, preferências, endereço…"/>
    <div style="margin-top:10px;padding:8px;border:1px solid #262D36;border-radius:8px;background:#0B0D10">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;font-weight:600">
        <input type="checkbox" data-rem checked style="width:auto"/>Enviar lembrete automático no WhatsApp
      </label>
      <div data-rembox style="margin-top:8px">
        <div class="row" style="margin-top:0">
          <select data-rem-mode style="width:auto">
            <option value="before">Antecedência</option>
            <option value="exact">Data/hora exata</option>
          </select>
          <input type="number" data-rem-min min="0" max="43200" value="60" placeholder="min" style="flex:1"/>
          <input type="datetime-local" data-rem-at style="flex:1;display:none"/>
        </div>
        <div class="chips" data-rem-chips style="margin-top:6px">
          ${[[15, '15m'], [30, '30m'], [60, '1h'], [120, '2h'], [1440, '1 dia']].map(([v, l]) => `<button class="chip" data-rm="${v}">${l}</button>`).join('')}
        </div>
        <div class="lbl">Mensagem do lembrete</div>
        <textarea rows="2" data-rem-text></textarea>
      </div>
    </div>
    <div class="row"><span class="muted">${dashboardLink('#/appointments', 'Ver agendamentos →')}</span><span class="sp"></span><button class="btn pri" data-go>Agendar serviço</button></div>
    <div data-msg></div>`;
  bindClose();
  bindDash();

  const catSel = pop.querySelector('[data-cat]') as HTMLSelectElement;
  const svcIn = pop.querySelector('[data-service]') as HTMLInputElement;
  const atIn = pop.querySelector('[data-at]') as HTMLInputElement;
  const durIn = pop.querySelector('[data-dur]') as HTMLInputElement;
  const notesIn = pop.querySelector('[data-notes]') as HTMLInputElement;
  const remChk = pop.querySelector('[data-rem]') as HTMLInputElement;
  const remBox = pop.querySelector('[data-rembox]') as HTMLElement;
  const remMode = pop.querySelector('[data-rem-mode]') as HTMLSelectElement;
  const remMin = pop.querySelector('[data-rem-min]') as HTMLInputElement;
  const remAt = pop.querySelector('[data-rem-at]') as HTMLInputElement;
  const remChips = pop.querySelector('[data-rem-chips]') as HTMLElement;
  const remText = pop.querySelector('[data-rem-text]') as HTMLTextAreaElement;
  const goBtn = pop.querySelector('[data-go]') as HTMLButtonElement;
  const msg = pop.querySelector('[data-msg]') as HTMLElement;

  remText.value = DEFAULT_REMINDER_MSG;
  [svcIn, notesIn, remText].forEach((el) => el.addEventListener('keydown', (e) => e.stopPropagation()));
  svcIn.focus();

  let catItems: ChatCatalogItem[] = [];
  void send<{ items: ChatCatalogItem[] }>({ type: 'CHAT_CATALOG_ITEMS' }).then((r) => {
    catItems = (r?.items ?? []).sort((a, b) => (a.kind !== b.kind ? (a.kind === 'service' ? -1 : 1) : a.position - b.position));
    catSel.innerHTML = `<option value="">— Nenhum (digitar serviço) —</option>`
      + catItems.map((it) => `<option value="${escapeHtml(it.id)}">[${it.kind === 'service' ? 'Serviço' : 'Produto'}] ${escapeHtml(it.name)}${it.price_label ? ` — ${escapeHtml(it.price_label)}` : ''}</option>`).join('');
  });
  catSel.addEventListener('change', () => {
    const it = catItems.find((x) => x.id === catSel.value);
    if (it) svcIn.value = it.name;
  });

  remChk.addEventListener('change', () => { remBox.style.display = remChk.checked ? 'block' : 'none'; });
  remMode.addEventListener('change', () => {
    const exact = remMode.value === 'exact';
    remMin.style.display = exact ? 'none' : 'block';
    remChips.style.display = exact ? 'none' : 'flex';
    remAt.style.display = exact ? 'block' : 'none';
    if (exact && !remAt.value) remAt.value = localInput(new Date(Date.now() + 2 * 60_000));
  });

  pop.querySelectorAll<HTMLElement>('[data-d]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.d!;
    let d: Date;
    if (v === '2h') d = new Date(Date.now() + 2 * 60 * 60_000);
    else if (v === 'today17') { d = new Date(); if (d.getHours() >= 17) d.setDate(d.getDate() + 1); d.setHours(17, 0, 0, 0); }
    else { const days = Number(v); d = new Date(Date.now() + days * 86_400_000); d.setHours(days === 1 ? 9 : 10, 0, 0, 0); }
    atIn.value = localInput(d);
  }));
  pop.querySelectorAll<HTMLElement>('[data-dur-q]').forEach((b) => b.addEventListener('click', () => { durIn.value = b.dataset.durQ!; }));
  pop.querySelectorAll<HTMLElement>('[data-rm]').forEach((b) => b.addEventListener('click', () => { remMin.value = b.dataset.rm!; }));

  goBtn.addEventListener('click', async () => {
    const serviceName = svcIn.value.trim();
    if (!catSel.value && !serviceName) { msg.innerHTML = '<p class="err">Informe o serviço ou escolha um item do catálogo.</p>'; svcIn.focus(); return; }
    if (!atIn.value) { msg.innerHTML = '<p class="err">Defina data e hora do atendimento.</p>'; return; }
    const startsAt = new Date(atIn.value).toISOString();
    const durationMinutes = Math.max(5, Math.min(1440, Number(durIn.value) || 60));
    let reminder: { enabled: boolean; minutesBefore?: number; sendAt?: string; text?: string };
    if (!remChk.checked) {
      reminder = { enabled: false };
    } else if (remMode.value === 'exact') {
      if (!remAt.value) { msg.innerHTML = '<p class="err">Defina data e hora do lembrete.</p>'; return; }
      reminder = { enabled: true, sendAt: new Date(remAt.value).toISOString(), text: remText.value.trim() || undefined };
    } else {
      reminder = { enabled: true, minutesBefore: Math.max(0, Number(remMin.value) || 0), text: remText.value.trim() || undefined };
    }

    goBtn.disabled = true;
    msg.innerHTML = '<p class="muted"><span class="spin"></span>Agendando serviço…</p>';
    await chatAction(msg, (id) => ({
      type: 'CHAT_APPOINTMENT',
      ...id,
      catalogItemId: catSel.value || undefined,
      serviceName: serviceName || undefined,
      notes: notesIn.value.trim() || undefined,
      startsAt,
      durationMinutes,
      reminder,
    }), (r) => {
      const when = new Date(atIn.value).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      msg.innerHTML = `<p class="ok">“${escapeHtml(r.text ?? serviceName)}” agendado para ${when}${reminder.enabled ? ' com lembrete automático' : ''}${r.created ? ' · contato criado' : ''}.</p>`;
      setTimeout(closePanel, 1600);
    });
    goBtn.disabled = false;
  });
}

// ---------- Nota ----------
function panelNote() {
  const types: [string, string][] = [['conversation', 'Conversa'], ['important', 'Informação importante'], ['preference', 'Preferência'], ['order', 'Pedido'], ['quote', 'Orçamento'], ['pending', 'Pendência'], ['payment', 'Pagamento'], ['problem', 'Problema']];
  pop.innerHTML = `${header('Anotação rápida')}<textarea rows="4" data-text placeholder="Ex.: prefere receber orçamento por e-mail"></textarea>
    <div class="row"><select data-type style="width:auto">${types.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select><span class="sp"></span><button class="btn pri" data-go>Salvar</button></div><div data-msg></div>`;
  bindClose();
  const ta = pop.querySelector('[data-text]') as HTMLTextAreaElement;
  ta.addEventListener('keydown', (e) => { e.stopPropagation(); if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') save(); });
  ta.focus();
  const save = async () => {
    const msg = pop.querySelector('[data-msg]') as HTMLElement;
    if (!ta.value.trim()) return;
    const content = ta.value.trim(), noteType = (pop.querySelector('[data-type]') as HTMLSelectElement).value;
    await chatAction(msg, (id) => ({ type: 'CHAT_NOTE', ...id, content, noteType }), (r) => {
      msg.innerHTML = `<p class="ok">Nota salva${r.created ? ' (contato criado no CRM)' : ''}.</p>`; ta.value = ''; setTimeout(closePanel, 1000);
    });
  };
  pop.querySelector('[data-go]')!.addEventListener('click', save);
}

// ---------- Tarefa ----------
type PayMethod = 'pix' | 'credit_card' | 'debit_card' | 'cash' | 'boleto' | 'transfer' | 'other';
const PAY_LABEL: Record<PayMethod, string> = { pix: 'Pix', credit_card: 'Cartão de crédito', debit_card: 'Cartão de débito', cash: 'Dinheiro', boleto: 'Boleto', transfer: 'Transferência', other: 'Outro' };
/** "1.234,50" / "1234.5" → 1234.5; vazio ou inválido → undefined (mesma regra de parseBRL no painel). */
function parseMoney(raw: string): number | undefined {
  const t = raw.trim().replace(/[R$\s]/g, '');
  if (!t) return undefined;
  const n = Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}

function panelTask() {
  const quick = ['Retornar ligação', 'Enviar orçamento', 'Confirmar pedido', 'Verificar pagamento'];
  const t = new Date(Date.now() + 86_400_000); t.setHours(9, 0, 0, 0);
  pop.innerHTML = `${header('Nova tarefa para este contato')}
    <input data-title placeholder="O que precisa ser feito?" maxlength="200"/>
    <div class="chips" style="margin-top:6px">${quick.map((q) => `<button class="chip" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}</div>
    <div class="lbl">Quando</div><input type="datetime-local" data-at value="${localInput(t)}"/>
    <div class="chips" style="margin-top:6px">${[['Em 1 hora', '0.0417'], [new Date().getHours() < 17 ? 'Hoje 17h' : 'Amanhã 17h', 'today17'], ['Amanhã 9h', '1'], ['Sem data', 'none']].map(([l, d]) => `<button class="chip" data-d="${d}">${l}</button>`).join('')}</div>
    <div class="row">
      <select data-prio style="width:auto"><option value="high">Prioridade alta</option><option value="medium" selected>Prioridade média</option><option value="low">Prioridade baixa</option></select>
      <select data-status style="width:auto">${(settings.taskColumns?.filter((c) => c.status === 'pending' || c.status === 'in_progress') ?? [{ id: '', name: 'A fazer', status: 'pending' }, { id: '', name: 'Em andamento', status: 'in_progress' }])
        .map((c) => `<option value="${escapeHtml(c.status)}" data-col="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}</select>
    </div>
    <div class="row">
      <input data-value placeholder="Valor R$ (opcional)" inputmode="decimal" style="flex:1"/>
      <select data-pay style="flex:1"><option value="">Pagamento…</option>${Object.entries(PAY_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    </div>
    <input data-cat list="wa-task-cats" placeholder="Categoria (ex.: Venda)" style="margin-top:8px"/>
    <datalist id="wa-task-cats">${['Venda', 'Orçamento', 'Serviço', 'Pós-venda', 'Cobrança', 'Renovação'].map((c) => `<option value="${c}"></option>`).join('')}</datalist>
    <input data-desc placeholder="Detalhes (opcional)" style="margin-top:8px"/>
    <div class="row"><span class="sp"></span><button class="btn pri" data-go>Criar tarefa</button></div><div data-msg></div>
    <div class="lbl" style="margin-top:14px">Tarefas abertas deste contato</div><div data-list><p class="muted"><span class="spin"></span>Carregando…</p></div>`;
  bindClose();
  const title = pop.querySelector('[data-title]') as HTMLInputElement;
  const at = pop.querySelector('[data-at]') as HTMLInputElement;
  const desc = pop.querySelector('[data-desc]') as HTMLInputElement;
  const val = pop.querySelector('[data-value]') as HTMLInputElement;
  const cat = pop.querySelector('[data-cat]') as HTMLInputElement;
  const pay = pop.querySelector('[data-pay]') as HTMLSelectElement;
  for (const el of [title, desc, at, val, cat] as HTMLElement[]) el.addEventListener('keydown', (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter' && el !== at) { e.preventDefault(); void save(); } });
  title.focus();
  pop.querySelectorAll<HTMLElement>('[data-q]').forEach((b) => b.addEventListener('click', () => { title.value = b.dataset.q!; title.focus(); }));
  pop.querySelectorAll<HTMLElement>('[data-d]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.d!;
    if (v === 'none') { at.value = ''; return; }
    if (v === 'today17') { const d = new Date(); if (d.getHours() >= 17) d.setDate(d.getDate() + 1); d.setHours(17, 0, 0, 0); at.value = localInput(d); return; }
    const days = Number(v);
    const d = days < 1 ? new Date(Date.now() + days * 86_400_000) : (() => { const x = new Date(Date.now() + days * 86_400_000); x.setHours(9, 0, 0, 0); return x; })();
    at.value = localInput(d);
  }));
  const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'sem data');
  const loadList = async () => {
    const box = pop.querySelector('[data-list]') as HTMLElement | null;
    if (!box) return;
    const r = await send<{ items: ChatTaskItem[] }>({ type: 'CHAT_TASKS', ...chatId() });
    const items = r?.items ?? [];
    if (!items.length) { box.innerHTML = '<p class="muted">Nenhuma tarefa aberta.</p>'; return; }
    const now = new Date().toISOString();
    box.innerHTML = items.map((t) => `<div class="it" style="display:flex;align-items:center;gap:8px;cursor:default">
        <button class="x" data-done="${t.id}" title="Concluir" style="color:#22C55E">${svg('check', 14)}</button>
        <div style="min-width:0;flex:1"><div class="nm" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(t.title)}</div>
        <div class="tx" style="${t.dueAt && t.dueAt < now ? 'color:#EF4444' : ''}">${fmt(t.dueAt)}${t.dueAt && t.dueAt < now ? ' · atrasada' : ''}${t.status === 'in_progress' ? ' · em andamento' : ''}</div></div></div>`).join('');
    box.querySelectorAll<HTMLElement>('[data-done]').forEach((b) => b.addEventListener('click', async () => {
      await send({ type: 'CHAT_TASK_STATUS', id: b.dataset.done!, status: 'done' });
      void loadList();
      void updateBadge(detectChat());
    }));
  };
  const save = async () => {
    const msg = pop.querySelector('[data-msg]') as HTMLElement;
    if (!title.value.trim()) { msg.innerHTML = '<p class="err">Informe o título da tarefa.</p>'; title.focus(); return; }
    const value = parseMoney(val.value);
    if (val.value.trim() && value === undefined) { msg.innerHTML = '<p class="err">Valor inválido. Ex.: 1.250,00</p>'; val.focus(); return; }
    const task = {
      value, paymentMethod: (pay.value || undefined) as PayMethod | undefined, category: cat.value.trim() || undefined,
      title: title.value.trim(), description: desc.value.trim() || undefined,
      dueAt: at.value ? new Date(at.value).toISOString() : undefined,
      priority: (pop.querySelector('[data-prio]') as HTMLSelectElement).value as 'low' | 'medium' | 'high',
      status: (pop.querySelector('[data-status]') as HTMLSelectElement).value as 'pending' | 'in_progress',
      columnId: (pop.querySelector('[data-status]') as HTMLSelectElement).selectedOptions[0]?.dataset.col || undefined,
    };
    await chatAction(msg, (id) => ({ type: 'CHAT_TASK', ...id, ...task }), (r) => {
      msg.innerHTML = `<p class="ok">Tarefa criada${task.dueAt ? ` para ${fmt(task.dueAt)}` : ''}${r.created ? ' · contato criado no CRM' : ''}.</p>`;
      title.value = ''; desc.value = ''; val.value = ''; cat.value = ''; pay.value = '';
      void loadList();
      void updateBadge(detectChat());
    });
  };
  pop.querySelector('[data-go]')!.addEventListener('click', () => void save());
  void loadList();
}

renderToolbarFn = renderToolbar;
renderToolbar();
loadSettings().then(() => { renderToolbar(); mount(); });


// =================== Sincronização completa (conversas + agenda do celular) ===================
// A lista "Nova conversa" do WhatsApp Web mostra os contatos da agenda do celular que têm WhatsApp.
// Para cada nome ainda não conhecido: busca na lista, abre a conversa e descobre o número
// (pelos IDs das mensagens ou, se a conversa estiver vazia, pelo painel "Dados do contato").

let fullSyncCancel = false;
let fullSyncRunning = false;

/** Número da conversa aberta: título/IDs ou painel "Dados do contato". */
async function phoneOfOpenChat(): Promise<string | undefined> {
  if (isGroupChat()) return undefined;
  return phoneFromHeaderOrIds(headerTitle()) ?? (await phoneFromInfoPanel());
}

const progress = (p: Partial<SyncRun>) => send({ type: 'SYNC_PROGRESS', progress: p });
const sendBatch = (chats: ImportedChat[]) => (chats.length ? send({ type: 'SYNC_BATCH', chats }) : Promise.resolve());

async function fullSync(opts: { skipTitles: string[]; includeAddressBook: boolean }) {
  fullSyncRunning = true;
  fullSyncCancel = false;
  workerBusy = true;
  const startInput = lastUserInput;
  const userInterrupted = () => lastUserInput > startInput; // você mexeu no WhatsApp: pausa
  const skip = new Set(opts.skipTitles);
  let batch: ImportedChat[] = [];
  const flush = async () => { const b = batch; batch = []; await sendBatch(b); };
  try {
    // Fase 1 — lista de conversas
    await progress({ running: true, phase: 'chats', done: 0, total: 0, current: 'Lendo a lista de conversas…' });
    workerBusy = false; // importChats controla o próprio estado
    const r1 = await importChats({ limit: 5000, openNamed: true, skipTitles: opts.skipTitles }, {
      shouldStop: () => fullSyncCancel || userInterrupted(),
      onItem: (c, title, n) => {
        if (!skip.has(title)) batch.push(c);
        skip.add(title);
        if (batch.length >= 10) void flush();
        void progress({ phase: 'chats', done: n, current: title });
      },
    });
    workerBusy = true;
    await flush();
    if (r1.interrupted) return void progress({ running: false, phase: fullSyncCancel ? 'cancelled' : 'interrupted' });

    // Fase 2 — agenda do celular (gaveta "Nova conversa")
    if (opts.includeAddressBook) {
      await progress({ phase: 'contacts', done: 0, total: 0, current: 'Lendo seus contatos…' });
      const names = await collectAddressBookNames(() => fullSyncCancel || userInterrupted());
      if (names === null) return void progress({ running: false, phase: 'error', error: 'Não encontrei o botão “Nova conversa” do WhatsApp Web. Envie um print para ajustarmos os seletores.' });
      const todo = names.filter((n) => !skip.has(n));
      await progress({ phase: 'contacts', done: 0, total: todo.length, found: names.length });
      for (let i = 0; i < todo.length; i++) {
        if (fullSyncCancel || userInterrupted()) { await flush(); return void progress({ running: false, phase: fullSyncCancel ? 'cancelled' : 'interrupted' }); }
        const name = todo[i];
        await progress({ phase: 'contacts', done: i, total: todo.length, current: name });
        let phone: string | undefined;
        if (await openAddressBookContact(name)) { await sleep(500); phone = await phoneOfOpenChat(); }
        batch.push({ name, phone });
        if (batch.length >= 5) await flush();
        await sleep(500); // ritmo humano
      }
      await flush();
    }
    await progress({ running: false, phase: 'done', current: '' });
  } catch (e) {
    await flush();
    await progress({ running: false, phase: 'error', error: String(e) });
  } finally {
    workerBusy = false;
    fullSyncRunning = false;
  }
}

chrome.runtime.onMessage.addListener((msg: { type: string; skipTitles?: string[]; includeAddressBook?: boolean }, _s, reply) => {
  if (msg.type === 'FULL_SYNC_START') {
    if (fullSyncRunning || workerBusy ) { reply({ ok: false, error: 'O WhatsApp está ocupado com outra tarefa da extensão. Tente em instantes.' }); return; }
    if (!appLoaded()) { reply({ ok: false, error: 'O WhatsApp Web ainda está carregando.' }); return; }
    reply({ ok: true });
    void fullSync({ skipTitles: msg.skipTitles ?? [], includeAddressBook: msg.includeAddressBook !== false });
  } else if (msg.type === 'WA_DIAGNOSE') {
    reply(diagnose());
  } else if (msg.type === 'FULL_SYNC_CANCEL') {
    fullSyncCancel = true;
    reply({ ok: true });
  }
});
