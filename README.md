# WA-Gerencia — CRM para WhatsApp Web (MVP)

Extensão Chrome (Manifest V3) que funciona como CRM pessoal e assistente de relacionamento para quem atende pelo WhatsApp Web.
React + TypeScript + Vite + Tailwind + Lucide, dados locais em IndexedDB (Dexie).

Arquitetura, modelagem, fluxo, wireframes e plano: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Rodar

```bash
npm install
npm run build        # gera dist/ (typecheck + páginas + service worker + content script)
npm run dev          # rebuild contínuo (recarregue a extensão em chrome://extensions)
```

Instalar: `chrome://extensions` → ativar **Modo do desenvolvedor** → **Carregar sem compactação** → selecionar `dist/`.

## O que tem no MVP

- **Dashboard** com 8 KPIs clicáveis, “Minha agenda de hoje”, retornos pendentes, contatos parados e timeline.
- **Contatos**: CRUD, telefone como chave (E.164), filtros combinados (status, tags E/OU, origem), ordenação, ações em lote, CSV in/out com preview, detecção e mesclagem de duplicados.
- **Tags** coloridas, criação inline, ações em lote.
- **Notas por telefone**: 10 tipos, fixar, editar com histórico, desfazer exclusão, anotação rápida no popup.
- **Tarefas e lembretes** com prioridade/status/categoria e notificações.
- **Templates** com variáveis `{{nome}}` etc., preview estilo WhatsApp, favoritos, duplicar, copiar.
- **Agendamento** (Hoje / Amanhã / 7 dias / calendário mensal), pausar, retomar, reagendar, cancelar, prioridade, intervalo entre mensagens, limite diário, horário comercial e silencioso.
- **WhatsApp Web**: identifica a conversa aberta, botão contextual “CRM” e **side panel** com a ficha do contato (ou cadastro/vínculo se não existir).
- **Ctrl K** (busca global em contatos, telefones, notas, tags, templates, tarefas e agendamentos) e atalhos de teclado.
- **Privacidade**: opt-out, bloqueados, auditoria, backup/restauração JSON, retenção, exclusão local. Preferências e chave de IA ficam no navegador; dados de equipe, CRM sincronizado e pareamento WhatsApp ficam na API da conta.
- **Dados de demonstração** marcados com `isDemo` + selo DEMO, removíveis com um clique.

## v0.2 — automação e integrações

- **Campanhas** (envio para um público): filtros por status/tags, só consentidos por padrão, mensagem personalizada por contato, intervalo entre mensagens, encaixe automático no horário comercial, pausar/retomar/cancelar e progresso. Saem pelo motor de envio (assistido ou automático) com todos os limites.
- **Respostas automáticas**: regras por palavra-chave, fora do horário ou qualquer mensagem; resposta em texto com variáveis ou **IA via webhook** (POST `{message, phone, name, contact}` → `{reply}` — ideal com n8n + LLM). Intervalo por contato, limite por hora, ignora grupos/bloqueados/opt-out, pausa enquanto você usa o WhatsApp, log das respostas.
- **Integrações e webhooks**: 11 eventos do CRM (contato criado, status, opt-out, nota, tarefa, mensagem agendada/enviada/falhou, resposta automática, mensagem recebida) via POST JSON com `X-WAGestor-Signature: sha256=HMAC`, fila com retentativas e log de entregas.
- **Produtividade**: digite `/` na caixa de mensagem do WhatsApp para inserir um template já preenchido com os dados do contato; **importar conversas** do WhatsApp para o CRM (Contatos › Do WhatsApp).

## v0.3 — Recursos e assistente de IA

- **Recursos** (menu lateral): liga/desliga o que aparece no WhatsApp Web — barra de ferramentas acima da caixa de mensagem (IA, Templates, Agendar, Nota), respostas rápidas “/” e selo do CRM.
- **Assistente de IA com a chave do usuário**: OpenAI, Anthropic (Claude), Google Gemini ou qualquer API compatível com OpenAI (OpenRouter, Groq, Ollama local…). Carrega a lista de modelos da própria chave, testa a conexão e usa o “Sobre o seu negócio” como instrução fixa.
  - No chat: sugerir resposta (lê as últimas mensagens + anotações do contato), melhorar, corrigir, mais formal/amigável, encurtar, detalhar, traduzir, resumir conversa (e salvar como nota) e pedido livre.
  - No dashboard: botão ✨ IA nos editores de template, agendamento e “Usar template”; “Analisar com IA” na ficha do contato (resumo, próximo passo e mensagem sugerida).
  - A chave fica só no navegador (`chrome.storage.local`, separada das configurações e nunca lida pelo content script); chamadas vão direto ao provedor a partir do service worker/páginas da extensão.

## v0.4 — Sincronização e preenchimento automático

- **Sincronizar contatos** (Contatos › Sincronizar e ícone ↻ no painel lateral): lê as conversas do WhatsApp Web e cadastra quem ainda não está no CRM; atualiza nomes de contatos salvos só com número; ignora grupos; não apaga nada. Contatos salvos na agenda (só nome) têm o número descoberto abrindo a conversa uma única vez — o resultado fica num índice local, então as próximas sincronizações são rápidas. Opção de sincronização automática (15 min a 12 h), só com o WhatsApp aberto e você sem usá-lo.
- **Preenchimento automático do telefone** no cadastro: usa a conversa aberta no WhatsApp; ao digitar o nome (ou parte do número), sugere pessoas das suas conversas que ainda não estão no CRM; validação ao vivo (formato, número incompleto, “já cadastrado”).

## v0.5 — Sincronização completa (agenda do celular)

- Em Contatos › Sincronizar › **Sincronizar todos os contatos**: percorre todas as conversas e a lista **“Nova conversa”** do WhatsApp Web (contatos da agenda do celular que têm WhatsApp, mesmo sem conversa). Para cada contato novo, busca o nome, abre a conversa e pega o número (IDs das mensagens ou painel “Dados do contato”). ~3–4 s por contato.
- Salva em lotes enquanto roda (o progresso fica no `chrome.storage`, então dá para fechar o dashboard), mostra barra de progresso e tempo estimado, pode ser parada e **retomada de onde parou** — contatos já sincronizados são pulados. Pausa sozinha se você usar o WhatsApp.

## v1.11 — Agendamentos recorrentes e templates na agenda

- **Repetir**: todo dia, toda semana, todo mês ou todo ano, no mesmo horário, com data final opcional. Vale para contatos e grupos, no painel e no botão “Agendar” do WhatsApp Web.
- Dia 31 em meses curtos sai no último dia do mês e volta ao dia 31 no mês seguinte.
- Quem repete é o servidor: cada envio gera o próximo, mesmo com o navegador fechado. Datas perdidas (WhatsApp desconectado) são puladas, não acumulam.
- **Pular esta** passa para a próxima data; **Cancelar** encerra a repetição. Contato bloqueado ou que pediu para sair tem as repetições encerradas.
- O calendário do mês mostra as próximas datas como previsão (tracejado).
- **Usar template** agora também no agendamento para grupo e no painel “Agendar” do chat.
- Exige a API com a migração 7.

## v1.10 — Valor nas tarefas e painel de Vendas

- **Tarefas** ganham **Valor (R$)**, **Forma de pagamento** (Pix, cartão de crédito/débito, dinheiro, boleto, transferência, outro) e **Categoria** com sugestões (Venda, Orçamento, Serviço, Pós-venda, Cobrança, Renovação + as que você já usou). Os mesmos campos estão no painel “Tarefa” dentro do WhatsApp. O card do quadro mostra o valor e a categoria.
- **Nova página Vendas** (menu lateral, atalho Alt+V):
  - Filtros de período (3, 6, 12 meses ou ano atual), categoria e forma de pagamento.
  - Cartões: faturado no mês (com variação vs mês anterior), faturado e a receber no período, ticket médio, atrasadas a receber e canceladas.
  - Gráficos: faturamento mensal (concluídas × pendentes), por forma de pagamento e por categoria; clique numa barra para filtrar. Botão “Ver tabela” mostra os mesmos números em tabelas com total.
  - Maiores vendas concluídas do período.
- Regra: tarefa **concluída** conta no mês em que foi concluída; **pendente/em andamento** conta como “a receber” no mês do prazo (ou da criação, sem prazo); **cancelada** só entra no total de canceladas.

## v1.9 — Estilos de exibição dos botões do CRM

- **Recursos › Posição no WhatsApp Web › Exibição dos botões**, com miniatura de cada opção:
  - **Barra (padrão)**: sempre aberta, acima da caixa de mensagem ou no topo da conversa.
  - **Botão CRM expansível**: só um botão “CRM”; clique para mostrar/recolher IA, Templates, Agendar, Nota e Tarefa (recolher fecha o painel aberto).
  - **Painel lateral horizontal**: fixo no canto superior da conversa, botões em linha.
  - **Painel lateral vertical**: coluna na lateral da conversa, centralizada na altura; o painel de cada ação abre ao lado.
- O painel lateral pode ficar à direita ou à esquerda da conversa. Arrastar, duplo clique para o padrão e modo compacto funcionam em todos os estilos.

## v1.8 — Barra e selo do CRM reposicionáveis

- **Arrastar no WhatsApp Web**: a barra (IA, Templates, Agendar, Nota, Tarefa) pela alça ⠿ e o selo CRM pelo próprio botão. A posição é salva relativa à área da conversa (continua certa ao redimensionar) e nunca sai dela. Duplo clique volta ao padrão.
- **Recursos › Posição no WhatsApp Web**: barra acima da caixa de mensagem ou no topo da conversa; selo no canto inferior ou superior direito; “Restaurar posições”.
- **Modo compacto**: barra só com ícones; selo só com o ícone até passar o mouse (aviso de prazo de tarefa continua aparecendo).
- O painel da barra abre para o lado que couber na tela.

## v1.7.1 — Aviso de prazo de tarefa no selo CRM

- O selo **CRM** do WhatsApp Web avisa quando o contato aberto tem tarefa perto do prazo: **amarelo** “Tarefa vence em 25 min: …” e **vermelho pulsando** quando já venceu. Mostra a mais urgente e quantas outras estão perto do prazo (passe o mouse para ver o horário).
- Atualiza sozinho a cada 30 s e logo depois de criar ou concluir tarefa pela barra.
- Antecedência em **Configurações › Notificações** (15 min a 1 dia; padrão 1 hora; “Desligado” remove o aviso).

## v1.7 — Mensagens agendadas para grupos

- **Agenda › Mensagens para grupos**: escolha um grupo do WhatsApp da empresa (`GET /whatsapp/groups`), escreva e agende. Sai pela fila do servidor (`POST /schedules` com `group_jid`), mesmo com o navegador fechado. Lista com status e cancelamento.
- **WhatsApp Web**: dentro de um grupo, o botão **Agendar** encontra o grupo pelo nome no WhatsApp conectado à API e agenda direto.
- Regras: sem variáveis (`{{nome}}`), grupos “só admins” exigem que o número seja admin, e o WhatsApp precisa estar conectado na hora de agendar (o grupo é conferido). Agendamentos de grupo não entram no cache local (não têm contato).
- Em grupos, Nota e Tarefa explicam que são por contato, em vez de pedir um número.

## v1.6 — Respostas automáticas no servidor, mensagens recebidas e campanhas mais seguras

- **Respostas automáticas** (`#/autoreplies`) agora usam a API (`/auto-replies`, `/settings`, `/auto-replies/history`): rodam no servidor, mesmo com o navegador fechado. Reordenar, ativar/desativar, testar a regra, histórico com a mensagem que disparou a resposta. Webhook (IA/n8n) é chamado pelo servidor.
- **Horário comercial e limite por hora** ficam no servidor (vários intervalos por dia, fuso IANA, 0 = sem limite).
- **Regras antigas** (que ficavam só no navegador e nunca disparavam) podem ser enviadas ao servidor com um clique; chegam desativadas para revisão. O serviço local de respostas automáticas foi removido.
- **Mensagens recebidas** (`/messages/inbound`): nova aba “Recebidas” na ficha do contato.
- **Campanhas**: aviso fixo sobre o risco de bloqueio do número, confirmação obrigatória (“li e entendo os riscos” + consentimento) antes de criar, intervalo **mínimo de 30 s** (padrão 60 s; a API também recusa menos que 30 s), duração estimada e alerta para intervalos curtos e listas grandes.

## v1.5 — Colunas do quadro de tarefas personalizáveis

- **Nova coluna** (botão no topo ou “Adicionar coluna” no fim do quadro): nome editável na hora; renomeie depois com duplo clique no título ou pelo menu “⋯”.
- **Ordem do usuário:** arraste a coluna pelo título (ou “Mover para a esquerda/direita” no menu). A ordem, nomes, cores e colunas recolhidas ficam salvos (`settings.taskColumns`).
- **Tipo da coluna** (menu “⋯”): define o que a tarefa vira ao entrar nela — A fazer, Em andamento, Concluída (registra no histórico) ou Cancelada. Ex.: “Aguardando cliente” e “Proposta enviada” do tipo Em andamento.
- **Cor**, **Recolher** (vira uma faixa lateral que aceita cartões) e **Excluir** (as tarefas vão para outra coluna do mesmo tipo; nenhuma é apagada). O quadro sempre mantém pelo menos uma coluna “A fazer” e uma “Concluída”.
- A tarefa guarda a coluna (`task.columnId`); se o status mudar por outro lugar (ex.: concluir pelo WhatsApp), ela aparece na 1ª coluna do tipo certo.
- **No WhatsApp Web**, o botão “Tarefa” lista as colunas abertas do seu quadro para escolher onde a tarefa entra.

## v1.4 — Tarefas em Kanban e tarefa pelo WhatsApp Web

- **Tarefas em quadro Kanban** (`#/tasks`): colunas **A fazer · Em andamento · Concluídas** (+ **Canceladas** recolhida na lateral). Arraste os cartões entre colunas (concluir registra no histórico do contato), “+” em cada coluna cria já com aquele status, filtros por prazo (Hoje, Atrasadas, Próximas, Sem data), prioridade e busca por tarefa/contato. Cartão mostra prazo (atrasada em vermelho, hoje em amarelo), prioridade e contato (clique abre a ficha); ao passar o mouse: Concluir/Iniciar/Reabrir, abrir conversa, mover para… e excluir (com desfazer).
- **Botão “Tarefa” na barra em cima do chat do WhatsApp Web:** cria a tarefa para o contato da conversa aberta (cadastra no CRM se precisar) com atalhos de título e de prazo, prioridade e status, e lista as tarefas abertas do contato com botão de concluir. Pode ser desligado em Recursos.

## v1.3 — Dados da equipe e fila do servidor (rotas novas da wa-gerencia)

- **A API é a fonte da verdade** de contatos e dos dados compartilhados do CRM: notas, funil, consentimento, bloqueio, tarefas e colunas do Kanban, além de tags, templates, respostas rápidas, agendamentos e campanhas. Tarefas podem ser atribuídas a atendentes da equipe.
- **Sincronização** (`src/core/services/remote-sync.ts`, só no service worker): a cada 30 s envia alterações locais (`dirty`) e exclusões (`syncTomb`); contatos são consultados incrementalmente por `updated_since` e o endpoint `/sync/deleted` propaga remoções. A cada 24 h faz uma reconciliação completa. Alteração local pendente não é sobrescrita. No primeiro login, dados locais ainda não vinculados são enviados para a empresa.
- **“Sincronizar agora”** (Contatos e WhatsApp): `POST /contacts/sync` (relê a agenda do celular) + sincronização de alterações da equipe. Com WhatsApp desconectado, sincroniza só os dados da equipe.
- **Contas da equipe:** busca e paginação, edição de nome/e-mail, redefinição de senha pelo owner/admin e exclusão. Cada pessoa também pode editar os próprios dados e trocar a senha em Configurações.
- **Agendamentos na fila do servidor:** todo agendamento vai para `POST /schedules` e **sai no horário mesmo com o navegador fechado**. Atrasados saem em ~15 s. Cancelar/pausar/editar cancela lá (editar recria). “Enviar agora” tira da fila e envia na hora. Status (pendente → enviando → enviada/falhou) volta para a agenda e para o histórico do contato. Agendamentos criados por colegas aparecem aqui.
- **Campanhas no servidor:** com variáveis da API (`{{nome}}`, `{{primeiro_nome}}`, `{{telefone}}`) a campanha vai para `POST /campaigns` (intervalo em segundos, 5–3600), com progresso por consulta, cancelar e lista de falhas. Com outras variáveis, vira um agendamento por contato (também no servidor).
- **Templates:** `{{nome}}` agora é o nome completo e `{{primeiro_nome}}` o primeiro nome (como na API). Os templates antigos foram migrados de `{{nome}}` para `{{primeiro_nome}}` para não mudar o texto. Template com variável que a API não aceita fica “Só neste navegador”.
- **Respostas rápidas da equipe** (tela Templates): CRUD na API; no WhatsApp Web aparecem primeiro ao digitar “/”.
- **Consentimento:** com “Só enviar para contatos Autorizado” ligado, agendamento para contato sem consentimento não vai para a fila (fica com o aviso; dá para usar “Enviar agora”).

## v1.2 — API wa-gerencia (login, equipe e QR code)

- **Sem URL nem chave para digitar.** A URL da API fica no build: arquivo `.env` → `VITE_API_URL=https://...`. Para trocar, edite o `.env` e rode `npm run build`. Domínio que não seja `*.trycloudflare.com` ou `localhost:8080` precisa entrar em `host_permissions` no `public/manifest.json`.
- **Login** (dashboard, side panel e popup): e-mail e senha. O token (1 h, sem refresh na API) fica no IndexedDB da extensão; com **Manter conectado** a extensão guarda as credenciais ali e refaz o login sozinha quando o token expira ou a API responde 401. Para as telas só vai `authUser` (nome, e-mail, papel) em `chrome.storage.local`. 403 “usuário desativado” encerra a sessão.
- **Papéis:** *admin* cria donos e define o limite de atendentes · *owner* conecta o WhatsApp (QR) e cria atendentes · *user* envia pelo WhatsApp do seu dono (vê o status, sem QR). Menu muda conforme o papel.
- **Tela WhatsApp** (`#/whatsapp`): Conectar → QR gerado na própria extensão a partir de `qr_code`, consulta de status a cada 2,5 s enquanto pareia, barra de validade, “Gerar novo QR” quando expira, conectado com número/nome, **Desconectar** (mantém pareamento) e **Remover aparelho** (pede QR de novo). O dono vai direto para ela após o login.
- **Tela Equipe** (`#/team`): admin → donos (criar com limite, alterar limite, desativar/reativar); dono → atendentes (criar, desativar/reativar, vagas `ativos / user_limit`, botão bloqueado no limite).
- **Envio:** `POST /whatsapp/messages {to, text}`. 409 (WhatsApp desconectado) e problemas de sessão deixam a mensagem na fila; 400/422 falham na hora; tempo esgotado ou 5xx falham como “não confirmado” — **nunca reenvia sozinho** (a API não tem consulta de mensagem por id).
- **Limitações da API (na v1.2):** não recebia mensagens (resolvido na v1.6), não tem lista de contatos (sincronização segue pelo WhatsApp Web), nem status de entrega, nem WebSocket (status por consulta a cada 30 s no service worker).

## v1.1 — Envio somente pela sua WhatsApp API

- **Todo envio sai só pela sua WhatsApp API**: agendamentos, campanhas, respostas automáticas, “Enviar agora” e “Usar template › Enviar agora”. Sem a API configurada/conectada, as mensagens ficam “Prontas” com o aviso “Configure e conecte a sua WhatsApp API em Integrações”.
- **WhatsApp Web não envia mais nada.** Ele fica para o CRM: badge do contato, categorias/status, tags, notas, agendar pela barra, templates/IA no composer, respostas rápidas e sincronização de contatos.
- Removidos: envio pela aba do WhatsApp Web, resposta automática pelo DOM, **sessão dedicada** (janela anônima) e o **gateway whatsapp-web.js** (pasta `gateway/` e cartão em Integrações). Opção “Adiar enquanto eu uso o WhatsApp” saiu das Configurações (não se aplica mais).
- Notificação de mensagem pronta: o botão virou “Enviar agora pela API”.
- **Mensagem de ausência (regra “Fora do horário”) e demais respostas automáticas saem pela API**, inclusive quando o cliente manda áudio, imagem ou documento. O horário é avaliado pelo momento em que a mensagem chegou. Ao reconectar o WebSocket, a extensão recupera as mensagens recebidas nos últimos 15 min para ninguém ficar sem resposta (sem duplicar: cada mensagem é tratada uma vez).

## v1.0 — Integração com a sua WhatsApp API

- **Integrações › Minha WhatsApp API**: URL + chave (salva só no IndexedDB da extensão, nunca em content scripts), botão **Testar** (`/health` + `/whatsapp/status`), estado da conexão, **Conectar** com QR code atualizado em tempo real, **Desconectar** (mantém a sessão) e **Sair e remover aparelho** (com confirmação; avisa quando `unlinked=false`).
- Toda chamada sai do **service worker** (`src/background/waapi.ts`). Telas pedem por `chrome.runtime.sendMessage({ kind: 'waapi', action })`; pedidos vindos de páginas da web são recusados.
- **WebSocket** `/api/v1/events/ws` com subprotocolos `whatsapp-api.v1` + `auth.<chave>`, keepalive a cada 20 s, reabre sozinho em 3 s e recarrega contatos/conversa ao reconectar (eventos perdidos não são reenviados).
- **Envio automático pela API** (prioridade sobre gateway e aba): sem reenvio automático em erro/timeout; com `message_id` consulta `GET /messages/{id}`; 429 respeita `Retry-After`; `not_on_whatsapp`/`invalid_phone` falham na hora; estado `reconnecting` bloqueia envios. Status de entrega (enviada/entregue/lida) aparece no agendamento.
- A extensão **não tem chat próprio**: o foco é a automação de envios de rotinas. “Sincronizar contatos” (no cartão da API e na janela de sincronização) traz todos os contatos da API.
- **Toda sincronização salva os contatos com consentimento “Autorizado”** (API e WhatsApp Web). Quem já pediu para não ser contatado (opt-out) não é alterado.
- **Respostas automáticas** passam a sair pela API quando ela está ativa (o content script deixa de responder pelo DOM).
- `403 origin_not_allowed` → a tela mostra o ID da extensão para colocar em `CHROME_EXTENSION_IDS`.

## v0.9 — Gateway whatsapp-web.js

- Pasta `gateway/`: servidor Node (whatsapp-web.js 1.34+, `LocalAuth`) com API por token: `/status`, `/qr` (QR em imagem), `/send` (fila serial, intervalo mínimo, `getNumberId` com ajuste do 9º dígito, idempotência), `/check`, `/logout`, `/restart`. Reconexão automática, Dockerfile para VPS e modo de teste (`GATEWAY_MOCK=1`). Veja `gateway/README.md`.
- Extensão › Integrações › **WhatsApp Gateway**: URL + token, status ao vivo, **QR code no dashboard**, mensagem de teste, reiniciar/desconectar.
- Com o gateway ligado, o envio automático usa o gateway — **sem precisar do WhatsApp Web aberto no Chrome** — e cada mensagem ganha o botão “Enviar agora”. Sem gateway, nada muda.
- O Chrome ainda precisa estar aberto para o agendador da extensão disparar os envios (o agendamento mora no navegador). Mover a fila para o servidor é o próximo passo natural.

## v0.8 — Sessão dedicada de envio

- O WhatsApp permite até 4 aparelhos conectados ao mesmo número, ativos ao mesmo tempo. No mesmo perfil do Chrome duas abas do WhatsApp Web disputam a sessão, então a sessão dedicada roda numa **janela anônima** (armazenamento separado = outro aparelho conectado). Manifesto com `"incognito": "spanning"`: a extensão é uma só nas duas janelas e usa o mesmo CRM.
- Com a sessão dedicada aberta, envio automático, respostas automáticas e sincronização rodam **só nela**, sem a trava de “você está usando o WhatsApp”; a janela normal fica só com as ferramentas (barra, IA, templates, selo). Sem ela, tudo funciona como antes na aba normal.
- Configurações › Envio automático e Recursos: cartão com o passo a passo (permitir no modo anônimo → abrir sessão → ler QR em Aparelhos conectados), status e “Mostrar janela”. Banner verde dentro da sessão dedicada.
- Limitação: fechar a janela anônima apaga a sessão (precisa ler o QR de novo). Minimizar não tem problema.

## v0.7 — Envio automático pontual

- Esperas no WhatsApp agora usam MutationObserver em vez de timers encadeados: o Chrome limita timers de abas em segundo plano a 1/min (“intensive throttling”), o que atrasava cada etapa do envio em minutos.
- O envio abre a conversa **sem recarregar a página**: busca o número na gaveta “Nova conversa” (últimos 8 dígitos), abre e **confere o número no painel do contato** antes de enviar (~2–3 s). O link `/send?phone=` fica só como reserva.
- Ciclo do agendador a cada 30 s (antes 1 min); “Adiar enquanto uso o WhatsApp” considera só digitação recente (15 s), clique/rolagem (6 s) ou rascunho.
- Se um envio falha, o texto colocado pela extensão é removido da caixa (antes parecia rascunho seu e travava os próximos).
- Cada mensagem mostra por que está aguardando e, depois de enviada, quanto atrasou em relação ao horário.

## v0.6 — Compatibilidade com o WhatsApp Web atual (dez/2026)

Mapeado no WhatsApp Web real; todos os seletores agora ficam em `src/content/wa-dom.ts`:
- Ícones sem `data-icon` → botões por `aria-label`/`data-testid` (ex.: “Nova conversa”, `conversation-info-header-button`).
- Conversas/contatos só abrem com eventos de ponteiro com coordenadas (`press()`).
- `data-id` das mensagens virou hash (sem número nem `true_/false_`): direção pelo ícone de status/`tail-out`; número pelo título ou painel “Dados do contato” (`contact-info-secondary-title`).
- Editor Lexical: limpar/substituir texto via Range + `beforeinput`.
- **Recursos › Diagnóstico do WhatsApp Web**: testa cada peça na aba aberta.
- Envio automático agora explica por que não está enviando (horário comercial, consentimento, WhatsApp fechado, limites) na Agenda, no Dashboard, nas Configurações e em cada mensagem.

## Decisões importantes

- **Envio assistido por padrão, automático opcional.** Por padrão, no horário a mensagem vira “Pronta para envio” e um clique abre a conversa com o texto. Em Configurações › Envio automático (desligado por padrão), com o WhatsApp Web aberto a extensão abre a conversa pelo link `web.whatsapp.com/send` e clica em “Enviar”: no máximo 1 mensagem por minuto, respeitando intervalo, limite diário, horário comercial, opt-out, bloqueio e (por padrão) só contatos com consentimento “Autorizado”; adia se você estiver usando o WhatsApp; 2 tentativas e depois volta para envio manual. Automatizar o WhatsApp Web viola os Termos do WhatsApp e pode bloquear o número — para escala, implemente `MessagingProvider` com a API oficial (`src/core/integrations/messaging.ts`).
- **Detecção de telefone**: o WhatsApp Web nem sempre expõe o número (contatos salvos com IDs `@lid`). Quando não há número, o painel oferece cadastrar informando o telefone ou vincular a um contato existente; o vínculo nome→contato é salvo.
- **Seletores do WhatsApp mudam.** Toda a leitura de DOM está isolada em `src/content/whatsapp.ts`.
- Trocar o nome do produto: `APP_NAME` em `src/core/domain/labels.ts` e `public/manifest.json`.
