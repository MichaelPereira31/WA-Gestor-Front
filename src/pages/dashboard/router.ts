import { useEffect, useState } from 'react';

export type Page = 'home' | 'sales' | 'contacts' | 'tasks' | 'agenda' | 'appointments' | 'campaigns' | 'templates' | 'autoreplies' | 'catalog' | 'orders' | 'integrations' | 'whatsapp' | 'team' | 'rbac' | 'features' | 'tags' | 'settings';
export interface Route { page: Page; contactId?: string; params: URLSearchParams }

function parse(): Route {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const [page, id] = path.split('/');
  const pages: Page[] = ['home', 'sales', 'contacts', 'tasks', 'agenda', 'appointments', 'campaigns', 'templates', 'autoreplies', 'catalog', 'orders', 'integrations', 'whatsapp', 'team', 'rbac', 'features', 'tags', 'settings'];
  return { page: (pages.includes(page as Page) ? page : 'home') as Page, contactId: page === 'contacts' ? id : undefined, params: new URLSearchParams(qs) };
}

export function useRoute() {
  const [r, setR] = useState(parse);
  useEffect(() => {
    const h = () => setR(parse());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  return r;
}

export const go = (hash: string) => { location.hash = hash; };
export const openContact = (id: string) => {
  const cur = location.hash.replace(/^#\/?/, '').split('/')[0].split('?')[0];
  // abre o drawer mantendo a página atual quando possível
  location.hash = cur === 'contacts' || !cur ? `#/contacts/${id}` : `#/${cur}?c=${id}`;
};
