import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Users,
  Plus,
  RefreshCw,
  X,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Hourglass,
  Ban,
  Lock,
  Repeat,
} from "lucide-react";
import {
  fmtDateTime,
  toLocalInput,
  fromLocalInput,
  recurrenceText,
  type Page,
  type RGroup,
  type ROutbound,
} from "@/core";
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  Textarea,
  useFeedback,
} from "@/ui/components/ui";
import { useAuthUser, useWaState, waCall } from "@/ui/features/waapi";
import {
  NO_REPEAT,
  RepeatField,
  repeatToRecurrence,
  TemplateList,
  type RepeatValue,
} from "@/ui/features/forms";
import { cn } from "@/ui/lib";

const api = <T,>(op: string, args?: unknown) => waCall<T>("data", { op, args });
const hasVars = (t: string) => /\{\{\s*[\w.]+\s*\}\}/.test(t);

const STATUS: Record<
  string,
  {
    label: string;
    tone: "amber" | "blue" | "green" | "red" | "neutral";
    icon: React.ElementType;
  }
> = {
  pending: { label: "Na fila", tone: "amber", icon: Hourglass },
  processing: { label: "Enviando", tone: "blue", icon: Loader2 },
  sent: { label: "Enviada", tone: "green", icon: CheckCircle2 },
  failed: { label: "Falhou", tone: "red", icon: XCircle },
  canceled: { label: "Cancelada", tone: "neutral", icon: Ban },
};

/** Agendamentos para grupos: ficam só no servidor (não têm contato no CRM). */
export function GroupSchedules() {
  const me = useAuthUser();
  const { run, confirm } = useFeedback();
  const [items, setItems] = useState<ROutbound[] | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    setErr("");
    try {
      const page = await api<Page<ROutbound>>("listSchedules", { limit: 200 });
      setItems(page.items.filter((m) => !!m.group_jid));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  const canUse = !!me && me.role !== "admin";
  useEffect(() => {
    if (canUse) void load();
  }, [canUse, load]);
  // atualiza enquanto houver mensagem na fila
  const pending = items?.some(
    (m) => m.status === "pending" || m.status === "processing"
  );
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [pending, load]);

  if (!canUse) return null;
  const sorted = [...(items ?? [])]
    .sort((a, b) => {
      const open = (m: ROutbound) =>
        m.status === "pending" || m.status === "processing" ? 0 : 1;
      return (
        open(a) - open(b) ||
        (open(a) === 0
          ? a.send_at.localeCompare(b.send_at)
          : b.send_at.localeCompare(a.send_at))
      );
    })
    .slice(0, 30);

  const cancel = async (m: ROutbound) => {
    if (
      !(await confirm({
        title: m.recurrence
          ? `Encerrar a repetição para “${m.contact_name}”?`
          : `Cancelar a mensagem para “${m.contact_name}”?`,
        danger: true,
        confirmLabel: m.recurrence ? "Encerrar repetição" : "Cancelar envio",
      }))
    )
      return;
    await run(async () => {
      await api("cancelSchedule", { id: m.id });
      await load();
    }, "Agendamento cancelado");
  };

  return (
    <section className="max-w-3xl">
      <div className="mb-2 flex items-center gap-2 justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Users className="h-3.5 w-3.5" />
            Mensagens para grupos
          </h3>
          <span className="flex-1" />
        </div>
        <div>
          <Button
            size="icon-sm"
            variant="ghost"
            title="Atualizar"
            onClick={load}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Agendar para grupo
          </Button>
        </div>
      </div>
      {err && <p className="mb-2 text-xs text-danger">{err}</p>}
      {items && sorted.length === 0 && (
        <p className="text-xs text-muted">
          Nenhuma mensagem para grupo. Agende aqui ou pelo botão “Agendar”
          dentro de um grupo no WhatsApp Web.
        </p>
      )}
      <div className="space-y-1.5">
        {sorted.map((m) => {
          const st = STATUS[m.status] ?? STATUS.pending;
          return (
            <Card key={m.id} className="flex items-start gap-2.5 p-2.5">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                <Users className="h-3.5 w-3.5 text-primary" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <b className="truncate">{m.contact_name || m.group_jid}</b>
                  <Badge tone={st.tone}>
                    <st.icon
                      className={cn(
                        "h-3 w-3",
                        m.status === "processing" && "animate-spin"
                      )}
                    />
                    {st.label}
                  </Badge>
                  <span className="text-muted">
                    {fmtDateTime(m.sent_at ?? m.send_at)}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-xs text-muted">
                  {m.content}
                </p>
                {m.recurrence && (
                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted">
                    <Repeat className="h-3 w-3" />
                    {recurrenceText({
                      frequency: m.recurrence.frequency,
                      until: m.recurrence.until,
                      anchor: m.recurrence.anchor ?? m.send_at,
                    })}
                  </p>
                )}
                {m.error && (
                  <p className="mt-0.5 text-xs text-danger">{m.error}</p>
                )}
              </div>
              {m.status === "pending" && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title="Cancelar"
                  onClick={() => cancel(m)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              )}
            </Card>
          );
        })}
      </div>
      <NewGroupSchedule
        open={open}
        onClose={() => setOpen(false)}
        onCreated={load}
      />
    </section>
  );
}

function NewGroupSchedule({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const wa = useWaState();
  const { run } = useFeedback();
  const [groups, setGroups] = useState<RGroup[] | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [jid, setJid] = useState("");
  const [text, setText] = useState("");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [repeat, setRepeat] = useState<RepeatValue>(NO_REPEAT);
  const [pickTpl, setPickTpl] = useState(false);
  const [tplId, setTplId] = useState<string | undefined>();

  useEffect(() => {
    if (!open) return;
    const d = new Date(Date.now() + 86_400_000);
    d.setHours(9, 0, 0, 0);
    setQ("");
    setJid("");
    setText("");
    setAt(toLocalInput(d.toISOString()));
    setErr("");
    setGroups(null);
    setRepeat(NO_REPEAT);
    setPickTpl(false);
    setTplId(undefined);
    api<RGroup[]>("listGroups")
      .then(setGroups)
      .catch((e) => setErr((e as Error).message));
  }, [open]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (groups ?? []).filter((g) => !t || g.name.toLowerCase().includes(t));
  }, [groups, q]);
  const selected = groups?.find((g) => g.jid === jid);
  const vars = hasVars(text);

  const save = async () => {
    const when = fromLocalInput(at);
    if (!selected || !text.trim() || !when || vars) return;
    const rec = repeatToRecurrence(repeat);
    setBusy(true);
    const r = await run(
      () =>
        api("createGroupSchedule", {
          group_jid: selected.jid,
          text: text.trim(),
          send_at: when,
          recurrence: rec && { ...rec, anchor: when },
        }),
      `Agendado para “${selected.name}”`
    );
    setBusy(false);
    if (r) {
      onCreated();
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Agendar mensagem para grupo"
      width={600}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            disabled={!selected || !text.trim() || !at || vars || busy}
            loading={busy}
            onClick={save}
          >
            Agendar
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {wa?.status && wa.status.status !== "connected" && (
          <p className="flex items-start gap-1.5 text-xs text-warn">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />O WhatsApp
            da empresa precisa estar conectado para listar os grupos e agendar.
          </p>
        )}
        <Field label="Grupo">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar grupo pelo nome"
          />
        </Field>
        <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
          {!groups && !err && (
            <p className="flex items-center gap-2 p-3 text-xs text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Carregando grupos do WhatsApp…
            </p>
          )}
          {err && <p className="p-3 text-xs text-danger">{err}</p>}
          {groups && filtered.length === 0 && (
            <p className="p-3 text-xs text-muted">Nenhum grupo encontrado.</p>
          )}
          {filtered.map((g) => (
            <button
              key={g.jid}
              disabled={!g.can_send}
              onClick={() => setJid(g.jid)}
              title={
                g.can_send
                  ? undefined
                  : "Só administradores enviam mensagens neste grupo"
              }
              className={cn(
                "flex w-full items-center gap-2 border-b border-border/50 px-3 py-2 text-left text-[13px] last:border-0",
                jid === g.jid ? "bg-primary/10" : "hover:bg-bg2",
                !g.can_send && "cursor-not-allowed opacity-50"
              )}
            >
              <Users className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="flex-1 truncate">{g.name || g.jid}</span>
              {g.is_admin && <Badge>Admin</Badge>}
              {!g.can_send && <Lock className="h-3.5 w-3.5 text-muted" />}
              <span className="text-[11px] text-muted">
                {g.participants} membros
              </span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted">Mensagem</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setPickTpl((x) => !x)}
          >
            {pickTpl ? "Fechar templates" : "Usar template"}
          </Button>
        </div>
        {pickTpl && (
          <div className="rounded-lg border border-border p-2">
            <TemplateList
              compact
              selectedId={tplId}
              onPick={(t) => {
                setTplId(t.id);
                setText(t.content);
                setPickTpl(false);
              }}
            />
          </div>
        )}
        <Textarea
          rows={4}
          maxLength={4096}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ex.: Bom dia, pessoal! Lembrete da reunião às 10h."
        />
        {vars && (
          <p className="text-xs text-danger">
            Mensagens para grupos não aceitam variáveis como {"{{nome}}"}.
            Troque pelo texto que deve aparecer.
          </p>
        )}
        <Field label="Quando">
          <Input
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
        </Field>
        <RepeatField value={repeat} onChange={setRepeat} at={at} />
        <p className="text-[11px] text-muted">
          Sai pela fila do servidor no horário, mesmo com o navegador fechado.
          Se o número sair do grupo (ou perder o cargo de admin num grupo só de
          admins), o envio falha.
        </p>
      </div>
    </Modal>
  );
}
