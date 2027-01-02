import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Loader2, QrCode, LogOut, Power, AlertTriangle, Unplug, RefreshCw, Smartphone, LogIn, Eye, EyeOff, Trash2, Maximize2 } from 'lucide-react';
import { APP_NAME, AUTH_USER_KEY, ROLE_LABEL, formatPhone, type WaUser, type WhatsAppSession } from '@/core';
import { PRIVACY_URL, TERMS_URL } from '@/config';
import { isExtension, onStorageChange, storageGet } from '@/shared/runtime';
import { dispatchWebWaApi } from '@/web/waapi-router';
import { Badge, Button, Card, Checkbox, Field, Input, useFeedback } from '../components/ui';
import { cn, openDashboard } from '../lib';

// ---------------- chamadas à API (service worker na extensão; fetch direto na versão web) ----------------

export interface WaCallError { code: string; message: string; field?: string; retryAfter?: number; status?: number }
export class WaCallException extends Error implements WaCallError {
  code: string; field?: string; retryAfter?: number; status?: number;
  constructor(e: WaCallError) { super(e.message); this.code = e.code; this.field = e.field; this.retryAfter = e.retryAfter; this.status = e.status; }
}
export async function waCall<T = unknown>(action: string, params?: unknown): Promise<T> {
  if (!isExtension) {
    try {
      return await dispatchWebWaApi<T>(action, params);
    } catch (e) {
      const err = e as WaCallError;
      throw new WaCallException({ code: err.code ?? 'unknown', message: err.message ?? 'Erro desconhecido.', field: err.field, retryAfter: err.retryAfter, status: err.status });
    }
  }
  const r = (await chrome.runtime.sendMessage({ kind: 'waapi', action, params })) as { ok: boolean; data?: T; error?: WaCallError } | undefined;
  if (!r) throw new WaCallException({ code: 'no_response', message: 'A extensão não respondeu. Recarregue a extensão em chrome://extensions.' });
  if (!r.ok) throw new WaCallException(r.error ?? { code: 'unknown', message: 'Erro desconhecido.' });
  return r.data as T;
}

export interface WaApiState { status: WhatsAppSession | null; error?: WaCallError | null; updatedAt: string }

/** Status do WhatsApp publicado pelo service worker (ou pelo runtime web). */
export function useWaState(): WaApiState | null {
  const [st, setSt] = useState<WaApiState | null>(null);
  useEffect(() => {
    waCall<WaApiState | undefined>('getState').then((s) => setSt(s ?? null)).catch(() => {});
    return onStorageChange('session', 'waApiState', (v) => setSt((v as WaApiState | undefined) ?? null));
  }, []);
  return st;
}

/** Usuário logado (sem token). undefined = carregando, null = deslogado. */
export function useAuthUser(): WaUser | null | undefined {
  const [u, setU] = useState<WaUser | null | undefined>(undefined);
  useEffect(() => {
    storageGet<WaUser>('local', AUTH_USER_KEY).then((r) => setU(r ?? null)).catch(() => setU(null));
    return onStorageChange('local', AUTH_USER_KEY, (v) => setU((v as WaUser | undefined) ?? null));
  }, []);
  return u;
}

export const WA_STATUS_UI: Record<string, { text: string; tone: string }> = {
  disconnected: { text: 'Desconectado', tone: 'text-muted' },
  pairing: { text: 'Aguardando leitura do QR code', tone: 'text-warn' },
  connecting: { text: 'QR lido, conectando…', tone: 'text-primary' },
  connected: { text: 'Conectado', tone: 'text-success' },
};

// ---------------- login ----------------

export function LoginScreen({ compact }: { compact?: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; field?: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr({ text: 'E-mail inválido.', field: 'email' });
    if (password.length < 8) return setErr({ text: 'A senha tem pelo menos 8 caracteres.', field: 'password' });
    setBusy(true); setErr(null);
    try {
      const u = await waCall<WaUser>('login', { email, password, remember });
      // dono vai direto para a tela do QR code
      if (u.role === 'owner' && (!isExtension || location.pathname.endsWith('dashboard.html'))) location.hash = '#/whatsapp';
    } catch (e) {
      const x = e as WaCallException;
      const text = x.status === 401 ? 'E-mail ou senha inválidos.'
        : x.status === 403 ? 'Sua conta (ou a conta da sua empresa) está desativada.'
        : x.message;
      setErr({ text, field: x.field });
    } finally { setBusy(false); }
  };

  return (
    <div className={cn('flex items-center justify-center', compact ? 'p-4' : 'h-full overflow-y-auto p-6')}>
      <Card className="w-full max-w-sm p-6">
        <div className="mb-5 flex items-center gap-2.5">
          <img src="icons/icon128.png" className="h-9 w-9 shrink-0" alt={APP_NAME} />
          <div>
            <p className="text-sm font-semibold">{APP_NAME}</p>
            <p className="text-xs text-muted">Entre com a conta da sua empresa</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <Field label="E-mail"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com" autoFocus className={cn(err?.field === 'email' && 'border-danger')} /></Field>
          <Field label="Senha">
            <div className="relative">
              <Input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={cn('pr-8', err?.field === 'password' && 'border-danger')} maxLength={72} />
              <button type="button" className="absolute right-2 top-2 text-muted" onClick={() => setShow(!show)} aria-label="Mostrar senha">{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
            </div>
          </Field>
          <label className="flex items-start gap-2 text-xs text-muted">
            <Checkbox checked={remember} onChange={setRemember} className="mt-0.5" />
            <span>Manter conectado — a extensão entra de novo sozinha quando a sessão expira (a cada 1 h), para os envios agendados não pararem.</span>
          </label>
          {err && <p className="flex items-start gap-1.5 text-xs text-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{err.text}</p>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}><LogIn className="h-4 w-4" />Entrar</Button>
          <p className="text-center text-[11px] text-muted">Não tem conta? Peça ao dono da sua empresa (ou ao administrador) para criar o seu acesso.</p>
          {(PRIVACY_URL || TERMS_URL) && (
            <p className="flex justify-center gap-3 text-center text-[11px] text-muted">
              {PRIVACY_URL && <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">Privacidade</a>}
              {TERMS_URL && <a href={TERMS_URL} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-fg">Termos de Uso</a>}
            </p>
          )}
          {!isExtension && (
            <p className="pt-1 text-center text-xs">
              <a href="/" className="text-muted underline-offset-2 hover:text-fg hover:underline">← Voltar para a página inicial</a>
            </p>
          )}
          {compact && <FullScreenLink />}
        </form>
      </Card>
    </div>
  );
}

/** Abre o dashboard numa aba (popup e painel lateral são estreitos) e fecha o popup. */
export function FullScreenLink() {
  const open = () => { openDashboard(); if (location.pathname.endsWith('popup.html')) window.close(); };
  return (
    <button type="button" onClick={open} className="focus-ring mx-auto flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-primary hover:underline">
      <Maximize2 className="h-3.5 w-3.5" />Abrir em tela cheia
    </button>
  );
}

/** Mostra o login enquanto não houver sessão. */
export function AuthGate({ children, compact }: { children: ReactNode; compact?: boolean }) {
  const u = useAuthUser();
  useEffect(() => { if (u) void waCall('me').catch(() => {}); /* valida o token e atualiza os dados */ }, [u?.id]);
  if (u === undefined) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>;
  if (!u) return <LoginScreen compact={compact} />;
  return <>{children}</>;
}

export function UserMenu({ compact }: { compact?: boolean }) {
  const u = useAuthUser();
  const { confirm } = useFeedback();
  if (!u) return null;
  const out = async () => {
    if (!(await confirm({ title: 'Sair da extensão?', text: 'Os envios agendados param até você entrar de novo. Seus contatos e dados do CRM continuam salvos neste navegador.', confirmLabel: 'Sair' }))) return;
    await waCall('logout');
  };
  return (
    <div className={cn('flex items-center gap-2', compact ? 'text-xs' : 'rounded-lg border border-border bg-bg2 p-2 text-xs')}>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{u.name}</p>
        <p className="truncate text-[11px] text-muted">{ROLE_LABEL[u.role]} · {u.email}</p>
      </div>
      <Button size="icon-sm" variant="ghost" title="Sair" onClick={out}><LogOut className="h-4 w-4" /></Button>
    </div>
  );
}

// ---------------- WhatsApp: conectar (owner) / status (user) ----------------

function QrImage({ code }: { code: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(code, { width: 240, margin: 1 }).then(setSrc).catch(() => setSrc('')); }, [code]);
  return src ? <img src={src} alt="QR code do WhatsApp" className="h-56 w-56 rounded-lg bg-white p-2" /> : <div className="flex h-56 w-56 items-center justify-center rounded-lg bg-bg2"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>;
}

function ExpiryBar({ until }: { until?: string }) {
  const [now, setNow] = useState(Date.now());
  const start = useRef(Date.now());
  useEffect(() => { start.current = Date.now(); const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [until]);
  if (!until) return null;
  const end = new Date(until).getTime();
  const pct = Math.max(0, Math.min(100, ((end - now) / Math.max(1, end - start.current)) * 100));
  return <div className="mt-2 h-1 w-56 overflow-hidden rounded bg-bg2"><div className="h-full bg-warn transition-all" style={{ width: `${pct}%` }} /></div>;
}

export function WhatsAppCard() {
  const u = useAuthUser();
  const st = useWaState();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState<string | null>(null);
  const [pairedBefore, setPairedBefore] = useState(false);
  const status = st?.status;
  const s = status?.status;
  const isOwner = u?.role === 'owner';

  useEffect(() => { void waCall('refresh').catch(() => {}); }, []);
  // QR muda a cada ~20 s: consulta o status a cada 2,5 s enquanto pareia/conecta
  useEffect(() => {
    if (s !== 'pairing' && s !== 'connecting') return;
    setPairedBefore(true);
    const t = setInterval(() => void waCall('refresh').catch(() => {}), 2500);
    return () => clearInterval(t);
  }, [s]);

  if (!u || u.role === 'admin') return null;

  const connect = async () => {
    setBusy('connect');
    try { await waCall('connect'); }
    catch (e) { const x = e as WaCallException; if (x.status === 409) void waCall('refresh'); else toast(x.message, 'error'); }
    finally { setBusy(null); }
  };
  const disconnect = async () => {
    if (!(await confirm({ title: 'Pausar a conexão do WhatsApp?', text: 'Os envios param até você conectar de novo. O aparelho continua pareado: reconectar não pede QR code.', confirmLabel: 'Desconectar' }))) return;
    setBusy('disconnect');
    try { await waCall('disconnect'); toast('Conexão pausada'); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };
  const unlink = async () => {
    if (!(await confirm({ title: 'Remover este WhatsApp?', text: 'O aparelho sai da sua conta do WhatsApp. Será preciso ler o QR code novamente (use isto para trocar de número).', danger: true, confirmLabel: 'Remover aparelho' }))) return;
    setBusy('unlink');
    try { await waCall('unlink'); setPairedBefore(false); toast('Aparelho removido'); } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };

  const ui = s ? WA_STATUS_UI[s] : null;
  return (
    <Card className={cn('p-4', s === 'connected' && 'border-success/40')}>
      <div className="flex items-start gap-3">
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border', s === 'connected' ? 'border-success/40 bg-success/10' : 'border-border bg-bg2')}>
          <Smartphone className={cn('h-4 w-4', s === 'connected' ? 'text-success' : 'text-primary')} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-semibold">{isOwner ? 'WhatsApp da empresa' : 'WhatsApp da empresa (do seu dono de conta)'}</p>
            {ui && <span className={cn('flex items-center gap-1 text-xs font-medium', ui.tone)}>{s === 'connected' ? <CheckCircle2 className="h-3.5 w-3.5" /> : s === 'connecting' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}{ui.text}</span>}
            <Button size="icon-sm" variant="ghost" className="ml-auto" title="Atualizar" onClick={() => waCall('refresh')}><RefreshCw className="h-3.5 w-3.5" /></Button>
          </div>
          <p className="mt-0.5 text-xs text-muted">Agendamentos, campanhas e “Enviar agora” saem por esta conexão. Ela fica no servidor: depois de ler o QR, continua conectada mesmo com o navegador fechado.</p>

          {st?.error && !status && <p className="mt-3 flex items-start gap-1.5 text-xs text-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{st.error.message}</p>}

          {status && (
            <div className="mt-4 space-y-3">
              {s === 'connected' && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted">Conectado como <b className="text-fg">{status.push_name ?? '—'}</b>{status.phone ? ` · ${formatPhone(status.phone)}` : ''}</span>
                  {isOwner && (
                    <span className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" onClick={disconnect} loading={busy === 'disconnect'}><Unplug className="h-3.5 w-3.5" />Desconectar</Button>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={unlink} loading={busy === 'unlink'}><Trash2 className="h-3.5 w-3.5" />Remover aparelho</Button>
                    </span>
                  )}
                </div>
              )}

              {s === 'disconnected' && (isOwner ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" onClick={connect} loading={busy === 'connect'}>{pairedBefore ? <><RefreshCw className="h-3.5 w-3.5" />Gerar novo QR</> : <><Power className="h-3.5 w-3.5" />Conectar</>}</Button>
                  <span className="text-xs text-muted">{pairedBefore ? 'O QR expirou sem leitura.' : status.phone ? `Pareado com ${formatPhone(status.phone)} — reconecta sem QR.` : 'Gera um QR code para ler no celular.'}</span>
                  {status.phone && isOwner && <Button size="sm" variant="ghost" className="ml-auto text-danger" onClick={unlink} loading={busy === 'unlink'}><Trash2 className="h-3.5 w-3.5" />Remover aparelho</Button>}
                </div>
              ) : <p className="text-xs text-warn">O WhatsApp da empresa não está conectado. Peça ao dono da conta para conectar — enquanto isso, os envios ficam na fila.</p>)}

              {s === 'pairing' && isOwner && (
                <div className="flex flex-wrap items-start gap-4 rounded-lg border border-warn/30 bg-warn/[.05] p-3">
                  <div>
                    {status.qr_code ? <QrImage code={status.qr_code} /> : <div className="flex h-56 w-56 items-center justify-center rounded-lg bg-bg2"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>}
                    <ExpiryBar until={status.qr_expires_at} />
                  </div>
                  <div className="min-w-[220px] flex-1 text-xs">
                    <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold"><QrCode className="h-4 w-4" />Leia com o WhatsApp do celular</p>
                    <ol className="list-decimal space-y-1 pl-4 text-muted">
                      <li>Abra o WhatsApp no celular.</li>
                      <li>Toque em <b>Aparelhos conectados</b> › <b>Conectar um aparelho</b>.</li>
                      <li>Aponte a câmera para este QR code.</li>
                    </ol>
                    <p className="mt-2 text-[11px] text-muted">O código se renova sozinho a cada ~20 s.</p>
                  </div>
                </div>
              )}
              {s === 'pairing' && !isOwner && <p className="text-xs text-warn">O dono da conta está conectando o WhatsApp agora.</p>}
              {s === 'connecting' && <p className="flex items-center gap-1.5 text-xs text-primary"><Loader2 className="h-3.5 w-3.5 animate-spin" />QR lido, conectando…</p>}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/** Selo curto com o estado da conexão (sidebar/side panel). */
export function WaStatusPill() {
  const st = useWaState();
  const u = useAuthUser();
  if (!u || u.role === 'admin') return null;
  const s = st?.status?.status;
  const tone = s === 'connected' ? 'green' : s === 'pairing' || s === 'connecting' ? 'amber' : 'red';
  return <Badge tone={tone}><Smartphone className="h-3 w-3" />{s ? WA_STATUS_UI[s].text : st?.error ? 'API indisponível' : '…'}</Badge>;
}

// ---------------- sincronização com a API ----------------

export interface RemoteSyncState { running: boolean; lastAt?: string; lastFullAt?: string; error?: string | null; pushed: number; pulled: number; pendingLocal?: number }

export function useRemoteSync(): RemoteSyncState | null {
  const [st, setSt] = useState<RemoteSyncState | null>(null);
  useEffect(() => {
    storageGet<RemoteSyncState>('session', 'remoteSync').then((r) => setSt(r ?? null)).catch(() => {});
    return onStorageChange('session', 'remoteSync', (v) => setSt((v as RemoteSyncState | undefined) ?? null));
  }, []);
  return st;
}

/** Selo + botão "Sincronizar agora": pede ao servidor para reler a agenda do celular e traz tudo da equipe. */
export function RemoteSyncButton() {
  const u = useAuthUser();
  const st = useRemoteSync();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  if (!u || u.role === 'admin') return null;
  const go = async () => {
    setBusy(true);
    try {
      const r = await waCall<{ synced: number }>('syncContactsNow');
      toast(`${r.synced} contato(s) lidos da agenda do celular e sincronizados com a equipe`);
    } catch (e) {
      const x = e as WaCallException;
      if (x.status === 409) { await waCall('sync').catch(() => {}); toast('WhatsApp desconectado: sincronizei só os dados da equipe (a agenda do celular precisa do WhatsApp conectado).', 'info'); }
      else toast(x.message, 'error');
    } finally { setBusy(false); }
  };
  const when = st?.lastAt ? new Date(st.lastAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <span className="flex items-center gap-2">
      <span className={cn('text-[11px]', st?.error ? 'text-danger' : 'text-muted')} title={st?.error ?? undefined}>
        {st?.running || busy ? 'Sincronizando…' : st?.error ? 'Erro na sincronização' : when ? `Sincronizado às ${when}${st?.pendingLocal ? ` · ${st.pendingLocal} pendente(s)` : ''}` : ''}
      </span>
      <Button size="sm" onClick={go} loading={busy}><RefreshCw className="h-3.5 w-3.5" />Sincronizar agora</Button>
    </span>
  );
}
