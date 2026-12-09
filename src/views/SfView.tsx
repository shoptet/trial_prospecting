import { useMemo, useState } from 'react';
import type { AlertId, Item } from '../lib/model.ts';
import { ALERTS } from '../lib/model.ts';
import { Kpi, Section } from '../ui.tsx';

const PERIODS: [days: number, label: string][] = [[1, 'Dnes'], [7, '7 dní'], [30, '30 dní'], [0, 'Vše']];
const LEAD_ROWS = ['New Contact', 'Lead Received', 'Lead Served', 'Attempting Contact', 'Contact Made', 'Converted', 'Disqualified', 'Bez leadu'];
const ACTIVITY_COLS = ['Hovor proveden', 'Otevřený úkol', 'Bez aktivity'] as const;

const activityOf = (it: Item) => (it.calls_done > 0 ? ACTIVITY_COLS[0] : it.open_tasks > 0 ? ACTIVITY_COLS[1] : ACTIVITY_COLS[2]);

const CHECK_COLS: { id: AlertId | 'n' | 'open' | 'handled'; label: string }[] = [
  { id: 'n', label: 'Přiděleno' },
  { id: 'handled', label: 'Odbaveno' },
  { id: 'open', label: 'Odbavit' },
  { id: 't1open', label: 'Tier 1 neodb.' },
  { id: 'dueToday', label: 'SLA dnes' },
  { id: 'overdue', label: 'Po termínu' },
  { id: 'notSwitched', label: 'Nepřepnuto' },
  { id: 'noCall', label: 'Bez hovoru' },
  { id: 'noActivity', label: 'Bez aktivity' },
  { id: 'stale', label: 'Leží 3+ d' },
];

export function SfView({ items, onOpenAlert }: { items: Item[]; onOpenAlert: (a: AlertId) => void }) {
  const [days, setDays] = useState(0);

  const scoped = useMemo(() => {
    if (!days) return items;
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (days - 1));
    return items.filter((it) => (it.assigned?.getTime() ?? 0) >= from.getTime());
  }, [items, days]);

  const count = (a: AlertId) => scoped.filter((it) => it.alerts.has(a)).length;

  const reps = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of scoped) {
      const k = it.sales_owner ?? 'Nepřiřazeno';
      m.set(k, [...(m.get(k) ?? []), it]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [scoped]);

  const matrix = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of scoped) {
      const k = `${it.lead_status ?? 'Bez leadu'}|${activityOf(it)}`;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [scoped]);

  const stages = useMemo(() => {
    const m = new Map<string, { n: number; mrr: number }>();
    for (const it of scoped) {
      if (!it.opp_id) continue;
      const s = m.get(it.opp_stage ?? '?') ?? { n: 0, mrr: 0 };
      s.n++;
      s.mrr += it.opp_mrr ?? 0;
      m.set(it.opp_stage ?? '?', s);
    }
    return [...m.entries()].sort((a, b) => b[1].n - a[1].n);
  }, [scoped]);

  const cell = (list: Item[], id: (typeof CHECK_COLS)[number]['id']) => {
    if (id === 'n') return list.length;
    if (id === 'handled') return list.filter((it) => it.handled).length;
    if (id === 'open') return list.filter((it) => !it.handled).length;
    return list.filter((it) => it.alerts.has(id)).length;
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className="label">Přiděleno</span>
        <div className="seg">
          {PERIODS.map(([d, l]) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{l}</button>)}
        </div>
        <span className="text-[12px] text-muted">Odbaveno = Lead Status už není nový, nebo existuje příležitost. Samotný úkol či hovor nestačí.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi label="Odbavit" value={scoped.filter((it) => !it.handled).length} sub={`z ${scoped.length}`} />
        <Kpi label="Tier 1 k odbavení" value={count('t1open')} onClick={() => onOpenAlert('t1open')} />
        <Kpi label="SLA vyprší dnes" value={count('dueToday')} tone="amber" onClick={() => onOpenAlert('dueToday')} />
        <Kpi label="Po termínu SLA" value={count('overdue')} tone="rose" onClick={() => onOpenAlert('overdue')} />
        <Kpi label="Nepřepnuto po hovoru" value={count('notSwitched')} tone="amber" onClick={() => onOpenAlert('notSwitched')} />
      </div>

      <Section title="Kontrola po obchodnících">
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Obchodník</th>{CHECK_COLS.map((c) => <th key={c.id} className="text-right" title={ALERTS.find((a) => a.id === c.id)?.hint}>{c.label}</th>)}</tr></thead>
            <tbody>
              {reps.map(([rep, list]) => (
                <tr key={rep}>
                  <td className="font-medium">{rep}</td>
                  {CHECK_COLS.map((c) => {
                    const v = cell(list, c.id);
                    const bad = !['n', 'handled'].includes(c.id) && v > 0;
                    return <td key={c.id} className={`text-right ${bad ? 'font-semibold text-rose-600' : v ? '' : 'text-muted/50'}`}>{v}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Lead Status × aktivita v SF">
          <table className="tbl">
            <thead><tr><th>Lead Status</th>{ACTIVITY_COLS.map((c) => <th key={c} className="text-right">{c}</th>)}</tr></thead>
            <tbody>
              {LEAD_ROWS.map((r) => (
                <tr key={r}>
                  <td>{r}</td>
                  {ACTIVITY_COLS.map((c) => {
                    const v = matrix.get(`${r}|${c}`) ?? 0;
                    const warn = (r === 'New Contact' && c === ACTIVITY_COLS[0]) || (['Attempting Contact', 'Contact Made', 'Disqualified'].includes(r) && c !== ACTIVITY_COLS[0]);
                    return <td key={c} className={`text-right ${v && warn ? 'font-semibold text-amber-600' : v ? '' : 'text-muted/50'}`}>{v}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
        <Section title="Příležitosti podle fáze">
          {stages.length ? (
            <table className="tbl">
              <thead><tr><th>Stage</th><th className="text-right">Počet</th><th className="text-right">MRR</th></tr></thead>
              <tbody>
                {stages.map(([s, v]) => (
                  <tr key={s}><td>{s}</td><td className="text-right">{v.n}</td><td className="text-right">{Math.round(v.mrr).toLocaleString('cs-CZ')}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-muted">Zatím žádné příležitosti.</p>}
        </Section>
      </div>
    </div>
  );
}
