import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Shield, ShieldCheck, ShieldAlert, Lock, Unlock, Plus, Pencil, History, Users, Layers,
  RefreshCw, Check, X, Loader2, KeyRound, Search,
} from 'lucide-react';
import {
  fmtDateTime,
  type Page as ApiPage,
  type RRbacAuditLog,
  type RRbacFeature,
  type RRbacOperatorFeatureAccess,
  type RRbacOwnerFeature,
  type WaUser,
} from '@/core';
import { Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, Select, Switch, Textarea, useFeedback } from '@/ui/components/ui';
import { useAuthUser, waCall } from '@/ui/features/waapi';
import { useRbac } from '@/ui/features/rbac';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';

const ACTION_LABEL: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'neutral' }> = {
  feature_created: { label: 'Funcionalidade criada', tone: 'blue' },
  feature_updated: { label: 'Funcionalidade atualizada', tone: 'blue' },
  permission_created: { label: 'Permissão criada', tone: 'blue' },
  owner_authorized: { label: 'Autorizada pelo Admin', tone: 'green' },
  owner_revoked: { label: 'Revogada pelo Admin', tone: 'red' },
  owner_enabled: { label: 'Ativada pelo Owner', tone: 'green' },
  owner_disabled: { label: 'Desativada pelo Owner', tone: 'amber' },
  operator_granted: { label: 'Permissão concedida', tone: 'green' },
  operator_revoked: { label: 'Permissão revogada', tone: 'red' },
};

export function RbacPage() {
  const me = useAuthUser();
  if (!me) return null;
  if (me.role === 'admin') return <AdminRbacView />;
  if (me.role === 'owner') return <OwnerRbacView />;
  return (
    <div>
      <PageHeader title="Funcionalidades e Permissões" />
      <div className="p-6">
        <Empty
          icon={Lock}
          title="Acesso restrito"
          text="Operadores não podem ativar funcionalidades nem gerenciar permissões. Peça ao dono da operação para ajustar seus acessos."
        />
      </div>
    </div>
  );
}

// =====================================================================
// VISÃO DO ADMIN
// =====================================================================

function AdminRbacView() {
  const { toast } = useFeedback();
  const [tab, setTab] = useState<'catalog' | 'owners' | 'audit'>('owners');
  const [features, setFeatures] = useState<RRbacFeature[]>([]);
  const [owners, setOwners] = useState<WaUser[]>([]);
  const [selectedOwnerId, setSelectedOwnerId] = useState('');
  const [ownerFeatures, setOwnerFeatures] = useState<RRbacOwnerFeature[]>([]);
  const [audit, setAudit] = useState<RRbacAuditLog[]>([]);
  const [auditOwnerFilter, setAuditOwnerFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [creatingFeat, setCreatingFeat] = useState(false);
  const [editingFeat, setEditingFeat] = useState<RRbacFeature | null>(null);
  const [addingPermFor, setAddingPermFor] = useState<RRbacFeature | null>(null);

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [feats, usersPage] = await Promise.all([
        waCall<RRbacFeature[]>('data', { op: 'rbacAdminListFeatures' }),
        waCall<ApiPage<WaUser>>('listUsers', { limit: 200, offset: 0 }),
      ]);
      setFeatures(feats);
      const onlyOwners = usersPage.items.filter((u) => u.role === 'owner');
      setOwners(onlyOwners);
      setSelectedOwnerId((cur) => cur || onlyOwners[0]?.id || '');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadOwnerFeatures = useCallback(async (oid: string) => {
    if (!oid) { setOwnerFeatures([]); return; }
    try {
      const list = await waCall<RRbacOwnerFeature[]>('data', { op: 'rbacAdminListOwnerFeatures', args: { owner_id: oid } });
      setOwnerFeatures(list);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  const loadAudit = useCallback(async (oid: string) => {
    try {
      const list = await waCall<RRbacAuditLog[]>('data', { op: 'rbacAdminListAudit', args: { ...(oid ? { owner_id: oid } : {}), limit: 100 } });
      setAudit(list);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  useEffect(() => { void loadBase(); }, [loadBase]);
  useEffect(() => { if (selectedOwnerId) void loadOwnerFeatures(selectedOwnerId); }, [selectedOwnerId, loadOwnerFeatures]);
  useEffect(() => { if (tab === 'audit') void loadAudit(auditOwnerFilter); }, [tab, auditOwnerFilter, loadAudit]);

  const toggleOwnerAuth = async (featureId: string, authorized: boolean) => {
    if (!selectedOwnerId) return;
    setBusyId(featureId);
    try {
      const upd = await waCall<RRbacOwnerFeature>('data', {
        op: 'rbacAdminSetOwnerFeature',
        args: { owner_id: selectedOwnerId, feature_id: featureId, authorized },
      });
      setOwnerFeatures((cur) => cur.map((x) => (x.feature.id === featureId ? { ...x, ...upd } : x)));
      toast(authorized ? `Funcionalidade "${upd.feature.name}" autorizada` : `Funcionalidade "${upd.feature.name}" revogada`);
      void loadBase();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const setAllForOwner = async (authorized: boolean) => {
    if (!selectedOwnerId) return;
    setBusyId('all');
    try {
      for (const item of ownerFeatures) {
        if (item.authorized !== authorized) {
          await waCall('data', { op: 'rbacAdminSetOwnerFeature', args: { owner_id: selectedOwnerId, feature_id: item.feature.id, authorized } });
        }
      }
      await loadOwnerFeatures(selectedOwnerId);
      await loadBase();
      toast(authorized ? 'Todas as funcionalidades foram autorizadas para o Owner' : 'Todas as funcionalidades foram revogadas');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleGlobalActive = async (f: RRbacFeature, active: boolean) => {
    setBusyId(f.id);
    try {
      const upd = await waCall<RRbacFeature>('data', {
        op: 'rbacAdminUpdateFeature',
        args: { id: f.id, name: f.name, description: f.description, category: f.category, icon: f.icon, active },
      });
      setFeatures((cur) => cur.map((x) => (x.id === f.id ? upd : x)));
      toast(active ? `"${f.name}" ativada globalmente` : `"${f.name}" bloqueada globalmente`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredFeatures = useMemo(
    () => features.filter((f) => !q || `${f.name} ${f.code} ${f.category} ${f.description}`.toLowerCase().includes(q)),
    [features, q],
  );
  const selectedOwner = owners.find((o) => o.id === selectedOwnerId);

  return (
    <div>
      <PageHeader title="Funcionalidades e Permissões (Admin)" subtitle="Controle global de catálogo, disponibilidade por Owner e histórico de auditoria">
        <Button size="sm" onClick={() => { void loadBase(); if (selectedOwnerId) void loadOwnerFeatures(selectedOwnerId); if (tab === 'audit') void loadAudit(auditOwnerFilter); }}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />Atualizar
        </Button>
        {tab === 'catalog' && (
          <Button size="sm" variant="primary" onClick={() => setCreatingFeat(true)}>
            <Plus className="h-3.5 w-3.5" />Nova funcionalidade
          </Button>
        )}
      </PageHeader>

      <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
          <TabBtn active={tab === 'owners'} onClick={() => setTab('owners')} icon={Users} label="Gerenciar por Owner" />
          <TabBtn active={tab === 'catalog'} onClick={() => setTab('catalog')} icon={Layers} label={`Catálogo de Funcionalidades (${features.length})`} />
          <TabBtn active={tab === 'audit'} onClick={() => setTab('audit')} icon={History} label="Histórico de Auditoria" />
        </div>

        {tab === 'owners' && (
          <div className="space-y-3">
            <Card className="flex flex-wrap items-end gap-3 p-4">
              <Field label="Selecione um Owner (empresa)" className="min-w-[260px] flex-1">
                <Select value={selectedOwnerId} onChange={(e) => setSelectedOwnerId(e.target.value)}>
                  {owners.length === 0 && <option value="">Nenhum owner cadastrado</option>}
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>{o.name} ({o.email}){!o.active ? ' — Inativo' : ''}</option>
                  ))}
                </Select>
              </Field>
              {selectedOwner && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" loading={busyId === 'all'} onClick={() => setAllForOwner(true)}>
                    <Check className="h-3.5 w-3.5" />Autorizar todas
                  </Button>
                  <Button size="sm" variant="ghost" className="text-danger" loading={busyId === 'all'} onClick={() => setAllForOwner(false)}>
                    <X className="h-3.5 w-3.5" />Revogar todas
                  </Button>
                </div>
              )}
            </Card>

            {selectedOwner && (
              <div className="grid gap-3 md:grid-cols-2">
                {ownerFeatures.map((item) => (
                  <Card key={item.feature.id} className={cn('p-4 space-y-2.5', !item.feature.active && 'opacity-65')}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[13px] font-semibold">{item.feature.name}</p>
                          <Badge tone="neutral">{item.feature.category}</Badge>
                          {!item.feature.active && <Badge tone="red">Inativa globalmente</Badge>}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">{item.feature.description}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Switch
                          checked={item.authorized}
                          disabled={busyId === item.feature.id || busyId === 'all'}
                          onChange={(v) => toggleOwnerAuth(item.feature.id, v)}
                        />
                        <span className="text-[10px] text-muted">{item.authorized ? 'Autorizada' : 'Revogada'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-[11px]">
                      <Badge tone={item.authorized ? 'green' : 'red'}>
                        {item.authorized ? 'Disponível (Admin)' : 'Bloqueada (Admin)'}
                      </Badge>
                      <Badge tone={item.authorized && item.enabled ? 'blue' : 'neutral'}>
                        {item.authorized ? (item.enabled ? 'Ativada pelo Owner' : 'Desativada pelo Owner') : 'Indisponível'}
                      </Badge>
                      <span className="ml-auto text-muted">
                        {item.active_operators} operador(es) usando
                      </span>
                    </div>
                    {item.operator_names.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {item.operator_names.map((n) => (
                          <span key={n} className="rounded-full border border-border bg-bg2 px-2 py-0.5 text-[10px] text-muted">{n}</span>
                        ))}
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'catalog' && (
          <div className="space-y-3">
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted" />
              <Input className="pl-8" placeholder="Buscar funcionalidade por nome, código ou categoria…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="space-y-2.5">
              {filteredFeatures.map((f) => (
                <Card key={f.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">{f.name}</p>
                        <code className="rounded bg-bg2 px-1.5 py-0.5 text-[11px] text-primary">{f.code}</code>
                        <Badge tone="neutral">{f.category}</Badge>
                        <Badge tone={f.active ? 'green' : 'red'}>{f.active ? 'Ativa globalmente' : 'Bloqueada globalmente'}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted">{f.description || 'Sem descrição.'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch checked={f.active} disabled={busyId === f.id} onChange={(v) => toggleGlobalActive(f, v)} />
                      <Button size="sm" variant="ghost" onClick={() => setEditingFeat(f)}><Pencil className="h-3.5 w-3.5" />Editar</Button>
                      <Button size="sm" variant="outline" onClick={() => setAddingPermFor(f)}><KeyRound className="h-3.5 w-3.5" />+ Permissão</Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                    <span><b className="text-fg">{f.authorized_owners}</b> Owner(s) autorizado(s)</span>
                    <span>·</span>
                    <span><b className="text-fg">{f.enabled_owners}</b> Owner(s) com ativação ligada</span>
                    <span>·</span>
                    <span><b className="text-fg">{f.permissions.length}</b> permissão(ões) granular(es)</span>
                  </div>
                  {f.permissions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
                      {f.permissions.map((p) => (
                        <span key={p.id} title={p.description} className="inline-flex items-center gap-1 rounded-md border border-border bg-bg2 px-2 py-0.5 text-[11px]">
                          <code className="text-primary">{p.code}</code>
                          <span className="text-muted">— {p.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="space-y-3">
            <div className="max-w-sm">
              <Field label="Filtrar por Owner">
                <Select value={auditOwnerFilter} onChange={(e) => setAuditOwnerFilter(e.target.value)}>
                  <option value="">Todas as alterações</option>
                  {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </Select>
              </Field>
            </div>
            <AuditList logs={audit} />
          </div>
        )}
      </div>

      {creatingFeat && <FeatureModal onClose={() => setCreatingFeat(false)} onSaved={() => { setCreatingFeat(false); void loadBase(); }} />}
      {editingFeat && <FeatureModal feature={editingFeat} onClose={() => setEditingFeat(null)} onSaved={() => { setEditingFeat(null); void loadBase(); }} />}
      {addingPermFor && <PermissionModal feature={addingPermFor} onClose={() => setAddingPermFor(null)} onSaved={() => { setAddingPermFor(null); void loadBase(); }} />}
    </div>
  );
}

// =====================================================================
// VISÃO DO OWNER — Funcionalidades e Permissões (3 abas obrigatórias)
// =====================================================================

function OwnerRbacView() {
  const { toast } = useFeedback();
  const { refresh: refreshGlobalRbac } = useRbac();
  const [tab, setTab] = useState<'features' | 'operators' | 'audit'>('features');
  const [features, setFeatures] = useState<RRbacOwnerFeature[]>([]);
  const [operators, setOperators] = useState<WaUser[]>([]);
  const [selectedOpId, setSelectedOpId] = useState('');
  const [opAccess, setOpAccess] = useState<RRbacOperatorFeatureAccess[]>([]);
  const [audit, setAudit] = useState<RRbacAuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadFeaturesAndOps = useCallback(async () => {
    setLoading(true);
    try {
      const [feats, usersPage] = await Promise.all([
        waCall<RRbacOwnerFeature[]>('data', { op: 'rbacOwnerListFeatures' }),
        waCall<ApiPage<WaUser>>('listUsers', { limit: 200, offset: 0 }),
      ]);
      setFeatures(feats);
      const ops = usersPage.items.filter((u) => u.role === 'user');
      setOperators(ops);
      setSelectedOpId((cur) => cur || ops[0]?.id || '');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadOpAccess = useCallback(async (uid: string) => {
    if (!uid) { setOpAccess([]); return; }
    try {
      const list = await waCall<RRbacOperatorFeatureAccess[]>('data', { op: 'rbacOwnerGetOperatorPermissions', args: { user_id: uid } });
      setOpAccess(list);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  const loadAudit = useCallback(async () => {
    try {
      const list = await waCall<RRbacAuditLog[]>('data', { op: 'rbacOwnerListAudit', args: { limit: 100 } });
      setAudit(list);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  }, [toast]);

  useEffect(() => { void loadFeaturesAndOps(); }, [loadFeaturesAndOps]);
  useEffect(() => { if (selectedOpId) void loadOpAccess(selectedOpId); }, [selectedOpId, loadOpAccess]);
  useEffect(() => { if (tab === 'audit') void loadAudit(); }, [tab, loadAudit]);

  const toggleMyFeature = async (featureId: string, enabled: boolean) => {
    setBusyKey(featureId);
    try {
      const upd = await waCall<RRbacOwnerFeature>('data', { op: 'rbacOwnerSetFeatureEnabled', args: { feature_id: featureId, enabled } });
      setFeatures((cur) => cur.map((x) => (x.feature.id === featureId ? { ...x, ...upd } : x)));
      await refreshGlobalRbac();
      if (selectedOpId) void loadOpAccess(selectedOpId);
      toast(enabled ? `Funcionalidade "${upd.feature.name}" ativada na operação` : `Funcionalidade "${upd.feature.name}" desativada na operação`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const toggleOpPermission = async (permissionId: string, granted: boolean) => {
    if (!selectedOpId) return;
    setBusyKey(permissionId);
    try {
      const upd = await waCall<RRbacOperatorFeatureAccess[]>('data', {
        op: 'rbacOwnerSetOperatorPermissions',
        args: { user_id: selectedOpId, permission_id: permissionId, granted },
      });
      setOpAccess(upd);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const toggleWholeFeatureForOperator = async (fa: RRbacOperatorFeatureAccess, grantAll: boolean) => {
    if (!selectedOpId) return;
    setBusyKey(`feat:${fa.feature.id}`);
    try {
      // Monta o conjunto completo preservando permissões das demais funcionalidades
      const nextIds = new Set<string>();
      for (const f of opAccess) {
        for (const pi of f.permissions) {
          if (f.feature.id === fa.feature.id) {
            if (grantAll) nextIds.add(pi.permission.id);
          } else if (pi.granted && f.effective) {
            nextIds.add(pi.permission.id);
          }
        }
      }
      const upd = await waCall<RRbacOperatorFeatureAccess[]>('data', {
        op: 'rbacOwnerSetOperatorPermissions',
        args: { user_id: selectedOpId, permission_ids: [...nextIds] },
      });
      setOpAccess(upd);
      toast(grantAll ? `Todas as permissões de "${fa.feature.name}" concedidas` : `Acesso a "${fa.feature.name}" revogado para o operador`);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const selectedOp = operators.find((o) => o.id === selectedOpId);

  return (
    <div>
      <PageHeader title="Funcionalidades e Permissões" subtitle="Ative os recursos autorizados para sua operação e controle individualmente o acesso de cada operador">
        <Button size="sm" onClick={() => { void loadFeaturesAndOps(); if (selectedOpId) void loadOpAccess(selectedOpId); if (tab === 'audit') void loadAudit(); }}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />Atualizar
        </Button>
      </PageHeader>

      <div className="mx-auto max-w-6xl space-y-4 px-4 py-4 md:px-6">
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
          <TabBtn active={tab === 'features'} onClick={() => setTab('features')} icon={Layers} label="Minhas funcionalidades" />
          <TabBtn active={tab === 'operators'} onClick={() => setTab('operators')} icon={Users} label="Permissões dos operadores" />
          <TabBtn active={tab === 'audit'} onClick={() => setTab('audit')} icon={History} label="Histórico" />
        </div>

        {/* Aba 1 — Minhas funcionalidades */}
        {tab === 'features' && (
          <div className="space-y-3">
            <p className="text-xs text-muted">
              Você pode ativar ou desativar apenas funcionalidades autorizadas pelo administrador da plataforma. Desativar uma funcionalidade bloqueia imediatamente o acesso de todos os seus operadores.
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              {features.map((item) => {
                const locked = !item.authorized || !item.feature.active;
                return (
                  <Card key={item.feature.id} className={cn('p-4 space-y-2.5', locked && 'border-border/60 bg-bg2/40 opacity-75')}>
                    <div className="flex items-start gap-3">
                      <div className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border', locked ? 'border-border bg-bg text-muted' : item.effective ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card text-muted')}>
                        {locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[13px] font-semibold">{item.feature.name}</p>
                          <Badge tone="neutral">{item.feature.category}</Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-muted">{item.feature.description}</p>
                      </div>
                      <Switch
                        checked={item.enabled && !locked}
                        disabled={locked || busyKey === item.feature.id}
                        onChange={(v) => toggleMyFeature(item.feature.id, v)}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-[11px]">
                      {locked ? (
                        <Badge tone="red">
                          <Lock className="h-3 w-3" />
                          {!item.feature.active ? 'Desativada na plataforma' : 'Bloqueada pelo Admin'}
                        </Badge>
                      ) : (
                        <>
                          <Badge tone="green"><ShieldCheck className="h-3 w-3" />Autorizada pelo Admin</Badge>
                          <Badge tone={item.enabled ? 'blue' : 'amber'}>{item.enabled ? 'Ativada na operação' : 'Desativada na operação'}</Badge>
                        </>
                      )}
                      <span className="ml-auto text-muted">{item.active_operators} operador(es) com acesso</span>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {/* Aba 2 — Permissões dos operadores */}
        {tab === 'operators' && (
          <div className="space-y-3">
            {operators.length === 0 ? (
              <Empty icon={Users} title="Nenhum operador cadastrado" text="Crie atendentes na tela Equipe para configurar permissões individuais por funcionalidade e ação." />
            ) : (
              <>
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <Field label="Selecione o operador" className="min-w-[260px] flex-1">
                    <Select value={selectedOpId} onChange={(e) => setSelectedOpId(e.target.value)}>
                      {operators.map((o) => (
                        <option key={o.id} value={o.id}>{o.name} ({o.email}){!o.active ? ' — Inativo' : ''}</option>
                      ))}
                    </Select>
                  </Field>
                  {selectedOp && (
                    <div className="text-xs text-muted">
                      <p>Permissões ativas para <b className="text-fg">{selectedOp.name}</b>:</p>
                      <p className="mt-0.5">
                        <b className="text-primary">
                          {opAccess.reduce((acc, f) => acc + f.permissions.filter((p) => p.effective).length, 0)}
                        </b>{' '}
                        ação(ões) liberada(s) · alterações valem imediatamente, sem precisar sair da conta.
                      </p>
                    </div>
                  )}
                </Card>

                <div className="space-y-3">
                  {opAccess.map((fa) => {
                    const locked = !fa.effective;
                    const grantedCount = fa.permissions.filter((p) => p.granted).length;
                    const allGranted = fa.permissions.length > 0 && grantedCount === fa.permissions.length;
                    return (
                      <Card key={fa.feature.id} className={cn('p-4 space-y-3', locked && 'border-border/60 bg-bg2/40 opacity-70')}>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-[13px] font-semibold">{fa.feature.name}</p>
                              <Badge tone="neutral">{fa.feature.category}</Badge>
                              {!fa.feature.active && <Badge tone="red"><Lock className="h-3 w-3" />Inativa na plataforma</Badge>}
                              {fa.feature.active && !fa.authorized && <Badge tone="red"><Lock className="h-3 w-3" />Bloqueada pelo Admin</Badge>}
                              {fa.feature.active && fa.authorized && !fa.enabled && <Badge tone="amber">Desativada na operação</Badge>}
                              {fa.effective && <Badge tone="green">{grantedCount}/{fa.permissions.length} ações</Badge>}
                            </div>
                            <p className="mt-0.5 text-xs text-muted">{fa.feature.description}</p>
                          </div>
                          {fa.effective && fa.permissions.length > 0 && (
                            <Button
                              size="sm"
                              variant={allGranted ? 'ghost' : 'outline'}
                              loading={busyKey === `feat:${fa.feature.id}`}
                              onClick={() => toggleWholeFeatureForOperator(fa, !allGranted)}
                            >
                              {allGranted ? 'Revogar tudo' : 'Liberar tudo'}
                            </Button>
                          )}
                        </div>

                        <div className="grid gap-2 border-t border-border/60 pt-2.5 sm:grid-cols-2 lg:grid-cols-3">
                          {fa.permissions.map((pi) => (
                            <label
                              key={pi.permission.id}
                              className={cn(
                                'flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors',
                                locked ? 'cursor-not-allowed border-border/50 bg-bg/40' : 'cursor-pointer border-border bg-bg2/60 hover:border-primary/40',
                                pi.effective && 'border-primary/40 bg-primary/[.05]',
                              )}
                            >
                              <Checkbox
                                checked={pi.granted}
                                disabled={locked || busyKey === pi.permission.id}
                                onChange={(v) => toggleOpPermission(pi.permission.id, v)}
                                className="mt-0.5"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="font-medium text-fg">{pi.permission.name}</p>
                                {pi.permission.description && <p className="text-[11px] text-muted">{pi.permission.description}</p>}
                                <code className="text-[10px] text-muted">{pi.permission.code}</code>
                              </div>
                            </label>
                          ))}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

        {/* Aba 3 — Histórico */}
        {tab === 'audit' && <AuditList logs={audit} />}
      </div>
    </div>
  );
}

function TabBtn({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: React.ElementType; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
        active ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-card text-muted hover:text-fg',
      )}
    >
      <Icon className="h-3.5 w-3.5" />{label}
    </button>
  );
}

function AuditList({ logs }: { logs: RRbacAuditLog[] }) {
  if (!logs.length) {
    return <Empty icon={History} title="Nenhuma alteração registrada ainda" text="Todas as autorizações, ativações e alterações de permissão aparecerão aqui com data, responsável e estado anterior/novo." />;
  }
  return (
    <div className="space-y-2">
      {logs.map((l) => {
        const meta = ACTION_LABEL[l.action] ?? { label: l.action, tone: 'neutral' as const };
        return (
          <Card key={l.id} className="flex flex-wrap items-center gap-3 p-3 text-xs">
            <Badge tone={meta.tone}>{meta.label}</Badge>
            <div className="min-w-0 flex-1">
              <p className="font-medium text-fg">
                {l.feature_name || l.feature_code}
                {l.permission_name && <span className="text-muted"> · {l.permission_name} ({l.permission_code})</span>}
              </p>
              <p className="text-[11px] text-muted">
                {l.target_user_name && <>Alvo: <b className="text-fg">{l.target_user_name}</b> · </>}
                Responsável: <b className="text-fg">{l.actor_name}</b> ({l.actor_role})
                {(l.previous_state || l.new_state) && <> · {l.previous_state || '—'} → <b className="text-fg">{l.new_state || '—'}</b></>}
              </p>
            </div>
            <span className="text-[11px] text-muted">{fmtDateTime(l.created_at)}</span>
          </Card>
        );
      })}
    </div>
  );
}

function FeatureModal({ feature, onClose, onSaved }: { feature?: RRbacFeature; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [code, setCode] = useState(feature?.code ?? '');
  const [name, setName] = useState(feature?.name ?? '');
  const [category, setCategory] = useState(feature?.category ?? 'Operação');
  const [description, setDescription] = useState(feature?.description ?? '');
  const [active, setActive] = useState(feature?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (feature) {
        await waCall('data', { op: 'rbacAdminUpdateFeature', args: { id: feature.id, name, description, category, icon: feature.icon, active } });
        toast('Funcionalidade atualizada');
      } else {
        await waCall('data', { op: 'rbacAdminCreateFeature', args: { code, name, description, category, active } });
        toast('Funcionalidade criada no catálogo');
      }
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={feature ? `Editar funcionalidade — ${feature.name}` : 'Nova funcionalidade'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={save}>Salvar</Button></>}>
      <div className="space-y-3">
        {!feature && <Field label="Código / slug (ex.: integrations)"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ex.: reports" /></Field>}
        <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Relatórios avançados" /></Field>
        <Field label="Categoria"><Input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Operação, Vendas, Comunicação…" /></Field>
        <Field label="Descrição"><Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs">
          <span>Funcionalidade ativa globalmente na plataforma</span>
          <Switch checked={active} onChange={setActive} />
        </div>
        {err && <p className="flex items-center gap-1.5 text-xs text-danger"><ShieldAlert className="h-3.5 w-3.5" />{err}</p>}
      </div>
    </Modal>
  );
}

function PermissionModal({ feature, onClose, onSaved }: { feature: RRbacFeature; onClose: () => void; onSaved: () => void }) {
  const { toast } = useFeedback();
  const [code, setCode] = useState(`${feature.code}.`);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    setBusy(true); setErr('');
    try {
      await waCall('data', { op: 'rbacAdminAddPermission', args: { feature_id: feature.id, code, name, description } });
      toast('Permissão adicionada');
      onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Nova permissão — ${feature.name}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={save}>Adicionar</Button></>}>
      <div className="space-y-3">
        <Field label="Código (recurso.acao)"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={`${feature.code}.export`} /></Field>
        <Field label="Nome"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Exportar dados" /></Field>
        <Field label="Descrição"><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {err && <p className="flex items-center gap-1.5 text-xs text-danger"><ShieldAlert className="h-3.5 w-3.5" />{err}</p>}
      </div>
    </Modal>
  );
}

export function UnauthorizedFeatureView({ featureName }: { featureName?: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <Card className="max-w-md p-6 text-center space-y-2">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-danger/10 text-danger">
          <Shield className="h-5 w-5" />
        </div>
        <h2 className="text-sm font-semibold">Acesso não autorizado</h2>
        <p className="text-xs text-muted">
          {featureName
            ? `Você não possui permissão ativa para acessar "${featureName}".`
            : 'Esta funcionalidade está desativada ou não foi liberada para o seu usuário.'}
        </p>
      </Card>
    </div>
  );
}

export { Loader2 };
