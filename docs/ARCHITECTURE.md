# WA-Gerencia — CRM + Assistente para WhatsApp Web

Documento de projeto: arquitetura, pastas, modelagem, navegação, wireframes e plano de implementação.

---

## 1. Arquitetura proposta

```
┌──────────────────────────── Chrome (Manifest V3) ─────────────────────────────┐
│                                                                               │
│  web.whatsapp.com                       Páginas da extensão (React)           │
│  ┌──────────────────────┐               ┌──────────┐ ┌───────────┐ ┌────────┐ │
│  │ Content Script       │               │ Popup    │ │ Side Panel│ │Dashbrd │ │
│  │ (IIFE, Shadow DOM)   │               │ nota     │ │ contexto  │ │ CRM    │ │
│  │ • detecta conversa   │               │ rápida   │ │ da conversa│ │completo│ │
│  │ • botão “CRM”        │               └────┬─────┘ └─────┬─────┘ └───┬────┘ │
│  └─────────┬────────────┘                    │   UI (ui/*): componentes,       │
│            │ runtime.sendMessage             │   features, hooks               │
│            ▼                                 ▼                                │
│  ┌───────────────────────────┐     ┌───────────────────────────────────────┐  │
│  │ Background Service Worker │     │ CORE (sem React, sem chrome.* na regra)│  │
│  │ • Scheduling Engine (1min)│────▶│ domain/   tipos + rótulos              │  │
│  │ • Notification Service    │     │ services/ contatos, notas, tarefas,    │  │
│  │ • Badge                   │     │           templates, agendamento,      │  │
│  │ • ponte content ↔ dados   │     │           insights, busca, CSV, backup │  │
│  └───────────────────────────┘     │ ports/    MessagingProvider, Sync,     │  │
│                                    │           BackupProvider (interfaces)  │  │
│                                    │ integrations/ WhatsApp assistido,      │  │
│                                    │           API oficial (stub)           │  │
│                                    │ storage/  Dexie(IndexedDB) + settings  │  │
│                                    └───────────────────┬───────────────────┘  │
│                                                        ▼                      │
│                     IndexedDB “wa-gestor-crm”   +   chrome.storage (config)   │
└───────────────────────────────────────────────────────────────────────────────┘
                     futuro ▶ SyncAdapter → backend Go (REST) → Postgres
                     futuro ▶ OfficialApiProvider → WhatsApp Business Cloud API
```

**Princípios**

- **Regra de negócio fora da UI.** Tudo em `src/core` é TypeScript puro e testável. Componentes só chamam serviços.
- **Telefone é a chave.** Normalizado em E.164 sem “+” (`5588999999999`), índice único no IndexedDB, e comparação de duplicados ignorando o 9º dígito de celulares BR.
- **Mesma origem, mesmo banco.** Popup, side panel, dashboard e service worker compartilham o IndexedDB. A UI usa `liveQuery` do Dexie, então qualquer mudança reflete em todas as telas abertas.
- **Content script mínimo.** Só lê o DOM para identificar a conversa e mostra um botão isolado em Shadow DOM. Não acessa o banco diretamente, não lê mensagens, não clica em nada do WhatsApp.
- **Envio assistido, nunca automático.** No horário agendado a mensagem fica “Pronta para envio” e o usuário é notificado. Um clique abre a conversa com o texto preenchido (`web.whatsapp.com/send?phone=…&text=…`). O usuário aperta Enter e confirma no painel. Limites de intervalo e diário são aplicados.
- **Compliance embutido.** Opt-out e bloqueio impedem agendamentos e cancelam pendentes; registro de alterações (audit); retenção configurável; backup/exportação/exclusão total.
- **Pronto para backend.** `ports/` define as interfaces de sincronização, mensageria e backup. Trocar o provedor de mensagens para a API oficial é mudar uma linha em `integrations/messaging.ts`.

---

## 2. Estrutura de pastas

```
wa-crm/
├─ manifest (public/manifest.json)       # MV3: popup, side_panel, SW, content script, commands
├─ popup.html · sidepanel.html · dashboard.html
├─ vite.config.ts                         # build das páginas + background (ES module)
├─ vite.content.config.ts                 # build do content script (IIFE único)
├─ docs/ARCHITECTURE.md
└─ src/
   ├─ core/                               # ← regras de negócio (sem React)
   │  ├─ domain/   types.ts · labels.ts
   │  ├─ storage/  db.ts (Dexie) · settings.ts (chrome.storage)
   │  ├─ services/ contacts.ts · entities.ts (tags/notas/tarefas/templates)
   │  │            scheduling.ts · insights.ts (KPIs + busca) · data.ts (CSV/backup/demo/retenção) · log.ts
   │  ├─ ports/    index.ts (MessagingProvider, SyncAdapter, BackupProvider)
   │  ├─ integrations/ messaging.ts (WhatsApp assistido + stub API oficial)
   │  ├─ demo/     seed.ts (dados fictícios isDemo + templates iniciais)
   │  ├─ utils/    telefone, datas, CSV, templates
   │  └─ index.ts
   ├─ shared/messages.ts                  # contrato content ↔ background ↔ páginas
   ├─ background/index.ts                 # agendamento, notificações, badge, mensagens
   ├─ content/whatsapp.ts                 # detecção da conversa + botão “CRM”
   ├─ ui/
   │  ├─ components/ui.tsx                # kit estilo shadcn (Button, Modal, Drawer, Toast, Menu…)
   │  ├─ hooks/data.ts                    # liveQuery, settings, tema, atalhos
   │  └─ features/                        # contact-detail, forms, command-palette
   ├─ pages/
   │  ├─ dashboard/ App, Home, Contacts, Tasks, Agenda, Templates, TagsPage, SettingsPage, router
   │  ├─ sidepanel/main.tsx
   │  └─ popup/main.tsx
   └─ styles.css                          # tokens dark/light (paleta do briefing)
```

---

## 3. Modelagem dos dados

IndexedDB `wa-gestor-crm` (v1). Índices entre parênteses.

| Tabela | Campos principais | Índices |
|---|---|---|
| **contacts** | id, name, **phone** (E.164), email, company, avatarUrl, source, owner, category, tagIds[], status, potentialValue, observations, consentStatus (`unknown·granted·opted_out`), blocked, createdAt, updatedAt, lastInteractionAt, nextFollowUpAt, statusChangedAt, isDemo | `&phone`, name, status, source, `*tagIds`, lastInteractionAt, nextFollowUpAt |
| **tags** | id, name, color, createdAt, isDemo | `&name` |
| **notes** | id, contactId, content, type (10 tipos), pinned, history[{content,type,editedAt}], createdAt, updatedAt | contactId, type, pinned |
| **tasks** | id, contactId?, title, description, category, dueAt, priority, status (`pending·in_progress·done·cancelled`), notifiedAt, completedAt | contactId, status, dueAt |
| **templates** | id, name, category (15), content, variables[], favorite, usageCount | category, favorite |
| **scheduled** | id, contactId, templateId?, content, scheduledAt, status (`scheduled·awaiting_confirmation·ready·sent·cancelled·paused·failed`), priority, sequenceId?, failureReason, sentAt | contactId, status, scheduledAt, sequenceId |
| **interactions** | id, contactId, type, description, meta, createdAt | contactId, type, createdAt |
| **automations** | id, name, trigger, conditions[], actions[], active (reservado p/ sequências) | active |
| **audit** | id, entity, entityId, action, summary, createdAt | entity, createdAt |

`chrome.storage.local`: `settings` (tema, vendedor, DDI, horário comercial/silencioso, notificações, limites de envio, retenção), `nameLinks` (nome da conversa → contactId, para chats sem número visível), `notifiedMsgs`.
`chrome.storage.session`: `activeChat` (conversa aberta no WhatsApp Web).

**Regras derivadas**
- `nextFollowUpAt` = menor data entre tarefas abertas e mensagens pendentes do contato (recalculado a cada mudança).
- `lastInteractionAt` atualizado por nota, tarefa concluída, mensagem enviada ou “Registrar interação”.
- Mudança de status grava `Interaction` (`status_changed`, ou `sale` quando vira “Venda concluída”).
- Opt-out/bloqueio cancela agendamentos pendentes e impede novos.

**Ciclo do agendamento**
```
scheduled ──(horário, SW)──▶ ready ──(Abrir p/ enviar)──▶ awaiting_confirmation ──(Confirmar)──▶ sent
    │  ▲                       │                                  
    ▼  │ retomar               └─ contato opt-out/bloqueado ─▶ failed
  paused         cancelar (qualquer estado pendente) ─▶ cancelled
```

---

## 4. Fluxo de navegação

```
Ícone da extensão ─▶ POPUP ── nota rápida (pré-seleciona contato da conversa aberta)
                        ├─▶ abrir SIDE PANEL
                        ├─▶ abrir WhatsApp Web
                        └─▶ abrir DASHBOARD

WhatsApp Web ─ botão “CRM” (status · tags · tarefas) ─▶ SIDE PANEL
   SIDE PANEL
   ├─ conversa reconhecida ─▶ Ficha do contato (notas, tarefas, mensagens, timeline, templates, agendar)
   ├─ conversa não cadastrada ─▶ Cadastrar (número pré-preenchido) | Vincular a contato existente
   └─ fora do WhatsApp ─▶ Hoje (prontas, tarefas, retornos) | Contatos (busca)

DASHBOARD (sidebar + Ctrl K em qualquer tela)
   Dashboard ─ KPIs clicáveis ─▶ Contatos filtrados / Tarefas atrasadas / Agenda
   Contatos ─ filtros, lote, CSV, duplicados ─▶ Drawer da ficha
   Tarefas ─ Abertas / Hoje / Atrasadas / Próximas / Sem data / Concluídas
   Agenda  ─ Hoje / Amanhã / 7 dias / Mês (calendário)
   Templates ─ criar/editar com variáveis e preview estilo WhatsApp
   Tags ─ criar, renomear, cor, contagem ─▶ Contatos filtrados
   Configurações ─ perfil, horários, notificações, limites, backup, demo, bloqueados, auditoria

Notificação do Chrome ─▶ “Abrir conversa” | “Adiar 1h” | “Concluir” | clique ─▶ Dashboard
```

**Atalhos**: `Ctrl K` busca global · `N` novo contato · `T` nova tarefa · `A` agendar · `/` focar busca · `Alt 1…7` navegar · `Ctrl Enter` salvar nota/form · `Esc` fechar · `Alt Shift C` popup · `Alt Shift D` dashboard.

---

## 5. Wireframes

**Dashboard**
```
┌────────────┬───────────────────────────────────────────────────────────────┐
│ ◼ WA-Gerencia│ Boa tarde, Michael                 [Agendar][Tarefa][+Contato]│
│ [Buscar ⌘K]├───────────────────────────────────────────────────────────────┤
│ ▣ Dashboard│ ┌Total 120┐┌Novos 8┐┌Ativos 34┐┌Negociação 12 · R$ 48k┐        │
│ ☺ Contatos │ ┌Vendas 21┐┌Pend. 15┐┌Atrasados 3┐┌Msgs hoje 5┐             │
│ ☑ Tarefas  │ ┌ Minha agenda de hoje ─────────────┐ ┌ Precisam de retorno ─┐│
│ ▦ Agenda   │ │ Prontas p/ envio  [Abrir p/ enviar]│ │ ● Ana   hoje 11:00   ││
│ ▤ Templates│ │ Tarefas vencidas  ○ Retornar…  Alta│ │ ● Carlos ontem       ││
│ # Tags     │ │ Tarefas de hoje   ○ Ligar…    Média│ ├ Sem contato 15+ dias ┤│
│ ⚙ Config.  │ │ Msgs hoje  15:00 Carlos “Olá…”     │ │ ● Diego  há 18 d     ││
│            │ ├ Próximos compromissos ─────────────┤ ├ Atividade recente ───┤│
│ ☀ Tema     │ │ ○ Enviar proposta   amanhã 09:00   │ │ │ Ana · nota… há 2h  ││
│ ⇤ Recolher │ └────────────────────────────────────┘ └──────────────────────┘│
└────────────┴───────────────────────────────────────────────────────────────┘
```

**Contatos + ficha (drawer)**
```
┌ Contatos (12 de 120)            [Duplicados][Importar][Exportar][+ Novo] ┐
│ [🔍 nome, empresa, telefone] [Status▾][Tags▾][Origem▾]   ⇅ Última interação│
│ ▣ 3 selecionados: [+Tag][-Tag][Status][Exportar][Excluir]                 │
│ ☐ Contato            Status        Tags        Valor   Último   Próximo  │
│ ☐ (AB) Ana Beatriz   Negociação    ● VIP       R$4.800 há 2 d   hoje 11h │──┐
└───────────────────────────────────────────────────────────────────────────┘  │
                                          ┌ Drawer ─────────────────────────┐◀┘
                                          │ (AB) Ana Beatriz  +55 88 9…  ⋯  │
                                          │ [Negociação▾] R$ 4.800          │
                                          │ [● VIP ×][adicionar tag…]       │
                                          │ [Conversa][Template][Agendar][Tarefa]
                                          │ Empresa · E-mail · Origem · …   │
                                          │ Notas 4 | Tarefas 1 | Msgs | Timeline
                                          │ ┌ Escreva uma anotação… ──────┐ │
                                          │ │[Tipo▾] 📌          [Salvar] │ │
                                          │ 📌 Preferência  Prefere manhã   │
                                          └─────────────────────────────────┘
```

**Side panel no WhatsApp Web**
```
┌ WhatsApp Web ─────────────────────────────┬ Side panel ─────────────┐
│ ┌ Carlos M. ──────────────────────────┐   │ ◼ WA-Gerencia  ● WhatsApp │
│ │ …conversa…                          │   │ (CM) Carlos Menezes  ⋯  │
│ │                                     │   │ [Orçamento enviado▾]    │
│ │                 ┌───────────────────┐   │ [● Atacado]             │
│ │                 │💬 Orçamento enviado│  │ [Conv][Tmpl][Agend][Tar]│
│ │                 │   ● · 1 tarefa    │◀─ botão CRM (Shadow DOM)  │
│ │                 └───────────────────┘   │ Notas | Tarefas | Msgs  │
│ └─────────────────────────────────────┘   │ + anotação rápida       │
└───────────────────────────────────────────┴─────────────────────────┘
```

**Usar template**
```
┌ Usar template — Para Ana ─────────────────────────────────────────────┐
│ [🔍 buscar]              │ {{nome}} [Ana]   {{produto}} [________]    │
│ ★ Follow-up de orçamento │ ┌ Preview (editável) ───────────────────┐ │
│ ★ Boas-vindas            │ │ Olá, Ana! Tudo bem? …                 │ │
│   Cobrança gentil        │ └───────────────────────────────────────┘ │
│                          │ ⚠ Variáveis sem valor: produto           │
│                          │      [Copiar] [Agendar] [Abrir no WhatsApp]│
└──────────────────────────┴───────────────────────────────────────────┘
```

---

## 6. Plano de implementação

| Etapa | Escopo | Status |
|---|---|---|
| **0. Fundação** | Vite multi-entry, MV3, Tailwind com tokens dark/light, kit de UI, Dexie, settings | ✅ |
| **1. Contatos** | CRUD, telefone como chave, duplicados + mesclagem, filtros combinados, ordenação, ações em lote, CSV in/out | ✅ |
| **2. Tags e notas** | Tags coloridas, criação inline, notas tipadas, fixar, editar com histórico, desfazer exclusão | ✅ |
| **3. Tarefas e agenda** | Tarefas com prioridade/status, próximo contato derivado, Agenda Hoje/Amanhã/7 dias/Mês | ✅ |
| **4. Templates e agendamento** | Variáveis, preview, favoritos, duplicar, agendamento com status, pausa/retomada/reagendar, limites, horário comercial/silencioso | ✅ |
| **5. Background** | Motor de 1 min, notificações com ações, resumo diário, badge, retenção | ✅ |
| **6. WhatsApp Web** | Detecção da conversa, botão contextual, side panel com ficha/cadastro/vínculo, popup de nota rápida | ✅ |
| **7. Busca e UX** | Ctrl K, atalhos, toasts com desfazer, confirmações, empty/loading states | ✅ |
| **8. Privacidade** | Opt-out, bloqueados, auditoria, backup/restauração, exclusão total, dados demo isolados | ✅ |
| **9. Automação (v0.2)** | Envio automático opt-in, campanhas, respostas automáticas (regras + IA via webhook), respostas rápidas “/”, importar conversas | ✅ |
| **10. Integrações (v0.2)** | Webhooks de saída com HMAC, fila `outbox` com retentativas, log de entregas; DB v2 (webhooks, outbox, campaigns, autoReplyRules, autoReplyLog) | ✅ |
| **11. Recursos + IA (v0.3)** | Página Recursos (feature flags), barra de ferramentas no chat, `core/services/ai.ts` multi-provedor (BYOK), IA no chat e no dashboard | ✅ |
| 12. Pipeline Kanban | Colunas = `ContactStatus`; drag-and-drop usa `updateContact(status)`; `statusChangedAt` já existe para “tempo parado” e alertas | próxima |
| 13. Sequências | Usa `automations` + `scheduled.sequenceId`; condições (respondeu, mudou de categoria, venda, opt-out) cancelam/pausam a cadeia | próxima |
| 14. Pós-venda e avaliações | Sequência disparada por `status → won`; tag “Requer atenção” + tarefa em resposta negativa; trava de 1 pedido de avaliação por cliente | próxima |
| 15. Backend + sync | API Go (Gin, hexagonal) + Postgres implementando `SyncAdapter`; login; multiusuário; backup em nuvem | próxima |
| 16. API oficial | `OfficialApiProvider` via backend (WhatsApp Business Cloud API, templates aprovados, webhooks de resposta) | próxima |
