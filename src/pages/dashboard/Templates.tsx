import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Star, Copy, Pencil, Trash2, CopyPlus, Search, FileText } from 'lucide-react';
import {
  TEMPLATE_CATEGORIES, TEMPLATE_VARIABLES, saveTemplate, duplicateTemplate, deleteTemplate, toggleTemplateFavorite, renderTemplate, markTemplateUsed, normalizeText, db,
  type MessageTemplate, unsupportedVars, type TemplateCategory } from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Menu, Modal, Select, Textarea, useFeedback } from '@/ui/components/ui';
import { useTemplates } from '@/ui/hooks/data';
import { copyText, cn } from '@/ui/lib';
import { AiAssistButton } from '@/ui/features/ai';
import { PageHeader } from './App';
import { useAuthUser, waCall, type WaCallException } from '@/ui/features/waapi';

const SAMPLE: Record<string, string> = { nome: 'Maria Souza', primeiro_nome: 'Maria', telefone: '5511988887777', empresa: 'Loja Exemplo', produto: 'Plano Pro', valor: 'R$ 1.500', vendedor: 'Você', data: new Date().toLocaleDateString('pt-BR'), link: 'https://exemplo.com', pedido: '#1042', protocolo: 'A-2291' };

export function Templates({ params }: { params: URLSearchParams }) {
  const templates = useTemplates() ?? [];
  const { run, toast, confirm } = useFeedback();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<TemplateCategory | 'fav' | ''>('');
  const [editing, setEditing] = useState<MessageTemplate | 'new' | undefined>();
  const [highlight, setHighlight] = useState(params.get('t'));
  useEffect(() => { setHighlight(params.get('t')); if (params.get('t')) setTimeout(() => setHighlight(null), 2000); }, [params.toString()]);

  const list = useMemo(() => templates
    .filter((t) => (!cat || (cat === 'fav' ? t.favorite : t.category === cat)) && (!q || normalizeText(t.name + ' ' + t.content).includes(normalizeText(q))))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name)), [templates, q, cat]);
  const usedCats = [...new Set(templates.map((t) => t.category))];

  const remove = async (t: MessageTemplate) => {
    if (!(await confirm({ title: `Excluir “${t.name}”?`, confirmLabel: 'Excluir', danger: true }))) return;
    const old = await deleteTemplate(t.id);
    if (old) toast('Template excluído', 'success', { label: 'Desfazer', run: async () => { if (old.remoteId) await db.syncTomb.delete(`template:${old.remoteId}`); await db.templates.put(old); } });
  };

  return (
    <div>
      <PageHeader title="Templates de mensagens" subtitle={`${templates.length} templates · no WhatsApp Web, digite “/” na caixa de mensagem para usar`}>
        <Button size="sm" variant="primary" onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Novo template</Button>
      </PageHeader>
      <div className="space-y-4 px-4 py-4 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64"><Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" /><Input className="pl-8" placeholder="Buscar templates" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="flex flex-wrap gap-1">
            <Pill active={!cat} onClick={() => setCat('')}>Todos</Pill>
            <Pill active={cat === 'fav'} onClick={() => setCat('fav')}><Star className="h-3 w-3" />Favoritos</Pill>
            {usedCats.map((c) => <Pill key={c} active={cat === c} onClick={() => setCat(c)}>{TEMPLATE_CATEGORIES[c]}</Pill>)}
          </div>
        </div>
        {list.length === 0 ? <Empty icon={FileText} title="Nenhum template" action={<Button size="sm" onClick={() => setEditing('new')}>Criar template</Button>} /> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {list.map((t) => (
              <Card key={t.id} className={cn('group flex flex-col p-3.5 transition-all hover:border-muted/40', highlight === t.id && 'ring-2 ring-primary')}>
                <div className="mb-2 flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{t.name}</p>
                    <span className="mt-1 flex flex-wrap gap-1">
                      <Badge>{TEMPLATE_CATEGORIES[t.category]}</Badge>
                      {t.remoteSkip ? <span title={t.remoteSkip}><Badge tone="amber">Só neste navegador</Badge></span> : t.remoteId ? <Badge tone="blue">Equipe</Badge> : null}
                    </span>
                  </div>
                  <Button size="icon-sm" variant="ghost" onClick={() => toggleTemplateFavorite(t.id)} title="Favoritar"><Star className={cn('h-4 w-4', t.favorite ? 'fill-warn text-warn' : '')} /></Button>
                  <Menu trigger={<Button size="icon-sm" variant="ghost">⋯</Button>} items={[
                    { label: 'Editar', icon: Pencil, onClick: () => setEditing(t) },
                    { label: 'Duplicar', icon: CopyPlus, onClick: () => run(() => duplicateTemplate(t.id), 'Template duplicado') },
                    { label: 'Excluir', icon: Trash2, danger: true, onClick: () => remove(t) },
                  ]} />
                </div>
                <p className="line-clamp-4 flex-1 whitespace-pre-wrap text-xs leading-relaxed text-muted">{highlightVars(t.content)}</p>
                <div className="mt-3 flex items-center gap-2">
                  <span className="text-[11px] text-muted">{t.usageCount} uso(s)</span>
                  <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => { await copyText(t.content); await markTemplateUsed(t.id); toast('Template copiado'); }}><Copy className="h-3 w-3" />Copiar</Button>
                  <Button size="sm" onClick={() => setEditing(t)}><Pencil className="h-3 w-3" />Editar</Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
      <div className="px-4 pb-8 md:px-6"><QuickReplies /></div>
      <TemplateEditor open={!!editing} template={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} />
    </div>
  );
}

const Pill = ({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button onClick={onClick} className={cn('inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs', active ? 'bg-card font-medium text-fg' : 'text-muted hover:text-fg')}>{children}</button>
);

function highlightVars(s: string) {
  return s.split(/(\{\{\s*\w+\s*\}\})/g).map((p, i) => (/^\{\{/.test(p) ? <span key={i} className="rounded bg-primary/15 px-0.5 text-primary">{p}</span> : p));
}

function TemplateEditor({ open, template, onClose }: { open: boolean; template?: MessageTemplate; onClose: () => void }) {
  const { run } = useFeedback();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('custom');
  const [content, setContent] = useState('');
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (open) { setName(template?.name ?? ''); setCategory(template?.category ?? 'custom'); setContent(template?.content ?? ''); } }, [open, template?.id]);
  const insert = (v: string) => {
    const el = ta.current; const token = `{{${v}}}`;
    if (!el) return setContent((c) => c + token);
    const s = el.selectionStart, e = el.selectionEnd;
    setContent(content.slice(0, s) + token + content.slice(e));
    setTimeout(() => { el.focus(); el.setSelectionRange(s + token.length, s + token.length); }, 0);
  };
  const save = async () => { if (await run(() => saveTemplate({ name, category, content }, template?.id), template ? 'Template atualizado' : 'Template criado')) onClose(); };
  return (
    <Modal open={open} onClose={onClose} title={template ? 'Editar template' : 'Novo template'} width={760}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save}>Salvar</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <Field label="Nome"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Follow-up de orçamento" /></Field>
          <Field label="Categoria"><Select value={category} onChange={(e) => setCategory(e.target.value as TemplateCategory)}>{Object.entries(TEMPLATE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <div className="flex items-center justify-between"><span className="text-xs font-medium text-muted">Mensagem</span><AiAssistButton text={content} onResult={setContent} /></div>
          <Textarea ref={ta} rows={9} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Olá, {{primeiro_nome}}! … (ou peça para a IA gerar)" />
          <div>
            <p className="mb-1.5 text-xs text-muted">Inserir variável</p>
            {unsupportedVars(content).length > 0 && <p className="mb-1.5 text-[11px] text-warn">Com {unsupportedVars(content).map((v) => `{{${v}}}`).join(', ')} o template fica só neste navegador: a API (equipe, agendamentos e campanhas do servidor) aceita apenas {'{{nome}}'}, {'{{primeiro_nome}}'} e {'{{telefone}}'}.</p>}
            <div className="flex flex-wrap gap-1">{TEMPLATE_VARIABLES.map((v) => <button key={v} onClick={() => insert(v)} className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary hover:bg-primary/20">{`{{${v}}}`}</button>)}</div>
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Preview (dados de exemplo)</p>
          <div className="rounded-xl bg-[#0b141a] p-4">
            <div className="ml-auto max-w-[90%] whitespace-pre-wrap rounded-lg rounded-tr-none bg-[#005c4b] px-3 py-2 text-[13px] leading-relaxed text-[#e9edef] shadow">
              {content ? renderTemplate(content, SAMPLE) : <span className="opacity-50">Sua mensagem aparecerá aqui</span>}
              <span className="ml-2 float-right mt-1 text-[10px] text-[#e9edef]/60">{new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- respostas rápidas da equipe (API) ----------------

interface QR { id: string; shortcut: string; content: string; updated_at?: string }

function QuickReplies() {
  const u = useAuthUser();
  const { toast, confirm } = useFeedback();
  const [list, setList] = useState<QR[] | null>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<QR | 'new' | null>(null);
  const load = async () => {
    try { setList(await waCall<QR[]>('data', { op: 'listQuickReplies' })); setErr(''); } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { if (u && u.role !== 'admin') void load(); }, [u?.id]);
  if (!u || u.role === 'admin') return null;
  const del = async (q: QR) => {
    if (!(await confirm({ title: `Excluir ${q.shortcut}?`, danger: true, confirmLabel: 'Excluir' }))) return;
    try { await waCall('data', { op: 'deleteQuickReply', args: { id: q.id } }); toast('Resposta rápida excluída'); void load(); } catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <p className="text-sm font-semibold">Respostas rápidas da equipe</p>
          <p className="text-xs text-muted">No WhatsApp Web, digite “/” e o atalho (ex.: /pix) para inserir o texto. Compartilhadas com toda a equipe pela API.</p>
        </div>
        <Button size="sm" variant="primary" onClick={() => setEdit('new')}><Plus className="h-3.5 w-3.5" />Nova resposta rápida</Button>
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
      {list?.length === 0 && <p className="text-xs text-muted">Nenhuma resposta rápida ainda.</p>}
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {list?.map((q) => (
          <Card key={q.id} className="flex items-start gap-2 p-3">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[13px] font-medium text-primary">{q.shortcut}</p>
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-muted">{q.content}</p>
            </div>
            <Button size="icon-sm" variant="ghost" title="Editar" onClick={() => setEdit(q)}><Pencil className="h-3.5 w-3.5" /></Button>
            <Button size="icon-sm" variant="ghost" title="Excluir" onClick={() => del(q)}><Trash2 className="h-3.5 w-3.5" /></Button>
          </Card>
        ))}
      </div>
      {edit && <QuickReplyEditor item={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />}
    </div>
  );
}

function QuickReplyEditor({ item, onClose, onSaved }: { item?: QR; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [shortcut, setShortcut] = useState(item?.shortcut ?? '/');
  const [content, setContent] = useState(item?.content ?? '');
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const sc = ('/' + shortcut.replace(/^\/+/, '')).toLowerCase();
    if (!/^\/[a-z0-9_-]{1,30}$/.test(sc)) return setErr({ field: 'shortcut', text: 'Use / seguido de 1 a 30 letras minúsculas, números, _ ou -, ex.: /ola' });
    if (!content.trim() || content.length > 4096) return setErr({ field: 'content', text: 'Texto obrigatório, com até 4096 caracteres.' });
    const bad = unsupportedVars(content);
    if (bad.length) return setErr({ field: 'content', text: `Variável desconhecida ${bad.map((v) => `{{${v}}}`).join(', ')}; use {{nome}}, {{primeiro_nome}} ou {{telefone}}.` });
    setBusy(true); setErr(null);
    try {
      await waCall('data', { op: item ? 'updateQuickReply' : 'createQuickReply', args: { ...(item ? { id: item.id } : {}), shortcut: sc, content } });
      toast(item ? 'Resposta rápida atualizada' : 'Resposta rápida criada');
      onSaved();
    } catch (e) { const x = e as WaCallException; setErr({ field: x.field, text: x.message }); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={item ? 'Editar resposta rápida' : 'Nova resposta rápida'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save} loading={busy}>Salvar</Button></>}>
      <div className="space-y-3">
        <Field label="Atalho"><Input autoFocus className={cn('font-mono', err?.field === 'shortcut' && 'border-danger')} value={shortcut} maxLength={31} onChange={(e) => setShortcut(e.target.value)} placeholder="/pix" /></Field>
        <Field label="Texto" hint="Aceita {{nome}}, {{primeiro_nome}} e {{telefone}}."><Textarea rows={5} className={cn(err?.field === 'content' && 'border-danger')} value={content} onChange={(e) => setContent(e.target.value)} /></Field>
        {err && <p className="text-xs text-danger">{err.text}</p>}
      </div>
    </Modal>
  );
}
