import { useEffect, useMemo, useState } from 'react';
import {
  ShoppingCart, Search, Plus, Minus, Trash2, CheckCircle2, Package, Sparkles, ChevronLeft, ChevronRight,
  X, MessageCircle, MapPin, Store, CreditCard, AlertCircle, Loader2, Tag, Clock,
} from 'lucide-react';
import {
  mediaUrl,
  type RDigitalCatalog, type RDigitalCatalogItem, type ROrder, type ROrderDeliveryType, type RProductVariant,
} from '@/core';
import { publicStoreApi, StorefrontError } from '@/web/public-store-api';

interface CartEntry {
  key: string;
  productId: string;
  variantId?: string;
  productName: string;
  variantLabel?: string;
  imageUrl?: string;
  unitPriceCents: number;
  maxStock: number | null;
  quantity: number;
}

const fmtBRL = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const PAYMENT_OPTIONS = [
  { value: 'pix', label: 'Pix' },
  { value: 'credit_card', label: 'Cartão de crédito' },
  { value: 'debit_card', label: 'Cartão de débito' },
  { value: 'cash', label: 'Dinheiro' },
  { value: 'boleto', label: 'Boleto' },
  { value: 'transfer', label: 'Transferência' },
  { value: 'other', label: 'A combinar' },
];

function effectiveUnitCents(ci: RDigitalCatalogItem, variant?: RProductVariant | null): number {
  if (variant && variant.price_override_cents != null) return variant.price_override_cents;
  if (ci.effective_promo_cents != null) return ci.effective_promo_cents;
  if (ci.effective_price_cents != null) return ci.effective_price_cents;
  return 0;
}

function formatPhoneInput(raw: string) {
  let d = raw.replace(/\D/g, '');
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length <= 2) return d;
  const cut = d.length === 11 ? 7 : 6;
  const head = `(${d.slice(0, 2)}) ${d.slice(2, cut)}`;
  return d.length > cut ? `${head}-${d.slice(cut)}` : head;
}

function newIdemKey() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `ord-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function Storefront({ slug }: { slug: string }) {
  const [catalog, setCatalog] = useState<RDigitalCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status?: number; message: string } | null>(null);

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [onlyFeatured, setOnlyFeatured] = useState(false);

  const [selected, setSelected] = useState<RDigitalCatalogItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [confirmed, setConfirmed] = useState<ROrder | null>(null);

  const storageKey = `wa_store_cart:${slug}`;
  const [cart, setCart] = useState<CartEntry[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as CartEntry[]) : [];
    } catch { return []; }
  });

  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(cart)); } catch { /* ignore */ }
  }, [cart, storageKey]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    publicStoreApi.getCatalog(slug)
      .then((c) => {
        if (!alive) return;
        setCatalog(c);
        document.title = `${c.name} — Catálogo Digital`;
      })
      .catch((e) => {
        if (!alive) return;
        const se = e as StorefrontError;
        setError({ status: se.status, message: se.message || 'Não foi possível carregar este catálogo.' });
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [slug]);

  const items = catalog?.items ?? [];
  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const ci of items) if (ci.product.category) set.add(ci.product.category);
    return [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [items]);

  const hasFeatured = useMemo(() => items.some((ci) => ci.featured), [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((ci) => {
      if (onlyFeatured && !ci.featured) return false;
      if (category !== 'all' && ci.product.category !== category) return false;
      if (!q) return true;
      return `${ci.product.name} ${ci.product.description} ${ci.product.category} ${ci.product.sku}`.toLowerCase().includes(q);
    });
  }, [items, query, category, onlyFeatured]);

  const cartCount = useMemo(() => cart.reduce((s, c) => s + c.quantity, 0), [cart]);
  const cartTotal = useMemo(() => cart.reduce((s, c) => s + c.unitPriceCents * c.quantity, 0), [cart]);

  const addToCart = (ci: RDigitalCatalogItem, variant: RProductVariant | null, qty: number) => {
    const key = `${ci.product_id}:${variant?.id ?? ''}`;
    const maxStock = ci.product.track_stock ? (variant ? variant.stock_quantity : ci.product.stock_quantity) : null;
    if (maxStock !== null && maxStock <= 0) return;

    setCart((cur) => {
      const idx = cur.findIndex((x) => x.key === key);
      if (idx >= 0) {
        const nextQty = Math.min(maxStock ?? 9999, cur[idx].quantity + qty);
        return cur.map((x, i) => (i === idx ? { ...x, quantity: nextQty } : x));
      }
      return [
        ...cur,
        {
          key,
          productId: ci.product_id,
          variantId: variant?.id,
          productName: ci.product.name,
          variantLabel: variant?.label,
          imageUrl: ci.product.images[0]?.url,
          unitPriceCents: effectiveUnitCents(ci, variant),
          maxStock,
          quantity: Math.min(maxStock ?? 9999, Math.max(1, qty)),
        },
      ];
    });
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((cur) => cur.flatMap((x) => {
      if (x.key !== key) return [x];
      const next = x.quantity + delta;
      if (next <= 0) return [];
      return [{ ...x, quantity: x.maxStock != null ? Math.min(x.maxStock, next) : next }];
    }));
  };

  const removeFromCart = (key: string) => setCart((cur) => cur.filter((x) => x.key !== key));

  const accent = catalog?.theme_color || '#16A34A';

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-slate-700">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
          <p className="text-sm font-medium">Carregando catálogo…</p>
        </div>
      </div>
    );
  }

  if (error || !catalog) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 p-6 text-slate-800">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-12 w-12 text-amber-500" />
          <h1 className="mt-4 text-lg font-bold">{error?.status === 410 ? 'Catálogo expirado' : 'Catálogo indisponível'}</h1>
          <p className="mt-2 text-sm text-slate-600">{error?.message || 'Este link não está ativo no momento.'}</p>
        </div>
      </div>
    );
  }

  if (confirmed) {
    const waHref = catalog.whatsapp_phone
      ? `https://wa.me/${catalog.whatsapp_phone}?text=${encodeURIComponent(`Olá! Acabei de fazer o pedido ${confirmed.code} no catálogo ${catalog.name}. Total: ${confirmed.total_label}`)}`
      : '';
    return (
      <div className="h-full overflow-y-auto bg-slate-50 px-4 py-10 text-slate-900">
        <div className="mx-auto max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="mt-4 text-center text-xl font-bold">Pedido recebido!</h1>
          <p className="mt-1 text-center text-sm text-slate-600">
            Código do pedido: <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-900">{confirmed.code}</span>
          </p>
          <p className="mt-2 text-center text-xs text-slate-500">
            Enviaremos a confirmação e as atualizações para o seu WhatsApp.
          </p>

          <div className="mt-6 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            {confirmed.items.map((it) => (
              <div key={it.id} className="flex justify-between gap-3">
                <span className="text-slate-700">
                  <b>{it.quantity}x</b> {it.product_name}{it.variant_label ? ` (${it.variant_label})` : ''}
                </span>
                <span className="shrink-0 font-medium">{it.total_label}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold">
              <span>Total</span>
              <span style={{ color: accent }}>{confirmed.total_label}</span>
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-2.5">
            {waHref && (
              <a
                href={waHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-11 items-center justify-center gap-2 rounded-xl font-semibold text-white shadow-sm transition hover:opacity-95"
                style={{ backgroundColor: accent }}
              >
                <MessageCircle className="h-4 w-4" />
                Acompanhar no WhatsApp
              </a>
            )}
            <button
              type="button"
              onClick={() => setConfirmed(null)}
              className="h-11 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Voltar ao catálogo
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50 text-slate-900">
      {/* Banner / Capa */}
      <header className="relative overflow-hidden text-white" style={{ backgroundColor: accent }}>
        {catalog.cover_url && (
          <img
            src={mediaUrl(catalog.cover_url)}
            alt={catalog.name}
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
        )}
        <div className="relative mx-auto max-w-6xl bg-gradient-to-t from-black/55 via-black/25 to-transparent px-4 py-8 sm:px-6 sm:py-12">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur">
                <Store className="h-3.5 w-3.5" /> Catálogo Digital
              </span>
              <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-4xl">{catalog.name}</h1>
              {catalog.description && (
                <p className="mt-2 text-sm leading-relaxed text-white/90 sm:text-base">{catalog.description}</p>
              )}
              {catalog.expires_at && (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-black/30 px-2.5 py-1 text-xs">
                  <Clock className="h-3.5 w-3.5" /> Válido até {new Date(catalog.expires_at).toLocaleDateString('pt-BR')}
                </p>
              )}
            </div>
            {catalog.whatsapp_phone && (
              <a
                href={`https://wa.me/${catalog.whatsapp_phone}?text=${encodeURIComponent(`Olá! Estou vendo o catálogo ${catalog.name}.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-semibold text-slate-900 shadow-sm transition hover:bg-slate-100"
              >
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                Falar no WhatsApp
              </a>
            )}
          </div>
        </div>
      </header>

      {/* Barra sticky de busca e categorias */}
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-6xl space-y-2.5 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar produto, código ou categoria…"
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:bg-white"
              />
            </div>
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="relative inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white shadow-sm transition hover:opacity-95"
              style={{ backgroundColor: accent }}
            >
              <ShoppingCart className="h-4 w-4" />
              <span className="hidden sm:inline">Carrinho</span>
              <span className="rounded-full bg-black/20 px-2 py-0.5 text-xs">{cartCount}</span>
            </button>
          </div>

          {(categories.length > 0 || hasFeatured) && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <FilterPill active={category === 'all' && !onlyFeatured} accent={accent} onClick={() => { setCategory('all'); setOnlyFeatured(false); }}>
                Todos ({items.length})
              </FilterPill>
              {hasFeatured && (
                <FilterPill active={onlyFeatured} accent={accent} onClick={() => setOnlyFeatured((v) => !v)}>
                  <Sparkles className="h-3.5 w-3.5" /> Destaques
                </FilterPill>
              )}
              {categories.map((cat) => (
                <FilterPill key={cat} active={category === cat} accent={accent} onClick={() => setCategory(cat)}>
                  {cat}
                </FilterPill>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Grid de produtos */}
      <main className="mx-auto max-w-6xl px-4 pb-28 pt-5 sm:px-6">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center">
            <Package className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-700">Nenhum produto encontrado</p>
            <p className="mt-1 text-xs text-slate-500">Tente limpar a busca ou escolher outra categoria.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {filtered.map((ci) => {
              const p = ci.product;
              const img = p.images[0]?.url;
              const hasVariants = p.variants.length > 0;
              const outOfStock = p.track_stock && p.total_stock <= 0;
              const unit = effectiveUnitCents(ci, null);
              const hasPromo = ci.effective_promo_cents != null && ci.effective_price_cents != null && ci.effective_promo_cents < ci.effective_price_cents;
              const discountPct = hasPromo ? Math.round((1 - ci.effective_promo_cents! / ci.effective_price_cents!) * 100) : 0;

              return (
                <div
                  key={ci.product_id}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md"
                >
                  <button
                    type="button"
                    onClick={() => setSelected(ci)}
                    className="relative aspect-square w-full overflow-hidden bg-slate-100 text-left"
                  >
                    {img ? (
                      <img src={mediaUrl(img)} alt={p.name} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-slate-300">
                        <Package className="h-12 w-12" />
                      </div>
                    )}
                    <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                      {ci.featured && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-slate-900 shadow-sm">
                          <Sparkles className="h-2.5 w-2.5" /> Destaque
                        </span>
                      )}
                      {discountPct > 0 && (
                        <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm">
                          -{discountPct}%
                        </span>
                      )}
                    </div>
                    {outOfStock && (
                      <div className="absolute inset-0 flex items-center justify-center bg-slate-900/55">
                        <span className="rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-900">Esgotado</span>
                      </div>
                    )}
                  </button>

                  <div className="flex flex-1 flex-col p-3">
                    {p.category && <span className="text-[11px] font-medium text-slate-400">{p.category}</span>}
                    <button type="button" onClick={() => setSelected(ci)} className="mt-0.5 line-clamp-2 text-left text-sm font-semibold text-slate-900 hover:underline">
                      {p.name}
                    </button>
                    {p.description && <p className="mt-1 line-clamp-2 text-xs text-slate-500">{p.description}</p>}

                    <div className="mt-auto pt-3">
                      {hasPromo && (
                        <p className="text-[11px] text-slate-400 line-through">{fmtBRL(ci.effective_price_cents!)}</p>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-base font-extrabold" style={{ color: accent }}>
                          {unit > 0 ? fmtBRL(unit) : 'Sob consulta'}
                        </span>
                        <button
                          type="button"
                          disabled={outOfStock}
                          onClick={() => (hasVariants ? setSelected(ci) : addToCart(ci, null, 1))}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:bg-slate-300"
                          style={outOfStock ? undefined : { backgroundColor: accent }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {hasVariants ? 'Opções' : 'Add'}
                        </button>
                      </div>
                      {p.track_stock && !outOfStock && p.total_stock <= 5 && (
                        <p className="mt-1 text-[11px] font-medium text-amber-600">Restam apenas {p.total_stock} un.</p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Barra flutuante mobile do carrinho */}
      {cartCount > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="flex w-full max-w-md items-center justify-between rounded-2xl px-5 py-3.5 text-white shadow-xl transition hover:opacity-95"
            style={{ backgroundColor: accent }}
          >
            <span className="flex items-center gap-2 text-sm font-bold">
              <ShoppingCart className="h-5 w-5" />
              Ver carrinho ({cartCount} {cartCount === 1 ? 'item' : 'itens'})
            </span>
            <span className="text-base font-extrabold">{fmtBRL(cartTotal)}</span>
          </button>
        </div>
      )}

      {selected && (
        <ProductDetailModal
          item={selected}
          accent={accent}
          onClose={() => setSelected(null)}
          onAdd={(variant, qty) => {
            addToCart(selected, variant, qty);
            setSelected(null);
            setCartOpen(true);
          }}
        />
      )}

      {cartOpen && (
        <CartCheckoutModal
          slug={slug}
          cart={cart}
          totalCents={cartTotal}
          accent={accent}
          onClose={() => setCartOpen(false)}
          onQty={updateCartQty}
          onRemove={removeFromCart}
          onSuccess={(ord) => {
            setCart([]);
            setCartOpen(false);
            setConfirmed(ord);
          }}
        />
      )}
    </div>
  );
}

function FilterPill({ active, accent, onClick, children }: { active: boolean; accent: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition"
      style={active ? { backgroundColor: accent, borderColor: accent, color: '#fff' } : { borderColor: '#e2e8f0', color: '#475569', backgroundColor: '#fff' }}
    >
      {children}
    </button>
  );
}

function ProductDetailModal({
  item, accent, onClose, onAdd,
}: {
  item: RDigitalCatalogItem;
  accent: string;
  onClose: () => void;
  onAdd: (variant: RProductVariant | null, qty: number) => void;
}) {
  const p = item.product;
  const [imgIdx, setImgIdx] = useState(0);
  const [variantId, setVariantId] = useState<string>(() => p.variants.find((v) => !p.track_stock || v.stock_quantity > 0)?.id ?? p.variants[0]?.id ?? '');
  const [qty, setQty] = useState(1);

  const chosenVar = useMemo(() => p.variants.find((v) => v.id === variantId) ?? null, [p.variants, variantId]);
  const unit = effectiveUnitCents(item, chosenVar);
  const maxStock = p.track_stock ? (chosenVar ? chosenVar.stock_quantity : p.stock_quantity) : null;
  const outOfStock = maxStock !== null && maxStock <= 0;
  const imgs = p.images;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-slate-900">{p.name}</h2>
            {p.sku && <p className="text-xs text-slate-400">SKU: {p.sku}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          <div className="grid gap-5 sm:grid-cols-2">
            {/* Galeria */}
            <div>
              <div className="relative aspect-square overflow-hidden rounded-2xl bg-slate-100">
                {imgs.length > 0 ? (
                  <img src={mediaUrl(imgs[imgIdx]?.url)} alt={p.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-slate-300"><Package className="h-14 w-14" /></div>
                )}
                {imgs.length > 1 && (
                  <>
                    <button type="button" onClick={() => setImgIdx((i) => (i - 1 + imgs.length) % imgs.length)} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow">
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => setImgIdx((i) => (i + 1) % imgs.length)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/90 p-1.5 shadow">
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
              {imgs.length > 1 && (
                <div className="mt-2 flex gap-2 overflow-x-auto">
                  {imgs.map((im, i) => (
                    <button
                      key={im.id}
                      type="button"
                      onClick={() => setImgIdx(i)}
                      className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${i === imgIdx ? 'border-emerald-500' : 'border-transparent'}`}
                    >
                      <img src={mediaUrl(im.url)} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Info e variações */}
            <div className="flex flex-col">
              {p.category && (
                <span className="inline-flex w-fit items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  <Tag className="h-3 w-3" /> {p.category}
                </span>
              )}
              <div className="mt-2">
                {item.effective_promo_cents != null && item.effective_price_cents != null && !chosenVar?.price_override_cents && (
                  <p className="text-xs text-slate-400 line-through">{fmtBRL(item.effective_price_cents)}</p>
                )}
                <p className="text-2xl font-extrabold" style={{ color: accent }}>
                  {unit > 0 ? fmtBRL(unit) : 'Sob consulta'}
                </p>
              </div>
              {p.description && <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-600">{p.description}</p>}

              {p.variants.length > 0 && (
                <div className="mt-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Selecione uma opção</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {p.variants.map((v) => {
                      const vOut = p.track_stock && v.stock_quantity <= 0;
                      const active = v.id === variantId;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          disabled={vOut}
                          onClick={() => { setVariantId(v.id); setQty(1); }}
                          className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${vOut ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 line-through' : ''}`}
                          style={!vOut && active ? { borderColor: accent, backgroundColor: `${accent}18`, color: accent } : !vOut ? { borderColor: '#cbd5e1', color: '#334155' } : undefined}
                        >
                          {v.label}
                          {v.price_override_cents != null && ` · ${fmtBRL(v.price_override_cents)}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {p.track_stock && (
                <p className="mt-3 text-xs text-slate-500">
                  {outOfStock ? 'Sem estoque no momento' : `Disponível em estoque: ${maxStock} unidade(s)`}
                </p>
              )}

              <div className="mt-auto flex items-center gap-3 pt-5">
                <div className="flex items-center rounded-xl border border-slate-300 bg-white">
                  <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} className="p-2.5 text-slate-600 hover:bg-slate-100">
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-10 text-center text-sm font-bold">{qty}</span>
                  <button type="button" onClick={() => setQty((q) => (maxStock != null ? Math.min(maxStock, q + 1) : q + 1))} className="p-2.5 text-slate-600 hover:bg-slate-100">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={outOfStock || (p.variants.length > 0 && !chosenVar)}
                  onClick={() => onAdd(chosenVar, qty)}
                  className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold text-white shadow-sm transition hover:opacity-95 disabled:bg-slate-300"
                  style={outOfStock ? undefined : { backgroundColor: accent }}
                >
                  <ShoppingCart className="h-4 w-4" />
                  Adicionar · {fmtBRL(unit * qty)}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CartCheckoutModal({
  slug, cart, totalCents, accent, onClose, onQty, onRemove, onSuccess,
}: {
  slug: string;
  cart: CartEntry[];
  totalCents: number;
  accent: string;
  onClose: () => void;
  onQty: (key: string, delta: number) => void;
  onRemove: (key: string) => void;
  onSuccess: (order: ROrder) => void;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [doc, setDoc] = useState('');
  const [deliveryType, setDeliveryType] = useState<ROrderDeliveryType>('pickup');
  const [address, setAddress] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('pix');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [idemKey, setIdemKey] = useState(newIdemKey);

  // Gera nova chave de idempotência somente se os itens do carrinho mudarem.
  const cartSig = cart.map((c) => `${c.key}:${c.quantity}`).join('|');
  useEffect(() => { setIdemKey(newIdemKey()); }, [cartSig]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (cart.length === 0) return setErr('Seu carrinho está vazio.');
    if (name.trim().length < 2) return setErr('Informe seu nome completo.');
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) return setErr('Informe um WhatsApp válido com DDD.');
    if (deliveryType === 'delivery' && !address.trim()) return setErr('Informe o endereço de entrega.');

    const fullPhone = digits.length <= 11 ? `55${digits}` : digits;
    setBusy(true);
    try {
      const ord = await publicStoreApi.createOrder(
        slug,
        {
          customer_name: name.trim(),
          customer_phone: fullPhone,
          customer_email: email.trim() || undefined,
          customer_document: doc.trim() || undefined,
          delivery_type: deliveryType,
          delivery_address: deliveryType === 'delivery' ? address.trim() : undefined,
          delivery_notes: deliveryNotes.trim() || undefined,
          payment_method: paymentMethod,
          notes: notes.trim() || undefined,
          items: cart.map((c) => ({ product_id: c.productId, variant_id: c.variantId, quantity: c.quantity })),
        },
        idemKey,
      );
      onSuccess(ord);
    } catch (e2) {
      setErr((e2 as Error).message || 'Não foi possível finalizar o pedido.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ShoppingCart className="h-5 w-5" style={{ color: accent }} />
            Seu pedido
          </h2>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={submit} className="flex flex-1 flex-col overflow-hidden">
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {cart.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">Seu carrinho está vazio.</p>
            ) : (
              <>
                <div className="space-y-2.5">
                  {cart.map((c) => (
                    <div key={c.key} className="flex items-center gap-3 rounded-xl border border-slate-200 p-2.5">
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                        {c.imageUrl ? <img src={mediaUrl(c.imageUrl)} alt="" className="h-full w-full object-cover" /> : <Package className="m-auto mt-4 h-6 w-6 text-slate-300" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">{c.productName}</p>
                        {c.variantLabel && <p className="text-xs text-slate-500">{c.variantLabel}</p>}
                        <p className="text-xs font-bold" style={{ color: accent }}>{fmtBRL(c.unitPriceCents * c.quantity)}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button type="button" onClick={() => onQty(c.key, -1)} className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"><Minus className="h-3.5 w-3.5" /></button>
                        <span className="w-7 text-center text-xs font-bold">{c.quantity}</span>
                        <button type="button" onClick={() => onQty(c.key, 1)} className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"><Plus className="h-3.5 w-3.5" /></button>
                        <button type="button" onClick={() => onRemove(c.key)} className="ml-1 rounded-lg p-1 text-rose-500 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Identificação */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Seus dados</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="block text-xs font-medium text-slate-700">
                      Nome completo *
                      <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500" />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      WhatsApp com DDD *
                      <input required type="tel" value={phone} onChange={(e) => setPhone(formatPhoneInput(e.target.value))} placeholder="(11) 99999-9999" className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500" />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      E-mail (opcional)
                      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500" />
                    </label>
                    <label className="block text-xs font-medium text-slate-700">
                      CPF/CNPJ (opcional)
                      <input value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="Opcional" className="mt-1 h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500" />
                    </label>
                  </div>
                </div>

                {/* Entrega */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Entrega</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDeliveryType('pickup')}
                      className="flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold"
                      style={deliveryType === 'pickup' ? { borderColor: accent, backgroundColor: `${accent}14`, color: accent } : { borderColor: '#cbd5e1', color: '#475569' }}
                    >
                      <Store className="h-4 w-4" /> Retirar na loja
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryType('delivery')}
                      className="flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-bold"
                      style={deliveryType === 'delivery' ? { borderColor: accent, backgroundColor: `${accent}14`, color: accent } : { borderColor: '#cbd5e1', color: '#475569' }}
                    >
                      <MapPin className="h-4 w-4" /> Entrega
                    </button>
                  </div>
                  {deliveryType === 'delivery' && (
                    <div className="space-y-2">
                      <textarea
                        required
                        rows={2}
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="Rua, número, complemento, bairro e cidade"
                        className="w-full rounded-xl border border-slate-300 p-3 text-sm outline-none focus:border-emerald-500"
                      />
                      <input
                        value={deliveryNotes}
                        onChange={(e) => setDeliveryNotes(e.target.value)}
                        placeholder="Ponto de referência ou melhor horário (opcional)"
                        className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500"
                      />
                    </div>
                  )}
                </div>

                {/* Pagamento & Observações */}
                <div className="space-y-3 border-t border-slate-100 pt-4">
                  <label className="block text-xs font-bold uppercase tracking-wide text-slate-500">
                    <span className="inline-flex items-center gap-1"><CreditCard className="h-3.5 w-3.5" /> Forma de pagamento</span>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="mt-1.5 h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal text-slate-900 outline-none focus:border-emerald-500"
                    >
                      {PAYMENT_OPTIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Observações do pedido (opcional)
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Algum detalhe adicional sobre o pedido?"
                      className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm outline-none focus:border-emerald-500"
                    />
                  </label>
                </div>
              </>
            )}

            {err && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {err}
              </div>
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex items-center justify-between text-sm">
              <span className="text-slate-600">Total do pedido</span>
              <span className="text-lg font-extrabold" style={{ color: accent }}>{fmtBRL(totalCents)}</span>
            </div>
            <button
              type="submit"
              disabled={busy || cart.length === 0}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-white shadow-sm transition hover:opacity-95 disabled:bg-slate-300"
              style={busy || cart.length === 0 ? undefined : { backgroundColor: accent }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Finalizar pedido
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
