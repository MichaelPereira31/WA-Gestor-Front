import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LayoutDashboard, Users, ListTodo, CalendarDays, CalendarCheck, FileText, Tags, Settings, Search, Megaphone, Bot, Webhook, Sparkles, PanelLeftClose, PanelLeftOpen, Plus, Sun, Moon, FlaskConical, X, Smartphone, UsersRound, BadgeDollarSign, Package, ShoppingBag } from 'lucide-react';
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
import { AuthGate, RemoteSyncButton, UserMenu, WaStatusPill, WhatsAppCard, useAuthUser } from '@/ui/features/waapi';
import type { Role } from '@/core';

const NAV: { page: Page; label: string; icon: React.ElementType; key: string; roles?: Role[]; module?: keyof AppSettings['modules'] }[] = [
  { page: 'home', label: 'Dashboard', icon: LayoutDashboard, key: '1' },
  { page: 'sales', label: 'Vendas', icon: BadgeDollarSign, key: 'v', module: 'sales' },
  { page: 'whatsapp', label: 'WhatsApp', icon: Smartphone, key: 'w', roles: ['owner', 'user'] },
  { page: 'team', label: 'Equipe', icon: UsersRound, key: 'e', roles: ['admin', 'owner'] },
  { page: 'contacts', label: 'Contatos', icon: Users, key: '2' },
  { page: 'tasks', label: 'Tarefas', icon: ListTodo, key: '3', module: 'tasks' },
  { page: 'agenda', label: 'Agenda', icon: CalendarDays, key: '4', module: 'agenda' },
  { page: 'appointments', label: 'Agendamentos', icon: CalendarCheck, key: 'g', roles: ['owner', 'user'], module: 'appointments' },
  { page: 'campaigns', label: 'Campanhas', icon: Megaphone, key: '5', module: 'campaigns' },
  { page: 'templates', label: 'Templates', icon: FileText, key: '6', module: 'templates' },
  { page: 'autoreplies', label: 'Respostas automáticas', icon: Bot, key: '7', module: 'autoreplies' },
  { page: 'catalog', label: 'Catálogo', icon: Package, key: 'c', roles: ['owner', 'user'], module: 'catalog' },
  { page: 'orders', label: 'Pedidos', icon: ShoppingBag, key: 'p', roles: ['owner', 'user'], module: 'orders' },
  { page: 'integrations', label: 'Integrações', icon: Webhook, key: '8', module: 'integrations' },
  { page: 'features', label: 'Recursos', icon: Sparkles, key: 'r', module: 'features' },
  { page: 'tags', label: 'Tags', icon: Tags, key: '9', module: 'tags' },
  { page: 'settings', label: 'Configurações', icon: Settings, key: '0' },
];

function Shell() {
  const me = useAuthUser();
  useApplyTheme();
  const settings = useSettings();
  const route = useRoute();
  const { run } = useFeedback();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === '1');
  const [palette, setPalette] = useState(false);
  const [newContact, setNewContact] = useState(false);
  const [newTask, setNewTask] = useState(false);
  const [newSched, setNewSched] = useState(false);
  const [ready, setReady] = useState(false);
  const demoCount = useLiveQuery(() => db.contacts.filter((c) => !!c.isDemo).count(), []);
  const [demoDismissed, setDemoDismissed] = useState(() => sessionStorage.getItem('demoBanner') === '0');
  const visibleNav = NAV.filter((n) => (!n.roles || (me && n.roles.includes(me.role))) && (!n.module || settings.modules[n.module]));

  useEffect(() => { ensureInitialData().finally(() => setReady(true)); }, []);
  useEffect(() => localStorage.setItem('sidebar', collapsed ? '1' : '0'), [collapsed]);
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

  return (
    <div className="flex h-full overflow-hidden">
      {/* Sidebar */}
      <aside className={cn('flex h-full shrink-0 flex-col overflow-hidden border-r border-border bg-bg2 transition-[width] duration-200', collapsed ? 'w-[52px]' : 'w-[212px]')}>
        <div className="flex h-12 shrink-0 items-center gap-2 px-3">
          <img src="icons/icon48.png" className="h-6 w-6" alt="" />
          {!collapsed && <span className="text-sm font-semibold tracking-tight">{APP_NAME}</span>}
        </div>
        <button onClick={() => setPalette(true)} className={cn('mx-2 mb-2 flex h-8 shrink-0 items-center gap-2 rounded-md border border-border bg-bg px-2 text-xs text-muted hover:text-fg', collapsed && 'justify-center px-0')}>
          <Search className="h-3.5 w-3.5" />{!collapsed && <><span className="flex-1 text-left">Buscar…</span><Kbd>Ctrl K</Kbd></>}
        </button>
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

      {/* Main */}
      <main className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        {!!demoCount && !demoDismissed && (
          <div className="flex shrink-0 items-center gap-2 border-b border-warn/20 bg-warn/[.06] px-5 py-2 text-xs">
            <FlaskConical className="h-3.5 w-3.5 text-warn" />
            <span className="text-fg/90">Você está vendo <b>{demoCount} contatos de demonstração</b> (marcados com <span className="rounded bg-warn/15 px-1 text-[9px] font-bold uppercase text-warn">demo</span>). Seus dados reais nunca são misturados com eles.</span>
            <Button size="sm" variant="ghost" className="ml-auto text-warn" onClick={() => run(removeDemoData, 'Dados de demonstração removidos')}>Remover demo</Button>
            <Button size="icon-sm" variant="ghost" onClick={() => { sessionStorage.setItem('demoBanner', '0'); setDemoDismissed(true); }}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!ready ? null : (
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
              {route.page === 'features' && <Features />}
              {route.page === 'tags' && <TagsPage />}
              {route.page === 'settings' && <SettingsPage />}
            </>
          )}
        </div>
      </main>

      <Drawer open={!!drawerId} onClose={closeDrawer}>{drawerId && <ContactDetail contactId={drawerId} onDeleted={closeDrawer} />}</Drawer>
      <CommandPalette open={palette} onClose={() => setPalette(false)} onSelect={onHit} actions={actions} />
      <ContactFormModal open={newContact} onClose={() => setNewContact(false)} onSaved={(c) => openContact(c.id)} />
      <TaskFormModal open={newTask} onClose={() => setNewTask(false)} />
      <ScheduleModal open={newSched} onClose={() => setNewSched(false)} />
    </div>
  );
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: string; children?: React.ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-bg/85 px-6 py-3.5 backdrop-blur">
      <div className="min-w-0 flex-1">
        <h1 className="text-[15px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function App() {
  return <AuthGate><Shell /></AuthGate>;
}

function WhatsAppPage() {
  const settings = useSettings();
  return (
    <div>
      <PageHeader title="WhatsApp" subtitle="Conexão do WhatsApp da empresa usada para todos os envios" />
      <div className="max-w-3xl space-y-3 px-6 py-4">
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
