import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CalendarCheck, ShoppingBag, BadgeDollarSign, ListTodo, CheckCheck, RefreshCw, X } from 'lucide-react';
import { fmtDateTime, type ROperatorNotification, type ROperatorNotificationKind, type ROperatorNotificationList, type Settings } from '@/core';
import { Badge, Button, Drawer, Empty, useFeedback } from '../components/ui';
import { useSettings } from '../hooks/data';
import { useAuthUser, waCall } from './waapi';
import { cn } from '../lib';

const KIND_META: Record<ROperatorNotificationKind, { label: string; icon: React.ElementType; tone: 'blue' | 'amber' | 'green' | 'neutral' }> = {
  appointment: { label: 'Agendamento', icon: CalendarCheck, tone: 'blue' },
  order: { label: 'Compra', icon: ShoppingBag, tone: 'amber' },
  sale: { label: 'Venda', icon: BadgeDollarSign, tone: 'green' },
  task: { label: 'Tarefa', icon: ListTodo, tone: 'neutral' },
};

function isKindEnabled(prefs: Settings['notifications'], kind: ROperatorNotificationKind) {
  switch (kind) {
    case 'appointment': return prefs.appointments !== false;
    case 'order': return prefs.orders !== false;
    case 'sale': return prefs.sales !== false;
    case 'task': return prefs.tasks !== false;
  }
}

function fmtMoney(cents?: number | null) {
  if (cents == null || cents <= 0) return '';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtAgo(iso: string) {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'agora';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `há ${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `há ${hrs} h`;
  return fmtDateTime(iso);
}

export function useOperatorNotifications(onNavigate: (hash: string) => void) {
  const me = useAuthUser();
  const settings = useSettings();
  const { toast } = useFeedback();
  const [items, setItems] = useState<ROperatorNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const seenIdsRef = useRef<Set<string> | null>(null);
  const enabled = !!me && me.role !== 'admin';

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!enabled) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    if (!opts?.silent) setLoading(true);
    try {
      const res = await waCall<ROperatorNotificationList>('data', { op: 'listNotifications', args: { limit: 60 } });
      setItems(res.items);
      setUnreadCount(res.unread_count);

      if (seenIdsRef.current === null) {
        seenIdsRef.current = new Set(res.items.map((n) => n.id));
      } else {
        const fresh = res.items.filter((n) => !n.read && !seenIdsRef.current!.has(n.id));
        for (const n of res.items) seenIdsRef.current.add(n.id);
        for (const n of fresh.slice(0, 3)) {
          if (!isKindEnabled(settings.notifications, n.kind)) continue;
          toast(
            `${n.title}${n.message ? ` — ${n.message}` : ''}`,
            'info',
            n.route ? { label: 'Abrir', run: () => { void markRead(n.id); onNavigate(n.route); } } : undefined,
          );
        }
      }
    } catch {
      // ignora erro temporário de rede
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [enabled, onNavigate, settings.notifications, toast]);

  const markRead = useCallback(async (id: string) => {
    setItems((cur) => cur.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
    await waCall('data', { op: 'markNotificationRead', args: { id } }).catch(() => {});
  }, []);

  const markAllRead = useCallback(async (kind?: ROperatorNotificationKind) => {
    setItems((cur) => cur.map((n) => (!kind || n.kind === kind ? { ...n, read: true } : n)));
    if (!kind) setUnreadCount(0);
    await waCall('data', { op: 'markAllNotificationsRead', args: kind ? { kind } : {} }).catch(() => {});
    void refresh({ silent: true });
  }, [refresh]);

  useEffect(() => {
    seenIdsRef.current = null;
    if (!enabled) return;
    void refresh();
    const interval = window.setInterval(() => { void refresh({ silent: true }); }, 20_000);
    const onFocus = () => { void refresh({ silent: true }); };
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, refresh]);

  return { enabled, items, unreadCount, loading, refresh, markRead, markAllRead };
}

export function NotificationBellButton({
  unreadCount,
  collapsed,
  compact,
  onClick,
}: {
  unreadCount: number;
  collapsed?: boolean;
  compact?: boolean;
  onClick: () => void;
}) {
  if (compact) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label="Notificações"
        className="focus-ring relative inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-card hover:text-fg"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? `Notificações${unreadCount ? ` (${unreadCount})` : ''}` : undefined}
      className={cn(
        'focus-ring relative flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors',
        unreadCount > 0 ? 'bg-danger/10 font-medium text-fg hover:bg-danger/15' : 'text-muted hover:bg-card/60 hover:text-fg',
        collapsed && 'justify-center px-0',
      )}
    >
      <span className="relative flex shrink-0">
        <Bell className={cn('h-4 w-4', unreadCount > 0 && 'text-danger')} />
        {collapsed && unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger px-0.5 text-[8px] font-bold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </span>
      {!collapsed && <span className="flex-1 truncate text-left">Notificações</span>}
      {!collapsed && unreadCount > 0 && (
        <span className="rounded-full bg-danger px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

const FILTER_TABS: { key: 'all' | ROperatorNotificationKind; label: string }[] = [
  { key: 'all', label: 'Todas' },
  { key: 'appointment', label: 'Agendamentos' },
  { key: 'order', label: 'Compras' },
  { key: 'sale', label: 'Vendas' },
  { key: 'task', label: 'Tarefas' },
];

export function NotificationCenterDrawer({
  open,
  onClose,
  items,
  unreadCount,
  loading,
  onRefresh,
  onMarkRead,
  onMarkAllRead,
  onOpenRoute,
}: {
  open: boolean;
  onClose: () => void;
  items: ROperatorNotification[];
  unreadCount: number;
  loading: boolean;
  onRefresh: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: (kind?: ROperatorNotificationKind) => void;
  onOpenRoute: (route: string) => void;
}) {
  const [tab, setTab] = useState<'all' | ROperatorNotificationKind>('all');
  const filtered = tab === 'all' ? items : items.filter((n) => n.kind === tab);

  return (
    <Drawer open={open} onClose={onClose} width={460}>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Bell className="h-4 w-4 text-primary" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Central de notificações</h2>
            <p className="text-[11px] text-muted">
              {unreadCount > 0 ? `${unreadCount} não lida(s)` : 'Tudo em dia'} · agendamentos, compras, vendas e tarefas
            </p>
          </div>
          <Button size="icon-sm" variant="ghost" title="Atualizar" onClick={onRefresh}>
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="Fechar">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1 border-b border-border bg-bg2 px-3 py-2">
          {FILTER_TABS.map((t) => {
            const count = t.key === 'all'
              ? items.filter((n) => !n.read).length
              : items.filter((n) => n.kind === t.key && !n.read).length;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors',
                  tab === t.key
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border bg-card text-muted hover:text-fg',
                )}
              >
                {t.label}
                {count > 0 && <span className="rounded-full bg-danger/15 px-1 text-[10px] font-semibold text-danger">{count}</span>}
              </button>
            );
          })}
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => onMarkAllRead(tab === 'all' ? undefined : tab)}
              className="ml-auto inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
            >
              <CheckCheck className="h-3.5 w-3.5" />Marcar lidas
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
          {filtered.length === 0 ? (
            <Empty
              icon={Bell}
              title="Nenhuma notificação por aqui"
              text="Quando um cliente finalizar um agendamento, compra, venda ou tarefa, você verá o aviso aqui e no navegador."
            />
          ) : (
            filtered.map((n) => {
              const meta = KIND_META[n.kind] ?? KIND_META.task;
              const Icon = meta.icon;
              const money = fmtMoney(n.amount_cents);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    if (!n.read) onMarkRead(n.id);
                    if (n.route) onOpenRoute(n.route);
                    onClose();
                  }}
                  className={cn(
                    'w-full rounded-lg border p-3 text-left transition-colors hover:bg-card',
                    n.read ? 'border-border/60 bg-bg2/40 opacity-80' : 'border-primary/35 bg-primary/[.04]',
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <div className={cn('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card', !n.read && 'border-primary/40 text-primary')}>
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {money && <Badge tone="green">{money}</Badge>}
                        {!n.read && <span className="ml-auto h-2 w-2 shrink-0 rounded-full bg-danger" title="Não lida" />}
                      </div>
                      <p className="mt-1 text-[13px] font-semibold leading-snug text-fg">{n.title}</p>
                      {n.message && <p className="mt-0.5 text-xs text-muted">{n.message}</p>}
                      <p className="mt-1.5 text-[11px] text-muted">{fmtAgo(n.created_at)}</p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Drawer>
  );
}
