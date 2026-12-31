import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, BadgeDollarSign, CircleDollarSign, Hourglass, ListTodo, Receipt, Table2, BarChart3, XCircle } from 'lucide-react';
import { fmtBRL, fmtBRLShort, fmtDateTime, PAYMENT_METHOD, type PaymentMethod, type Task } from '@/core';
import { Badge, Button, Card, Empty, Select, SectionTitle, Skeleton } from '@/ui/components/ui';
import { useContactMap, useTasks } from '@/ui/hooks/data';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { go, openContact } from './router';

/*
 * Painel de Vendas: soma o campo "valor" das tarefas.
 * - Concluída  → entra no faturamento do mês em que foi concluída.
 * - Pendente / Em andamento → "a receber", no mês do prazo (ou da criação, se não tiver prazo).
 * - Cancelada  → só aparece no total de canceladas.
 * Cores: azul = concluídas, laranja = pendentes (paleta validada para daltonismo nos dois temas).
 */

type Period = 3 | 6 | 12 | 'year';
const PERIODS: [Period, string][] = [[3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Últimos 12 meses'], ['year', 'Este ano']];
const NO_PAY = 'none';
const NO_CAT = '(sem categoria)';

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (k: string, long = false) => {
  const [y, m] = k.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', long ? { month: 'long', year: 'numeric' } : { month: 'short' }).replace('.', '');
  return long ? s.charAt(0).toUpperCase() + s.slice(1) : `${s}/${String(y).slice(2)}`;
};
const isOpen = (t: Task) => t.status === 'pending' || t.status === 'in_progress';
/** Mês em que a tarefa conta: conclusão para concluídas, prazo (ou criação) para as abertas. */
const taskMonth = (t: Task) => monthKey(new Date(t.status === 'done' ? t.completedAt ?? t.updatedAt : t.dueAt ?? t.createdAt));
const payKey = (t: Task) => t.paymentMethod ?? NO_PAY;
const payLabel = (k: string) => (k === NO_PAY ? 'Não informada' : PAYMENT_METHOD[k as PaymentMethod]);

function monthsOf(period: Period, now = new Date()): string[] {
  const n = period === 'year' ? now.getMonth() + 1 : period;
  return Array.from({ length: n }, (_, i) => monthKey(new Date(now.getFullYear(), now.getMonth() - (n - 1 - i), 1)));
}

interface Sums { done: number; open: number; doneN: number; openN: number }
const zero = (): Sums => ({ done: 0, open: 0, doneN: 0, openN: 0 });
function add(s: Sums, t: Task) {
  if (t.status === 'done') { s.done += t.value ?? 0; s.doneN++; } else if (isOpen(t)) { s.open += t.value ?? 0; s.openN++; }
}

export function Sales() {
  const tasks = useTasks();
  const cmap = useContactMap();
  const [period, setPeriod] = useState<Period>(6);
  const [cat, setCat] = useState('');
  const [pay, setPay] = useState('');
  const [view, setView] = useState<'charts' | 'table'>('charts');

  const withValue = useMemo(() => (tasks ?? []).filter((t) => t.value != null && t.value > 0), [tasks]);
  const categories = useMemo(() => Array.from(new Set(withValue.map((t) => t.category?.trim() || NO_CAT))).sort((a, b) => a.localeCompare(b, 'pt-BR')), [withValue]);

  const data = useMemo(() => {
    const months = monthsOf(period);
    const inPeriod = new Set(months);
    const curMonth = monthKey(new Date());
    const prevMonth = monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
    const passes = (t: Task) => (!cat || (t.category?.trim() || NO_CAT) === cat) && (!pay || payKey(t) === pay);
    const byMonth = new Map(months.map((m) => [m, zero()]));
    const byPay = new Map<string, Sums>();
    const byCat = new Map<string, Sums>();
    const total = zero();
    let cancelled = 0, cancelledN = 0, overdue = 0, overdueN = 0;
    const cur = zero(), prev = zero();
    const nowIso = new Date().toISOString();
    const rows: Task[] = [];
    for (const t of withValue) {
      if (!passes(t)) continue;
      const m = taskMonth(t);
      if (m === curMonth) add(cur, t);
      if (m === prevMonth) add(prev, t);
      // abertas e atrasadas contam mesmo com prazo antes do período: ainda são dinheiro a receber
      if (isOpen(t) && t.dueAt && t.dueAt < nowIso) { overdue += t.value!; overdueN++; }
      if (!inPeriod.has(m)) continue;
      if (t.status === 'cancelled') { cancelled += t.value!; cancelledN++; continue; }
      rows.push(t);
      add(byMonth.get(m)!, t);
      add(total, t);
      const pk = payKey(t); if (!byPay.has(pk)) byPay.set(pk, zero()); add(byPay.get(pk)!, t);
      const ck = t.category?.trim() || NO_CAT; if (!byCat.has(ck)) byCat.set(ck, zero()); add(byCat.get(ck)!, t);
    }
    const sortRows = (m: Map<string, Sums>) => Array.from(m.entries()).sort((a, b) => b[1].done - a[1].done || b[1].open - a[1].open);
    return {
      months: months.map((m) => ({ key: m, ...byMonth.get(m)! })), total, cur, prev, cancelled, cancelledN, overdue, overdueN,
      byPay: sortRows(byPay).map(([k, s]) => ({ key: k, label: payLabel(k), ...s })),
      byCat: sortRows(byCat).map(([k, s]) => ({ key: k, label: k, ...s })),
      top: rows.filter((t) => t.status === 'done').sort((a, b) => b.value! - a.value!).slice(0, 8),
      curMonth,
    };
  }, [withValue, period, cat, pay]);

  if (!tasks) return <div><PageHeader title="Vendas" /><div className="grid grid-cols-2 gap-3 p-6 md:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[92px]" />)}</div></div>;

  const delta = data.prev.done > 0 ? (data.cur.done - data.prev.done) / data.prev.done : null;
  const ticket = data.total.doneN ? data.total.done / data.total.doneN : 0;

  return (
    <div className="sales-viz">
      <style>{VIZ_CSS}</style>
      <PageHeader title="Vendas" subtitle="Faturamento a partir do valor das tarefas: concluídas, pendentes e formas de pagamento">
        <Button size="sm" variant="ghost" onClick={() => setView(view === 'charts' ? 'table' : 'charts')}>
          {view === 'charts' ? <><Table2 className="h-3.5 w-3.5" />Ver tabela</> : <><BarChart3 className="h-3.5 w-3.5" />Ver gráficos</>}
        </Button>
      </PageHeader>

      <div className="space-y-6 p-6">
        {/* filtros: uma linha acima dos gráficos */}
        <div className="flex flex-wrap items-center gap-2">
          <Select className="w-auto" value={String(period)} onChange={(e) => setPeriod(e.target.value === 'year' ? 'year' : Number(e.target.value) as Period)}>
            {PERIODS.map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
          </Select>
          <Select className="w-auto" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Todas as categorias</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select className="w-auto" value={pay} onChange={(e) => setPay(e.target.value)}>
            <option value="">Todas as formas de pagamento</option>
            {Object.entries(PAYMENT_METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            <option value={NO_PAY}>Não informada</option>
          </Select>
          {(cat || pay) && <Button size="sm" variant="ghost" onClick={() => { setCat(''); setPay(''); }}>Limpar filtros</Button>}
        </div>

        {!withValue.length ? (
          <Card className="p-6">
            <Empty icon={BadgeDollarSign} title="Nenhuma tarefa com valor ainda"
              text="Preencha o campo “Valor (R$)” e a forma de pagamento nas tarefas (no painel ou direto no WhatsApp). Ao concluir a tarefa, o valor entra no faturamento do mês."
              action={<Button variant="primary" size="sm" onClick={() => go('#/tasks')}><ListTodo className="h-3.5 w-3.5" />Ir para Tarefas</Button>} />
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat icon={CircleDollarSign} label={`Faturado em ${monthLabel(data.curMonth, true).split(' ')[0].toLowerCase()}`} value={fmtBRL(data.cur.done)}
                sub={delta == null ? `${data.cur.doneN} concluída(s)` : undefined} delta={delta} />
              <Stat icon={Receipt} label="Faturado no período" value={fmtBRL(data.total.done)} sub={`${data.total.doneN} venda(s) concluída(s)`} />
              <Stat icon={Hourglass} label="A receber no período" value={fmtBRL(data.total.open)} sub={`${data.total.openN} pendente(s)`} />
              <Stat icon={BadgeDollarSign} label="Ticket médio" value={fmtBRL(ticket)} sub="por venda concluída" />
              <Stat icon={XCircle} label="Atrasadas a receber" value={fmtBRL(data.overdue)} sub={`${data.overdueN} com prazo vencido · canceladas no período: ${fmtBRL(data.cancelled)}`} tone={data.overdueN ? 'warn' : undefined} />
            </div>

            {view === 'charts' ? (
              <>
                <Card className="p-4">
                  <SectionTitle action={<Legend />}>Faturamento mensal</SectionTitle>
                  <MonthlyChart months={data.months} />
                </Card>
                <div className="grid gap-6 lg:grid-cols-2">
                  <Card className="p-4">
                    <SectionTitle action={<Legend />}>Por forma de pagamento</SectionTitle>
                    <HBarChart rows={data.byPay} onPick={(k) => setPay(pay === k ? '' : k)} active={pay} />
                  </Card>
                  <Card className="p-4">
                    <SectionTitle action={<Legend />}>Por categoria</SectionTitle>
                    <HBarChart rows={data.byCat} onPick={(k) => setCat(cat === k ? '' : k)} active={cat} />
                  </Card>
                </div>
              </>
            ) : (
              <Tables data={data} />
            )}

            <Card className="p-4">
              <SectionTitle>Maiores vendas concluídas no período</SectionTitle>
              {!data.top.length ? <p className="text-[13px] text-muted">Nenhuma venda concluída no período com esses filtros.</p> : (
                <div className="divide-y divide-border">
                  {data.top.map((t) => {
                    const c = t.contactId ? cmap.get(t.contactId) : undefined;
                    return (
                      <div key={t.id} className="flex items-center gap-3 py-2 text-[13px]">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{t.title}</p>
                          <p className="truncate text-[11px] text-muted">
                            {c ? <button className="hover:text-fg" onClick={() => openContact(c.id)}>{c.name}</button> : 'Sem contato'} · {fmtDateTime(t.completedAt ?? t.updatedAt)}
                          </p>
                        </div>
                        {t.category && <Badge>{t.category}</Badge>}
                        <span className="w-28 text-right text-[11px] text-muted">{payLabel(payKey(t))}</span>
                        <span className="w-28 text-right font-semibold tabular-nums">{fmtBRL(t.value)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- peças

const VIZ_CSS = `
.sales-viz { --s-done:#257de0; --s-open:#f47230; --grid:rgb(var(--border)); }
.dark .sales-viz { --s-done:#338ced; --s-open:#e76624; }
`;

function Stat({ icon: Icon, label, value, sub, delta, tone }: { icon: React.ElementType; label: string; value: string; sub?: string; delta?: number | null; tone?: 'warn' }) {
  return (
    <Card className="p-3.5">
      <div className="flex items-center gap-2 text-xs text-muted"><Icon className={cn('h-3.5 w-3.5', tone === 'warn' && 'text-warn')} /><span className="truncate">{label}</span></div>
      <p className="mt-1.5 text-xl font-semibold tabular-nums">{value}</p>
      {delta != null ? (
        <p className={cn('mt-0.5 flex items-center gap-0.5 text-[11px] font-medium', delta >= 0 ? 'text-success' : 'text-danger')}>
          {delta >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
          {delta >= 0 ? '+' : ''}{(delta * 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% vs mês anterior
        </p>
      ) : sub ? <p className="mt-0.5 text-[11px] text-muted">{sub}</p> : null}
    </Card>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-[11px] text-muted">
      <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--s-done)' }} />Concluídas</span>
      <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--s-open)' }} />Pendentes</span>
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Ticks "redondos" para o eixo de valores (0, 500, 1.000…). */
function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
const axisMoney = (v: number) => (v >= 10_000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} mil` : v.toLocaleString('pt-BR'));

/** Coluna com topo arredondado (4px) e base reta na linha de base. */
function colPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
/** Barra horizontal com ponta arredondada (4px) e início reto no eixo. */
function barPath(x: number, y: number, w: number, h: number) {
  const r = Math.min(4, h / 2, w);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

type MonthRow = { key: string } & Sums;

function MonthlyChart({ months }: { months: MonthRow[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 240, padL = 56, padR = 8, padT = 22, padB = 26;
  const ticks = niceTicks(Math.max(...months.map((m) => Math.max(m.done, m.open)), 0));
  const top = ticks[ticks.length - 1];
  const plotW = width - padL - padR, plotH = H - padT - padB;
  const band = plotW / months.length;
  const bw = Math.min(24, (band - 14) / 2);
  const y = (v: number) => padT + plotH - (v / top) * plotH;
  const last = months.length - 1;
  const h = hover != null ? months[hover] : null;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} role="img" aria-label="Faturamento mensal: concluídas e pendentes por mês">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="var(--grid)" strokeWidth={1} />
            <text x={padL - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[10px] tabular-nums">{axisMoney(t)}</text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = padL + band * i + band / 2;
          const x0 = cx - bw - 1; // 2px de espaço entre as duas colunas
          return (
            <g key={m.key}>
              {hover === i && <rect x={padL + band * i + 2} y={padT} width={band - 4} height={plotH} rx={6} className="fill-fg/[0.04]" />}
              {m.done > 0 && <path d={colPath(x0, y(m.done), bw, y(0) - y(m.done))} fill="var(--s-done)" />}
              {m.open > 0 && <path d={colPath(cx + 1, y(m.open), bw, y(0) - y(m.open))} fill="var(--s-open)" />}
              {/* rótulo só no mês atual (o resto fica no eixo, no tooltip e na tabela) */}
              {i === last && m.done > 0 && <text x={cx} y={y(Math.max(m.done, m.open)) - 6} textAnchor="middle" className="fill-fg text-[10px] font-semibold tabular-nums">Faturado {fmtBRLShort(m.done)}</text>}
              <text x={cx} y={H - 8} textAnchor="middle" className={cn('text-[10px]', i === last ? 'fill-fg font-medium' : 'fill-muted')}>{monthLabel(m.key)}</text>
              <rect x={padL + band * i} y={padT} width={band} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
        <line x1={padL} x2={width - padR} y1={y(0)} y2={y(0)} stroke="rgb(var(--muted) / 0.5)" strokeWidth={1} />
      </svg>
      {h && hover != null && (
        <Tip left={Math.min(width - 190, Math.max(0, padL + band * hover + band / 2 - 95))} top={4}
          title={monthLabel(h.key, true)} rows={[['var(--s-done)', 'Concluídas', h.done, h.doneN], ['var(--s-open)', 'Pendentes', h.open, h.openN]]} />
      )}
    </div>
  );
}

type GroupRow = { key: string; label: string } & Sums;

function HBarChart({ rows, onPick, active }: { rows: GroupRow[]; onPick: (k: string) => void; active: string }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <div ref={ref}><p className="py-6 text-center text-[13px] text-muted">Sem dados no período.</p></div>;
  const labelW = Math.min(130, width * 0.32), valW = 84, rowH = 34, bh = 10;
  const max = Math.max(...rows.map((r) => Math.max(r.done, r.open)), 1);
  const plotW = width - labelW - valW;
  const x = (v: number) => (v / max) * plotW;
  const total = rows.reduce((s, r) => s + r.done, 0);
  const H = rows.length * rowH;
  const h = hover != null ? rows[hover] : null;
  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg width={width} height={H} role="img" aria-label="Valores por grupo: concluídas e pendentes">
        {rows.map((r, i) => {
          const y0 = i * rowH + (rowH - bh * 2 - 2) / 2;
          const on = active === r.key;
          return (
            <g key={r.key} className="cursor-pointer" onClick={() => onPick(r.key)} onMouseEnter={() => setHover(i)}>
              <rect x={0} y={i * rowH} width={width} height={rowH} rx={6} className={cn(hover === i || on ? 'fill-fg/[0.05]' : 'fill-transparent')} />
              <text x={labelW - 10} y={i * rowH + rowH / 2} dy="0.32em" textAnchor="end" className={cn('text-[12px]', on ? 'fill-fg font-semibold' : 'fill-fg')}>
                {r.label.length > 18 ? r.label.slice(0, 17) + '…' : r.label}
              </text>
              <line x1={labelW} x2={labelW} y1={i * rowH + 4} y2={(i + 1) * rowH - 4} stroke="rgb(var(--muted) / 0.5)" />
              {r.done > 0 && <path d={barPath(labelW, y0, Math.max(2, x(r.done)), bh)} fill="var(--s-done)" />}
              {r.open > 0 && <path d={barPath(labelW, y0 + bh + 2, Math.max(2, x(r.open)), bh)} fill="var(--s-open)" />}
              <text x={width - 4} y={i * rowH + rowH / 2} dy="0.32em" textAnchor="end" className="fill-fg text-[11px] font-semibold tabular-nums">{fmtBRLShort(r.done)}</text>
            </g>
          );
        })}
      </svg>
      {h && hover != null && (
        <Tip left={Math.max(0, Math.min(width - 190, labelW))} top={(hover + 1) * rowH}
          title={`${h.label}${total ? ` · ${((h.done / total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% do faturado` : ''}`}
          rows={[['var(--s-done)', 'Concluídas', h.done, h.doneN], ['var(--s-open)', 'Pendentes', h.open, h.openN]]} hint="Clique para filtrar" />
      )}
      <p className="mt-1 text-right text-[10px] text-muted">Valor à direita: faturado (concluídas)</p>
    </div>
  );
}

function Tip({ left, top, title, rows, hint }: { left: number; top: number; title: string; rows: [string, string, number, number][]; hint?: string }) {
  return (
    <div className="pointer-events-none absolute z-10 w-[190px] rounded-lg border border-border bg-card p-2.5 text-[11px] shadow-lg animate-fade-in" style={{ left, top }}>
      <p className="mb-1.5 font-semibold text-fg">{title}</p>
      {rows.map(([color, label, v, n]) => (
        <div key={label} className="flex items-center gap-1.5 py-0.5">
          <i className="h-2 w-2 rounded-sm" style={{ background: color }} />
          <span className="text-muted">{label}</span>
          <span className="ml-auto font-semibold tabular-nums text-fg">{fmtBRL(v)}</span>
          <span className="w-6 text-right tabular-nums text-muted">{n}</span>
        </div>
      ))}
      {hint && <p className="mt-1 text-[10px] text-muted">{hint}</p>}
    </div>
  );
}

function Tables({ data }: { data: { months: MonthRow[]; byPay: GroupRow[]; byCat: GroupRow[]; total: Sums } }) {
  const T = ({ title, head, rows }: { title: string; head: string; rows: { key: string; label: string; s: Sums }[] }) => (
    <Card className="overflow-hidden">
      <p className="border-b border-border px-4 py-2.5 text-[13px] font-semibold">{title}</p>
      <table className="w-full text-[12px]">
        <thead className="bg-bg2 text-left text-muted">
          <tr><th className="px-4 py-2 font-medium">{head}</th><th className="px-2 py-2 text-right font-medium">Concluídas</th><th className="px-2 py-2 text-right font-medium">Qtd.</th><th className="px-2 py-2 text-right font-medium">Pendentes</th><th className="px-4 py-2 text-right font-medium">Qtd.</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="px-4 py-1.5">{r.label}</td>
              <td className="px-2 py-1.5 text-right font-medium tabular-nums">{fmtBRL(r.s.done)}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-muted">{r.s.doneN}</td>
              <td className="px-2 py-1.5 text-right tabular-nums">{fmtBRL(r.s.open)}</td>
              <td className="px-4 py-1.5 text-right tabular-nums text-muted">{r.s.openN}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-border bg-bg2 font-semibold">
          <tr><td className="px-4 py-2">Total</td><td className="px-2 py-2 text-right tabular-nums">{fmtBRL(data.total.done)}</td><td className="px-2 py-2 text-right tabular-nums">{data.total.doneN}</td><td className="px-2 py-2 text-right tabular-nums">{fmtBRL(data.total.open)}</td><td className="px-4 py-2 text-right tabular-nums">{data.total.openN}</td></tr>
        </tfoot>
      </table>
    </Card>
  );
  return (
    <div className="grid gap-6">
      <T title="Faturamento mensal" head="Mês" rows={data.months.map((m) => ({ key: m.key, label: monthLabel(m.key, true), s: m }))} />
      <div className="grid gap-6 lg:grid-cols-2">
        <T title="Por forma de pagamento" head="Forma" rows={data.byPay.map((r) => ({ key: r.key, label: r.label, s: r }))} />
        <T title="Por categoria" head="Categoria" rows={data.byCat.map((r) => ({ key: r.key, label: r.label, s: r }))} />
      </div>
    </div>
  );
}
