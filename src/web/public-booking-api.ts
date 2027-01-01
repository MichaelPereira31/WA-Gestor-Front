// Cliente HTTP público da Página de Agendamento (/agendar/:slug), sem autenticação.
import { API_URL } from '@/config';
import type { RAppointment, RAvailableSlot, RPublicBookingInfo, RPublicBookingInput } from '@/core';

export class PublicBookingError extends Error {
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
    throw new PublicBookingError(res.status, body.error || `Erro HTTP ${res.status}`, body.field);
  }
  return body as T;
}

export const publicBookingApi = {
  getInfo: (slug: string) => req<RPublicBookingInfo>(`/public/booking/${encodeURIComponent(slug)}`),
  getSlots: (slug: string, p: { service_id: string; date: string; professional_id?: string }) => {
    const qs = new URLSearchParams({ service_id: p.service_id, date: p.date });
    if (p.professional_id) qs.set('professional_id', p.professional_id);
    return req<RAvailableSlot[]>(`/public/booking/${encodeURIComponent(slug)}/slots?${qs.toString()}`);
  },
  createBooking: (slug: string, input: RPublicBookingInput, idempotencyKey: string) =>
    req<RAppointment>(`/public/booking/${encodeURIComponent(slug)}/appointments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(input),
    }),
};
