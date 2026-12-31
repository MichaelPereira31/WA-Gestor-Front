import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSettings, onSettingsChange, DEFAULT_SETTINGS, type Settings, type Tag, type Contact } from '@/core';

export const useContacts = () => useLiveQuery(() => db.contacts.toArray(), []);
export const useTags = () => useLiveQuery(() => db.tags.orderBy('name').toArray(), []);
export const useTasks = () => useLiveQuery(() => db.tasks.toArray(), []);
export const useTemplates = () => useLiveQuery(() => db.templates.toArray(), []);
export const useScheduled = () => useLiveQuery(() => db.scheduled.toArray(), []);
export const useInteractions = (limit = 40) =>
  useLiveQuery(() => db.interactions.orderBy('createdAt').reverse().limit(limit).toArray(), [limit]);
export const useContact = (id?: string) => useLiveQuery(() => (id ? db.contacts.get(id) : undefined), [id]);

export function useTagMap(): Map<string, Tag> {
  const tags = useTags();
  return useMemo(() => new Map((tags ?? []).map((t) => [t.id, t])), [tags]);
}
export function useContactMap(): Map<string, Contact> {
  const c = useContacts();
  return useMemo(() => new Map((c ?? []).map((x) => [x.id, x])), [c]);
}

export function useSettings(): Settings {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    getSettings().then(setS);
    return onSettingsChange(setS);
  }, []);
  return s;
}

/** Aplica o tema (dark padrão) na raiz do documento. */
export function useApplyTheme() {
  const s = useSettings();
  useEffect(() => {
    document.documentElement.classList.toggle('dark', s.theme === 'dark');
  }, [s.theme]);
}

/** Atualiza a cada minuto para manter "há X min" e atrasos corretos. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useHotkey(combo: (e: KeyboardEvent) => boolean, fn: () => void, deps: unknown[] = []) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (combo(e)) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement;
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
};
