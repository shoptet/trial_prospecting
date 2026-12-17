import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { PlatformItem, PlatformState } from '../lib/platform.ts';

/** The artifact's click states, in its order and wording. */
const LABEL: Record<PlatformState, string> = {
  ceka: 'Čeká',
  rozpracovano: 'Rozpracováno',
  odbaveno_tel: 'Odbaveno – volal',
  odbaveno_mail: 'Odbaveno – mail',
  neodpovidajici: 'Neodpovídající',
  duplicita: 'Duplicita',
  nerelevantni: 'Nerelevantní',
  nejde: 'Nejde',
};

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(json?.error ?? `${url} -> ${res.status}`);
  return json;
}

/**
 * State buttons of one item, like in the artifact: a click is stored in in.c-trial-prospecting.udalosti
 * with the signed-in Okta e-mail; "Nejde" asks for a note first.
 */
export function ClickBar({ item }: { item: PlatformItem }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PlatformState | null>(null);
  const [note, setNote] = useState('');
  const target = { cast: item.collection, polozkaId: item.id };

  const save = useMutation({
    mutationFn: (v: { stav: PlatformState; poznamka?: string }) => post('/api/prospekt/stav', { ...target, ...v, predtim: item.state }),
    onSuccess: () => {
      setPending(null);
      setNote('');
      void qc.invalidateQueries({ queryKey: ['platform'] });
    },
  });

  const click = (stav: PlatformState) => {
    if (stav === item.state) return;
    if (stav === 'nejde') setPending('nejde');
    else save.mutate({ stav });
  };

  const at = item.data.stavAt ? new Date(String(item.data.stavAt)).toLocaleString('cs-CZ') : null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-2">
      <div className="flex flex-wrap items-center gap-1">
        {(Object.keys(LABEL) as PlatformState[]).map((s) => (
          <button key={s} className="chip" aria-pressed={item.state === s} disabled={save.isPending} onClick={() => click(s)}>
            {LABEL[s]}
          </button>
        ))}
        {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" />}
      </div>
      {pending === 'nejde' && (
        <div className="flex items-center gap-1.5">
          <input className="flex-1 rounded-md border border-line bg-surface px-2 py-1 text-[13px]" autoFocus placeholder="Proč to nejde? (povinné)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn" disabled={!note.trim() || save.isPending} onClick={() => save.mutate({ stav: 'nejde', poznamka: note })}>Uložit</button>
          <button className="btn" onClick={() => setPending(null)}>Zrušit</button>
        </div>
      )}
      <div className="text-[11px] text-muted">
        {at ? `Naposledy: ${LABEL[item.state]} · ${String(item.data.stavBy ?? '')} · ${at}` : 'Zatím bez kliknutí'}
        {item.noSfRecord && <span className="ml-2 text-rose-600">odbaveno, ale v SF chybí záznam</span>}
        {save.error && <span className="ml-2 text-rose-600">{String((save.error as Error).message)}</span>}
      </div>
    </div>
  );
}
