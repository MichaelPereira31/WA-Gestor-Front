import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, Upload, Download, Copy as CopyIcon, Filter, X, Trash2, Tag as TagIcon, MessageCircle, Users, Pencil, ArrowUpDown, Merge, FileWarning, RefreshCw } from 'lucide-react';
import {
  CONTACT_STATUS, LEAD_SOURCES, filterContacts, findDuplicateGroups, mergeContacts, addTagToContacts, removeTagFromContacts, bulkSetStatus,
  deleteContacts, restoreContacts, exportContactsCSV, previewCSV, commitImport, formatPhone, relativeTime, fmtMoney, fmtDateTime, messaging,
  type ContactFilters, type ContactStatus, type ImportPreview, type Contact,
} from '@/core';
import { Avatar, Badge, Button, Checkbox, DemoBadge, Empty, Input, Menu, Modal, Select, TagChip, useFeedback } from '@/ui/components/ui';
import { useContacts, useTagMap, useTags } from '@/ui/hooks/data';
import { ContactFormModal, StatusBadge } from '@/ui/features/forms';
import { cn, downloadFile, readFileText } from '@/ui/lib';
import { PageHeader } from './App';
import { RemoteSyncButton } from '@/ui/features/waapi';
import { SyncModal } from '@/ui/features/sync';
import { openContact } from './router';

export function Contacts({ params, onNew }: { params: URLSearchParams; onNew: () => void }) {
  const contacts = useContacts();
  const tags = useTags() ?? [];
  const tagMap = useTagMap();
  const { run, toast, confirm } = useFeedback();
  const [f, setF] = useState<ContactFilters>({ sort: 'lastInteraction', tagMode: 'all' });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [editing, setEditing] = useState<Contact | undefined>();
  const searchRef = useRef<HTMLInputElement>(null);

  // filtros vindos da URL (KPIs do dashboard, busca global)
  useEffect(() => {
    const status = params.get('status');
    const tag = params.get('tag');
    const sort = params.get('sort') as ContactFilters['sort'] | null;
    setF((x) => ({ ...x, statuses: status ? (status.split(',') as ContactStatus[]) : x.statuses, tagIds: tag ? [tag] : x.tagIds, sort: sort ?? x.sort }));
  }, [params.toString()]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); e.stopPropagation(); searchRef.current?.focus(); } };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, []);

  const list = useMemo(() => filterContacts(contacts ?? [], f), [contacts, f]);
  const dupGroups = useMemo(() => findDuplicateGroups(contacts ?? []), [contacts]);
  const sources = useMemo(() => [...new Set([...LEAD_SOURCES, ...(contacts ?? []).map((c) => c.source).filter(Boolean) as string[]])], [contacts]);
  const ids = [...sel].filter((id) => list.some((c) => c.id === id));
  const allSel = list.length > 0 && list.every((c) => sel.has(c.id));
  const hasFilters = !!(f.q || f.tagIds?.length || f.statuses?.length || f.sources?.length);
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleIn = <T,>(arr: T[] | undefined, v: T) => (arr?.includes(v) ? arr.filter((x) => x !== v) : [...(arr ?? []), v]);

  const bulkDelete = async (targets: string[]) => {
    if (!(await confirm({ title: `Excluir ${targets.length} contato(s)?`, text: 'Notas, tarefas, agendamentos e histórico também serão removidos.', confirmLabel: 'Excluir', danger: true }))) return;
    const snap = await deleteContacts(targets);
    setSel(new Set());
    toast(`${targets.length} contato(s) excluído(s)`, 'success', { label: 'Desfazer', run: () => restoreContacts(snap) });
  };
  const exportCsv = async (only?: string[]) => {
    const csv = await exportContactsCSV(only);
    downloadFile(`contatos-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
    toast('CSV exportado');
  };

  return (
    <div>
      <PageHeader title="Contatos" subtitle={contacts ? `${list.length} de ${contacts.length} · compartilhados com a equipe pela API` : undefined}>
        <RemoteSyncButton />
        {dupGroups.length > 0 && <Button size="sm" variant="ghost" className="text-warn" onClick={() => setDupOpen(true)}><FileWarning className="h-3.5 w-3.5" />{dupGroups.length} duplicado(s)</Button>}
        <Button size="sm" onClick={() => setSyncOpen(true)}><RefreshCw className="h-3.5 w-3.5" />Sincronizar</Button>
        <Button size="sm" onClick={() => setImportOpen(true)}><Upload className="h-3.5 w-3.5" />Importar CSV</Button>
        <Button size="sm" onClick={() => exportCsv()}><Download className="h-3.5 w-3.5" />Exportar</Button>
        <Button size="sm" variant="primary" onClick={onNew}><Plus className="h-3.5 w-3.5" />Novo <span className="opacity-60">N</span></Button>
      </PageHeader>

      <div className="space-y-3 px-4 py-4 md:px-6">
        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-2.5 top-2 h-4 w-4 text-muted" />
            <Input ref={searchRef} className="pl-8" placeholder="Nome, empresa ou telefone   /" value={f.q ?? ''} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </div>
          <Menu align="left" trigger={<Button size="sm" variant="outline"><Filter className="h-3.5 w-3.5" />Status{f.statuses?.length ? ` · ${f.statuses.length}` : ''}</Button>}
            items={Object.entries(CONTACT_STATUS).map(([k, v]) => ({ label: `${f.statuses?.includes(k as ContactStatus) ? '✓ ' : ''}${v.label}`, onClick: () => setF({ ...f, statuses: toggleIn(f.statuses, k as ContactStatus) }) }))} />
          <Menu align="left" trigger={<Button size="sm" variant="outline"><TagIcon className="h-3.5 w-3.5" />Tags{f.tagIds?.length ? ` · ${f.tagIds.length}` : ''}</Button>}
            items={[
              ...tags.map((t) => ({ label: `${f.tagIds?.includes(t.id) ? '✓ ' : ''}${t.name}`, onClick: () => setF({ ...f, tagIds: toggleIn(f.tagIds, t.id) }) })),
              { label: f.tagMode === 'all' ? 'Combinar: todas as tags (E)' : 'Combinar: qualquer tag (OU)', onClick: () => setF({ ...f, tagMode: f.tagMode === 'all' ? 'any' : 'all' }) },
            ]} />
          <Menu align="left" trigger={<Button size="sm" variant="outline">Origem{f.sources?.length ? ` · ${f.sources.length}` : ''}</Button>}
            items={sources.map((s) => ({ label: `${f.sources?.includes(s) ? '✓ ' : ''}${s}`, onClick: () => setF({ ...f, sources: toggleIn(f.sources, s) }) }))} />
          <div className="ml-auto flex items-center gap-1.5">
            <ArrowUpDown className="h-3.5 w-3.5 text-muted" />
            <Select className="h-7 w-auto text-xs" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as ContactFilters['sort'] })}>
              <option value="lastInteraction">Última interação</option>
              <option value="nextFollowUp">Próximo contato</option>
              <option value="createdAt">Mais recentes</option>
              <option value="name">Nome (A–Z)</option>
              <option value="value">Valor potencial</option>
            </Select>
          </div>
        </div>
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-1.5">
            {f.statuses?.map((s) => <Chip key={s} onRemove={() => setF({ ...f, statuses: f.statuses!.filter((x) => x !== s) })}>{CONTACT_STATUS[s].label}</Chip>)}
            {f.tagIds?.map((t) => tagMap.get(t) && <TagChip key={t} name={tagMap.get(t)!.name} color={tagMap.get(t)!.color} onRemove={() => setF({ ...f, tagIds: f.tagIds!.filter((x) => x !== t) })} />)}
            {(f.tagIds?.length ?? 0) > 1 && <span className="text-[11px] text-muted">({f.tagMode === 'all' ? 'todas' : 'qualquer uma'})</span>}
            {f.sources?.map((s) => <Chip key={s} onRemove={() => setF({ ...f, sources: f.sources!.filter((x) => x !== s) })}>{s}</Chip>)}
            <button className="text-xs text-muted hover:text-fg" onClick={() => { setF({ sort: f.sort, tagMode: 'all' }); location.hash = '#/contacts'; }}>Limpar filtros</button>
          </div>
        )}

        {/* Barra de ações em lote */}
        {ids.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/[.06] px-3 py-2 animate-pop-in">
            <span className="text-xs font-medium">{ids.length} selecionado(s)</span>
            <Menu align="left" trigger={<Button size="sm" variant="ghost"><TagIcon className="h-3.5 w-3.5" />Adicionar tag</Button>} items={tags.map((t) => ({ label: t.name, onClick: () => run(() => addTagToContacts(ids, t.id), `Tag “${t.name}” adicionada`) }))} />
            <Menu align="left" trigger={<Button size="sm" variant="ghost">Remover tag</Button>} items={tags.map((t) => ({ label: t.name, onClick: () => run(() => removeTagFromContacts(ids, t.id), `Tag “${t.name}” removida`) }))} />
            <Menu align="left" trigger={<Button size="sm" variant="ghost">Mudar status</Button>} items={Object.entries(CONTACT_STATUS).map(([k, v]) => ({ label: v.label, onClick: () => run(() => bulkSetStatus(ids, k as ContactStatus), 'Status atualizado') }))} />
            <Button size="sm" variant="ghost" onClick={() => exportCsv(ids)}><Download className="h-3.5 w-3.5" />Exportar</Button>
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => bulkDelete(ids)}><Trash2 className="h-3.5 w-3.5" />Excluir</Button>
            <Button size="icon-sm" variant="ghost" className="ml-auto" onClick={() => setSel(new Set())}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}

        {/* Tabela (desktop) + Cards (mobile) */}
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="hidden grid-cols-[28px_minmax(200px,2fr)_140px_1.4fr_120px_110px_110px_32px] items-center gap-3 border-b border-border px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-muted md:grid">
            <Checkbox checked={allSel} onChange={(v) => setSel(v ? new Set(list.map((c) => c.id)) : new Set())} />
            <span>Contato</span><span>Status</span><span>Tags</span><span>Valor</span><span>Último</span><span>Próximo</span><span />
          </div>
          {contacts === undefined ? <div className="p-6 text-xs text-muted">Carregando…</div>
            : list.length === 0 ? (
              hasFilters ? <Empty icon={Search} title="Nenhum contato com esses filtros" action={<Button size="sm" onClick={() => setF({ sort: f.sort, tagMode: 'all' })}>Limpar filtros</Button>} />
                : <Empty icon={Users} title="Nenhum contato ainda" text="Cadastre manualmente, importe um CSV ou salve direto do WhatsApp Web." action={<div className="flex flex-wrap justify-center gap-2"><Button size="sm" onClick={() => setSyncOpen(true)}><RefreshCw className="h-3.5 w-3.5" />Sincronizar com WhatsApp</Button><Button size="sm" onClick={() => setImportOpen(true)}><Upload className="h-3.5 w-3.5" />Importar CSV</Button><Button size="sm" variant="primary" onClick={onNew}><Plus className="h-3.5 w-3.5" />Novo contato</Button></div>} />
            ) : (
              <>
                {/* Desktop */}
                <div className="hidden md:block">
                  {list.map((c) => {
                    const overdue = c.nextFollowUpAt && c.nextFollowUpAt < new Date().toISOString();
                    return (
                      <div key={c.id} onClick={() => openContact(c.id)}
                        className={cn('group grid cursor-pointer grid-cols-[28px_minmax(200px,2fr)_140px_1.4fr_120px_110px_110px_32px] items-center gap-3 border-b border-border/60 px-3 py-2 last:border-0 hover:bg-bg2', sel.has(c.id) && 'bg-primary/[.05]')}>
                        <Checkbox checked={sel.has(c.id)} onChange={() => toggle(c.id)} />
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={c.name} src={c.avatarUrl} size={28} />
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">{c.name}{c.isDemo && <DemoBadge />}{c.consentStatus === 'opted_out' && <Badge tone="red">opt-out</Badge>}</p>
                            <p className="truncate text-[11px] text-muted">{formatPhone(c.phone)}{c.company && ` · ${c.company}`}</p>
                          </div>
                        </div>
                        <span><StatusBadge status={c.status} /></span>
                        <div className="flex min-w-0 flex-wrap gap-1 overflow-hidden" style={{ maxHeight: 20 }}>{c.tagIds.map((t) => tagMap.get(t) && <TagChip key={t} size="xs" name={tagMap.get(t)!.name} color={tagMap.get(t)!.color} />)}</div>
                        <span className="text-xs tabular-nums">{fmtMoney(c.potentialValue)}</span>
                        <span className="text-xs text-muted">{relativeTime(c.lastInteractionAt)}</span>
                        <span className={cn('text-xs', overdue ? 'text-danger' : 'text-muted')}>{c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : '—'}</span>
                        <Menu trigger={<Button size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100">⋯</Button>} items={[
                          { label: 'Abrir conversa', icon: MessageCircle, onClick: () => messaging.send({ contact: c, text: '' }) },
                          { label: 'Editar', icon: Pencil, onClick: () => setEditing(c) },
                          { label: 'Copiar telefone', icon: CopyIcon, onClick: () => navigator.clipboard.writeText(c.phone).then(() => toast('Telefone copiado')) },
                          { label: 'Excluir', icon: Trash2, danger: true, onClick: () => bulkDelete([c.id]) },
                        ]} />
                      </div>
                    );
                  })}
                </div>

                {/* Mobile */}
                <div className="divide-y divide-border/70 md:hidden">
                  {list.map((c) => {
                    const overdue = c.nextFollowUpAt && c.nextFollowUpAt < new Date().toISOString();
                    return (
                      <div key={c.id} onClick={() => openContact(c.id)}
                        className={cn('flex cursor-pointer items-start gap-2.5 px-3 py-3 active:bg-bg2', sel.has(c.id) && 'bg-primary/[.05]')}>
                        <div className="pt-1"><Checkbox checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></div>
                        <Avatar name={c.name} src={c.avatarUrl} size={34} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="flex min-w-0 items-center gap-1.5 truncate text-[13px] font-semibold">
                              <span className="truncate">{c.name}</span>
                              {c.isDemo && <DemoBadge />}
                              {c.consentStatus === 'opted_out' && <Badge tone="red">opt-out</Badge>}
                            </p>
                            {c.potentialValue != null && <span className="shrink-0 text-xs font-semibold tabular-nums">{fmtMoney(c.potentialValue)}</span>}
                          </div>
                          <p className="truncate text-xs text-muted">{formatPhone(c.phone)}{c.company && ` · ${c.company}`}</p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <StatusBadge status={c.status} />
                            {c.tagIds.slice(0, 3).map((t) => tagMap.get(t) && <TagChip key={t} size="xs" name={tagMap.get(t)!.name} color={tagMap.get(t)!.color} />)}
                            <span className={cn('ml-auto text-[11px]', overdue ? 'text-danger' : 'text-muted')}>
                              {c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : relativeTime(c.lastInteractionAt)}
                            </span>
                          </div>
                        </div>
                        <Menu trigger={<Button size="icon-sm" variant="ghost">⋯</Button>} items={[
                          { label: 'Abrir conversa', icon: MessageCircle, onClick: () => messaging.send({ contact: c, text: '' }) },
                          { label: 'Editar', icon: Pencil, onClick: () => setEditing(c) },
                          { label: 'Copiar telefone', icon: CopyIcon, onClick: () => navigator.clipboard.writeText(c.phone).then(() => toast('Telefone copiado')) },
                          { label: 'Excluir', icon: Trash2, danger: true, onClick: () => bulkDelete([c.id]) },
                        ]} />
                      </div>
                    );
                  })}
                </div>
              </>
            )}
        </div>
      </div>

      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <SyncModal open={syncOpen} onClose={() => setSyncOpen(false)} />
      <DuplicatesModal open={dupOpen} onClose={() => setDupOpen(false)} groups={dupGroups} onMerge={(keep, rm) => run(() => mergeContacts(keep, rm), 'Contatos mesclados')} />
      <ContactFormModal open={!!editing} onClose={() => setEditing(undefined)} contact={editing} />
    </div>
  );
}

const Chip = ({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) => (
  <span className="inline-flex h-5 items-center gap-1 rounded-full border border-border bg-bg2 px-2 text-[11px]">{children}<button onClick={onRemove} className="text-muted hover:text-fg"><X className="h-3 w-3" /></button></span>
);

function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [file, setFile] = useState('');
  const { run, toast } = useFeedback();
  useEffect(() => { if (!open) { setPreview(null); setFile(''); } }, [open]);
  const onFile = async (fl?: File) => {
    if (!fl) return;
    setFile(fl.name);
    setPreview(await previewCSV(await readFileText(fl)));
  };
  const commit = async () => {
    if (!preview) return;
    const n = await run(() => commitImport(preview));
    if (n !== undefined) { toast(`${n} contato(s) importado(s)`); onClose(); }
  };
  const template = () => downloadFile('modelo-contatos.csv', '﻿nome,telefone,email,empresa,origem,status,tags,valor,observacoes\r\nMaria Silva,(88) 99999-0000,maria@exemplo.com,Loja X,Instagram,Interessado,VIP|Atacado,1500,Prefere manhã\r\n', 'text/csv');
  return (
    <Modal open={open} onClose={onClose} title="Importar contatos (CSV)" description="Separador vírgula ou ponto e vírgula. A primeira linha deve conter os cabeçalhos." width={620}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!preview?.rows.length} onClick={commit}>Importar {preview?.rows.length ?? 0} contato(s)</Button></>}>
      <div className="space-y-3">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-border bg-bg px-4 py-8 text-center hover:border-primary/50"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}>
          <Upload className="h-5 w-5 text-muted" />
          <span className="text-[13px]">{file || 'Arraste o arquivo ou clique para escolher'}</span>
          <span className="text-[11px] text-muted">Colunas reconhecidas: nome, telefone, email, empresa, origem, responsável, categoria, status, tags (separadas por |), valor, observações</span>
          <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
        <button className="text-xs text-primary hover:underline" onClick={template}>Baixar modelo de CSV</button>
        {preview && (
          <div className="space-y-2 text-xs">
            <div className="flex gap-2">
              <Badge tone="green">{preview.rows.length} novos</Badge>
              {preview.duplicates.length > 0 && <Badge tone="amber">{preview.duplicates.length} já existem (ignorados)</Badge>}
              {preview.invalid.length > 0 && <Badge tone="red">{preview.invalid.length} inválidos</Badge>}
            </div>
            {preview.rows.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-md border border-border">
                {preview.rows.slice(0, 50).map((r, i) => <div key={i} className="flex gap-3 border-b border-border/50 px-2 py-1 last:border-0"><span className="flex-1 truncate">{r.name}</span><span className="text-muted">{formatPhone(r.phone!)}</span></div>)}
              </div>
            )}
            {[...preview.duplicates.map((d) => `Linha ${d.line}: ${d.name} — duplicado de ${d.existing}`), ...preview.invalid.map((d) => `Linha ${d.line}: ${d.reason}`)].slice(0, 8).map((m) => <p key={m} className="text-muted">{m}</p>)}
          </div>
        )}
      </div>
    </Modal>
  );
}

function DuplicatesModal({ open, onClose, groups, onMerge }: { open: boolean; onClose: () => void; groups: Contact[][]; onMerge: (keep: string, rm: string[]) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Contatos duplicados" description="Mesmo telefone (considerando o 9º dígito). Ao mesclar, notas, tarefas e histórico vão para o contato mantido." width={560}>
      {groups.length === 0 ? <Empty icon={Merge} title="Nenhum duplicado" /> : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g[0].id} className="rounded-lg border border-border p-2">
              {g.map((c) => (
                <div key={c.id} className="flex items-center gap-2 py-1">
                  <Avatar name={c.name} size={22} /><span className="flex-1 text-[13px]">{c.name}</span><span className="text-xs text-muted">{formatPhone(c.phone)} · {fmtDateTime(c.createdAt)}</span>
                  <Button size="sm" onClick={() => onMerge(c.id, g.filter((x) => x.id !== c.id).map((x) => x.id))}><Merge className="h-3 w-3" />Manter este</Button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

