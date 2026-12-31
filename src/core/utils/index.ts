// Utilitários puros (sem efeitos colaterais).

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

export const nowISO = () => new Date().toISOString();

// ---------- Telefone ----------

/**
 * Normaliza para dígitos E.164 sem "+". Aplica DDI padrão quando o número parece local.
 * Ex.: "(88) 99999-9999" → "5588999999999".
 */
export function normalizePhone(input: string, defaultCountry = '55'): string {
  let d = (input || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  // Número brasileiro local (DDD + 8/9 dígitos), com ou sem 0 de operadora
  if (defaultCountry === '55') {
    if (d.startsWith('0') && (d.length === 11 || d.length === 12)) d = d.slice(1);
    if (d.length === 10 || d.length === 11) d = '55' + d;
  } else if (d.length <= 11 && !d.startsWith(defaultCountry)) {
    d = defaultCountry + d;
  }
  return d;
}

/** Chave de comparação para detectar duplicados (ignora o 9º dígito em celulares BR). */
export function phoneKey(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') return d.slice(0, 4) + d.slice(5);
  return d;
}

export function formatPhone(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4);
    const rest = d.slice(4);
    const split = rest.length === 9 ? 5 : 4;
    return `+55 ${ddd} ${rest.slice(0, split)}-${rest.slice(split)}`;
  }
  return d ? `+${d}` : '';
}

export const isValidPhone = (phone: string) => /^\d{10,15}$/.test(phone);

export const whatsappUrl = (phone: string, text?: string) =>
  `https://web.whatsapp.com/send?phone=${phone}${text ? `&text=${encodeURIComponent(text)}` : ''}`;

// ---------- Datas ----------

export const startOfDay = (d = new Date()) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
export const endOfDay = (d = new Date()) => {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
};
export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
export const daysBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / 86_400_000);

export function relativeTime(iso?: string): string {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  const abs = Math.abs(diff);
  const fut = diff < 0;
  const m = Math.round(abs / 60_000);
  const h = Math.round(abs / 3_600_000);
  const dd = Math.round(abs / 86_400_000);
  let s: string;
  if (m < 1) return 'agora';
  if (m < 60) s = `${m} min`;
  else if (h < 24) s = `${h} h`;
  else if (dd < 30) s = `${dd} d`;
  else if (dd < 365) s = `${Math.round(dd / 30)} meses`;
  else s = `${Math.round(dd / 365)} anos`;
  return fut ? `em ${s}` : `há ${s}`;
}

export const fmtDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
export const fmtDateTime = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '—';
export const fmtTime = (iso?: string) =>
  iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
export const fmtMoney = (v?: number) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

/** Valor em reais com centavos (R$ 1.234,50). */
export const fmtBRL = (v?: number) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
/** Valor compacto para eixos e cartões (R$ 12,9 mil). */
export const fmtBRLShort = (v: number) => (Math.abs(v) >= 1000 ? `R$ ${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : fmtBRL(v));
/** "1.234,50" / "1234.5" → 1234.5; vazio ou inválido → undefined. */
export function parseBRL(raw: string): number | undefined {
  const t = raw.trim().replace(/[R$\s]/g, '');
  if (!t) return undefined;
  const n = Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}

/** Converte ISO → valor de <input type="datetime-local"> no fuso local */
export function toLocalInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16);
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : undefined);

export function isWithinHours(date: Date, start: string, end: string): boolean {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const mins = date.getHours() * 60 + date.getMinutes();
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  return s <= e ? mins >= s && mins < e : mins >= s || mins < e; // suporta janela que cruza meia-noite
}

// ---------- Templates ----------

export const extractVariables = (content: string) =>
  Array.from(new Set(Array.from(content.matchAll(/\{\{\s*(\w+)\s*\}\}/g)).map((m) => m[1])));

export function renderTemplate(content: string, vars: Record<string, string | undefined>): string {
  return content.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key: string) => {
    const v = vars[key] ?? vars[key.toLowerCase()];
    return v != null && v !== '' ? v : all;
  });
}

// ---------- Texto ----------

export const normalizeText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('') || '?';

// ---------- CSV (RFC 4180) ----------

export function parseCSV(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function toCSV(rows: (string | number | undefined | null)[][]): string {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
