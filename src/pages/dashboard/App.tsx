import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LayoutDashboard, Users, ListTodo, CalendarDays, CalendarCheck, FileText, Tags, Settings, Search, Megaphone, Bot, Webhook, Sparkles, PanelLeftClose, PanelLeftOpen, Plus, Sun, Moon, FlaskConical, X, Smartphone, UsersRound, BadgeDollarSign, Package, ShoppingBag, Menu as MenuIcon, Shield } from 'lucide-react';
import { APP_NAME, db, ensureInitialData, removeDemoData, saveSettings, type SearchHit, type Settings as AppSettings } from '@/core';
import { Button, Card, Drawer, Kbd, useFeedback } from '@/ui/components/ui';
import { useApplyTheme, useHotkey, useSettings, isTyping } from '@/ui/hooks/data';
import { CommandPalette, type PaletteAction } from '@/ui/features/command-palette';
import { ContactDetail } from '@/ui/features/contact-detail';
import { ContactFormModal, ScheduleModal, TaskFormModal } from '@/ui/features/forms';
import { cn } from '@/ui/lib';
import { go, openContact, useRoute, type Page } from './router';
import { Home } from './Home';
import { Contacts } from './Contacts';
import { TasksPage } from './Tasks';
import { Sales } from './Sales';
import { Agenda } from './Agenda';
import { Appointments } from './Appointments';
import { Templates } from './Templates';
import { TagsPage } from './TagsPage';
import { SettingsPage } from './SettingsPage';
import { Campaigns } from './Campaigns';
import { AutoReplies, CallRejectionCard } from './AutoReplies';
import { Catalog } from './Catalog';
import { OrdersPage } from './OrdersPage';
import { Integrations } from './Integrations';
import { Features } from './Features';
import { Team } from './Team';
import { RbacPage, UnauthorizedFeatureView } from './RbacPage';
import { AuthGate, RemoteSyncButton, UserMenu, WaStatusPill, WhatsAppCard, useAuthUser } from '@/ui/features/waapi';
import { NotificationBellButton, NotificationCenterDrawer, useOperatorNotifications } from '@/ui/features/notifications';
import { RbacProvider, useRbac } from '@/ui/features/rbac';
import type { Role } from '@/core';

const NAV: { page: Page; label: string; icon: React.ElementType; key: string; roles?: Role[]; module?: keyof AppSettings['modules']; rbacFeature?: string }[] = [
  { page: 'home', label: 'Dashboard', icon: LayoutDashboard, key: '1' },
  { page: 'sales', label: 'Vendas', icon: BadgeDollarSign, key: 'v', module: 'sales', rbacFeature: 'reports' },
  { page: 'whatsapp', label: 'WhatsApp', icon: Smartphone, key: 'w', roles: ['owner', 'user'], rbacFeature: 'whatsapp' },
  { page: 'team', label: 'Equipe', icon: UsersRound, key: 'e', roles: ['admin', 'owner'] },
  { page: 'rbac', label: 'Funcionalidades e Permissões', icon: Shield, key: 'b', roles: ['admin', 'owner'] },
  { page: 'contacts', label: 'Contatos', icon: Users, key: '2', rbacFeature: 'contacts' },
  { page: 'tasks', label: 'Tarefas', icon: ListTodo, key: '3', module: 'tasks', rbacFeature: 'tasks' },
  { page: 'agenda', label: 'Agenda', icon: CalendarDays, key: '4', module: 'agenda', rbacFeature: 'agenda' },
  { page: 'appointments', label: 'Agendamentos', icon: CalendarCheck, key: 'g', roles: ['owner', 'user'], module: 'appointments', rbacFeature: 'appointments' },
  { page: 'campaigns', label: 'Campanhas', icon: Megaphone, key: '5', module: 'campaigns', rbacFeature: 'campaigns' },
  { page: 'templates', label: 'Templates', icon: FileText, key: '6', module: 'templates', rbacFeature: 'templates' },
  { page: 'autoreplies', label: 'Respostas automáticas', icon: Bot, key: '7', module: 'autoreplies', rbacFeature: 'automations' },
  { page: 'catalog', label: 'Catálogo', icon: Package, key: 'c', roles: ['owner', 'user'], module: 'catalog', rbacFeature: 'catalog' },
  { page: 'orders', label: 'Pedidos', icon: ShoppingBag, key: 'p', roles: ['owner', 'user'], module: 'orders', rbacFeature: 'orders' },
  { page: 'integrations', label: 'Integrações', icon: Webhook, key: '8', module: 'integrations', rbacFeature: 'crm' },
  { page: 'features', label: 'Recursos', icon: Sparkles, key: 'r', module: 'features', rbacFeature: 'crm' },
  { page: 'tags', label: 'Tags', icon: Tags, key: '9', module: 'tags', rbacFeature: 'contacts' },
  { page: 'settings', label: 'Configurações', icon: Settings, key: '0' },
];

function Shell() {
  const me = useAuthUser();
  const rbac = useRbac();
  useApplyTheme();
  const settings = useSettings();
  const route = useRoute();
  const { run } = useFeedback();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === '1');
  const [mobileNav, setMobileNav] = useState(false);
  const [palette, setPalette] = useState(false);
  const [newContact, setNewContact] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [newSched, setNewSched] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const notifications = useOperatorNotifications(go);
  const demoCount = useLiveQuery(() => db.contacts.filter((c) => !!c.isDemo).count(), []);
  const [demoDismissed, setDemoDismissed] = useState(() => sessionStorage.getItem('demoBanner') === '0');
  const visibleNav = NAV.filter((n) =>
    (!n.roles || (me && n.roles.includes(me.role))) &&
    (!n.module || settings.modules[n.module]) &&
    (!n.rbacFeature || rbac.hasFeature(n.rbacFeature)),
  );
  const currentNav = NAV.find((n) => n.page === route.page);
  const routeDenied =
    (currentNav?.roles && me && !currentNav.roles.includes(me.role)) ||
    (currentNav?.rbacFeature && rbac.ready && !rbac.hasFeature(currentNav.rbacFeature));

  useEffect(() => { ensureInitialData().finally(() => setReady(true)); }, []);
  useEffect(() => localStorage.setItem('sidebar', collapsed ? '1' : '0'), [collapsed]);
  useEffect(() => { setMobileNav(false); }, [route.page]);
  useEffect(() => {
    const current = NAV.find((n) => n.page === route.page);
    if (current?.module && !settings.modules[current.module]) go('#/home');
  }, [route.page, settings.modules]);

  useHotkey((e) => (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k', () => setPalette((p) => !p));
  useHotkey((e) => !isTyping(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'n', () => setNewContact(true));
  useHotkey((e) => settings.modules.tasks && !isTyping(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === 't', () => setNewTask(true));
  useHotkey((e) => settings.modules.agenda && !isTyping(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'a', () => setNewSched(true));
  useHotkey((e) => !isTyping(e) && !e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/', () => setPalette(true));
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isTyping(e) || !e.altKey) return;
      const n = visibleNav.find((x) => x.key === e.key);
      if (n) { e.preventDefault(); go(`#/${n.page}`); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [visibleNav]);

  const drawerId = route.contactId ?? route.params.get('c') ?? undefined;
  const closeDrawer = () => go(route.contactId ? '#/contacts' : `#/${route.page}`);

  const onHit = (h: SearchHit) => {
    if (h.contactId) openContact(h.contactId);
    else if (h.kind === 'tag') go(`#/contacts?tag=${h.id}`);
    else if (h.kind === 'template') go(`#/templates?t=${h.id}`);
    else if (h.kind === 'task') go('#/tasks');
  };
  const actions: PaletteAction[] = [
    { id: 'nc', label: 'Novo contato', icon: Plus, hint: 'N', run: () => setNewContact(true) },
    ...(settings.modules.tasks ? [{ id: 'nt', label: 'Nova tarefa', icon: ListTodo, hint: 'T', run: () => setNewTask(true) }] : []),
    ...(settings.modules.agenda ? [{ id: 'ns', label: 'Agendar mensagem', icon: CalendarDays, hint: 'A', run: () => setNewSched(true) }] : []),
    ...visibleNav.map((n) => ({ id: n.page, label: `Ir para ${n.label}`, icon: n.icon, hint: `Alt ${n.key}`, run: () => go(`#/${n.page}`) })),
    { id: 'theme', label: settings.theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro', icon: settings.theme === 'dark' ? Sun : Moon, run: () => saveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' }) },
  ];

  const bottomPriority: Page[] = ['home', 'contacts', 'appointments', 'orders', 'tasks', 'catalog'];
  const mobileQuickNav = bottomPriority
    .map((p) => visibleNav.find((n) => n.page === p))
    .filter((n): n is (typeof NAV)[number] => !!n)
    .slice(0, 4);
  const activeNav = visibleNav.find((n) => n.page === route.page);

  return (
    <div className="flex h-full overflow-hidden">
      {/* Sidebar desktop */}
      <aside className={cn('hidden h-full shrink-0 flex-col overflow-hidden border-r border-border bg-bg2 transition-[width] duration-200 md:flex', collapsed ? 'w-[52px]' : 'w-[212px]')}>
        <div className="flex h-12 shrink-0 items-center gap-2 px-3">
          <img src="icons/icon48.png" className="h-6 w-6" alt="" />
          {!collapsed && <span className="text-sm font-semibold tracking-tight">{APP_NAME}</span>}
        </div>
        <button onClick={() => setPalette(true)} className={cn('mx-2 mb-2 flex h-8 shrink-0 items-center gap-2 rounded-md border border-border bg-bg px-2 text-xs text-muted hover:text-fg', collapsed && 'justify-center px-0')}>
          <Search className="h-3.5 w-3.5" />{!collapsed && <><span className="flex-1 text-left">Buscar…</span><Kbd>Ctrl K</Kbd></>}
        </button>
        {notifications.enabled && (
          <div className="mx-2 mb-1.5 flex flex-col">
            <NotificationBellButton
              unreadCount={notifications.unreadCount}
              collapsed={collapsed}
              onClick={() => { setNotifOpen(true); void notifications.refresh(); }}
            />
          </div>
        )}
        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-1">
          {visibleNav.map((n) => {
            const active = route.page === n.page;
            return (
              <a key={n.page} href={`#/${n.page}`} title={collapsed ? n.label : undefined}
                className={cn('focus-ring flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors', active ? 'bg-card font-medium text-fg' : 'text-muted hover:bg-card/60 hover:text-fg', collapsed && 'justify-center px-0')}>
                <n.icon className={cn('h-4 w-4 shrink-0', active && 'text-primary')} />{!collapsed && <span className="truncate">{n.label}</span>}
              </a>
            );
          })}
        </nav>
        <div className="flex shrink-0 flex-col gap-1 border-t border-border p-2">
          {!collapsed && <div className="mb-1 px-1"><WaStatusPill /></div>}
          {!collapsed && <UserMenu />}
          <Button variant="ghost" size={collapsed ? 'icon' : 'sm'} className={cn(!collapsed && 'justify-start')} onClick={() => saveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>
            {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}{!collapsed && (settings.theme === 'dark' ? 'Tema claro' : 'Tema escuro')}
          </Button>
          <Button variant="ghost" size={collapsed ? 'icon' : 'sm'} className={cn(!collapsed && 'justify-start')} onClick={() => setCollapsed(!collapsed)}>
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}{!collapsed && 'Recolher'}
          </Button>
        </div>
      </aside>

      {/* Drawer lateral mobile */}
      {mobileNav && (
        <div className="fixed inset-0 z-50 flex md:hidden" onMouseDown={() => setMobileNav(false)}>
          <div className="fixed inset-0 bg-black/60 backdrop-blur-[1px] animate-fade-in" />
          <aside
            className="relative z-10 flex h-full w-[272px] max-w-[85vw] flex-col overflow-hidden border-r border-border bg-bg2 shadow-2xl animate-fade-in"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
              <div className="flex items-center gap-2">
                <img src="icons/icon48.png" className="h-6 w-6" alt="" />
                <span className="text-sm font-semibold tracking-tight">{APP_NAME}</span>
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => setMobileNav(false)} aria-label="Fechar menu">
                <X className="h-4 w-4" />
              </Button>
            </div>
            <button
              onClick={() => { setMobileNav(false); setPalette(true); }}
              className="mx-3 my-2 flex h-9 shrink-0 items-center gap-2 rounded-md border border-border bg-bg px-2.5 text-xs text-muted hover:text-fg"
            >
              <Search className="h-3.5 w-3.5" /><span className="flex-1 text-left">Buscar no CRM…</span>
            </button>
            <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
              {visibleNav.map((n) => {
                const active = route.page === n.page;
                return (
                  <a
                    key={n.page}
                    href={`#/${n.page}`}
                    onClick={() => setMobileNav(false)}
                    className={cn('focus-ring flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-[13px] transition-colors', active ? 'bg-card font-semibold text-fg' : 'text-muted hover:bg-card/60 hover:text-fg')}
                  >
                    <n.icon className={cn('h-4 w-4 shrink-0', active && 'text-primary')} />
                    <span className="truncate">{n.label}</span>
                  </a>
                );
              })}
            </nav>
            <div className="flex shrink-0 flex-col gap-1.5 border-t border-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <div className="px-1"><WaStatusPill /></div>
              <UserMenu />
              <Button variant="ghost" size="sm" className="justify-start" onClick={() => saveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}>
                {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                {settings.theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main */}
      <main className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {/* Barra superior mobile */}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-bg2 px-3 md:hidden">
          <Button variant="ghost" size="icon-sm" onClick={() => setMobileNav(true)} aria-label="Abrir menu">
            <MenuIcon className="h-5 w-5" />
          </Button>
          <img src="icons/icon48.png" className="h-5 w-5 shrink-0" alt="" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{activeNav?.label ?? APP_NAME}</span>
          <Button variant="ghost" size="icon-sm" onClick={() => setPalette(true)} aria-label="Buscar">
            <Search className="h-4 w-4" />
          </Button>
          {notifications.enabled && (
            <NotificationBellButton
              unreadCount={notifications.unreadCount}
              compact
              onClick={() => { setNotifOpen(true); void notifications.refresh(); }}
            />
          )}
          <Button variant="primary" size="icon-sm" onClick={() => setNewContact(true)} aria-label="Novo contato">
            <Plus className="h-4 w-4" />
          </Button>
        </header>

        {!!demoCount && !demoDismissed && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-warn/20 bg-warn/[.06] px-4 py-2 text-xs md:px-5">
            <FlaskConical className="h-3.5 w-3.5 shrink-0 text-warn" />
            <span className="min-w-0 flex-1 text-fg/90">Você está vendo <b>{demoCount} contatos de demonstração</b> (marcados com <span className="rounded bg-warn/15 px-1 text-[9px] font-bold uppercase text-warn">demo</span>). Seus dados reais nunca são misturados com eles.</span>
            <Button size="sm" variant="ghost" className="text-warn" onClick={() => run(removeDemoData, 'Dados de demonstração removidos')}>Remover demo</Button>
            <Button size="icon-sm" variant="ghost" onClick={() => { sessionStorage.setItem('demoBanner', '0'); setDemoDismissed(true); }}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!ready ? null : routeDenied ? (
            <UnauthorizedFeatureView featureName={currentNav?.label} />
          ) : (
            <>
              {route.page === 'home' && <Home onNewContact={() => setNewContact(true)} onNewTask={() => setNewTask(true)} onSchedule={() => setNewSched(true)} />}
              {route.page === 'sales' && <Sales />}
              {route.page === 'contacts' && <Contacts params={route.params} onNew={() => setNewContact(true)} />}
              {route.page === 'tasks' && <TasksPage onNew={() => setNewTask(true)} />}
              {route.page === 'agenda' && <Agenda onNew={() => setNewSched(true)} />}
              {route.page === 'appointments' && <Appointments params={route.params} />}
              {route.page === 'campaigns' && <Campaigns />}
              {route.page === 'templates' && <Templates params={route.params} />}
              {route.page === 'autoreplies' && <AutoReplies />}
              {route.page === 'catalog' && <Catalog />}
              {route.page === 'orders' && <OrdersPage />}
              {route.page === 'integrations' && <Integrations />}
              {route.page === 'whatsapp' && <WhatsAppPage />}
              {route.page === 'team' && <Team />}
              {route.page === 'rbac' && <RbacPage />}
              {route.page === 'features' && <Features />}
              {route.page === 'tags' && <TagsPage />}
              {route.page === 'settings' && <SettingsPage />}
            </>
          )}
        </div>

        {/* Barra de navegação inferior mobile */}
        <nav className="flex shrink-0 items-center justify-around border-t border-border bg-bg2 px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden" aria-label="Navegação rápida">
          {mobileQuickNav.map((n) => {
            const active = route.page === n.page;
            return (
              <a
                key={n.page}
                href={`#/${n.page}`}
                className={cn('flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-md py-1 text-[10px] font-medium', active ? 'text-primary' : 'text-muted')}
              >
                <n.icon className="h-4 w-4" />
                <span className="max-w-full truncate px-1">{n.label}</span>
              </a>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileNav(true)}
            className="flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-md py-1 text-[10px] font-medium text-muted"
          >
            <MenuIcon className="h-4 w-4" />
            <span>Menu</span>
          </button>
        </nav>
      </main>

      <Drawer open={!!drawerId} onClose={closeDrawer}>{drawerId && <ContactDetail contactId={drawerId} onClose={closeDrawer} onDeleted={closeDrawer} />}</Drawer>
      <NotificationCenterDrawer
        open={notifOpen}
        onClose={() => setNotifOpen(false)}
        items={notifications.items}
        unreadCount={notifications.unreadCount}
        loading={notifications.loading}
        onRefresh={() => { void notifications.refresh(); }}
        onMarkRead={(id) => { void notifications.markRead(id); }}
        onMarkAllRead={(kind) => { void notifications.markAllRead(kind); }}
        onOpenRoute={go}
      />
      <CommandPalette open={palette} onClose={() => setPalette(false)} onSelect={onHit} actions={actions} />
      <ContactFormModal open={newContact} onClose={() => setNewContact(false)} onSaved={(c) => openContact(c.id)} />
      <TaskFormModal open={newTask} onClose={() => setNewTask(false)} />
      <ScheduleModal open={newSched} onClose={() => setNewSched(false)} />
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-bg/85 px-4 py-3 backdrop-blur md:px-6 md:py-3.5">
      <div className="min-w-[160px] flex-1">
        <h1 className="truncate text-[15px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="line-clamp-2 text-xs text-muted">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">{children}</div>}
    </div>
  );
}

export function App() {
  return <AuthGate><RbacProvider><Shell /></RbacProvider></AuthGate>;
}

function WhatsAppPage() {
  const settings = useSettings();
  return (
    <div>
      <PageHeader title="WhatsApp" subtitle="Conexão do WhatsApp da empresa usada para todos os envios" />
      <div className="max-w-3xl space-y-3 px-4 py-4 md:px-6">
        <WhatsAppCard />
        {settings.modules.callRejection && <CallRejectionCard />}
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold">Contatos da agenda do celular</p>
            <p className="text-xs text-muted">Ao conectar, o servidor importa a agenda sozinho e acompanha as mudanças. Contatos, tags, templates, agendamentos e campanhas são compartilhados com a equipe.</p>
          </div>
          <RemoteSyncButton />
        </Card>
      </div>
    </div>
  );
}
