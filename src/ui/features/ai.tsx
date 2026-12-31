import { useEffect, useState } from 'react';
import { Sparkles, Loader2, Copy, Check, CalendarClock } from 'lucide-react';
import { aiAssist, aiAnalyzeContact, aiReady, type AiAction } from '@/core';
import { Button, Input, Modal, Textarea, useFeedback } from '../components/ui';
import { copyText, cn, openDashboard } from '../lib';

export function useAiReady() {
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    aiReady().then(setReady);
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    const h = () => aiReady().then(setReady);
    chrome.storage.onChanged.addListener(h);
    return () => chrome.storage.onChanged.removeListener(h);
  }, []);
  return ready;
}

const ACTIONS: [AiAction, string][] = [['improve', 'Melhorar'], ['fix', 'Corrigir'], ['formal', 'Mais formal'], ['friendly', 'Mais amigável'], ['shorten', 'Encurtar'], ['expand', 'Detalhar']];

/** Botão ✨ que reescreve o texto de um campo com IA. */
export function AiAssistButton({ text, onResult, contactId, className }: { text: string; onResult: (t: string) => void; contactId?: string; className?: string }) {
  const ready = useAiReady();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [custom, setCustom] = useState('');
  const { toast } = useFeedback();
  if (ready === null) return null;
  const run = async (action: AiAction, instruction?: string) => {
    setBusy(action);
    try {
      onResult(await aiAssist({ action, text, instruction, contactId }));
      setOpen(false);
      setCustom('');
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  return (
    <div className={cn('relative', className)}>
      <Button type="button" size="sm" variant="ghost" className="text-violet-400 hover:text-violet-300" onClick={() => (ready ? setOpen(!open) : openDashboard('#/features'))} title={ready ? 'Assistente de IA' : 'Configure a IA em Recursos'}>
        <Sparkles className="h-3.5 w-3.5" />IA
      </Button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-72 rounded-lg border border-border bg-bg2 p-2 shadow-xl animate-pop-in">
          <div className="flex flex-wrap gap-1">
            {ACTIONS.map(([a, l]) => (
              <button key={a} disabled={!text.trim() || !!busy} onClick={() => run(a)} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 text-[11px] hover:border-violet-400/60 disabled:opacity-40">
                {busy === a && <Loader2 className="h-3 w-3 animate-spin" />}{l}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-1">
            <Input className="h-7 text-xs" placeholder={text.trim() ? 'Pedido livre: ex. ofereça frete grátis' : 'Descreva a mensagem que quer gerar'} value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && custom.trim() && run('custom', custom)} />
            <Button size="sm" variant="primary" disabled={!custom.trim() || !!busy} onClick={() => run('custom', custom)}>{busy === 'custom' ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Gerar'}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Modal "Analisar com IA" na ficha do contato. */
export function AiAnalyzeModal({ open, onClose, contactId, onSchedule }: { open: boolean; onClose: () => void; contactId: string; onSchedule: (text: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const run = async () => {
    setBusy(true); setErr('');
    try { setText(await aiAnalyzeContact(contactId)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  useEffect(() => { if (open) { setText(''); run(); } }, [open, contactId]);
  const suggested = text.split(/Mensagem sugerida:\s*/i)[1]?.trim() ?? '';
  return (
    <Modal open={open} onClose={onClose} title="Análise do contato com IA" description="Resumo do relacionamento, próximo passo e mensagem sugerida" width={600}
      footer={<>
        <Button variant="ghost" onClick={run} disabled={busy}>Refazer</Button>
        <span className="flex-1" />
        {suggested && <Button onClick={async () => { await copyText(suggested); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}Copiar mensagem</Button>}
        {suggested && <Button variant="primary" onClick={() => { onSchedule(suggested); onClose(); }}><CalendarClock className="h-3.5 w-3.5" />Agendar mensagem</Button>}
      </>}>
      {busy ? <p className="flex items-center gap-2 py-8 text-center text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Analisando notas, tarefas e histórico…</p>
        : err ? <p className="text-xs text-danger">{err}</p>
          : <Textarea rows={14} value={text} onChange={(e) => setText(e.target.value)} />}
    </Modal>
  );
}
