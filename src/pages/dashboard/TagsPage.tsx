import { useMemo, useState } from 'react';
import { Plus, Trash2, Tags } from 'lucide-react';
import { TAG_COLORS, createTag, deleteTag, updateTag } from '@/core';
import { Button, Card, Empty, Input, TagChip, useFeedback } from '@/ui/components/ui';
import { useContacts, useTags } from '@/ui/hooks/data';
import { cn } from '@/ui/lib';
import { PageHeader } from './App';
import { go } from './router';

export function TagsPage() {
  const tags = useTags() ?? [];
  const contacts = useContacts() ?? [];
  const { run, confirm } = useFeedback();
  const [name, setName] = useState('');
  const [color, setColor] = useState(TAG_COLORS[0]);
  const counts = useMemo(() => { const m = new Map<string, number>(); contacts.forEach((c) => c.tagIds.forEach((t) => m.set(t, (m.get(t) ?? 0) + 1))); return m; }, [contacts]);
  const add = async () => { if (await run(() => createTag(name, color), 'Tag criada')) setName(''); };
  return (
    <div>
      <PageHeader title="Tags e categorias" subtitle="Organize contatos com tags coloridas. Um contato pode ter várias." />
      <div className="max-w-2xl space-y-4 px-4 py-4 md:px-6">
        <Card className="flex flex-wrap items-center gap-2 p-3">
          <Input className="w-56" placeholder="Nova tag (ex.: Cliente VIP)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <ColorPick value={color} onChange={setColor} />
          <Button size="sm" variant="primary" className="ml-auto" onClick={add} disabled={!name.trim()}><Plus className="h-3.5 w-3.5" />Criar</Button>
        </Card>
        {tags.length === 0 ? <Empty icon={Tags} title="Nenhuma tag" /> : (
          <Card className="divide-y divide-border">
            {tags.map((t) => (
              <div key={t.id} className="group flex items-center gap-3 px-3 py-2">
                <TagChip name={t.name} color={t.color} />
                <input defaultValue={t.name} onBlur={(e) => e.target.value !== t.name && run(() => updateTag(t.id, { name: e.target.value }), 'Tag renomeada')}
                  className="w-40 rounded bg-transparent px-1 text-[13px] outline-none focus:bg-bg2" />
                <ColorPick value={t.color} onChange={(c) => updateTag(t.id, { color: c })} />
                <button className="ml-auto text-xs text-muted hover:text-primary" onClick={() => go(`#/contacts?tag=${t.id}`)}>{counts.get(t.id) ?? 0} contato(s)</button>
                <Button size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100" onClick={async () => (await confirm({ title: `Excluir a tag “${t.name}”?`, text: 'Ela será removida de todos os contatos.', danger: true, confirmLabel: 'Excluir' })) && run(() => deleteTag(t.id), 'Tag excluída')}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  );
}

function ColorPick({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex items-center gap-1">
      {TAG_COLORS.map((c) => <button key={c} onClick={() => onChange(c)} className={cn('h-4 w-4 rounded-full transition-transform hover:scale-110', value === c && 'ring-2 ring-fg/60 ring-offset-1 ring-offset-bg2')} style={{ background: c }} />)}
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0" title="Cor personalizada" />
    </div>
  );
}
