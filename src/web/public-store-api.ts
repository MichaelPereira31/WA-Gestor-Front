// Cliente HTTP público da Loja Digital (/c/:slug), sem autenticação.
import { API_URL } from '@/config';
import type { RCreateOrderInput, RDigitalCatalog, ROrder } from '@/core';

export class StorefrontError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, init);
  const text = await res.text();
  let body: { error?: string; field?: string } = {};
  try { body = text ? JSON.parse(text) : {}; } catch { /* ignore */ }
  if (!res.ok) {
    throw new StorefrontError(res.status, body.error || `Erro HTTP ${res.status}`, body.field);
  }
  return body as T;
}

export const publicStoreApi = {
  getCatalog: (slug: string) => req<RDigitalCatalog>(`/public/catalogs/${encodeURIComponent(slug)}`),
  createOrder: (slug: string, input: RCreateOrderInput, idempotencyKey: string) =>
    req<ROrder>(`/public/catalogs/${encodeURIComponent(slug)}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(input),
    }),
};
