/**
 * Repetição de agendamentos. Mesma regra da API (internal/domain/messaging/recurrence.go):
 * a data original (anchor) define horário, dia da semana e dia do mês; em meses sem o dia
 * (31 em abril), vale o último dia do mês.
 */
import type { Recurrence, RecurrenceFrequency } from '../domain/types';

export const RECURRENCE_LABEL: Record<RecurrenceFrequency, string> = {
  daily: 'Todo dia', weekly: 'Toda semana', monthly: 'Todo mês', yearly: 'Todo ano',
};

function occurrence(anchor: Date, frequency: RecurrenceFrequency, k: number): Date {
  const d = new Date(anchor);
  if (frequency === 'daily') d.setDate(d.getDate() + k);
  else if (frequency === 'weekly') d.setDate(d.getDate() + 7 * k);
  else {
    const months = frequency === 'monthly' ? k : 12 * k;
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + months + 1, 0).getDate();
    d.setDate(1);
    d.setMonth(anchor.getMonth() + months);
    d.setDate(Math.min(anchor.getDate(), last));
  }
  return d;
}

const PERIOD_DAYS: Record<RecurrenceFrequency, number> = { daily: 1, weekly: 7, monthly: 31, yearly: 366 };

/** Primeira ocorrência depois de `after` (undefined = a repetição terminou). */
export function nextOccurrence(r: Recurrence, after: Date): string | undefined {
  const anchor = new Date(r.anchor);
  let k = Math.max(0, Math.floor((after.getTime() - anchor.getTime()) / 86_400_000 / PERIOD_DAYS[r.frequency]) - 1);
  for (;; k++) {
    const d = occurrence(anchor, r.frequency, k);
    if (d <= after) continue;
    return r.until && d > new Date(r.until) ? undefined : d.toISOString();
  }
}

/** Ocorrências depois de `after` até `to` (para mostrar as próximas no calendário). */
export function occurrencesUntil(r: Recurrence, after: Date, to: Date): string[] {
  const out: string[] = [];
  for (let at = nextOccurrence(r, after); at && new Date(at) <= to; at = nextOccurrence(r, new Date(at))) out.push(at);
  return out;
}

const hhmm = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Ex.: "Toda semana (segunda-feira) às 09:00 · até 31/12/2026". */
export function recurrenceText(r: Recurrence): string {
  const d = new Date(r.anchor);
  const detail = {
    daily: '',
    weekly: ` (${d.toLocaleDateString('pt-BR', { weekday: 'long' })})`,
    monthly: ` (dia ${d.getDate()})`,
    yearly: ` (${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })})`,
  }[r.frequency];
  return `${RECURRENCE_LABEL[r.frequency]}${detail} às ${hhmm(d)}${r.until ? ` · até ${new Date(r.until).toLocaleDateString('pt-BR')}` : ''}`;
}

/** Identifica a repetição, para saber se mudou desde o último envio ao servidor. */
export const recurrenceKey = (r?: Recurrence) =>
  (r ? `${r.frequency}|${r.until ? new Date(r.until).getTime() : ''}|${new Date(r.anchor).getTime()}` : '');
