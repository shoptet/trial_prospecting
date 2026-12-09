import type { ReactNode } from 'react';
import type { SfState, Tone } from './lib/model.ts';
import { SF_STATES } from './lib/model.ts';

export const TONE: Record<Tone, { pill: string; bar: string; dot: string }> = {
  slate: { pill: 'bg-slate-100 text-slate-700', bar: 'bg-slate-400', dot: 'bg-slate-400' },
  zinc: { pill: 'bg-zinc-100 text-zinc-500', bar: 'bg-zinc-300', dot: 'bg-zinc-300' },
  amber: { pill: 'bg-amber-50 text-amber-800', bar: 'bg-amber-400', dot: 'bg-amber-400' },
  orange: { pill: 'bg-orange-50 text-orange-800', bar: 'bg-orange-500', dot: 'bg-orange-500' },
  blue: { pill: 'bg-blue-50 text-blue-700', bar: 'bg-blue-500', dot: 'bg-blue-500' },
  green: { pill: 'bg-emerald-50 text-emerald-700', bar: 'bg-emerald-500', dot: 'bg-emerald-500' },
  rose: { pill: 'bg-rose-50 text-rose-700', bar: 'bg-rose-500', dot: 'bg-rose-500' },
  violet: { pill: 'bg-violet-50 text-violet-700', bar: 'bg-violet-500', dot: 'bg-violet-500' },
};

export const stateMeta = (s: SfState) => SF_STATES.find((x) => x.id === s)!;

export function Pill({ tone = 'slate', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11.5px] font-medium ${TONE[tone].pill}`}>
      {children}
    </span>
  );
}

export function StatePill({ state }: { state: SfState }) {
  const m = stateMeta(state);
  return <Pill tone={m.tone}>{m.label}</Pill>;
}

export function Progress({ value, total, tone = 'green' }: { value: number; total: number; tone?: Tone }) {
  const w = total ? Math.round((value / total) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
      <div className={`h-full rounded-full ${TONE[tone].bar}`} style={{ width: `${w}%` }} />
    </div>
  );
}

/** A horizontal bar row for simple distributions — no chart library needed. */
export function BarRow({ label, value, max, right, tone = 'blue' }: { label: ReactNode; value: number; max: number; right?: ReactNode; tone?: Tone }) {
  return (
    <div className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-3 py-1 text-[13px]">
      <div className="truncate text-ink" title={typeof label === 'string' ? label : undefined}>{label}</div>
      <div className="h-2 overflow-hidden rounded-full bg-canvas">
        <div className={`h-full rounded-full ${TONE[tone].bar}`} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
      </div>
      <div className="w-20 text-right tabular-nums text-muted">{right ?? value}</div>
    </div>
  );
}

export function Kpi({ label, value, sub, tone, onClick, active }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; onClick?: () => void; active?: boolean }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      className={`card flex flex-col items-start gap-0.5 px-4 py-3 text-left ${onClick ? 'hover:border-ink/30' : ''} ${active ? 'ring-2 ring-accent' : ''}`}
    >
      <span className="label">{label}</span>
      <span className={`text-2xl font-semibold tabular-nums ${tone === 'rose' ? 'text-rose-600' : tone === 'amber' ? 'text-amber-600' : ''}`}>{value}</span>
      {sub && <span className="text-[12px] text-muted">{sub}</span>}
    </Tag>
  );
}

export function Section({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h3 className="text-[13px] font-semibold">{title}</h3>
        {right}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="card px-6 py-10 text-center text-muted">{children}</div>;
}
