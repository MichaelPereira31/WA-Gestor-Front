// Detecta se o código está rodando como extensão Chrome ou como aplicação web (SPA).
export const isExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id && !!chrome.storage?.local;

type Area = 'local' | 'session';
type ChangeListener = (key: string, value: unknown, area: Area) => void;

const listeners = new Set<ChangeListener>();
const memorySession = new Map<string, unknown>();

if (isExtension) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' && areaName !== 'session') return;
    for (const [key, change] of Object.entries(changes)) {
      listeners.forEach((fn) => fn(key, change.newValue, areaName));
    }
  });
}

function webRead(area: Area, key: string): unknown {
  if (area === 'session') return memorySession.get(key);
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function webWrite(area: Area, key: string, value: unknown) {
  if (area === 'session') {
    memorySession.set(key, value);
  } else {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // ignore quota/private mode errors
    }
  }
  listeners.forEach((fn) => fn(key, value, area));
}

function webDelete(area: Area, key: string) {
  if (area === 'session') {
    memorySession.delete(key);
  } else {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
  listeners.forEach((fn) => fn(key, undefined, area));
}

export async function storageGet<T = unknown>(area: Area, key: string): Promise<T | undefined> {
  if (isExtension) {
    const store = area === 'session' ? chrome.storage.session : chrome.storage.local;
    return (await store.get(key))[key] as T | undefined;
  }
  return webRead(area, key) as T | undefined;
}

export async function storageSet(area: Area, key: string, value: unknown): Promise<void> {
  if (isExtension) {
    const store = area === 'session' ? chrome.storage.session : chrome.storage.local;
    await store.set({ [key]: value });
    return;
  }
  webWrite(area, key, value);
}

export async function storageRemove(area: Area, key: string): Promise<void> {
  if (isExtension) {
    const store = area === 'session' ? chrome.storage.session : chrome.storage.local;
    await store.remove(key);
    return;
  }
  webDelete(area, key);
}

export function onStorageChange(area: Area, key: string, fn: (value: unknown) => void): () => void {
  const listener: ChangeListener = (k, v, a) => {
    if (a === area && k === key) fn(v);
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
