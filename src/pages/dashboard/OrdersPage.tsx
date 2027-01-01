import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ShoppingBag, BarChart3, Search, RefreshCw, Plus, FileDown, MessageCircle, UserCheck, CreditCard, MapPin,
  Clock, CheckCircle2, XCircle, Loader2, TrendingUp, Eye, Award, Users, Package, ExternalLink,
} from 'lucide-react';
import {
  fmtDateTime, formatPhone,
  type Page, type RCatalogItem, type RDigitalCatalog, type ROrder, type ROrderDashboard,
  type ROrderDeliveryType, type ROrderPaymentStatus, type ROrderStatus, type WaUser,
} from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Switch, Textarea, useFeedback } from '@/ui/components/ui';
import { useAuthUser, waCall } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';
import { openCatalogUrl } from '@/config';
import { PageHeader } from './App';
import { go } from './router';

const api = <T,>(op: string, args?: unknown) => waCall<T>('data', { op, args });

const fmtBRL = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const ORDER_STATUS_META: Record<ROrderStatus, { label: string; tone: 'neutral' | 'blue' | 'amber' | 'green' | 'red' }> = {
  pending: { label: 'Pendente', tone: 'amber' },
  confirmed: { label: 'Confirmado', tone: 'blue' },
  preparing: { label: 'Em preparação', tone: 'blue' },
  ready: { label: 'Pronto', tone: 'green' },
  shipped: { label: 'Enviado', tone: 'blue' },
  delivered: { label: 'Entregue', tone: 'green' },
  canceled: { label: 'Cancelado', tone: 'red' },
};

const PAY_STATUS_META: Record<ROrderPaymentStatus, { label: string; tone: 'neutral' | 'amber' | 'green' | 'red' }> = {
  pending: { label: 'Pendente', tone: 'amber' },
  partial: { label: 'Parcial', tone: 'amber' },
  paid: { label: 'Pago', tone: 'green' },
  refunded: { label: 'Reembolsado', tone: 'neutral' },
  canceled: { label: 'Cancelado', tone: 'red' },
};

const PAYMENT_METHODS = [
  { value: 'pix', label: 'Pix' },
  { value: 'credit_card', label: 'Cartão de crédito' },
  { value: 'debit_card', label: 'Cartão de débito' },
  { value: 'cash', label: 'Dinheiro' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'transfer', label: 'Transferência' },
  { value: 'other', label: 'Outro' },
];

export function OrdersPage() {
  const me = useAuthUser();
  const { toast } = useFeedback();
  const [tab, setTab] = useState<'orders' | 'dashboard'>('orders');

  const [orders, setOrders] = useState<ROrder[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [catalogs, setCatalogs] = useState<RDigitalCatalog[]>([]);
  const [products, setProducts] = useState<RCatalogItem[]>([]);
  const [team, setTeam] = useState<WaUser[]>([]);

  // Filtros da listagem
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [payFilter, setPayFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [opFilter, setOpFilter] = useState('');

  // Dashboard
  const [dashPeriod, setDashPeriod] = useState<'7' | '30' | '90' | 'all'>('30');
  const [dashCatalog, setDashCatalog] = useState('');
  const [dash, setDash] = useState<ROrderDashboard | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newOrderOpen, setNewOrderOpen] = useState(false);

  const canUse = !!me && me.role !== 'admin';

  const loadOrders = useCallback(async () => {
    if (!canUse) return;
    setLoading(true);
    try {
      const res = await api<Page<ROrder>>('listOrders', {
        status: statusFilter || undefined,
        payment_status: payFilter || undefined,
        catalog_id: catFilter || undefined,
        assigned_to: opFilter || undefined,
        search: search.trim() || undefined,
        limit: 100,
      });
      setOrders(res.items);
      setTotal(res.total);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [canUse, statusFilter, payFilter, catFilter, opFilter, search, toast]);

  const loadDashboard = useCallback(async () => {
    if (!canUse) return;
    let from: string | undefined;
    if (dashPeriod !== 'all') {
      const d = new Date();
      d.setDate(d.getDate() - Number(dashPeriod));
      from = d.toISOString();
    }
    try {
      setDash(await api<ROrderDashboard>('orderDashboard', { from, catalog_id: dashCatalog || undefined }));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [canUse, dashPeriod, dashCatalog, toast]);

  useEffect(() => {
    if (!canUse) return;
    Promise.all([
      api<RDigitalCatalog[]>('listDigitalCatalogs').catch(() => []),
      api<RCatalogItem[]>('listCatalog').catch(() => []),
      me?.role === 'owner'
        ? waCall<{ items: WaUser[] }>('listUsers', { limit: 200 }).then((r) => (Array.isArray(r?.items) ? r.items : [])).catch(() => [])
        : Promise.resolve([]),
    ]).then(([cats, prods, users]) => {
      setCatalogs(Array.isArray(cats) ? cats : []);
      setProducts(Array.isArray(prods) ? prods : []);
      setTeam(Array.isArray(users) ? users : []);
    });
  }, [canUse, me?.role]);

  useEffect(() => { void loadOrders(); }, [loadOrders]);
  useEffect(() => { if (tab === 'dashboard') void loadDashboard(); }, [tab, loadDashboard]);

  if (me === undefined) return null;
  if (!me || me.role === 'admin') {
    return <div className="p-6"><Empty icon={ShoppingBag} title="Sem acesso" text="Entre com um usuário dono ou atendente para gerenciar pedidos." /></div>;
  }

  return (
    <div>
      <PageHeader title="Pedidos & Dashboard do Catálogo" subtitle="Receba pedidos das lojas públicas, gere PDFs, acompanhe status e notifique no WhatsApp">
        <Button size="sm" variant="outline" onClick={() => go('#/catalog')}><Package className="h-3.5 w-3.5" />Catálogos</Button>
        <Button size="sm" variant="ghost" onClick={() => (tab === 'orders' ? loadOrders() : loadDashboard())}><RefreshCw className="h-3.5 w-3.5" /></Button>
        <Button size="sm" variant="primary" onClick={() => setNewOrderOpen(true)}><Plus className="h-3.5 w-3.5" />Novo pedido</Button>
      </PageHeader>

      <div className="overflow-x-auto border-b border-border bg-bg2/40 px-4 md:px-6">
        <div className="flex gap-2">
          <button type="button" onClick={() => setTab('orders')}
            className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors', tab === 'orders' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-fg')}>
            <ShoppingBag className="h-3.5 w-3.5" />Pedidos ({total})
          </button>
          <button type="button" onClick={() => setTab('dashboard')}
            className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors', tab === 'dashboard' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-fg')}>
            <BarChart3 className="h-3.5 w-3.5" />Dashboard & Conversão
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
        {tab === 'orders' ? (
          <>
            <Card className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="relative lg:col-span-2">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Código, cliente ou telefone…" className="pl-8" />
              </div>
              <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">Todos status</option>
                {Object.entries(ORDER_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
              <Select value={payFilter} onChange={(e) => setPayFilter(e.target.value)}>
                <option value="">Todos pagamentos</option>
                {Object.entries(PAY_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
              <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="">Todos catálogos</option>
                {catalogs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              {team.length > 0 && (
                <Select value={opFilter} onChange={(e) => setOpFilter(e.target.value)}>
                  <option value="">Todos operadores</option>
                  {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              )}
            </Card>

            {loading ? (
              <Card className="flex items-center justify-center gap-2 p-10 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando pedidos…</Card>
            ) : orders.length === 0 ? (
              <Empty
                icon={ShoppingBag}
                title="Nenhum pedido encontrado"
                text="Compartilhe o link de um Catálogo Digital ou crie um pedido manual pelo botão acima."
                action={<Button size="sm" variant="primary" onClick={() => setNewOrderOpen(true)}><Plus className="h-3.5 w-3.5" />Criar pedido</Button>}
              />
            ) : (
              <Card className="divide-y divide-border overflow-hidden">
                {orders.map((o) => {
                  const st = ORDER_STATUS_META[o.status] ?? { label: o.status_label, tone: 'neutral' as const };
                  const pay = PAY_STATUS_META[o.payment_status] ?? { label: o.payment_status_label, tone: 'neutral' as const };
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => setSelectedId(o.id)}
                      className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-bg2/60"
                    >
                      <div className="w-32 shrink-0">
                        <p className="font-mono text-xs font-bold text-primary">{o.code}</p>
                        <p className="text-[11px] text-muted">{fmtDateTime(o.created_at)}</p>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold">{o.customer_name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {formatPhone(o.customer_phone)} · {o.items.length} item(ns)
                          {o.catalog_name ? ` · ${o.catalog_name}` : ''}
                          {o.assigned_to_name ? ` · Op: ${o.assigned_to_name}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={st.tone}>{st.label}</Badge>
                        <Badge tone={pay.tone}>{pay.label}</Badge>
                      </div>
                      <div className="ml-auto text-right font-semibold text-fg sm:ml-0 sm:w-24">{o.total_label}</div>
                    </button>
                  );
                })}
              </Card>
            )}
          </>
        ) : (
          /* DASHBOARD */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {([['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['all', 'Todo período']] as const).map(([v, l]) => (
                <Button key={v} size="sm" variant={dashPeriod === v ? 'primary' : 'outline'} onClick={() => setDashPeriod(v)}>{l}</Button>
              ))}
              <Select value={dashCatalog} onChange={(e) => setDashCatalog(e.target.value)} className="w-full sm:ml-auto sm:w-56">
                <option value="">Todos os catálogos</option>
                {catalogs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>

            {!dash ? (
              <Card className="flex items-center justify-center gap-2 p-10 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Calculando indicadores…</Card>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <KpiCard icon={TrendingUp} label="Faturamento (não cancelados)" value={fmtBRL(dash.revenue_cents)} sub={`Pago: ${fmtBRL(dash.paid_revenue_cents)}`} tone="text-success" />
                  <KpiCard icon={ShoppingBag} label="Pedidos" value={String(dash.total_orders)} sub={`Ticket médio: ${fmtBRL(dash.ticket_cents)} · Cancelados: ${dash.canceled_orders}`} />
                  <KpiCard icon={Eye} label="Conversão dos catálogos" value={`${dash.conversion_rate.toFixed(1)}%`} sub={`${dash.total_views} acesso(s) nas lojas públicas`} tone="text-primary" />
                </div>

                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="p-4">
                    <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><Award className="h-4 w-4 text-primary" />Produtos mais vendidos</h3>
                    {dash.top_products.length === 0 ? <p className="text-xs text-muted">Sem vendas no período.</p> : (
                      <div className="divide-y divide-border text-xs">
                        {dash.top_products.map((p) => (
                          <div key={`${p.product_id}-${p.product_name}`} className="flex items-center justify-between py-2">
                            <span className="truncate font-medium">{p.product_name}</span>
                            <span className="shrink-0 text-muted">{p.quantity_sold} un. · <b className="text-fg">{fmtBRL(p.revenue_cents)}</b></span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card className="p-4">
                    <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><Users className="h-4 w-4 text-primary" />Vendas por operador</h3>
                    {dash.by_operator.length === 0 ? <p className="text-xs text-muted">Sem pedidos atribuídos no período.</p> : (
                      <div className="divide-y divide-border text-xs">
                        {dash.by_operator.map((op) => (
                          <div key={op.operator_id || 'none'} className="flex items-center justify-between py-2">
                            <div>
                              <p className="font-medium">{op.operator_name}</p>
                              <p className="text-[11px] text-muted">{op.orders} pedido(s) · Ticket: {fmtBRL(op.ticket_cents)}</p>
                            </div>
                            <span className="font-semibold text-success">{fmtBRL(op.revenue_cents)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card className="p-4 lg:col-span-2">
                    <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted"><BarChart3 className="h-4 w-4 text-primary" />Catálogos mais acessados e conversão</h3>
                    {dash.top_catalogs.length === 0 ? <p className="text-xs text-muted">Nenhum catálogo criado ainda.</p> : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-border text-[11px] text-muted">
                            <tr><th className="py-2">Catálogo</th><th className="py-2">Acessos</th><th className="py-2">Pedidos</th><th className="py-2">Conversão</th><th className="py-2 text-right">Faturamento</th></tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {dash.top_catalogs.map((c) => (
                              <tr key={c.catalog_id}>
                                <td className="py-2 font-medium">
                                  <a
                                    href={openCatalogUrl(c.slug)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 hover:text-primary hover:underline"
                                  >
                                    {c.catalog_name} <span className="text-muted">/c/{c.slug}</span>
                                    <ExternalLink className="h-3 w-3 text-muted" />
                                  </a>
                                </td>
                                <td className="py-2">{c.views}</td>
                                <td className="py-2">{c.orders}</td>
                                <td className="py-2 font-semibold text-primary">{c.conversion_rate.toFixed(1)}%</td>
                                <td className="py-2 text-right font-semibold">{fmtBRL(c.revenue_cents)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </Card>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {selectedId && (
        <OrderDetailModal
          orderId={selectedId}
          team={team}
          onClose={() => setSelectedId(null)}
          onChanged={() => { void loadOrders(); if (tab === 'dashboard') void loadDashboard(); }}
        />
      )}

      {newOrderOpen && (
        <ManualOrderModal
          products={products}
          catalogs={catalogs}
          team={team}
          onClose={() => setNewOrderOpen(false)}
          onCreated={(ord) => {
            setNewOrderOpen(false);
            setSelectedId(ord.id);
            void loadOrders();
          }}
        />
      )}
    </div>
  );
}

function KpiCard({ icon: Icon, label, value, sub, tone }: { icon: React.ElementType; label: string; value: string; sub: string; tone?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{label}</span>
        <Icon className="h-4 w-4" />
      </div>
      <p className={cn('mt-2 text-2xl font-bold tracking-tight', tone)}>{value}</p>
      <p className="mt-1 text-[11px] text-muted">{sub}</p>
    </Card>
  );
}

function OrderDetailModal({
  orderId, team, onClose, onChanged,
}: {
  orderId: string;
  team: WaUser[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { run, toast } = useFeedback();
  const [order, setOrder] = useState<ROrder | null>(null);
  const [status, setStatus] = useState<ROrderStatus>('pending');
  const [statusNote, setStatusNote] = useState('');
  const [notifyWa, setNotifyWa] = useState(true);
  const [payStatus, setPayStatus] = useState<ROrderPaymentStatus>('pending');
  const [payMethod, setPayMethod] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [delivType, setDelivType] = useState<ROrderDeliveryType>('pickup');
  const [delivAddr, setDelivAddr] = useState('');
  const [delivNotes, setDelivNotes] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);

  const hydrate = (o: ROrder) => {
    setOrder(o);
    setStatus(o.status);
    setPayStatus(o.payment_status);
    setPayMethod(o.payment_method);
    setAssignedTo(o.assigned_to ?? '');
    setDelivType(o.delivery_type);
    setDelivAddr(o.delivery_address);
    setDelivNotes(o.delivery_notes);
  };

  useEffect(() => {
    api<ROrder>('getOrder', { id: orderId }).then(hydrate).catch((e) => toast((e as Error).message, 'error'));
  }, [orderId, toast]);

  const downloadPdf = async () => {
    if (!order) return;
    setPdfBusy(true);
    try {
      const { data_url } = await api<{ data_url: string }>('downloadOrderPDF', { id: order.id });
      const a = document.createElement('a');
      a.href = data_url;
      a.download = `${order.code}.pdf`;
      a.click();
      toast(`PDF ${order.code}.pdf gerado!`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={order ? `Pedido ${order.code}` : 'Carregando pedido…'} width={740}>
      {!order ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>
      ) : (
        <div className="space-y-4 text-xs">
          {/* Topo + ações rápidas */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-bg2 p-3">
            <div>
              <p className="text-sm font-bold">{order.customer_name}</p>
              <p className="text-muted">{formatPhone(order.customer_phone)}{order.customer_email ? ` · ${order.customer_email}` : ''}</p>
              {order.catalog_name && <p className="text-[11px] text-muted">Origem: {order.catalog_name}</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" loading={pdfBusy} onClick={downloadPdf}><FileDown className="h-3.5 w-3.5" />Baixar PDF</Button>
              <a
                href={`https://wa.me/${order.customer_phone}?text=${encodeURIComponent(`Olá ${order.customer_name}, sobre o pedido ${order.code}:`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-success/40 bg-success/10 px-2.5 text-xs font-medium text-success hover:bg-success/20"
              >
                <MessageCircle className="h-3.5 w-3.5" />WhatsApp
              </a>
            </div>
          </div>

          {/* Itens */}
          <div className="rounded-lg border border-border">
            <div className="divide-y divide-border">
              {order.items.map((it) => (
                <div key={it.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <p className="font-medium">{it.quantity}x {it.product_name}{it.variant_label ? ` (${it.variant_label})` : ''}</p>
                    {it.sku && <p className="text-[11px] text-muted">SKU: {it.sku}</p>}
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">{it.total_label}</p>
                    <p className="text-[11px] text-muted">{it.unit_price_label} un.</p>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between border-t border-border bg-bg2 px-3 py-2.5 text-sm font-bold">
              <span>Total</span>
              <span className="text-success">{order.total_label}</span>
            </div>
          </div>

          {order.notes && (
            <div className="rounded-lg border border-border bg-bg2 p-3">
              <p className="font-semibold text-muted">Observações do cliente</p>
              <p className="mt-1 whitespace-pre-line">{order.notes}</p>
            </div>
          )}

          {/* Status + Notificação WhatsApp */}
          <div className="space-y-2.5 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-3.5 w-3.5 text-primary" />Status do pedido</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Select value={status} onChange={(e) => setStatus(e.target.value as ROrderStatus)}>
                {Object.entries(ORDER_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
              <Input value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder="Nota opcional (vai na notificação)" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-muted"><Switch checked={notifyWa} onChange={setNotifyWa} />Notificar cliente pelo WhatsApp</label>
              <Button size="sm" variant="primary" onClick={() => run(async () => {
                const upd = await api<ROrder>('updateOrderStatus', { id: order.id, status, note: statusNote, notify_whatsapp: notifyWa });
                hydrate(upd);
                setStatusNote('');
                onChanged();
              }, 'Status atualizado')}>Atualizar status</Button>
            </div>
          </div>

          {/* Pagamento e Operador */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="flex items-center gap-1.5 font-semibold"><CreditCard className="h-3.5 w-3.5 text-primary" />Pagamento</p>
              <Select value={payStatus} onChange={(e) => setPayStatus(e.target.value as ROrderPaymentStatus)}>
                {Object.entries(PAY_STATUS_META).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select>
              <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option value="">Forma de pagamento…</option>
                {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </Select>
              <Button size="sm" variant="outline" className="w-full" onClick={() => run(async () => {
                const upd = await api<ROrder>('updateOrderPayment', { id: order.id, payment_status: payStatus, payment_method: payMethod });
                hydrate(upd);
                onChanged();
              }, 'Pagamento atualizado')}>Salvar pagamento</Button>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="flex items-center gap-1.5 font-semibold"><UserCheck className="h-3.5 w-3.5 text-primary" />Operador responsável</p>
              <Select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                <option value="">Sem operador</option>
                {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
              <Button size="sm" variant="outline" className="w-full" onClick={() => run(async () => {
                const upd = await api<ROrder>('assignOrderOperator', { id: order.id, assigned_to: assignedTo });
                hydrate(upd);
                onChanged();
              }, 'Operador atualizado')}>Atribuir operador</Button>
            </div>
          </div>

          {/* Entrega */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 font-semibold"><MapPin className="h-3.5 w-3.5 text-primary" />Entrega</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Select value={delivType} onChange={(e) => setDelivType(e.target.value as ROrderDeliveryType)}>
                <option value="pickup">Retirada na loja</option>
                <option value="delivery">Entrega</option>
              </Select>
              <Input value={delivNotes} onChange={(e) => setDelivNotes(e.target.value)} placeholder="Observações da entrega" />
            </div>
            {delivType === 'delivery' && (
              <Input value={delivAddr} onChange={(e) => setDelivAddr(e.target.value)} placeholder="Endereço completo" />
            )}
            <div className="flex justify-end">
              <Button size="sm" variant="outline" onClick={() => run(async () => {
                const upd = await api<ROrder>('updateOrderDelivery', { id: order.id, delivery_type: delivType, delivery_address: delivAddr, delivery_notes: delivNotes });
                hydrate(upd);
                onChanged();
              }, 'Entrega atualizada')}>Salvar entrega</Button>
            </div>
          </div>

          {/* Histórico / Auditoria */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="flex items-center gap-1.5 font-semibold"><Clock className="h-3.5 w-3.5 text-primary" />Histórico de alterações</p>
            <div className="divide-y divide-border/60">
              {(order.history ?? []).map((h) => (
                <div key={h.id} className="flex items-start justify-between gap-2 py-1.5">
                  <div>
                    <span className="font-medium">{h.actor_name || 'Sistema'}</span>{' '}
                    <span className="text-muted">({h.event_type})</span>
                    {h.to_value && <span className="ml-1 font-mono text-[11px] text-primary">{h.from_value ? `${h.from_value} → ${h.to_value}` : h.to_value}</span>}
                    {h.note && <p className="text-[11px] text-muted">{h.note}</p>}
                  </div>
                  <span className="shrink-0 text-[11px] text-muted">{fmtDateTime(h.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

function ManualOrderModal({
  products, catalogs, team, onClose, onCreated,
}: {
  products: RCatalogItem[];
  catalogs: RDigitalCatalog[];
  team: WaUser[];
  onClose: () => void;
  onCreated: (o: ROrder) => void;
}) {
  const { toast } = useFeedback();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [catalogId, setCatalogId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [payMethod, setPayMethod] = useState('pix');
  const [delivType, setDelivType] = useState<ROrderDeliveryType>('pickup');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [notifyWa, setNotifyWa] = useState(true);
  const [lines, setLines] = useState<{ product_id: string; variant_id: string; quantity: number }[]>([]);
  const [busy, setBusy] = useState(false);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);
  const prodMap = useMemo(() => new Map(activeProducts.map((p) => [p.id, p])), [activeProducts]);

  const addLine = () => {
    const first = activeProducts[0];
    if (!first) return;
    setLines((cur) => [...cur, { product_id: first.id, variant_id: first.variants[0]?.id ?? '', quantity: 1 }]);
  };

  const submit = async () => {
    if (!name.trim() || !phone.trim() || lines.length === 0) return;
    setBusy(true);
    try {
      const digits = phone.replace(/\D/g, '');
      const ord = await api<ROrder>('createOrder', {
        catalog_id: catalogId || undefined,
        customer_name: name.trim(),
        customer_phone: digits.length <= 11 ? `55${digits}` : digits,
        payment_method: payMethod,
        delivery_type: delivType,
        delivery_address: delivType === 'delivery' ? address.trim() : undefined,
        notes: notes.trim() || undefined,
        assigned_to: assignedTo || undefined,
        notify_whatsapp: notifyWa,
        items: lines.map((l) => ({ product_id: l.product_id, variant_id: l.variant_id || undefined, quantity: l.quantity })),
      });
      toast(`Pedido ${ord.code} criado!`);
      onCreated(ord);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Novo pedido manual" width={720}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome do cliente *"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
          <Field label="WhatsApp com DDD *"><Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="5511999998888" /></Field>
        </div>

        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Itens do pedido</span>
            <Button size="sm" variant="outline" disabled={activeProducts.length === 0} onClick={addLine}><Plus className="h-3.5 w-3.5" />Adicionar item</Button>
          </div>
          {lines.map((l, idx) => {
            const p = prodMap.get(l.product_id);
            return (
              <div key={idx} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_72px_auto]">
                <Select value={l.product_id} onChange={(e) => {
                  const np = prodMap.get(e.target.value);
                  setLines((cur) => cur.map((x, i) => i === idx ? { ...x, product_id: e.target.value, variant_id: np?.variants[0]?.id ?? '' } : x));
                }}>
                  {activeProducts.map((ap) => <option key={ap.id} value={ap.id}>{ap.name} ({ap.promo_price_label || ap.price_label || 'R$ 0'})</option>)}
                </Select>
                <Select value={l.variant_id} disabled={!p?.variants.length} onChange={(e) => setLines((cur) => cur.map((x, i) => i === idx ? { ...x, variant_id: e.target.value } : x))}>
                  {!p?.variants.length ? <option value="">Sem variação</option> : p.variants.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </Select>
                <Input type="number" min={1} value={l.quantity} onChange={(e) => setLines((cur) => cur.map((x, i) => i === idx ? { ...x, quantity: Math.max(1, Number(e.target.value) || 1) } : x))} />
                <Button size="icon-sm" variant="ghost" onClick={() => setLines((cur) => cur.filter((_, i) => i !== idx))}><XCircle className="h-4 w-4 text-danger" /></Button>
              </div>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Catálogo (opcional)">
            <Select value={catalogId} onChange={(e) => setCatalogId(e.target.value)}>
              <option value="">Direto (sem catálogo)</option>
              {catalogs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Pagamento">
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label="Operador">
            <Select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Eu mesmo</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Entrega">
            <Select value={delivType} onChange={(e) => setDelivType(e.target.value as ROrderDeliveryType)}>
              <option value="pickup">Retirada</option>
              <option value="delivery">Entrega</option>
            </Select>
          </Field>
          {delivType === 'delivery' && <Field label="Endereço *"><Input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>}
        </div>
        <Field label="Observações"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-xs text-muted"><Switch checked={notifyWa} onChange={setNotifyWa} />Enviar confirmação no WhatsApp do cliente</label>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || !phone.trim() || lines.length === 0} onClick={submit}>Criar pedido</Button>
        </div>
      </div>
    </Modal>
  );
}
