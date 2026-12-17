import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ChevronRight, Loader2, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { fetchJson } from './lib/api.ts';
import type { AlertId, Item, PartId, Snapshot } from './lib/model.ts';
import { PARTS, enrich, fmtDate, fmtDateTime, pct } from './lib/model.ts';
import { buildPlatform, landingCounts, type PlatformDoc, type PlatformItem } from './lib/platform.ts';
import { Progress } from './ui.tsx';
import { EMPTY_FILTERS, ListView, type Filters } from './views/ListView.tsx';
import { SfView } from './views/SfView.tsx';
import { StatsView } from './views/StatsView.tsx';

type View = 'list' | 'stats' | 'sf';
type Scope = 'assigned' | 'all';
const UNASSIGNED = '__none__';

export function App() {
  const qc = useQueryClient();
  const { data, error, isLoading, isFetching } = useQuery({
    queryKey: ['trials'],
    queryFn: ({ signal }) => fetchJson<Snapshot>('/api/trials', { signal }),
  });

  // The original artifact's items and states: the landing counts come from here, computed like the artifact does.
  const platformQ = useQuery({
    queryKey: ['platform'],
    queryFn: ({ signal }) => fetchJson<PlatformSnapshot>('/api/platform', { signal }),
    retry: false,
  });
  const platform = useMemo(() => (platformQ.data ? buildPlatform(platformQ.data.docs) : null), [platformQ.data]);

  const [part, setPart] = useState<PartId | null>(null);
  const [view, setView] = useState<View>('list');
  const [scope, setScope] = useState<Scope>('all');
  const [rep, setRep] = useState<string>('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [alert, setAlert] = useState<AlertId | ''>('');

  const all = useMemo(() => (data ? enrich(data.rows) : []), [data]);
  const inScope = useMemo(() => (scope === 'assigned' ? all.filter((it) => it.rep) : all), [all, scope]);
  // With the artifact's data, a part lists the trials the artifact has in it (Tier 1 may overlap the others).
  const inPart = useMemo(() => {
    if (!part) return [];
    if (!platform) return inScope.filter((it) => it.part === part);
    const ids = new Set(platform[part].map(eshopIdOf).filter(Boolean));
    return inScope.filter((it) => ids.has(String(it.project_id)));
  }, [inScope, part, platform]);
  // Trial -> the part's item behind it (state, who clicked): drives the state buttons.
  const platformByEshop = useMemo(() => {
    const m = new Map<string, PlatformItem>();
    if (platform && part) for (const pi of platform[part]) { const id = eshopIdOf(pi); if (id && !m.has(id)) m.set(id, pi); }
    return m;
  }, [platform, part]);
  const inRep = useMemo(
    () => (rep ? inPart.filter((it) => (rep === UNASSIGNED ? !it.rep : it.rep === rep)) : inPart),
    [inPart, rep],
  );

  const refresh = async () => {
    const fresh = await fetchJson<Snapshot>('/api/trials?refresh=1');
    qc.setQueryData(['trials'], fresh);
  };

  const filtersActive = Object.entries(filters).some(([k, v]) => k !== 'sort' && v) || !!search || !!alert;
  const clearAll = () => {
    setFilters(EMPTY_FILTERS);
    setSearch('');
    setAlert('');
  };

  const partMeta = PARTS.find((p) => p.id === part);

  return (
    <div className="min-h-screen">
      {/* header */}
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-4 px-6 py-3">
          <button onClick={() => { setPart(null); setRep(''); }} className="text-[15px] font-semibold tracking-tight">
            Trial prospekt
          </button>
          {part && (
            <div className="seg">
              {PARTS.map((p) => (
                <button key={p.id} aria-pressed={part === p.id} onClick={() => { setPart(p.id); setRep(''); }}>{p.label}</button>
              ))}
            </div>
          )}
          <div className="ml-auto flex items-center gap-3 text-[12px] text-muted">
            {data && (
              <span title={`Data v Keboole platná k ${all[0]?.date_valid ?? '?'}`}>
                Data k {fmtDate(all[0]?.date_valid ? new Date(all[0].date_valid) : null)} · načteno {fmtDateTime(new Date(data.loadedAt))}
              </span>
            )}
            <button className="btn-ghost" onClick={() => void refresh()} disabled={isFetching} title="Načíst znovu z Keboola">
              <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-5">
        {isLoading && (
          <div className="flex items-center gap-2 py-20 text-muted"><Loader2 className="animate-spin" size={18} /> Načítám trialy z Keboola…</div>
        )}
        {error && <div className="card border-rose-200 bg-rose-50 p-4 text-rose-700">Nepodařilo se načíst data: {error.message}</div>}

        {data && !part && <Landing items={inScope} platform={platform} platformError={platformQ.error} syncedAt={platformQ.data?.syncedAt ?? null} scope={scope} setScope={setScope} onPick={(p) => { setPart(p); setView('list'); }} />}

        {data && part && (
          <>
            {/* toolbar */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="seg">
                <button aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Všechny aktivní</button>
                <button aria-pressed={scope === 'assigned'} onClick={() => setScope('assigned')} title="Sales Owner na SF projektu, jinak vlastník SF leadu">S obchodníkem</button>
              </div>
              <select className="btn" value={rep} onChange={(e) => setRep(e.target.value)}>
                <option value="">Všichni obchodníci</option>
                {repStats(inPart).map((r) => (
                  <option key={r.key} value={r.key}>{r.name} ({r.n})</option>
                ))}
              </select>
              <div className="seg ml-auto">
                <button aria-pressed={view === 'list'} onClick={() => setView('list')}>Seznam</button>
                <button aria-pressed={view === 'stats'} onClick={() => setView('stats')}>Statistiky</button>
                <button aria-pressed={view === 'sf'} onClick={() => setView('sf')}>Stav v SF</button>
              </div>
            </div>

            {view === 'list' && !rep && <RepGrid items={inPart} onPick={setRep} />}

            {/* breadcrumb + search */}
            <div className="sticky top-[57px] z-10 -mx-6 flex flex-wrap items-center gap-2 border-b border-line bg-canvas/95 px-6 py-2 backdrop-blur">
              <button className="btn-ghost" onClick={() => (rep ? setRep('') : setPart(null))}><ArrowLeft size={14} /> Zpět</button>
              <nav className="flex items-center gap-1 text-[13px] text-muted">
                <button className="hover:text-ink" onClick={() => setPart(null)}>Trialy</button>
                <ChevronRight size={13} />
                <button className={rep ? 'hover:text-ink' : 'font-medium text-ink'} onClick={() => setRep('')}>{partMeta?.label}</button>
                {rep && (<><ChevronRight size={13} /><span className="font-medium text-ink">{rep === UNASSIGNED ? 'Nepřiřazeno' : rep}</span></>)}
              </nav>
              {view === 'list' && (
                <div className="ml-auto flex items-center gap-2">
                  <label className="flex items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1">
                    <Search size={14} className="text-muted" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Doména, firma, IČO, ID…"
                      className="w-56 bg-transparent text-[13px] outline-none"
                    />
                  </label>
                  <button className="btn" aria-pressed={showFilters} onClick={() => setShowFilters(!showFilters)}>
                    <SlidersHorizontal size={14} /> Filtry
                  </button>
                  {filtersActive && <button className="btn-ghost" onClick={clearAll}><X size={14} /> Zrušit výběr</button>}
                </div>
              )}
            </div>

            {view === 'list' && (
              <ListView items={inRep} platformFor={(it) => platformByEshop.get(String(it.project_id))} filters={filters} setFilters={setFilters} showFilters={showFilters} search={search} alert={alert} setAlert={setAlert} />
            )}
            {view === 'stats' && <StatsView items={inRep} />}
            {view === 'sf' && <SfView items={inRep} onOpenAlert={(a) => { setAlert(a); setView('list'); }} />}
          </>
        )}
      </main>
    </div>
  );
}

function repStats(items: Item[]) {
  const m = new Map<string, { key: string; name: string; n: number; handled: number; alerts: number }>();
  for (const it of items) {
    const key = it.rep ?? UNASSIGNED;
    const r = m.get(key) ?? { key, name: it.rep ?? 'Nepřiřazeno', n: 0, handled: 0, alerts: 0 };
    r.n++;
    if (it.handled) r.handled++;
    if (it.alerts.size) r.alerts++;
    m.set(key, r);
  }
  return [...m.values()].sort((a, b) => (a.key === UNASSIGNED ? 1 : b.key === UNASSIGNED ? -1 : b.n - a.n));
}

function RepGrid({ items, onPick }: { items: Item[]; onPick: (k: string) => void }) {
  const reps = repStats(items);
  if (reps.length < 2) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {reps.map((r) => (
        <button key={r.key} onClick={() => onPick(r.key)} className="card flex flex-col gap-2 px-3 py-2.5 text-left hover:border-ink/30">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[13px] font-medium">{r.name}</span>
            <span className="text-[12px] tabular-nums text-muted">{r.handled}/{r.n}</span>
          </div>
          <Progress value={r.handled} total={r.n} />
          <span className={`text-[11.5px] ${r.alerts ? 'text-rose-600' : 'text-muted'}`}>
            {r.alerts ? `${r.alerts} s upozorněním` : 'Bez upozornění'}
          </span>
        </button>
      ))}
    </div>
  );
}

type PlatformSnapshot = { loadedAt: string; syncedAt: string | null; docs: PlatformDoc[] };

/** Shoptet eshop id of an artifact item: leads carry it, the other parts only in the trial's address. */
function eshopIdOf(i: PlatformItem): string {
  if (i.data.eshopId) return String(i.data.eshopId);
  const m = /(\d+)\.myshoptet\.com/.exec(String(i.data.eshopUrl ?? i.data.nazev ?? ''));
  return m ? m[1] : '';
}

function Landing({ items, platform, platformError, syncedAt, scope, setScope, onPick }: {
  items: Item[];
  platform: Record<PartId, PlatformItem[]> | null;
  platformError: unknown;
  syncedAt: string | null;
  scope: Scope;
  setScope: (s: Scope) => void;
  onPick: (p: PartId) => void;
}) {
  return (
    <div className="flex flex-col gap-5 py-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Kterou část chceš otevřít?</h1>
          <p className="text-muted">
            {platform
              ? `Stejný výpočet jako původní artifact${syncedAt ? ` · data artifactu k ${fmtDateTime(new Date(syncedAt))}` : ''}.`
              : 'Aktivní trialy z Keboola, stav podle Salesforce.'}
          </p>
          {!platform && platformError != null && (
            <p className="text-[12px] text-rose-600">Data artifactu nejsou v Keboole (tabulka platform_items) – čísla se s artifactem neshodují.</p>
          )}
        </div>
        {!platform && (
          <div className="seg">
            <button aria-pressed={scope === 'all'} onClick={() => setScope('all')}>Všechny aktivní</button>
            <button aria-pressed={scope === 'assigned'} onClick={() => setScope('assigned')} title="Sales Owner na SF projektu, jinak vlastník SF leadu">S obchodníkem</button>
          </div>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {PARTS.map((p) => {
          if (platform) {
            const c = landingCounts(platform[p.id]);
            return (
              <button key={p.id} onClick={() => onPick(p.id)} className="card flex flex-col gap-3 p-5 text-left transition hover:border-ink/30 hover:shadow-sm">
                <span className="text-[15px] font-semibold">{p.label}</span>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div><div className="text-2xl font-semibold tabular-nums">{c.ceka}</div><div className="text-[11.5px] text-muted">čeká celkem</div></div>
                  <div><div className="text-2xl font-semibold tabular-nums">{c.rozpracovano}</div><div className="text-[11.5px] text-muted">rozpracováno</div></div>
                  <div><div className={`text-2xl font-semibold tabular-nums ${c.noSfRecord ? 'text-rose-600' : ''}`}>{c.noSfRecord}</div><div className="text-[11.5px] text-muted">odbaveno bez záznamu v SF</div></div>
                </div>
              </button>
            );
          }
          const list = items.filter((it) => it.part === p.id);
          const handled = list.filter((it) => it.handled).length;
          const alerts = list.filter((it) => it.alerts.has('overdue') || it.alerts.has('stale')).length;
          return (
            <button key={p.id} onClick={() => onPick(p.id)} className="card flex flex-col gap-3 p-5 text-left transition hover:border-ink/30 hover:shadow-sm">
              <div className="flex items-baseline justify-between">
                <span className="text-[15px] font-semibold">{p.label}</span>
                <span className="text-2xl font-semibold tabular-nums">{list.length}</span>
              </div>
              <p className="text-[13px] text-muted">{p.hint}</p>
              <Progress value={handled} total={list.length} />
              <div className="flex justify-between text-[12px] text-muted">
                <span>Odbaveno v SF {pct(handled, list.length)}</span>
                {alerts > 0 && <span className="text-rose-600">{alerts} po termínu / leží</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
