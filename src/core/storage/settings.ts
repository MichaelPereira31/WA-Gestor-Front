import type { Settings } from '../domain/types';

export const DEFAULT_SETTINGS: Settings = {
  modules: {
    tasks: true,
    sales: true,
    agenda: true,
    appointments: true,
    campaigns: true,
    templates: true,
    autoreplies: true,
    greeting: true,
    callRejection: true,
    catalog: true,
    digitalCatalog: true,
    orders: true,
    integrations: true,
    features: true,
    tags: true,
  },
  theme: 'dark',
  sellerName: '',
  defaultCountryCode: '55',
  staleDays: 15,
  businessHours: { start: '08:00', end: '18:00', days: [1, 2, 3, 4, 5] },
  quietHours: { enabled: true, start: '21:00', end: '08:00' },
  notifications: { tasks: true, appointments: true, orders: true, sales: true, scheduled: true, overdueFollowUps: true, staleContacts: true, taskBadgeMinutes: 60 },
  sending: { minIntervalSeconds: 30, dailyLimit: 80 },
  autoSend: { enabled: false, requireConsent: true, onlyBusinessHours: true, pauseWhileTyping: true },
  retentionDays: 0,
  autoReply: { enabled: false, maxPerHour: 30 },
  quickReplies: true,
  sync: { auto: false, intervalMinutes: 30, openSavedChats: true },
  waApi: { enabled: false, baseUrl: '' },
  taskColumns: [
    { id: 'col-pending', name: 'A fazer', color: '#64748B', status: 'pending' },
    { id: 'col-progress', name: 'Em andamento', color: '#3B82F6', status: 'in_progress' },
    { id: 'col-done', name: 'Concluídas', color: '#22C55E', status: 'done' },
    { id: 'col-cancelled', name: 'Canceladas', color: '#EF4444', status: 'cancelled', collapsed: true },
  ],
  layout: { toolbar: 'bottom', badge: 'bottom-right', compact: false, display: 'bar', orientation: 'horizontal', side: 'right' },
  features: { toolbar: true, aiAssistant: true, scheduleButton: true, appointmentButton: true, noteButton: true, taskButton: true, templatesButton: true, crmBadge: true },
  ai: { provider: 'openai', model: '', baseUrl: '', businessContext: '', language: 'português do Brasil', contextMessages: 20 },
  demoSeeded: false,
};

const KEY = 'settings';
const hasChromeStorage = () => typeof chrome !== 'undefined' && !!chrome.storage?.local;

function merge(s: Partial<Settings> | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    modules: { ...DEFAULT_SETTINGS.modules, ...s?.modules },
    businessHours: { ...DEFAULT_SETTINGS.businessHours, ...s?.businessHours },
    quietHours: { ...DEFAULT_SETTINGS.quietHours, ...s?.quietHours },
    notifications: { ...DEFAULT_SETTINGS.notifications, ...s?.notifications },
    sending: { ...DEFAULT_SETTINGS.sending, ...s?.sending },
    autoSend: { ...DEFAULT_SETTINGS.autoSend, ...s?.autoSend },
    autoReply: { ...DEFAULT_SETTINGS.autoReply, ...s?.autoReply },
    features: { ...DEFAULT_SETTINGS.features, ...s?.features },
    layout: { ...DEFAULT_SETTINGS.layout, ...s?.layout },
    taskColumns: s?.taskColumns?.length ? s.taskColumns : DEFAULT_SETTINGS.taskColumns,
    sync: { ...DEFAULT_SETTINGS.sync, ...s?.sync },
    waApi: { ...DEFAULT_SETTINGS.waApi, ...s?.waApi },
    ai: { ...DEFAULT_SETTINGS.ai, ...s?.ai },
  };
}

/** Configurações pequenas ficam no chrome.storage (fallback: localStorage em dev). */
export async function getSettings(): Promise<Settings> {
  if (hasChromeStorage()) {
    const r = await chrome.storage.local.get(KEY);
    return merge(r[KEY] as Partial<Settings> | undefined);
  }
  try {
    return merge(JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = merge({ ...(await getSettings()), ...patch });
  if (hasChromeStorage()) await chrome.storage.local.set({ [KEY]: next });
  else localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l(next));
  return next;
}

type Listener = (s: Settings) => void;
const listeners = new Set<Listener>();

export function onSettingsChange(fn: Listener): () => void {
  listeners.add(fn);
  const chromeListener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[KEY]) fn(merge(changes[KEY].newValue as Partial<Settings>));
  };
  if (hasChromeStorage()) chrome.storage.onChanged.addListener(chromeListener);
  return () => {
    listeners.delete(fn);
    if (hasChromeStorage()) chrome.storage.onChanged.removeListener(chromeListener);
  };
}
