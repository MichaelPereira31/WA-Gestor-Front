// Kit de componentes no estilo shadcn/ui (sem dependências extras).
import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Check, AlertTriangle, Info, Loader2 } from 'lucide-react';
import { cn } from '../lib';
import type { Tone } from '@/core/domain/labels';
import { initials } from '@/core/utils';

// ---------------- Button ----------------
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type BtnSize = 'sm' | 'md' | 'icon' | 'icon-sm';
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: BtnSize;
  loading?: boolean;
}
const btnV: Record<BtnVariant, string> = {
  primary: 'bg-primary text-white hover:bg-primary/90 shadow-sm shadow-primary/20',
  secondary: 'bg-card text-fg border border-border hover:bg-border/50',
  outline: 'border border-border text-fg hover:bg-card',
  ghost: 'text-muted hover:text-fg hover:bg-card',
  danger: 'bg-danger/10 text-danger border border-danger/30 hover:bg-danger/20',
};
const btnS: Record<BtnSize, string> = {
  sm: 'h-7 px-2.5 text-xs gap-1.5',
  md: 'h-8 px-3 text-[13px] gap-2',
  icon: 'h-8 w-8',
  'icon-sm': 'h-7 w-7',
};
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, className, children, disabled, ...p },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'focus-ring inline-flex shrink-0 items-center justify-center rounded-md font-medium transition-all active:scale-[.97] disabled:pointer-events-none disabled:opacity-50',
        btnV[variant],
        btnS[size],
        className,
      )}
      {...p}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {children}
    </button>
  );
});

// ---------------- Inputs ----------------
const field =
  'focus-ring w-full rounded-md border border-border bg-bg2 px-2.5 text-[13px] text-fg placeholder:text-muted/70 transition-colors focus:border-primary/60';
export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cn(field, 'h-8', className)} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...p },
  ref,
) {
  return <textarea ref={ref} className={cn(field, 'min-h-[72px] resize-y py-2 leading-relaxed', className)} {...p} />;
});
export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...p }, ref) {
  return <select ref={ref} className={cn(field, 'h-8 cursor-pointer pr-7', className)} {...p} />;
});
export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-muted/80">{hint}</span>}
    </label>
  );
}
export function Checkbox({ checked, onChange, disabled, className, ...p }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; className?: string } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'>) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={cn(
        'focus-ring flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
        checked ? 'border-primary bg-primary text-white' : 'border-border bg-bg2 hover:border-muted',
        disabled && 'cursor-not-allowed opacity-45',
        className,
      )}
      {...p}
    >
      {checked && <Check className="h-3 w-3" strokeWidth={3} />}
    </button>
  );
}
export function Switch({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => { if (!disabled) onChange(!checked); }}
      className={cn('focus-ring relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-border', disabled && 'cursor-not-allowed opacity-45')}
    >
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all', checked ? 'left-[18px]' : 'left-0.5')} />
    </button>
  );
}

// ---------------- Display ----------------
const toneCls: Record<Tone, string> = {
  neutral: 'bg-muted/10 text-muted border-muted/20',
  blue: 'bg-primary/10 text-primary border-primary/25',
  green: 'bg-success/10 text-success border-success/25',
  amber: 'bg-warn/10 text-warn border-warn/25',
  red: 'bg-danger/10 text-danger border-danger/25',
};
export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1 whitespace-nowrap rounded border px-1.5 text-[11px] font-medium', toneCls[tone], className)}>
      {children}
    </span>
  );
}
export function TagChip({ name, color, onRemove, size = 'sm' }: { name: string; color: string; onRemove?: () => void; size?: 'xs' | 'sm' }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-medium', size === 'xs' ? 'h-4 px-1.5 text-[10px]' : 'h-5 px-2 text-[11px]')}
      style={{ color, borderColor: color + '55', background: color + '18' }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
      {name}
      {onRemove && (
        <button onClick={onRemove} className="-mr-0.5 opacity-60 hover:opacity-100" aria-label={`Remover ${name}`}>
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );
}
export function DemoBadge() {
  return <span className="rounded bg-warn/15 px-1 text-[9px] font-bold uppercase tracking-wider text-warn">demo</span>;
}
const AV_COLORS = ['#3B82F6', '#22C55E', '#F59E0B', '#A855F7', '#EC4899', '#14B8A6', '#EF4444'];
export function Avatar({ name, src, size = 32 }: { name: string; src?: string; size?: number }) {
  const color = AV_COLORS[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % AV_COLORS.length];
  if (src) return <img src={src} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />;
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full font-semibold"
      style={{ width: size, height: size, fontSize: size * 0.38, background: color + '22', color }}
    >
      {initials(name)}
    </span>
  );
}
export function Card({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('rounded-xl border border-border bg-card', className)} {...p}>
      {children}
    </div>
  );
}
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-border bg-bg2 px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted">{children}</kbd>;
}
export function Empty({ icon: Icon, title, text, action }: { icon: React.ElementType; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center animate-fade-in">
      <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-bg2">
        <Icon className="h-5 w-5 text-muted" />
      </div>
      <p className="text-sm font-medium">{title}</p>
      {text && <p className="max-w-xs text-xs text-muted">{text}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-border/50', className)} />;
}

// ---------------- Overlay: Modal / Drawer ----------------
function useEsc(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
}
export function Modal({
  open, onClose, title, description, children, footer, width = 480,
}: { open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEsc(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/60 p-2 backdrop-blur-[2px] animate-fade-in sm:p-4" onMouseDown={onClose}>
      <div className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-xl border border-border bg-bg2 shadow-2xl animate-pop-in sm:max-h-[90vh]" style={{ maxWidth: width }} onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal>
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-3.5 py-3 sm:px-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold leading-snug">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Fechar">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-4">{children}</div>
        {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-3.5 py-3 sm:px-4">{footer}</div>}
      </div>
    </div>
  );
}
export function Drawer({ open, onClose, children, width = 560 }: { open: boolean; onClose: () => void; children: ReactNode; width?: number }) {
  useEsc(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/40 animate-fade-in" onMouseDown={onClose}>
      <div className="h-full w-full overflow-hidden border-l border-border bg-bg2 shadow-2xl animate-slide-in" style={{ maxWidth: width }} onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

// ---------------- Dropdown menu ----------------
export interface MenuItem {
  label: string;
  icon?: React.ElementType;
  onClick: () => void;
  danger?: boolean;
  hidden?: boolean;
}
export function Menu({ trigger, items, align = 'right' }: { trigger: ReactNode; items: MenuItem[]; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  useEsc(open, () => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      <div onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{trigger}</div>
      {open && (
        <div className={cn('absolute z-30 mt-1 min-w-[180px] rounded-lg border border-border bg-bg2 p-1 shadow-xl animate-pop-in', align === 'right' ? 'right-0' : 'left-0')}>
          {items.filter((i) => !i.hidden).map((i) => (
            <button
              key={i.label}
              onClick={(e) => { e.stopPropagation(); setOpen(false); i.onClick(); }}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-card', i.danger ? 'text-danger' : 'text-fg')}
            >
              {i.icon && <i.icon className="h-3.5 w-3.5 opacity-70" />}
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------- Toasts + Confirm ----------------
interface ToastItem { id: number; kind: 'success' | 'error' | 'info'; text: string; action?: { label: string; run: () => void } }
interface ConfirmOpts { title: string; text?: string; confirmLabel?: string; danger?: boolean }
interface FeedbackCtx {
  toast: (text: string, kind?: ToastItem['kind'], action?: ToastItem['action']) => void;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  /** Executa uma ação e mostra erro de domínio como toast. */
  run: <T>(fn: () => Promise<T>, success?: string) => Promise<T | undefined>;
}
const Ctx = createContext<FeedbackCtx | null>(null);
export const useFeedback = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('FeedbackProvider ausente');
  return c;
};
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirm] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const toast = useCallback<FeedbackCtx['toast']>((text, kind = 'success', action) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 6000 : 3200);
  }, []);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setConfirm({ ...o, resolve })), []);
  const run = useCallback<FeedbackCtx['run']>(
    async (fn, success) => {
      try {
        const r = await fn();
        if (success) toast(success);
        return r;
      } catch (e) {
        toast((e as Error).message || 'Algo deu errado.', 'error');
        return undefined;
      }
    },
    [toast],
  );
  const close = (v: boolean) => {
    confirmState?.resolve(v);
    setConfirm(null);
  };
  return (
    <Ctx.Provider value={{ toast, confirm, run }}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-16 z-[60] flex flex-col gap-2 sm:inset-x-auto sm:bottom-4 sm:right-4">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex w-full items-center gap-2.5 rounded-lg border border-border bg-bg2 px-3 py-2.5 shadow-xl animate-pop-in sm:min-w-[240px] sm:max-w-sm">
            {t.kind === 'success' ? <Check className="h-4 w-4 text-success" /> : t.kind === 'error' ? <AlertTriangle className="h-4 w-4 text-danger" /> : <Info className="h-4 w-4 text-primary" />}
            <span className="flex-1 text-[13px]">{t.text}</span>
            {t.action && (
              <button
                className="text-xs font-semibold text-primary hover:underline"
                onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
      <Modal
        open={!!confirmState}
        onClose={() => close(false)}
        title={confirmState?.title ?? ''}
        width={400}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>Cancelar</Button>
            <Button variant={confirmState?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
              {confirmState?.confirmLabel ?? 'Confirmar'}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted">{confirmState?.text}</p>
      </Modal>
    </Ctx.Provider>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</h3>
      {action}
    </div>
  );
}
