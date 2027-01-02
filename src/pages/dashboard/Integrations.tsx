import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Webhook as WebhookIcon, Plus, Pencil, Trash2, Send, RotateCw, Copy, Eye, EyeOff, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { db, WEBHOOK_EVENTS, saveWebhook, deleteWebhook, testWebhook, retryDelivery, ensureHostPermission, fmtDateTime, relativeTime, type Webhook, type WebhookEvent } from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Modal, Switch, useFeedback, SectionTitle } from '@/ui/components/ui';
import { copyText, cn } from '@/ui/lib';
import { PageHeader } from './App';
import { WhatsAppCard } from '@/ui/features/waapi';

export function Integrations() {
  const hooks = useLiveQuery(() => db.webhooks.toArray(), []) ?? [];
  const outbox = useLiveQuery(() => db.outbox.orderBy('createdAt').reverse().limit(60).toArray(), []) ?? [];
  const { run, confirm, toast } = useFeedback();
  const [editing, setEditing] = useState<Webhook | 'new' | undefined>();
  const [show, setShow] = useState<string | null>(null);
  const name = new Map(hooks.map((h) => [h.id, h.name]));

  return (
    <div>
      <PageHeader title="Integrações e webhooks" subtitle="Envie eventos do CRM para n8n, Make, Zapier ou seu backend">
        <Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Novo webhook</Button>
      </PageHeader>
      <div className="grid gap-4 px-4 py-4 md:px-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-3">
          <WhatsAppCard />
          {hooks.length === 0 && <Empty icon={WebhookIcon} title="Nenhum webhook" text="Ex.: quando um contato virar “Venda concluída”, mandar para o n8n emitir nota, avisar no Slack ou atualizar uma planilha." action={<Button size="sm" onClick={() => setEditing('new')}>Criar webhook</Button>} />}
          {hooks.map((h) => (
            <Card key={h.id} className="group p-4">
              <div className="flex items-start gap-3">
                <span className={cn('mt-1 h-2 w-2 rounded-full', !h.active ? 'bg-muted' : h.lastStatus && h.lastStatus >= 200 && h.lastStatus < 300 ? 'bg-success' : h.lastStatus === undefined ? 'bg-primary' : 'bg-danger')} />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold">{h.name}</p>
                  <p className="truncate font-mono text-[11px] text-muted">{h.url}</p>
                  <div className="mt-2 flex flex-wrap gap-1">{h.events.map((e) => <Badge key={e}>{e}</Badge>)}</div>
                  <div className="mt-2 flex items-center gap-2 text-[11px] text-muted">
                    <span>Segredo HMAC:</span>
                    <code className="rounded bg-bg px-1.5 py-0.5">{show === h.id ? h.secret : '••••••••••••'}</code>
                    <button onClick={() => setShow(show === h.id ? null : h.id)}>{show === h.id ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}</button>
                    <button onClick={() => copyText(h.secret).then(() => toast('Segredo copiado'))}><Copy className="h-3 w-3" /></button>
                    {h.lastDeliveryAt && <span className="ml-auto">Última entrega {relativeTime(h.lastDeliveryAt)} · HTTP {h.lastStatus || 'erro'}</span>}
                  </div>
                </div>
                <Switch checked={h.active} onChange={(v) => run(() => saveWebhook({ ...h, active: v }, h.id))} />
              </div>
              <div className="mt-3 flex gap-1.5">
                <Button size="sm" variant="outline" onClick={() => run(async () => { if (!(await ensureHostPermission(h.url))) throw new Error('Permissão negada'); return testWebhook(h.id); }, 'Teste entregue')}><Send className="h-3 w-3" />Enviar teste</Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(h)}><Pencil className="h-3 w-3" />Editar</Button>
                <Button size="sm" variant="ghost" className="ml-auto text-danger" onClick={async () => (await confirm({ title: `Excluir “${h.name}”?`, danger: true, confirmLabel: 'Excluir' })) && run(() => deleteWebhook(h.id), 'Webhook excluído')}><Trash2 className="h-3 w-3" /></Button>
              </div>
            </Card>
          ))}
          <Card className="p-4 text-xs text-muted">
            <SectionTitle>Formato</SectionTitle>
            <pre className="overflow-x-auto rounded-md bg-bg p-3 font-mono text-[11px] leading-relaxed text-fg/80">{`POST <sua URL>
X-WAGestor-Event: contact.status_changed
X-WAGestor-Signature: sha256=<HMAC-SHA256(corpo, segredo)>

{ "event": "contact.status_changed",
  "occurredAt": "2026-12-01T20:30:00.000Z",
  "data": { "from": "negotiation", "to": "won", ... },
  "contact": { "id", "name", "phone", "status", "tags", ... } }`}</pre>
            <p className="mt-2">Falhas são reenviadas automaticamente (1, 5, 15, 60 e 360 min). Ao salvar, o Chrome pede permissão para acessar o domínio da URL.</p>
          </Card>
        </div>
        <Card className="h-fit p-4">
          <SectionTitle>Entregas recentes</SectionTitle>
          {outbox.length === 0 ? <p className="text-xs text-muted">Nenhum evento enviado ainda.</p> : (
            <div className="space-y-1.5">
              {outbox.map((o) => (
                <div key={o.id} className="flex items-center gap-2 text-xs">
                  {o.status === 'delivered' ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" /> : o.status === 'failed' ? <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" /> : <Clock className="h-3.5 w-3.5 shrink-0 text-warn" />}
                  <span className="min-w-0 flex-1"><span className="block truncate">{o.event} <span className="text-muted">→ {name.get(o.webhookId) ?? '—'}</span></span>
                    {o.lastError && <span className="block truncate text-[11px] text-danger">{o.lastError}{o.status === 'pending' ? ` · nova tentativa ${fmtDateTime(o.nextAttemptAt)}` : ''}</span>}</span>
                  <span className="shrink-0 text-muted">{relativeTime(o.createdAt)}</span>
                  {o.status !== 'delivered' && <Button size="icon-sm" variant="ghost" title="Reenviar" onClick={() => retryDelivery(o.id)}><RotateCw className="h-3 w-3" /></Button>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
      <WebhookEditor open={!!editing} hook={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />
    </div>
  );
}

function WebhookEditor({ open, hook, onClose }: { open: boolean; hook?: Webhook; onClose: () => void }) {
  const { run, toast } = useFeedback();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<WebhookEvent[]>([]);
  useEffect(() => { if (open) { setName(hook?.name ?? ''); setUrl(hook?.url ?? ''); setEvents(hook?.events ?? ['contact.created', 'contact.status_changed', 'message.sent']); } }, [open, hook?.id]);
  const save = async () => {
    try { if (!(await ensureHostPermission(url))) return toast('Permissão de acesso ao domínio negada', 'error'); } catch { return toast('URL inválida', 'error'); }
    const ok = await run(() => saveWebhook({ name, url, events, active: hook?.active ?? true }, hook?.id), hook ? 'Webhook atualizado' : 'Webhook criado');
    if (ok) onClose();
  };
  return (
    <Modal open={open} onClose={onClose} title={hook ? 'Editar webhook' : 'Novo webhook'} width={560} footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save}>Salvar</Button></>}>
      <div className="grid gap-3">
        <Field label="Nome"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: n8n — vendas" /></Field>
        <Field label="URL"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://seu-n8n.com/webhook/wa-gerencia" /></Field>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Eventos</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.entries(WEBHOOK_EVENTS) as [WebhookEvent, string][]).map(([k, v]) => (
              <label key={k} className="flex items-start gap-2 rounded-md border border-border px-2 py-1.5 text-xs">
                <input type="checkbox" className="mt-0.5" checked={events.includes(k)} onChange={() => setEvents((e) => (e.includes(k) ? e.filter((x) => x !== k) : [...e, k]))} />
                <span><span className="block">{v}</span><span className="font-mono text-[10px] text-muted">{k}</span></span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
