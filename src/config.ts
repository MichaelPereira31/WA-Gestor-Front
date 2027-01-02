// URL da API wa-gerencia, definida no build (arquivo .env: VITE_API_URL=...).
// Para trocar: edite o .env e rode `npm run build` (o build falha se ela não estiver definida).
// Se não for wa-gestor-api.onrender.com, *.trycloudflare.com nem localhost:8080, adicione o domínio em host_permissions no public/manifest.json.
export const API_URL = String(import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

// URL pública do site institucional (quando não definida, reutiliza STORE_URL ou a origem web atual).
export const SITE_URL = String(
  import.meta.env.VITE_SITE_URL ??
  import.meta.env.VITE_STORE_URL ??
  import.meta.env.VITE_WEB_URL ??
  (typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : ''),
).replace(/\/+$/, '');
export const PRIVACY_URL = SITE_URL ? `${SITE_URL}/privacidade` : '';
export const TERMS_URL = SITE_URL ? `${SITE_URL}/termos` : '';

// URL pública onde o painel web / loja digital (dist-web) está hospedado (ex.: https://loja.seudominio.com).
// Quando definida, os links dos catálogos digitais (/c/:slug) apontam para esse domínio mesmo na extensão Chrome.
export const STORE_URL = String(import.meta.env.VITE_STORE_URL ?? import.meta.env.VITE_WEB_URL ?? '').replace(/\/+$/, '');

export function publicCatalogUrl(slug: string): string | null {
  const base = STORE_URL || (typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : '');
  return base ? `${base.replace(/\/+$/, '')}/c/${encodeURIComponent(slug)}` : null;
}

export function openCatalogUrl(slug: string): string {
  return publicCatalogUrl(slug) ?? `${location.origin}${location.pathname}#/c/${encodeURIComponent(slug)}`;
}

export function publicBookingUrl(slug: string): string | null {
  const base = STORE_URL || (typeof location !== 'undefined' && location.protocol.startsWith('http') ? location.origin : '');
  return base ? `${base.replace(/\/+$/, '')}/agendar/${encodeURIComponent(slug)}` : null;
}

export function openBookingUrl(slug: string): string {
  return publicBookingUrl(slug) ?? `${location.origin}${location.pathname}#/agendar/${encodeURIComponent(slug)}`;
}

/** URL do painel web (STORE_URL, ex.: https://seudominio.com.br/app#/appointments); cai no dashboard interno se não configurada. */
export function webDashboardUrl(hash = ''): string {
  const normalizedHash = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  if (STORE_URL) return `${STORE_URL}/app${normalizedHash}`;
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) return chrome.runtime.getURL('dashboard.html') + normalizedHash;
  return `/dashboard.html${normalizedHash}`;
}
