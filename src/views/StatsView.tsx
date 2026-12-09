import { useMemo, useState } from 'react';
import type { Item } from '../lib/model.ts';
import { median, pct } from '../lib/model.ts';
import { BarRow, Kpi, Section } from '../ui.tsx';

const PERIODS: [days: number, label: string][] = [[7, '7 dní'], [30, '30 dní'], [90, '90 dní'], [0, 'Vše']];

type Agg = { n: number; touched: number; handled: number; opp: number; won: number; disq: number; mrr: number; reactions: number[] };
const agg = (): Agg => ({ n: 0, touched: 0, handled: 0, opp: 0, won: 0, disq: 0, mrr: 0, reactions: [] });

function add(a: Agg, it: Item) {
  a.n++;
  if (it.firstTouch || it.handled) a.touched++;
  if (it.handled) a.handled++;
  if (it.opp_id || it.lead_status === 'Converted') a.opp++;
  if (it.opp_won) { a.won++; a.mrr += it.opp_mrr ?? 0; }
  if (it.state === 'disq') a.disq++;
  if (it.reactionWorkdays !== null) a.reactions.push(it.reactionWorkdays);
}

function group(items: Item[], key: (it: Item) => string) {
  const m = new Map<string, Agg>();
  for (const it of items) {
    const k = key(it);
    if (!m.has(k)) m.set(k, agg());
    add(m.get(k)!, it);
  }
  return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
}

const fmtMed = (xs: number[]) => {
  const m = median(xs);
  return m === null ? '–' : `${m.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} d`;
};

export function StatsView({ items }: { items: Item[] }) {
  const [days, setDays] = useState(30);

  const scoped = useMemo(() => {
    if (!days) return items;
    const from = Date.now() - days * 86_400_000;
    return items.filter((it) => ((it.assigned ?? it.trialFrom)?.getTime() ?? 0) >= from);
  }, [items, days]);

  const total = useMemo(() => { const a = agg(); scoped.forEach((it) => add(a, it)); return a; }, [scoped]);
  const byRep = useMemo(() => group(scoped, (it) => it.sales_owner ?? 'Nepřiřazeno'), [scoped]);
  const byTier = useMemo(() => group(scoped, (it) => it.tier ?? 'Bez tieru'), [scoped]);
  const byContact = useMemo(() => group(scoped, (it) => (it.has_phone ? (it.has_ico ? 'Telefon + IČO' : 'Jen telefon') : it.has_ico ? 'Jen IČO' : 'Bez kontaktu')), [scoped]);
  const byOutcome = useMemo(() => group(scoped.filter((it) => it.sales_outcome), (it) => it.sales_outcome!), [scoped]);
  const byDisq = useMemo(() => group(scoped.filter((it) => it.state === 'disq'), (it) => it.disq_category ?? it.disq_reason ?? 'Neuvedeno'), [scoped]);

  const funnel: [string, number][] = [
    ['V seznamu', total.n],
    ['Kontaktováno', total.touched],
    ['Odbaveno v SF', total.handled],
    ['Příležitost', total.opp],
    ['Vyhráno', total.won],
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="label">Období (podle přidělení)</span>
        <div className="seg">
          {PERIODS.map(([d, l]) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Trialů" value={total.n} />
        <Kpi label="Odbaveno v SF" value={pct(total.handled, total.n)} sub={`${total.handled} z ${total.n}`} />
        <Kpi label="Medián reakce" value={fmtMed(total.reactions)} sub="od přidělení po 1. kontakt" />
        <Kpi label="Příležitosti" value={total.opp} sub={pct(total.opp, total.n)} />
        <Kpi label="Vyhráno" value={total.won} sub={`${Math.round(total.mrr).toLocaleString('cs-CZ')} MRR`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Trychtýř">
          {funnel.map(([l, v]) => <BarRow key={l} label={l} value={v} max={funnel[0][1]} right={`${v} · ${pct(v, funnel[0][1])}`} />)}
        </Section>
        <Section title="Podle kontaktu v projektu">
          <table className="tbl">
            <thead><tr><th>Kontakt</th><th>Trialů</th><th>Odbaveno</th><th>Příležitost</th></tr></thead>
            <tbody>
              {byContact.map(([k, a]) => <tr key={k}><td>{k}</td><td>{a.n}</td><td>{pct(a.handled, a.n)}</td><td>{pct(a.opp, a.n)}</td></tr>)}
            </tbody>
          </table>
        </Section>
      </div>

      <Section title="Podle obchodníka">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Obchodník</th><th>Přiděleno</th><th>Kontaktováno</th><th>Odbaveno</th><th>Medián reakce</th><th>Příležitost</th><th>Diskvalif.</th><th>Vyhráno</th><th>MRR vyhráno</th></tr>
            </thead>
            <tbody>
              {byRep.map(([k, a]) => (
                <tr key={k}>
                  <td className="font-medium">{k}</td><td>{a.n}</td><td>{pct(a.touched, a.n)}</td><td>{pct(a.handled, a.n)}</td>
                  <td>{fmtMed(a.reactions)}</td><td>{a.opp}</td><td>{a.disq}</td><td>{a.won}</td><td>{Math.round(a.mrr).toLocaleString('cs-CZ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Podle tieru">
          {byTier.map(([k, a]) => <BarRow key={k} label={k} value={a.n} max={byTier[0]?.[1].n ?? 0} right={`${a.n} · ${pct(a.handled, a.n)}`} tone="violet" />)}
        </Section>
        <Section title="Sales outcome (SF)">
          {byOutcome.length ? byOutcome.map(([k, a]) => <BarRow key={k} label={k} value={a.n} max={byOutcome[0][1].n} />) : <p className="text-muted">Žádná data.</p>}
        </Section>
        <Section title="Důvody diskvalifikace">
          {byDisq.length ? byDisq.slice(0, 10).map(([k, a]) => <BarRow key={k} label={k} value={a.n} max={byDisq[0][1].n} tone="rose" />) : <p className="text-muted">Žádná data.</p>}
        </Section>
      </div>
    </div>
  );
}
