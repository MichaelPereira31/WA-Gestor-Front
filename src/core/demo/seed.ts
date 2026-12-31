// Dados de demonstração. TODOS os registros fictícios recebem isDemo: true
// e podem ser removidos em Configurações › Dados (ou pelo banner do dashboard).
// Os templates iniciais NÃO são marcados como demo: são conteúdo útil para começar.
import { db } from '../storage/db';
import type { Contact, ContactStatus, Interaction, MessageTemplate, Note, NoteType, ScheduledMessage, Tag, Task, TemplateCategory } from '../domain/types';
import { getSettings, saveSettings } from '../storage/settings';
import { addDays, extractVariables, uid } from '../utils';

const iso = (daysFromNow: number, hour = 10, min = 0) => {
  const d = addDays(new Date(), daysFromNow);
  d.setHours(hour, min, 0, 0);
  return d.toISOString();
};

export const STARTER_TEMPLATES: [string, TemplateCategory, string, boolean][] = [
  ['Boas-vindas', 'welcome', 'Olá, {{primeiro_nome}}! Seja bem-vindo(a). Sou {{vendedor}} e vou acompanhar seu atendimento por aqui. Como posso ajudar?', true],
  ['Primeiro contato', 'first_contact', 'Oi, {{primeiro_nome}}, tudo bem? Aqui é {{vendedor}}. Vi seu interesse em {{produto}} e queria entender melhor o que você precisa.', false],
  ['Follow-up de orçamento', 'follow_up', 'Olá, {{primeiro_nome}}! Tudo bem?\n\nEstou entrando em contato para saber se você conseguiu analisar o orçamento de {{produto}} que enviamos.\n\nSe tiver alguma dúvida, fico à disposição.', true],
  ['Envio de orçamento', 'quote', '{{primeiro_nome}}, segue o orçamento de {{produto}} no valor de {{valor}}. Validade até {{data}}. Qualquer ajuste, me avise!', false],
  ['Confirmação de pedido', 'confirmation', 'Pedido {{pedido}} confirmado, {{primeiro_nome}}! Assim que for despachado te envio o acompanhamento.', false],
  ['Cobrança gentil', 'billing', 'Oi, {{primeiro_nome}}! Passando para lembrar do pagamento referente ao pedido {{pedido}}. Segue o link: {{link}}', false],
  ['Pós-venda — tudo certo?', 'post_sale', 'Oi, {{primeiro_nome}}! Já faz alguns dias que você recebeu {{produto}}. Está tudo certo? Se precisar de algo, é só chamar.', false],
  ['Pedido de avaliação', 'review', '{{primeiro_nome}}, que bom que gostou! Se puder deixar uma avaliação, ajuda muito: {{link}}. Obrigado!', false],
  ['Recuperação de cliente', 'win_back', 'Oi, {{primeiro_nome}}! Sentimos sua falta por aqui. Temos novidades em {{produto}} — posso te mostrar?', false],
  ['Agradecimento', 'thanks', 'Muito obrigado pela confiança, {{primeiro_nome}}! Qualquer coisa estou por aqui.', false],
  ['Aniversário', 'birthday', 'Feliz aniversário, {{primeiro_nome}}! 🎉 Desejamos um ótimo dia. Tem um presente especial esperando por você.', false],
];

export async function seedStarterTemplates() {
  if ((await db.templates.count()) > 0) return;
  const now = new Date().toISOString();
  await db.templates.bulkAdd(
    STARTER_TEMPLATES.map(([name, category, content, favorite]): MessageTemplate => ({
      id: uid(), name, category, content, variables: extractVariables(content), favorite, usageCount: 0, createdAt: now, updatedAt: now,
    })),
  );
}

export async function seedDemoData() {
  const tagsDef: [string, string][] = [
    ['VIP', '#F59E0B'], ['Recorrente', '#22C55E'], ['Atacado', '#3B82F6'], ['Indicação', '#A855F7'], ['Requer atenção', '#EF4444'], ['Instagram', '#EC4899'],
  ];
  const tags: Tag[] = tagsDef.map(([name, color]) => ({ id: uid(), name, color, createdAt: iso(-60), isDemo: true }));
  const T = Object.fromEntries(tags.map((t) => [t.name, t.id]));

  const people: [string, string, string, ContactStatus, string[], number | undefined, number, string][] = [
    ['Ana Beatriz Lima', '5588999110001', 'Studio Bela', 'negotiation', ['VIP'], 4800, -2, 'Instagram'],
    ['Carlos Menezes', '5588998220002', 'Menezes Materiais', 'quote_sent', ['Atacado'], 12500, -4, 'Indicação'],
    ['Juliana Rocha', '5585997330003', '', 'won', ['Recorrente', 'VIP'], 2300, -1, 'WhatsApp'],
    ['Rafael Teixeira', '5588996440004', 'RT Academia', 'interested', ['Instagram'], 3200, -6, 'Instagram'],
    ['Fernanda Alves', '5511995550005', 'Clínica Vitta', 'post_sale', ['Recorrente'], 5600, -9, 'Site'],
    ['Marcos Vinícius', '5588994660006', '', 'lead', [], undefined, 0, 'WhatsApp'],
    ['Patrícia Gomes', '5588993770007', 'Doce Ponto', 'first_contact', ['Indicação'], 1500, -3, 'Indicação'],
    ['Lucas Andrade', '5585992880008', 'Andrade Tech', 'lost', [], 9000, -40, 'Google'],
    ['Camila Ferreira', '5588991990009', '', 'won', ['Requer atenção'], 1800, -20, 'WhatsApp'],
    ['Diego Martins', '5588990000010', 'Martins Auto', 'negotiation', ['Atacado'], 7400, -18, 'Evento'],
    ['Renata Souza', '5521989110011', 'Bistrô Renata', 'inactive', [], undefined, -75, 'Facebook'],
    ['Thiago Nunes', '5588988220012', '', 'lead', ['Instagram'], 900, 0, 'Instagram'],
  ];

  const contacts: Contact[] = people.map(([name, phone, company, status, tg, value, lastDays, source], i) => ({
    id: uid(), name, phone, company: company || undefined, status, source, owner: 'Você',
    tagIds: tg.map((n) => T[n]), potentialValue: value,
    consentStatus: i === 10 ? 'opted_out' : i % 3 === 0 ? 'granted' : 'unknown', blocked: false,
    email: company ? `${name.split(' ')[0].toLowerCase()}@exemplo.com` : undefined,
    createdAt: iso(lastDays - 10 - i), updatedAt: iso(lastDays), lastInteractionAt: iso(lastDays, 15),
    statusChangedAt: iso(lastDays - (i % 4) * 3), isDemo: true,
  }));
  const C = (n: number) => contacts[n].id;

  const noteDefs: [number, NoteType, string, boolean][] = [
    [0, 'preference', 'Prefere atendimento pela manhã.', true],
    [0, 'quote', 'Orçamento do pacote premium enviado. Pediu 10% de desconto.', false],
    [0, 'important', 'Não enviar mensagens promocionais.', true],
    [1, 'quote', 'Orçamento de 300 unidades enviado por e-mail.', false],
    [1, 'meeting', 'Reunião na loja marcada para quinta às 15h.', false],
    [2, 'order', 'Pedido #1042 entregue. Comprou também a versão para presente.', false],
    [2, 'preference', 'Gosta de receber novidades por áudio.', true],
    [3, 'conversation', 'Interessado no plano anual para os alunos.', false],
    [4, 'post_sale', 'Pediu manual de uso. Enviado.', false],
    [8, 'problem', 'Produto chegou com avaria na embalagem. Aguardando troca.', true],
    [9, 'payment', 'Pagamento em 3x no boleto aprovado pelo financeiro.', false],
  ];
  const notes: Note[] = noteDefs.map(([ci, type, content, pinned], i) => ({
    id: uid(), contactId: C(ci), type, content, pinned, history: [], createdAt: iso(-i - 1, 9 + (i % 8)), updatedAt: iso(-i - 1, 9 + (i % 8)), isDemo: true,
  }));

  const taskDefs: [number | null, string, number, number, Task['priority'], Task['status']][] = [
    [0, 'Retornar sobre desconto do pacote premium', 0, 11, 'high', 'pending'],
    [1, 'Confirmar recebimento do orçamento', -1, 14, 'high', 'pending'],
    [8, 'Resolver troca do produto avariado', -2, 10, 'high', 'in_progress'],
    [3, 'Enviar proposta do plano anual', 1, 9, 'medium', 'pending'],
    [6, 'Ligar para apresentar catálogo', 0, 16, 'medium', 'pending'],
    [9, 'Verificar pagamento da 1ª parcela', 3, 10, 'medium', 'pending'],
    [null, 'Atualizar tabela de preços', 2, 9, 'low', 'pending'],
    [2, 'Solicitar feedback do pedido #1042', -3, 10, 'low', 'done'],
  ];
  const tasks: Task[] = taskDefs.map(([ci, title, d, h, priority, status]) => ({
    id: uid(), contactId: ci == null ? undefined : C(ci), title, dueAt: iso(d, h), priority, status,
    completedAt: status === 'done' ? iso(d, h + 1) : undefined, createdAt: iso(d - 3), updatedAt: iso(d - 1), isDemo: true,
  }));

  const msgDefs: [number, string, number, number, ScheduledMessage['status']][] = [
    [1, 'Olá, Carlos! Conseguiu analisar o orçamento das 300 unidades? Fico à disposição.', 0, 15, 'scheduled'],
    [3, 'Oi, Rafael! Preparei a proposta do plano anual, posso te enviar?', 1, 9, 'scheduled'],
    [4, 'Oi, Fernanda! Está tudo certo com o produto? Se precisar de algo, é só chamar.', 0, 10, 'ready'],
    [9, 'Diego, só lembrando da 1ª parcela com vencimento amanhã.', 2, 10, 'scheduled'],
    [2, 'Juliana, que bom que gostou! Pode deixar uma avaliação?', -1, 10, 'sent'],
  ];
  const scheduled: ScheduledMessage[] = msgDefs.map(([ci, content, d, h, status]) => ({
    id: uid(), contactId: C(ci), content, scheduledAt: iso(d, h), status, priority: 'medium',
    sentAt: status === 'sent' ? iso(d, h, 5) : undefined, createdAt: iso(-3), updatedAt: iso(-1), isDemo: true,
  }));

  const interactions: Interaction[] = [];
  for (const c of contacts) interactions.push({ id: uid(), contactId: c.id, type: 'contact_created', description: 'Contato cadastrado', createdAt: c.createdAt, isDemo: true });
  for (const n of notes) interactions.push({ id: uid(), contactId: n.contactId, type: 'note_added', description: n.content, createdAt: n.createdAt, isDemo: true });
  interactions.push(
    { id: uid(), contactId: C(2), type: 'sale', description: 'Status: Negociação → Venda concluída', createdAt: iso(-5, 16), isDemo: true },
    { id: uid(), contactId: C(0), type: 'status_changed', description: 'Status: Orçamento enviado → Negociação', createdAt: iso(-2, 11), isDemo: true },
    { id: uid(), contactId: C(2), type: 'message_sent', description: 'Pedido de avaliação enviado', createdAt: iso(-1, 10, 5), isDemo: true },
    { id: uid(), contactId: C(8), type: 'tag_added', description: 'Tag adicionada: Requer atenção', createdAt: iso(-2, 10), isDemo: true },
  );

  // próximo contato = menor data entre tarefas abertas e mensagens pendentes
  for (const c of contacts) {
    const dates = [
      ...tasks.filter((t) => t.contactId === c.id && t.status !== 'done' && t.dueAt).map((t) => t.dueAt!),
      ...scheduled.filter((m) => m.contactId === c.id && m.status !== 'sent').map((m) => m.scheduledAt),
    ].sort();
    c.nextFollowUpAt = dates[0];
  }

  await db.transaction('rw', [db.tags, db.contacts, db.notes, db.tasks, db.scheduled, db.interactions], async () => {
    await db.tags.bulkAdd(tags);
    await db.contacts.bulkAdd(contacts);
    await db.notes.bulkAdd(notes);
    await db.tasks.bulkAdd(tasks);
    await db.scheduled.bulkAdd(scheduled);
    await db.interactions.bulkAdd(interactions);
  });
}

/** Executado uma única vez na primeira abertura. */
export async function ensureInitialData() {
  const s = await getSettings();
  if (s.demoSeeded) return;
  await saveSettings({ demoSeeded: true });
  await seedStarterTemplates();
  if ((await db.contacts.count()) === 0) await seedDemoData();
}
