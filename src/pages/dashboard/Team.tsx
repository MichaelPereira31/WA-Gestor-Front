import { useCallback, useEffect, useState } from 'react';
import { UserPlus, Users, Loader2, Power, PowerOff, Pencil, AlertTriangle, RefreshCw, KeyRound, Trash2, Search } from 'lucide-react';
import { fmtDateTime, type WaUser } from '@/core';
import { Badge, Button, Card, Empty, Field, Input, Modal, useFeedback } from '@/ui/components/ui';
import { useAuthUser, waCall, type WaCallException } from '@/ui/features/waapi';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';

/** Admin: donos (owners) e limites. Dono: a sua equipe de atendentes. */
export function Team() {
  const me = useAuthUser();
  const { toast, confirm } = useFeedback();
  const [list, setList] = useState<WaUser[] | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [editFor, setEditFor] = useState<WaUser | null>(null);
  const [resetFor, setResetFor] = useState<WaUser | null>(null);
  const [err, setErr] = useState('');
  const [creating, setCreating] = useState(false);
  const [limitFor, setLimitFor] = useState<WaUser | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [myLimit, setMyLimit] = useState<number | undefined>(me?.user_limit);

  const load = useCallback(async () => {
    setErr('');
    try {
      const [users, fresh] = await Promise.all([waCall<{items:WaUser[];total:number}>('listUsers', { search, limit:50, offset }), waCall<WaUser>('me')]);
      setList(users.items);setTotal(users.total);
      setMyLimit(fresh.user_limit);
    } catch (e) { setErr((e as Error).message); }
  }, [search, offset]);
  useEffect(() => { void load(); }, [load]);

  if (!me) return null;
  if (me.role === 'user') return <div className="p-6"><Empty icon={Users} title="Sem acesso" text="Só o dono da conta gerencia a equipe." /></div>;

  const isAdmin = me.role === 'admin';
  const owners = (list ?? []).filter((u) => u.role === 'owner');
  const rows = isAdmin ? owners : (list ?? []);
  const usersOf = (ownerId: string) => (list ?? []).filter((u) => u.owner_id === ownerId);
  const active = isAdmin ? 0 : rows.filter((u) => u.active).length;
  const full = !isAdmin && myLimit !== undefined && active >= myLimit;

  const toggle = async (u: WaUser) => {
    if (u.active && !(await confirm({
      title: `Desativar ${u.name}?`,
      text: u.role === 'owner' ? 'O dono e todos os atendentes dele perdem o acesso na hora (até serem reativados).' : 'O atendente perde o acesso na hora e libera uma vaga na sua equipe.',
      danger: true, confirmLabel: 'Desativar',
    }))) return;
    setBusy(u.id);
    try {
      const upd = await waCall<WaUser>(u.active ? 'deactivateUser' : 'activateUser', { id: u.id });
      setList((cur) => cur?.map((x) => (x.id === u.id ? upd : x)) ?? cur);
      toast(upd.active ? 'Usuário reativado' : 'Usuário desativado');
    } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(null); }
  };

  return (
    <div>
      <PageHeader title={isAdmin ? 'Donos (empresas)' : 'Minha equipe'} subtitle={isAdmin ? 'Crie contas de donos e defina quantos atendentes cada um pode ter' : `Atendentes que enviam pelo WhatsApp da sua empresa · ${active} de ${myLimit ?? '—'} vagas em uso`}>
        <Button size="sm" onClick={load}><RefreshCw className="h-3.5 w-3.5" />Atualizar</Button>
        <Button size="sm" variant="primary" onClick={() => setCreating(true)} disabled={full} title={full ? 'Limite de atendentes ativos atingido' : undefined}><UserPlus className="h-3.5 w-3.5" />{isAdmin ? 'Novo dono' : 'Novo atendente'}</Button>
      </PageHeader>
      <div className="max-w-4xl space-y-3 px-4 py-4 md:px-6">
        <div className="relative max-w-sm"><Search className="absolute left-2.5 top-2 h-4 w-4 text-muted"/><Input className="pl-8" placeholder="Buscar por nome, e-mail ou papel" value={search} onChange={(e)=>{setSearch(e.target.value);setOffset(0)}}/></div>
        {full && <p className="flex items-center gap-1.5 text-xs text-warn"><AlertTriangle className="h-3.5 w-3.5" />Você usou todas as {myLimit} vagas. Desative alguém ou peça ao administrador para aumentar o limite.</p>}
        {err && <p className="text-xs text-danger">{err}</p>}
        {!list && !err && <p className="flex items-center gap-2 text-xs text-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p>}
        {list && rows.length === 0 && <Empty icon={Users} title={isAdmin ? 'Nenhum dono ainda' : 'Nenhum atendente ainda'} text={isAdmin ? 'Crie a conta do dono de cada empresa. Ele conecta o WhatsApp e cria os atendentes.' : 'Atendentes entram na extensão com o e-mail e a senha que você criar e enviam pelo WhatsApp da empresa.'} />}
        {rows.map((u) => (
          <Card key={u.id} className={cn('flex flex-wrap items-center gap-3 p-3', !u.active && 'opacity-70')}>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-[13px] font-medium">{u.name}<Badge tone={u.active ? 'green' : 'neutral'}>{u.active ? 'Ativo' : 'Inativo'}</Badge></p>
              <p className="truncate text-xs text-muted">{u.email} · desde {fmtDateTime(u.created_at)}</p>
              {isAdmin && <p className="text-[11px] text-muted">Atendentes: {usersOf(u.id).filter((x) => x.active).length} ativos de {u.user_limit ?? 0}</p>}
            </div>
            {isAdmin && <Button size="sm" variant="ghost" onClick={() => setLimitFor(u)}><Pencil className="h-3.5 w-3.5" />Limite ({u.user_limit ?? 0})</Button>}
            <Button size="sm" variant="ghost" onClick={()=>setEditFor(u)}><Pencil className="h-3.5 w-3.5"/>Editar</Button>
            <Button size="sm" variant="ghost" onClick={()=>setResetFor(u)}><KeyRound className="h-3.5 w-3.5"/>Redefinir senha</Button>
            {u.id !== me.id && u.role !== 'admin' && (
              <Button size="sm" variant={u.active ? 'ghost' : 'outline'} className={cn(u.active && 'text-danger')} loading={busy === u.id} onClick={() => toggle(u)}>
                {u.active ? <><PowerOff className="h-3.5 w-3.5" />Desativar</> : <><Power className="h-3.5 w-3.5" />Reativar</>}
              </Button>
            )}
            {u.id !== me.id && u.role !== 'admin' && <Button size="icon-sm" variant="ghost" title="Excluir usuário" className="text-danger" onClick={async()=>{if(!(await confirm({title:`Excluir ${u.name}?`,text:'A conta será removida permanentemente. Se for um dono, os dados e atendentes da empresa também serão apagados.',danger:true,confirmLabel:'Excluir usuário'})))return;try{await waCall<void>('deleteUser',{id:u.id});setList((cur)=>cur?.filter((x)=>x.id!==u.id)??cur);setTotal((n)=>Math.max(0,n-1));toast('Usuário excluído')}catch(e){toast((e as Error).message,'error')}}}><Trash2 className="h-3.5 w-3.5"/></Button>}
          </Card>
        ))}
        {list && total>50 && <div className="flex items-center justify-end gap-2 pt-2 text-xs text-muted"><span>{offset+1}–{Math.min(offset+50,total)} de {total}</span><Button size="sm" variant="outline" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>Anterior</Button><Button size="sm" variant="outline" disabled={offset+50>=total} onClick={()=>setOffset(offset+50)}>Próxima</Button></div>}
      </div>
      <CreateUserModal open={creating} onClose={() => setCreating(false)} role={isAdmin ? 'owner' : 'user'} onCreated={(u) => { setList((cur) => [...(cur ?? []), u]); setCreating(false); }} />
      {editFor&&<EditUserModal user={editFor} onClose={()=>setEditFor(null)} onSaved={(u)=>{setList((cur)=>cur?.map((x)=>x.id===u.id?u:x)??cur);setEditFor(null)}}/>}
      {resetFor&&<ResetPasswordModal user={resetFor} onClose={()=>setResetFor(null)} />}
      {limitFor && <LimitModal owner={limitFor} onClose={() => setLimitFor(null)} onSaved={(u) => { setList((cur) => cur?.map((x) => (x.id === u.id ? u : x)) ?? cur); setLimitFor(null); }} />}
    </div>
  );
}

function EditUserModal({user,onClose,onSaved}:{user:WaUser;onClose:()=>void;onSaved:(u:WaUser)=>void}){
  const {toast}=useFeedback();const [name,setName]=useState(user.name);const [email,setEmail]=useState(user.email);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const save=async()=>{if(!name.trim()||name.trim().length>100)return setError('Informe um nome com até 100 caracteres.');if(!/^\S+@\S+\.\S+$/.test(email.trim()))return setError('E-mail inválido.');setBusy(true);setError('');try{const u=await waCall<WaUser>('updateUser',{id:user.id,name:name.trim(),email:email.trim()});toast('Dados atualizados');onSaved(u)}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
  return <Modal open onClose={onClose} title="Editar usuário" footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={save}>Salvar</Button></>}><div className="space-y-3"><Field label="Nome"><Input autoFocus maxLength={100} value={name} onChange={(e)=>setName(e.target.value)}/></Field><Field label="E-mail"><Input type="email" maxLength={254} value={email} onChange={(e)=>setEmail(e.target.value)}/></Field>{error&&<p className="text-xs text-danger">{error}</p>}</div></Modal>
}

function ResetPasswordModal({user,onClose}:{user:WaUser;onClose:()=>void}){
  const {toast}=useFeedback();const [password,setPassword]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const save=async()=>{if(password.length<8)return setError('A senha deve ter pelo menos 8 caracteres.');if(new TextEncoder().encode(password).length>72)return setError('A senha deve ter no máximo 72 bytes.');setBusy(true);setError('');try{await waCall<void>('resetUserPassword',{id:user.id,password});toast('Senha redefinida');onClose()}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
  return <Modal open onClose={onClose} title={`Redefinir senha — ${user.name}`} description="A nova senha será necessária no próximo login." footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={busy} onClick={save}>Redefinir senha</Button></>}><Field label="Nova senha"><Input type="password" autoComplete="new-password" value={password} onChange={(e)=>setPassword(e.target.value)}/></Field>{error&&<p className="mt-2 text-xs text-danger">{error}</p>}</Modal>
}

function CreateUserModal({ open, onClose, role, onCreated }: { open: boolean; onClose: () => void; role: 'owner' | 'user'; onCreated: (u: WaUser) => void }) {
  const { toast } = useFeedback();
  const [f, setF] = useState({ name: '', email: '', password: '', user_limit: '5' });
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ name: '', email: '', password: '', user_limit: '5' }); setErr(null); } }, [open]);

  const save = async () => {
    // mesmas regras da API (evita idas desnecessárias)
    if (!f.name.trim() || f.name.trim().length > 100) return setErr({ field: 'name', text: 'Nome obrigatório, com até 100 caracteres.' });
    if (!/^\S+@\S+\.\S+$/.test(f.email.trim()) || f.email.length > 254) return setErr({ field: 'email', text: 'E-mail inválido.' });
    if (f.password.length < 8) return setErr({ field: 'password', text: 'A senha deve ter pelo menos 8 caracteres.' });
    if (new TextEncoder().encode(f.password).length > 72) return setErr({ field: 'password', text: 'A senha deve ter no máximo 72 bytes.' });
    const limit = Number(f.user_limit);
    if (role === 'owner' && (!Number.isInteger(limit) || limit < 0)) return setErr({ field: 'user_limit', text: 'Limite deve ser um número inteiro maior ou igual a zero.' });
    setBusy(true); setErr(null);
    try {
      const body = role === 'owner'
        ? { name: f.name.trim(), email: f.email.trim(), password: f.password, role, user_limit: limit }
        : { name: f.name.trim(), email: f.email.trim(), password: f.password, role };
      const u = await waCall<WaUser>('createUser', body);
      toast(role === 'owner' ? 'Dono criado — envie o e-mail e a senha para ele entrar na extensão' : 'Atendente criado — envie o e-mail e a senha para ele entrar na extensão');
      onCreated(u);
    } catch (e) {
      const x = e as WaCallException;
      setErr({ field: x.field, text: x.message });
    } finally { setBusy(false); }
  };
  const bad = (k: string) => err?.field === k && 'border-danger';
  return (
    <Modal open={open} onClose={onClose} title={role === 'owner' ? 'Novo dono (empresa)' : 'Novo atendente'} description={role === 'owner' ? 'O dono conecta o WhatsApp da empresa (QR code) e cria os atendentes.' : 'O atendente envia pelo WhatsApp da sua empresa, sem acesso ao QR code.'}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save} loading={busy}><UserPlus className="h-3.5 w-3.5" />Criar</Button></>}>
      <div className="space-y-3">
        <Field label={role === 'owner' ? 'Nome da empresa ou do dono' : 'Nome'}><Input value={f.name} maxLength={100} onChange={(e) => setF({ ...f, name: e.target.value })} className={cn(bad('name'))} autoFocus /></Field>
        <Field label="E-mail (login)"><Input type="email" value={f.email} maxLength={254} onChange={(e) => setF({ ...f, email: e.target.value })} className={cn(bad('email'))} /></Field>
        <Field label="Senha inicial" hint="8 a 72 caracteres. Ainda não há troca de senha pela API: guarde e repasse com cuidado."><Input type="text" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={cn('font-mono', bad('password'))} autoComplete="new-password" /></Field>
        {role === 'owner' && <Field label="Limite de atendentes ativos"><Input type="number" min={0} value={f.user_limit} onChange={(e) => setF({ ...f, user_limit: e.target.value })} className={cn(bad('user_limit'))} /></Field>}
        {err && <p className="flex items-start gap-1.5 text-xs text-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{err.text}</p>}
      </div>
    </Modal>
  );
}

function LimitModal({ owner, onClose, onSaved }: { owner: WaUser; onClose: () => void; onSaved: (u: WaUser) => void }) {
  const { toast } = useFeedback();
  const [v, setV] = useState(String(owner.user_limit ?? 0));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) return setErr('Informe um número inteiro maior ou igual a zero.');
    setBusy(true); setErr('');
    try { const u = await waCall<WaUser>('setUserLimit', { id: owner.id, user_limit: n }); toast('Limite atualizado'); onSaved(u); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Limite de atendentes — ${owner.name}`} description="Não pode ficar menor que a quantidade de atendentes ativos dele."
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" onClick={save} loading={busy}>Salvar</Button></>}>
      <Field label="Máximo de atendentes ativos"><Input type="number" min={0} value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Field>
      {err && <p className="mt-2 text-xs text-danger">{err}</p>}
    </Modal>
  );
}
