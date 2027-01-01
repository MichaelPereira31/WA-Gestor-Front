import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Package, Plus, Pencil, Trash2, ArrowUp, ArrowDown, RefreshCw, Loader2, AlertTriangle, Bot, Wrench, ShoppingBag,
  Zap, CheckCircle2, Search, ImagePlus, Layers, Globe, Copy, ExternalLink, Sparkles, Star, Calendar, Upload, Store,
} from 'lucide-react';
import {
  CATALOG_LIMITS, mediaUrl,
  type RCatalogItem, type RCatalogItemInput, type RCatalogKind, type RAutoReplyRule, type RAutoReplyRuleInput,
  type RDigitalCatalog, type RDigitalCatalogInput, type RDigitalCatalogItemInput, type RTemplate, type WaUser,
} from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Switch, Textarea, useFeedback, SectionTitle } from '@/ui/components/ui';
import { useAuthUser, useWaState, waCall } from '@/ui/features/waapi';
import { useSettings } from '@/ui/hooks/data';
import { cn } from '@/ui/lib';
import { openCatalogUrl, publicCatalogUrl } from '@/config';
import { PageHeader } from './App';
import { go } from './router';

const api = <T,>(op: string, args?: unknown) => waCall<T>('data', { op, args });

const KIND: Record<RCatalogKind, { label: string; icon: React.ElementType }> = {
  product: { label: 'Produto', icon: ShoppingBag },
  service: { label: 'Serviço', icon: Wrench },
};

const DEFAULT_RULE: RAutoReplyRuleInput = {
  name: 'Enviar catálogo',
  trigger: 'keyword',
  keywords: ['catálogo', 'cardápio', 'menu', 'preços', 'tabela de preços', 'valores', 'produtos', 'serviços', 'orçamento'],
  action: 'catalog',
  content: 'Oi {{primeiro_nome}}! Segue nosso catálogo 👇',
  cooldown_minutes: 30,
  enabled: true,
};

export function parsePrice(raw: string): number | null | undefined {
  let s = raw.replace(/R\$|\s/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (!/^\d+\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined;
  return Math.round(Number(s) * 100);
}
const priceInput = (cents: number | null) => (cents == null ? '' : (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }));

const fileToDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Falha ao ler arquivo'));
    reader.readAsDataURL(file);
  });

export function Catalog() {
  const me = useAuthUser();
  const wa = useWaState();
  const appSettings = useSettings();
  const { run, confirm, toast } = useFeedback();
  const [tab, setTab] = useState<'products' | 'catalogs'>('products');
  useEffect(() => {
    if (!appSettings.modules.digitalCatalog && tab === 'catalogs') setTab('products');
  }, [appSettings.modules.digitalCatalog, tab]);

  const [items, setItems] = useState<RCatalogItem[] | null>(null);
  const [catalogs, setCatalogs] = useState<RDigitalCatalog[]>([]);
  const [rules, setRules] = useState<RAutoReplyRule[]>([]);
  const [templates, setTemplates] = useState<RTemplate[]>([]);
  const [team, setTeam] = useState<WaUser[]>([]);
  const [err, setErr] = useState('');

  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [editing, setEditing] = useState<RCatalogItem | 'new' | undefined>();
  const [editingCatalog, setEditingCatalog] = useState<RDigitalCatalog | 'new' | undefined>();
  const [itemsCatalogId, setItemsCatalogId] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState(0);

  const load = useCallback(async () => {
    setErr('');
    try {
      const [it, cats, r, tpls] = await Promise.all([
        api<RCatalogItem[]>('listCatalog'),
        api<RDigitalCatalog[]>('listDigitalCatalogs'),
        api<RAutoReplyRule[]>('listAutoReplies'),
        api<RTemplate[]>('listTemplates').catch(() => [] as RTemplate[]),
      ]);
      setItems([...(Array.isArray(it) ? it : [])].sort((a, b) => a.position - b.position));
      setCatalogs(Array.isArray(cats) ? cats : []);
      setRules([...(Array.isArray(r) ? r : [])].sort((a, b) => a.position - b.position));
      setTemplates(Array.isArray(tpls) ? tpls : []);
      setPreviewKey((k) => k + 1);
      if (me?.role === 'owner') {
        waCall<{ items: WaUser[] }>('listUsers', { limit: 200 })
          .then((res) => setTeam(Array.isArray(res?.items) ? res.items : []))
          .catch(() => {});
      }
    } catch (e) { setErr((e as Error).message); }
  }, [me?.role]);

  const canUse = !!me && me.role !== 'admin';
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);

  const list = items ?? [];
  const categories = useMemo(() => [...new Set(list.map((i) => i.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [list]);
  const filtered = useMemo(() => {
    const t = query.trim().toLowerCase();
    return list.filter((i) => {
      if (catFilter !== 'all' && i.category !== catFilter) return false;
      if (!t) return true;
      return `${i.name} ${i.sku} ${i.category} ${i.description}`.toLowerCase().includes(t);
    });
  }, [list, query, catFilter]);

  if (me === undefined) return null;
  if (!me) return <div className="p-6"><Empty icon={Package} title="Entre na conta" text="O catálogo fica no servidor da sua empresa. Faça login para gerenciá-lo." /></div>;
  if (me.role === 'admin') return <div className="p-6"><Empty icon={Package} title="Sem acesso" text="O administrador não tem catálogo. Entre com um usuário dono ou atendente." /></div>;

  const replace = (upd: RCatalogItem) => {
    setItems((cur) => [...(cur ?? []).filter((x) => x.id !== upd.id), upd].sort((a, b) => a.position - b.position));
    setPreviewKey((k) => k + 1);
  };

  const toggle = (it: RCatalogItem, active: boolean) => run(async () => {
    replace(await api<RCatalogItem>('updateCatalogItem', { ...itemInput(it), id: it.id, active }));
  }, active ? 'Produto ativado' : 'Produto inativado');

  const move = (it: RCatalogItem, dir: -1 | 1) => run(async () => {
    const ids = list.map((x) => x.id);
    const i = ids.indexOf(it.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    const upd = await api<RCatalogItem[]>('reorderCatalog', { ids });
    setItems([...upd].sort((a, b) => a.position - b.position));
    setPreviewKey((k) => k + 1);
  });

  const remove = async (it: RCatalogItem) => {
    if (!(await confirm({ title: `Excluir “${it.name}”?`, danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => {
      await api('deleteCatalogItem', { id: it.id });
      setItems((cur) => (cur ?? []).filter((x) => x.id !== it.id));
      setPreviewKey((k) => k + 1);
    }, 'Produto excluído');
  };

  const createDefaultRule = () => run(async () => {
    await api<RAutoReplyRule>('createAutoReply', DEFAULT_RULE);
    await load();
  }, 'Envio automático ativado');

  const togglePublish = (c: RDigitalCatalog, published: boolean) => run(async () => {
    const upd = await api<RDigitalCatalog>('publishDigitalCatalog', { id: c.id, published });
    setCatalogs((cur) => cur.map((x) => (x.id === upd.id ? upd : x)));
    setPreviewKey((k) => k + 1);
  }, published ? 'Catálogo publicado' : 'Catálogo despublicado');

  const removeCatalog = async (c: RDigitalCatalog) => {
    if (!(await confirm({ title: `Excluir catálogo “${c.name}”?`, text: 'Os produtos continuam cadastrados; apenas o link público será removido.', danger: true, confirmLabel: 'Excluir' }))) return;
    await run(async () => {
      await api('deleteDigitalCatalog', { id: c.id });
      setCatalogs((cur) => cur.filter((x) => x.id !== c.id));
      setPreviewKey((k) => k + 1);
    }, 'Catálogo excluído');
  };

  const copyLink = async (slug: string) => {
    const url = publicCatalogUrl(slug);
    if (!url) {
      toast('Configure VITE_STORE_URL no .env com a URL pública da loja web (dist-web) para copiar um link compartilhável no WhatsApp.', 'error');
      return;
    }
    await navigator.clipboard.writeText(url);
    toast('Link público copiado!');
  };

  const activeCount = list.filter((i) => i.active).length;
  const catalogRules = rules.filter((r) => r.action === 'catalog');
  const activeRule = catalogRules.find((r) => r.enabled);
  const waConnected = wa?.status?.status === 'connected';
  const grouped = groupByCategory(filtered);

  return (
    <div>
      <PageHeader title="Catálogo Digital" subtitle="Cadastre produtos com fotos/variações, monte catálogos com link público e receba pedidos no CRM">
        {appSettings.modules.orders && <Button size="sm" variant="outline" onClick={() => go('#/orders')}><ShoppingBag className="h-3.5 w-3.5" />Pedidos</Button>}
        <Button size="sm" variant="ghost" onClick={load}><RefreshCw className="h-3.5 w-3.5" /></Button>
        {tab === 'products' ? (
          <Button size="sm" variant="primary" disabled={list.length >= CATALOG_LIMITS.items} onClick={() => setEditing('new')}>
            <Plus className="h-3.5 w-3.5" />Novo produto
          </Button>
        ) : (
          <Button size="sm" variant="primary" onClick={() => setEditingCatalog('new')}>
            <Plus className="h-3.5 w-3.5" />Novo catálogo
          </Button>
        )}
      </PageHeader>

      {/* Abas superiores */}
      <div className="overflow-x-auto border-b border-border bg-bg2/40 px-4 md:px-6">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('products')}
            className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors', tab === 'products' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-fg')}
          >
            <Package className="h-3.5 w-3.5" />Produtos ({list.length})
          </button>
          {appSettings.modules.digitalCatalog && (
            <button
              type="button"
              onClick={() => setTab('catalogs')}
              className={cn('flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors', tab === 'catalogs' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-fg')}
            >
              <Store className="h-3.5 w-3.5" />Catálogos digitais ({catalogs.length})
            </button>
          )}
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
        {err && <Card className="flex items-center gap-2 border-danger/30 bg-danger/[.06] p-3 text-xs text-danger"><AlertTriangle className="h-4 w-4 shrink-0" />{err}</Card>}

        {tab === 'products' ? (
          <>
            <Card className={cn('flex flex-wrap items-center gap-3 p-3.5', activeRule ? 'border-success/25 bg-success/[.04]' : 'border-primary/25 bg-primary/[.04]')}>
              {activeRule ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> : <Bot className="h-4 w-4 shrink-0 text-primary" />}
              <div className="min-w-0 flex-1 text-xs">
                {activeRule ? (
                  <>
                    <p className="font-medium text-fg">Envio automático ativo na regra “{activeRule.name}”</p>
                    <p className="text-muted">Envia o link do catálogo digital publicado e vigente; se não houver nenhum no período, envia a lista de produtos abaixo. {!waConnected && <span className="text-warn">Conecte o WhatsApp para disparar.</span>}</p>
                  </>
                ) : (
                  <>
                    <p className="font-medium text-fg">Quer enviar seu catálogo automaticamente no WhatsApp?</p>
                    <p className="text-muted">Ative a regra para enviar o link do catálogo digital vigente (ou a lista de produtos, caso não haja catálogo ativo no período).</p>
                  </>
                )}
              </div>
              {activeRule ? (
                <Button size="sm" variant="outline" onClick={() => go('#/autoreplies')}>Configurar regra</Button>
              ) : (
                <Button size="sm" variant="primary" disabled={activeCount === 0} onClick={createDefaultRule}><Zap className="h-3.5 w-3.5" />Ativar envio automático</Button>
              )}
            </Card>

            <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted" />
                    <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar por nome, SKU ou categoria…" className="pl-8" />
                  </div>
                  {categories.length > 0 && (
                    <Select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="w-44">
                      <option value="all">Todas categorias</option>
                      {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                    </Select>
                  )}
                  <span className="text-xs text-muted">{activeCount} ativo(s) · {list.length}/{CATALOG_LIMITS.items}</span>
                </div>

                {items === null ? (
                  <Card className="flex items-center justify-center gap-2 p-8 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando produtos…</Card>
                ) : list.length === 0 ? (
                  <Empty icon={Package} title="Nenhum produto cadastrado" text="Cadastre seus produtos com fotos, SKU, preço promocional, estoque e variações."
                    action={<Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Cadastrar primeiro produto</Button>} />
                ) : filtered.length === 0 ? (
                  <Empty icon={Search} title="Nada encontrado" text="Nenhum produto corresponde aos filtros atuais." />
                ) : (
                  <Card className="divide-y divide-border overflow-hidden">
                    {grouped.map(([group, groupItems]) => (
                      <Fragment key={group}>
                        <div className="bg-bg2/60 px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                          {group} <span className="font-normal">({groupItems.length})</span>
                        </div>
                        {groupItems.map((it) => {
                          const idx = list.indexOf(it);
                          const Icon = KIND[it.kind].icon;
                          const thumb = it.images?.[0]?.url;
                          return (
                            <div key={it.id} className={cn('flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-bg2/40', !it.active && 'opacity-55')}>
                              <div className="flex flex-col">
                                <button disabled={!!query || catFilter !== 'all' || idx <= 0} onClick={() => move(it, -1)} className="text-muted hover:text-fg disabled:opacity-20" title="Subir"><ArrowUp className="h-3 w-3" /></button>
                                <button disabled={!!query || catFilter !== 'all' || idx >= list.length - 1} onClick={() => move(it, 1)} className="text-muted hover:text-fg disabled:opacity-20" title="Descer"><ArrowDown className="h-3 w-3" /></button>
                              </div>
                              <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-border bg-bg2">
                                {thumb ? <img src={mediaUrl(thumb)} alt={it.name} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-muted"><Icon className="h-4 w-4" /></div>}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[13px] font-medium">{it.name}</span>
                                  {it.featured && <Badge tone="amber"><Star className="h-2.5 w-2.5" />Destaque</Badge>}
                                  {it.sku && <Badge tone="neutral">SKU {it.sku}</Badge>}
                                  {it.variants?.length > 0 && <Badge tone="blue"><Layers className="h-2.5 w-2.5" />{it.variants.length} var.</Badge>}
                                  {it.track_stock && (
                                    <Badge tone={it.total_stock <= 0 ? 'red' : it.total_stock <= 5 ? 'amber' : 'green'}>
                                      Est: {it.total_stock}
                                    </Badge>
                                  )}
                                  {!it.active && <Badge tone="neutral">Inativo</Badge>}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
                                  {it.promo_price_label && it.price_label ? (
                                    <>
                                      <span className="text-muted line-through">{it.price_label}</span>
                                      <span className="font-semibold text-success">{it.promo_price_label}</span>
                                    </>
                                  ) : (
                                    <span className="font-medium text-primary">{it.price_label || 'Sob consulta'}</span>
                                  )}
                                  {it.images?.length > 0 && <span className="text-muted">· {it.images.length} foto(s)</span>}
                                </div>
                              </div>
                              <Switch checked={it.active} onChange={(v) => toggle(it, v)} />
                              <Button size="icon-sm" variant="ghost" title="Editar produto, fotos e variações" onClick={() => setEditing(it)}><Pencil className="h-3.5 w-3.5" /></Button>
                              <Button size="icon-sm" variant="ghost" title="Excluir" onClick={() => remove(it)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                            </div>
                          );
                        })}
                      </Fragment>
                    ))}
                  </Card>
                )}
              </div>

              <PreviewCard intro={activeRule?.content ?? DEFAULT_RULE.content ?? ''} refreshKey={previewKey} />
            </div>
          </>
        ) : (
          /* ABA CATÁLOGOS DIGITAIS */
          <div className="space-y-4">
            {!publicCatalogUrl('preview') && (
              <Card className="flex flex-wrap items-center gap-3 border-warn/30 bg-warn/[.06] p-3.5 text-xs">
                <Globe className="h-4 w-4 shrink-0 text-warn" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-fg">Modo prévia na extensão (sem domínio público configurado)</p>
                  <p className="text-muted">
                    O botão <b>Abrir</b> mostra uma prévia funcional da loja aqui no Chrome. Para enviar o link aos clientes no WhatsApp, publique a pasta <code className="rounded bg-bg2 px-1">dist-web/</code> em um domínio público e defina <code className="rounded bg-bg2 px-1">VITE_STORE_URL</code> no <code className="rounded bg-bg2 px-1">.env</code>.
                  </p>
                </div>
              </Card>
            )}
            {catalogs.length === 0 ? (
              <Empty
                icon={Store}
                title="Nenhum catálogo digital criado"
                text="Crie catálogos temáticos (ex.: Coleção Verão, Atacado, Promoção), personalize capa, preços específicos e compartilhe o link público no WhatsApp."
                action={<Button size="sm" variant="primary" onClick={() => setEditingCatalog('new')}><Plus className="h-3.5 w-3.5" />Criar primeiro catálogo</Button>}
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {catalogs.map((c) => {
                  const now = Date.now();
                  const scheduled = !!c.starts_at && new Date(c.starts_at).getTime() > now;
                  const expired = !!c.expires_at && new Date(c.expires_at).getTime() < now;
                  const pubUrl = publicCatalogUrl(c.slug);
                  const openUrl = openCatalogUrl(c.slug);
                  const badgeTone = !c.published || expired ? 'neutral' : scheduled ? 'amber' : 'green';
                  const badgeLabel = !c.published ? 'Rascunho' : expired ? 'Expirado' : scheduled ? 'Agendado' : 'Publicado';
                  return (
                    <Card key={c.id} className="flex flex-col overflow-hidden">
                      <a
                        href={openUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={pubUrl ? `Abrir loja na web: ${pubUrl}` : 'Abrir prévia da loja na extensão'}
                        className="group relative block h-32 w-full overflow-hidden"
                        style={{ backgroundColor: c.theme_color || '#16A34A' }}
                      >
                        {c.cover_url && <img src={mediaUrl(c.cover_url)} alt={c.name} className="h-full w-full object-cover opacity-75 transition-transform duration-300 group-hover:scale-105" />}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                        <div className="absolute left-3 top-3 flex gap-1.5">
                          <Badge tone={badgeTone}>{badgeLabel}</Badge>
                        </div>
                        <div className="absolute bottom-2.5 left-3 right-3 text-white">
                          <p className="truncate text-sm font-bold">{c.name}</p>
                          <p className="flex items-center gap-1 truncate text-[11px] text-white/85 group-hover:underline">
                            <span className="truncate">{pubUrl ?? `/c/${c.slug}`}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </p>
                        </div>
                      </a>

                      <div className="flex flex-1 flex-col space-y-3 p-3.5 text-xs">
                        {c.description && <p className="line-clamp-2 text-muted">{c.description}</p>}
                        <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-bg2 p-2 text-center">
                          <div><p className="text-[10px] text-muted">Produtos</p><p className="font-semibold">{c.item_count}</p></div>
                          <div><p className="text-[10px] text-muted">Acessos</p><p className="font-semibold">{c.views_count}</p></div>
                          <div><p className="text-[10px] text-muted">Pedidos</p><p className="font-semibold text-success">{c.order_count}</p></div>
                        </div>
                        {(c.starts_at || c.expires_at) && (
                          <p className="flex items-center gap-1.5 text-[11px] text-muted">
                            <Calendar className="h-3.5 w-3.5 shrink-0" />
                            {c.starts_at && c.expires_at
                              ? `Período: ${new Date(c.starts_at).toLocaleDateString('pt-BR')} até ${new Date(c.expires_at).toLocaleDateString('pt-BR')}`
                              : c.starts_at
                                ? `A partir de: ${new Date(c.starts_at).toLocaleDateString('pt-BR')}`
                                : `Válido até: ${new Date(c.expires_at!).toLocaleDateString('pt-BR')}`}
                          </p>
                        )}
                        <div className="flex items-center justify-between border-t border-border pt-2.5">
                          <span className="text-[11px] text-muted">Publicar loja</span>
                          <Switch checked={c.published} onChange={(v) => togglePublish(c, v)} />
                        </div>
                        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                          <Button size="sm" variant="primary" className="flex-1" onClick={() => setItemsCatalogId(c.id)}>
                            <Package className="h-3.5 w-3.5" />Produtos ({c.item_count})
                          </Button>
                          <Button size="sm" variant="outline" title="Copiar link público" onClick={() => copyLink(c.slug)}>
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <a
                            href={openUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={pubUrl ? `Abrir loja na web: ${pubUrl}` : 'Abrir prévia da loja na extensão'}
                            className="inline-flex h-7 items-center justify-center rounded-md border border-border px-2 text-xs text-fg hover:bg-bg2"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                          <Button size="sm" variant="ghost" title="Editar configurações e capa" onClick={() => setEditingCatalog(c)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="sm" variant="ghost" title="Excluir" onClick={() => removeCatalog(c)}>
                            <Trash2 className="h-3.5 w-3.5 text-danger" />
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {editing && (
        <ProductEditorModal
          initial={editing === 'new' ? undefined : editing}
          categories={categories}
          onClose={() => setEditing(undefined)}
          onSaved={(saved) => { replace(saved); }}
        />
      )}

      {editingCatalog && (
        <DigitalCatalogModal
          initial={editingCatalog === 'new' ? undefined : editingCatalog}
          templates={templates}
          team={team}
          onClose={() => setEditingCatalog(undefined)}
          onSaved={(saved) => {
            setCatalogs((cur) => {
              const exists = cur.some((x) => x.id === saved.id);
              return exists ? cur.map((x) => (x.id === saved.id ? saved : x)) : [saved, ...cur];
            });
            setPreviewKey((k) => k + 1);
            setEditingCatalog(undefined);
          }}
        />
      )}

      {itemsCatalogId && (
        <CatalogItemsModal
          catalogId={itemsCatalogId}
          allProducts={list}
          onClose={() => setItemsCatalogId(null)}
          onSaved={(upd) => {
            setCatalogs((cur) => cur.map((x) => (x.id === upd.id ? upd : x)));
            setItemsCatalogId(null);
          }}
        />
      )}
    </div>
  );
}

function PreviewCard({ intro, refreshKey }: { intro: string; refreshKey: number }) {
  const [msgs, setMsgs] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    setErr('');
    api<{ messages: string[] }>('previewCatalog', { intro })
      .then((r) => alive && setMsgs(r.messages))
      .catch((e) => alive && setErr((e as Error).message));
    return () => { alive = false; };
  }, [intro, refreshKey]);

  return (
    <Card className="h-fit space-y-2.5 p-3.5 lg:sticky lg:top-16">
      <SectionTitle>Prévia no WhatsApp</SectionTitle>
      {err ? (
        <p className="text-xs text-danger">{err}</p>
      ) : msgs?.length === 0 ? (
        <p className="text-xs text-muted">Publique um catálogo digital vigente ou ative pelo menos um produto para visualizar a mensagem.</p>
      ) : msgs === null ? (
        <p className="flex items-center gap-1.5 text-xs text-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Montando prévia…</p>
      ) : (
        <div className="space-y-2">
          {msgs.map((m, i) => (
            <div key={i} className="whitespace-pre-wrap break-words rounded-lg rounded-tl-none border border-success/20 bg-success/[.08] p-2.5 text-xs leading-relaxed">
              {m}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function ProductEditorModal({
  initial, categories, onClose, onSaved,
}: {
  initial?: RCatalogItem;
  categories: string[];
  onClose: () => void;
  onSaved: (it: RCatalogItem) => void;
}) {
  const { run, toast } = useFeedback();
  const [item, setItem] = useState<RCatalogItem | undefined>(initial);
  const [kind, setKind] = useState<RCatalogKind>(initial?.kind ?? 'product');
  const [sku, setSku] = useState(initial?.sku ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [price, setPrice] = useState(initial ? priceInput(initial.price_cents) : '');
  const [promoPrice, setPromoPrice] = useState(initial ? priceInput(initial.promo_price_cents) : '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [trackStock, setTrackStock] = useState(initial?.track_stock ?? false);
  const [stockQty, setStockQty] = useState(String(initial?.stock_quantity ?? 0));
  const [featured, setFeatured] = useState(initial?.featured ?? false);
  const [active, setActive] = useState(initial?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Nova variação inline
  const [vSize, setVSize] = useState('');
  const [vColor, setVColor] = useState('');
  const [vModel, setVModel] = useState('');
  const [vSku, setVSku] = useState('');
  const [vPrice, setVPrice] = useState('');
  const [vStock, setVStock] = useState('0');

  const parsedPrice = parsePrice(price);
  const parsedPromo = parsePrice(promoPrice);
  const invalidPrice = parsedPrice === undefined;
  const invalidPromo = parsedPromo === undefined || (parsedPrice != null && parsedPromo != null && parsedPromo >= parsedPrice);

  const saveBase = async (closeAfter: boolean) => {
    if (!name.trim() || invalidPrice || invalidPromo) return;
    setBusy(true);
    try {
      const payload: RCatalogItemInput = {
        kind,
        sku: sku.trim(),
        name: name.trim(),
        category: category.trim(),
        description: description.trim(),
        price_cents: parsedPrice,
        promo_price_cents: parsedPromo,
        track_stock: trackStock,
        stock_quantity: Math.max(0, Number(stockQty) || 0),
        featured,
        active,
      };
      const saved = item
        ? await api<RCatalogItem>('updateCatalogItem', { ...payload, id: item.id })
        : await api<RCatalogItem>('createCatalogItem', payload);
      setItem(saved);
      onSaved(saved);
      toast(item ? 'Produto atualizado' : 'Produto criado! Agora você já pode anexar fotos e variações.');
      if (closeAfter) onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!item || !files?.length) return;
    setUploading(true);
    try {
      let curImgs = [...(item.images ?? [])];
      for (const file of Array.from(files)) {
        const dataUrl = await fileToDataUrl(file);
        const img = await api<RCatalogItem['images'][number]>('uploadProductImage', {
          product_id: item.id,
          data_url: dataUrl,
          filename: file.name,
          alt_text: item.name,
        });
        curImgs = [...curImgs, img];
      }
      const next = { ...item, images: curImgs };
      setItem(next);
      onSaved(next);
      toast('Imagem(ns) enviada(s)!');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const deleteImg = (imageId: string) => run(async () => {
    if (!item) return;
    await api('deleteProductImage', { product_id: item.id, image_id: imageId });
    const next = { ...item, images: item.images.filter((x) => x.id !== imageId) };
    setItem(next);
    onSaved(next);
  }, 'Imagem removida');

  const addVariant = () => run(async () => {
    if (!item) return;
    const pOv = parsePrice(vPrice);
    if (pOv === undefined) throw new Error('Preço da variação inválido');
    const created = await api<RCatalogItem['variants'][number]>('createProductVariant', {
      product_id: item.id,
      sku: vSku.trim(),
      size: vSize.trim(),
      color: vColor.trim(),
      model: vModel.trim(),
      price_override_cents: pOv,
      stock_quantity: Math.max(0, Number(vStock) || 0),
      active: true,
    });
    const nextVars = [...(item.variants ?? []), created];
    const next = { ...item, variants: nextVars, total_stock: nextVars.reduce((s, x) => s + (x.active ? x.stock_quantity : 0), 0) };
    setItem(next);
    onSaved(next);
    setVSize(''); setVColor(''); setVModel(''); setVSku(''); setVPrice(''); setVStock('0');
  }, 'Variação adicionada');

  const deleteVariant = (variantId: string) => run(async () => {
    if (!item) return;
    await api('deleteProductVariant', { product_id: item.id, variant_id: variantId });
    const nextVars = item.variants.filter((x) => x.id !== variantId);
    const next = { ...item, variants: nextVars, total_stock: nextVars.length ? nextVars.reduce((s, x) => s + (x.active ? x.stock_quantity : 0), 0) : item.stock_quantity };
    setItem(next);
    onSaved(next);
  }, 'Variação removida');

  return (
    <Modal open onClose={onClose} title={item ? `Editar produto: ${item.name}` : 'Novo produto'} width={720}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tipo">
            <div className="flex gap-2">
              {(['product', 'service'] as RCatalogKind[]).map((k) => {
                const Icon = KIND[k].icon;
                return (
                  <button key={k} type="button" onClick={() => setKind(k)}
                    className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-md border py-1.5 text-xs',
                      kind === k ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted hover:text-fg')}>
                    <Icon className="h-3.5 w-3.5" />{KIND[k].label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="SKU (código interno)"><Input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={64} placeholder="Ex.: CAM-001" /></Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome *"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={CATALOG_LIMITS.name} placeholder="Ex.: Camiseta Básica Algodão" autoFocus /></Field>
          <Field label="Categoria">
            <Input list="catalog-categories" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={CATALOG_LIMITS.category} placeholder="Ex.: Camisetas, Calçados…" />
            <datalist id="catalog-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Preço normal (R$)" hint={invalidPrice ? 'Use algo como 79,90' : undefined}>
            <Input value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex.: 79,90" inputMode="decimal" />
          </Field>
          <Field label="Preço promocional (R$)" hint={invalidPromo ? 'Deve ser menor que o preço normal' : undefined}>
            <Input value={promoPrice} onChange={(e) => setPromoPrice(e.target.value)} placeholder="Opcional (ex.: 59,90)" inputMode="decimal" />
          </Field>
        </div>

        <Field label="Descrição">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={CATALOG_LIMITS.description} rows={2} placeholder="Detalhes, tecido, dimensões, prazo…" />
        </Field>

        <div className="grid gap-3 rounded-lg border border-border bg-bg2 p-3 sm:grid-cols-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span>Controlar estoque</span>
            <Switch checked={trackStock} onChange={setTrackStock} />
          </div>
          <Field label="Estoque (sem variação)">
            <Input type="number" min={0} disabled={!trackStock || (item?.variants?.length ?? 0) > 0} value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
          </Field>
          <div className="flex flex-col justify-center gap-2 text-xs">
            <div className="flex items-center justify-between"><span>Em destaque</span><Switch checked={featured} onChange={setFeatured} /></div>
            <div className="flex items-center justify-between"><span>Ativo</span><Switch checked={active} onChange={setActive} /></div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          {!item ? (
            <Button size="sm" variant="primary" loading={busy} disabled={!name.trim() || invalidPrice || invalidPromo} onClick={() => saveBase(false)}>
              Salvar e adicionar fotos/variações
            </Button>
          ) : (
            <Button size="sm" variant="primary" loading={busy} disabled={!name.trim() || invalidPrice || invalidPromo} onClick={() => saveBase(true)}>
              Salvar alterações
            </Button>
          )}
        </div>

        {/* Seção de Imagens e Variações (habilitada após criar o produto) */}
        {item && (
          <>
            <div className="space-y-2.5 border-t border-border pt-4">
              <div className="flex items-center justify-between">
                <p className="flex items-center gap-1.5 text-xs font-semibold"><ImagePlus className="h-3.5 w-3.5 text-primary" />Fotos do produto ({item.images?.length ?? 0}/10)</p>
                <label className="cursor-pointer">
                  <Button size="sm" variant="outline" loading={uploading} onClick={(e) => (e.currentTarget.nextSibling as HTMLInputElement).click()}>
                    <Upload className="h-3.5 w-3.5" />Enviar imagens
                  </Button>
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { void handleUploadFiles(e.target.files); e.target.value = ''; }} />
                </label>
              </div>
              {item.images?.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {item.images.map((img) => (
                    <div key={img.id} className="group relative h-20 w-20 overflow-hidden rounded-lg border border-border bg-bg2">
                      <img src={mediaUrl(img.url)} alt={img.alt_text} className="h-full w-full object-cover" />
                      <button type="button" onClick={() => deleteImg(img.id)} className="absolute right-1 top-1 rounded bg-black/70 p-1 text-white opacity-0 transition group-hover:opacity-100" title="Remover foto">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted">Nenhuma imagem anexada ainda (JPEG, PNG ou WebP até 5 MB).</p>
              )}
            </div>

            <div className="space-y-2.5 border-t border-border pt-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold"><Layers className="h-3.5 w-3.5 text-primary" />Variações (tamanho, cor, modelo)</p>
              {item.variants?.length > 0 && (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {item.variants.map((v) => (
                    <div key={v.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-medium">{v.label}</span>
                        {v.sku && <span className="ml-2 text-muted">SKU: {v.sku}</span>}
                        {v.price_override_label && <span className="ml-2 text-primary">{v.price_override_label}</span>}
                        {trackStock && <span className="ml-2 text-muted">Est: {v.stock_quantity}</span>}
                      </div>
                      <Button size="icon-sm" variant="ghost" onClick={() => deleteVariant(v.id)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid gap-2 rounded-lg border border-border bg-bg2 p-2.5 sm:grid-cols-6">
                <Input value={vSize} onChange={(e) => setVSize(e.target.value)} placeholder="Tamanho (P/M/G)" />
                <Input value={vColor} onChange={(e) => setVColor(e.target.value)} placeholder="Cor (Preto)" />
                <Input value={vModel} onChange={(e) => setVModel(e.target.value)} placeholder="Modelo" />
                <Input value={vSku} onChange={(e) => setVSku(e.target.value)} placeholder="SKU var." />
                <Input value={vPrice} onChange={(e) => setVPrice(e.target.value)} placeholder="Preço (opc.)" />
                <div className="flex gap-1">
                  <Input type="number" min={0} value={vStock} onChange={(e) => setVStock(e.target.value)} placeholder="Est." title="Estoque da variação" />
                  <Button size="sm" variant="primary" disabled={!vSize.trim() && !vColor.trim() && !vModel.trim()} onClick={addVariant}><Plus className="h-3.5 w-3.5" /></Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function DigitalCatalogModal({
  initial, templates, team, onClose, onSaved,
}: {
  initial?: RDigitalCatalog;
  templates: RTemplate[];
  team: WaUser[];
  onClose: () => void;
  onSaved: (c: RDigitalCatalog) => void;
}) {
  const { toast } = useFeedback();
  const [name, setName] = useState(initial?.name ?? '');
  const [slug, setSlug] = useState(initial?.slug ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [themeColor, setThemeColor] = useState(initial?.theme_color ?? '#16A34A');
  const [whatsappPhone, setWhatsappPhone] = useState(initial?.whatsapp_phone ?? '');
  const [startsAt, setStartsAt] = useState(initial?.starts_at ? initial.starts_at.slice(0, 10) : '');
  const [expiresAt, setExpiresAt] = useState(initial?.expires_at ? initial.expires_at.slice(0, 10) : '');
  const [published, setPublished] = useState(initial?.published ?? true);
  const [confirmTpl, setConfirmTpl] = useState(initial?.confirm_template_id ?? '');
  const [statusTpl, setStatusTpl] = useState(initial?.status_template_id ?? '');
  const [defaultOp, setDefaultOp] = useState(initial?.default_operator_id ?? '');
  const [autoTask, setAutoTask] = useState(initial?.auto_create_task ?? true);
  const [autoNotify, setAutoNotify] = useState(initial?.auto_notify_whatsapp ?? true);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const invalidDateRange = !!startsAt && !!expiresAt && expiresAt < startsAt;

  const save = async () => {
    if (!name.trim() || invalidDateRange) return;
    setBusy(true);
    try {
      const payload: RDigitalCatalogInput = {
        name: name.trim(),
        slug: slug.trim() || undefined,
        description: description.trim(),
        theme_color: themeColor,
        whatsapp_phone: whatsappPhone.trim(),
        starts_at: startsAt ? new Date(`${startsAt}T00:00:00`).toISOString() : null,
        expires_at: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
        published,
        confirm_template_id: confirmTpl || null,
        status_template_id: statusTpl || null,
        default_operator_id: defaultOp || null,
        auto_create_task: autoTask,
        auto_notify_whatsapp: autoNotify,
      };
      let saved = initial
        ? await api<RDigitalCatalog>('updateDigitalCatalog', { ...payload, id: initial.id })
        : await api<RDigitalCatalog>('createDigitalCatalog', payload);
      if (coverFile) {
        const dataUrl = await fileToDataUrl(coverFile);
        saved = await api<RDigitalCatalog>('uploadCatalogCover', { id: saved.id, data_url: dataUrl, filename: coverFile.name });
      }
      toast(initial ? 'Catálogo atualizado' : 'Catálogo digital criado!');
      onSaved(saved);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={initial ? `Editar catálogo: ${initial.name}` : 'Novo catálogo digital'} width={720}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nome do catálogo *"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Coleção Verão 2026" autoFocus /></Field>
          <Field label="Link exclusivo (slug)" hint="Deixe vazio para gerar automaticamente"><Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="colecao-verao-2026" /></Field>
        </div>
        <Field label="Descrição"><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Texto exibido no topo da loja pública…" /></Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cor principal">
            <div className="flex items-center gap-2">
              <input type="color" value={themeColor} onChange={(e) => setThemeColor(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent" />
              <Input value={themeColor} onChange={(e) => setThemeColor(e.target.value)} />
            </div>
          </Field>
          <Field label="WhatsApp da loja (botão contato)"><Input value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} placeholder="5511999998888" /></Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Início da validade (opcional)" hint="Se preenchido, o catálogo só vale a partir desta data">
            <Input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} />
          </Field>
          <Field label="Fim da validade (opcional)" hint={invalidDateRange ? 'Deve ser igual ou posterior à data inicial' : 'Após esta data, deixa de ser enviado no WhatsApp'}>
            <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </Field>
        </div>

        <Field label="Imagem de capa (opcional)">
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setCoverFile(e.target.files?.[0] ?? null)} className="text-xs text-muted" />
        </Field>

        <div className="grid gap-3 rounded-lg border border-border bg-bg2 p-3 sm:grid-cols-3">
          <Field label="Template de confirmação">
            <Select value={confirmTpl} onChange={(e) => setConfirmTpl(e.target.value)}>
              <option value="">Padrão do sistema</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Template de mudança de status">
            <Select value={statusTpl} onChange={(e) => setStatusTpl(e.target.value)}>
              <option value="">Padrão do sistema</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Operador padrão dos pedidos">
            <Select value={defaultOp} onChange={(e) => setDefaultOp(e.target.value)}>
              <option value="">Sem atribuição automática</option>
              {team.filter((u) => u.active).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          </Field>
        </div>

        <div className="grid gap-2 rounded-lg border border-border bg-bg2 p-3 text-xs sm:grid-cols-3">
          <div className="flex items-center justify-between gap-2"><span>Publicar imediatamente</span><Switch checked={published} onChange={setPublished} /></div>
          <div className="flex items-center justify-between gap-2"><span>Criar tarefa ao receber pedido</span><Switch checked={autoTask} onChange={setAutoTask} /></div>
          <div className="flex items-center justify-between gap-2"><span>Enviar confirmação WhatsApp</span><Switch checked={autoNotify} onChange={setAutoNotify} /></div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={busy} disabled={!name.trim() || invalidDateRange} onClick={save}>{initial ? 'Salvar' : 'Criar catálogo'}</Button>
        </div>
      </div>
    </Modal>
  );
}

function CatalogItemsModal({
  catalogId, allProducts, onClose, onSaved,
}: {
  catalogId: string;
  allProducts: RCatalogItem[];
  onClose: () => void;
  onSaved: (c: RDigitalCatalog) => void;
}) {
  const { toast } = useFeedback();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [catalogName, setCatalogName] = useState('');
  const [rows, setRows] = useState<{ product_id: string; custom_price: string; custom_promo: string; featured: boolean; active: boolean }[]>([]);

  useEffect(() => {
    api<RDigitalCatalog>('getDigitalCatalog', { id: catalogId })
      .then((c) => {
        setCatalogName(c.name);
        setRows((c.items ?? []).map((it) => ({
          product_id: it.product_id,
          custom_price: priceInput(it.custom_price_cents),
          custom_promo: priceInput(it.custom_promo_price_cents),
          featured: it.featured,
          active: it.active,
        })));
      })
      .catch((e) => toast((e as Error).message, 'error'))
      .finally(() => setLoading(false));
  }, [catalogId, toast]);

  const byId = useMemo(() => new Map(allProducts.map((p) => [p.id, p])), [allProducts]);
  const selectedIds = useMemo(() => new Set(rows.map((r) => r.product_id)), [rows]);

  const toggleProduct = (pid: string) => {
    setRows((cur) => cur.some((r) => r.product_id === pid)
      ? cur.filter((r) => r.product_id !== pid)
      : [...cur, { product_id: pid, custom_price: '', custom_promo: '', featured: false, active: true }]);
  };

  const move = (idx: number, dir: -1 | 1) => {
    setRows((cur) => {
      const next = [...cur];
      const to = idx + dir;
      if (to < 0 || to >= next.length) return cur;
      [next[idx], next[to]] = [next[to], next[idx]];
      return next;
    });
  };

  const save = async () => {
    setBusy(true);
    try {
      const items: RDigitalCatalogItemInput[] = rows.map((r) => {
        const cp = parsePrice(r.custom_price);
        const cpp = parsePrice(r.custom_promo);
        if (cp === undefined || cpp === undefined) throw new Error('Confira os preços personalizados informados.');
        return { product_id: r.product_id, custom_price_cents: cp, custom_promo_price_cents: cpp, featured: r.featured, active: r.active };
      });
      const upd = await api<RDigitalCatalog>('setDigitalCatalogItems', { id: catalogId, items });
      toast('Produtos do catálogo salvos!');
      onSaved(upd);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Produtos do catálogo: ${catalogName}`} width={760}>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold">Selecionados neste catálogo ({rows.length}) — ordene ou defina preço específico</p>
            {rows.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted">Selecione produtos na lista abaixo.</p>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {rows.map((r, i) => {
                  const p = byId.get(r.product_id);
                  if (!p) return null;
                  return (
                    <div key={r.product_id} className="grid items-center gap-2 p-2.5 text-xs sm:grid-cols-[auto_1fr_110px_110px_auto]">
                      <div className="flex flex-col">
                        <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="text-muted hover:text-fg disabled:opacity-20"><ArrowUp className="h-3 w-3" /></button>
                        <button type="button" disabled={i === rows.length - 1} onClick={() => move(i, 1)} className="text-muted hover:text-fg disabled:opacity-20"><ArrowDown className="h-3 w-3" /></button>
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{p.name}</p>
                        <p className="text-[11px] text-muted">Base: {p.price_label || 'Sob consulta'}</p>
                      </div>
                      <Input value={r.custom_price} onChange={(e) => setRows((cur) => cur.map((x, idx) => idx === i ? { ...x, custom_price: e.target.value } : x))} placeholder="Preço cat." />
                      <Input value={r.custom_promo} onChange={(e) => setRows((cur) => cur.map((x, idx) => idx === i ? { ...x, custom_promo: e.target.value } : x))} placeholder="Promo cat." />
                      <div className="flex items-center gap-1.5">
                        <button type="button" title="Destaque neste catálogo" onClick={() => setRows((cur) => cur.map((x, idx) => idx === i ? { ...x, featured: !x.featured } : x))} className={cn('rounded p-1', r.featured ? 'text-warn' : 'text-muted hover:text-fg')}>
                          <Sparkles className="h-3.5 w-3.5" />
                        </button>
                        <Button size="icon-sm" variant="ghost" onClick={() => toggleProduct(r.product_id)}><Trash2 className="h-3.5 w-3.5 text-danger" /></Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-border pt-3">
            <p className="text-xs font-semibold">Adicionar produtos disponíveis</p>
            <div className="grid max-h-48 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {allProducts.filter((p) => !selectedIds.has(p.id)).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleProduct(p.id)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-bg2 px-3 py-2 text-left text-xs hover:border-primary"
                >
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="shrink-0 text-primary">+ {p.price_label || 'Add'}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-3">
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button variant="primary" loading={busy} onClick={save}><Globe className="h-3.5 w-3.5" />Salvar produtos no catálogo</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function itemInput(it: RCatalogItem): RCatalogItemInput {
  return {
    kind: it.kind, sku: it.sku, name: it.name, description: it.description, category: it.category,
    price_cents: it.price_cents, promo_price_cents: it.promo_price_cents,
    track_stock: it.track_stock, stock_quantity: it.stock_quantity, featured: it.featured, active: it.active,
  };
}

function groupByCategory(items: RCatalogItem[]): [string, RCatalogItem[]][] {
  const groups = new Map<string, RCatalogItem[]>();
  for (const it of items) {
    const key = it.category || (it.kind === 'service' ? 'Serviços' : 'Produtos');
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  return [...groups.entries()];
}
