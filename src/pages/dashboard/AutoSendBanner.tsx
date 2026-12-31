import { AlertTriangle, CheckCircle2, Cloud } from 'lucide-react';
import { useAuthUser, useWaState, WA_STATUS_UI } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';
import { go } from './router';

/** Situação da fila do servidor: agendamentos e campanhas saem por lá. */
export function AutoSendBanner({ compact: _compact }: { compact?: boolean }) {
  const wa = useWaState();
  const u = useAuthUser();
  const state = wa?.status?.status;
  let problem: string | null = null;
  if (u?.role === 'admin') problem = 'administrador não envia mensagens (entre como dono ou atendente)';
  else if (!u) problem = 'você não está logado';
  else if (!wa?.status) problem = `a API não respondeu${wa?.error?.message ? ` (${wa.error.message})` : ''}`;
  else if (state !== 'connected') problem = `o WhatsApp da empresa está: ${(WA_STATUS_UI[state!]?.text ?? state)!.toLowerCase()} — a fila espera e envia quando conectar (com mais de 24 h de atraso, vira falha)`;
  const ok = !problem;
  return (
    <div className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-xs', ok ? 'border-success/30 bg-success/[.06] text-success' : 'border-warn/30 bg-warn/[.06] text-warn')}>
      {ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
      <span className="flex-1">
        {ok
          ? <>Fila do servidor ativa: agendamentos e campanhas saem no horário pelo <b>WhatsApp da empresa</b>, mesmo com o navegador fechado.</>
          : <>Envios pausados porque {problem}.</>}
      </span>
      {u && u.role !== 'admin' && state !== 'connected' && <button onClick={() => go('#/whatsapp')} className="flex shrink-0 items-center gap-1 font-medium underline-offset-2 hover:underline"><Cloud className="h-3 w-3" />WhatsApp</button>}
    </div>
  );
}
