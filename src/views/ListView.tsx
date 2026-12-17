import { useMemo, useState } from 'react';
import type { PlatformItem } from '../lib/platform.ts';
import { ClickBar } from './ClickBar.tsx';
import { Check, Copy, ExternalLink, Phone, X } from 'lucide-react';
import type { AlertId, Item, SfState } from '../lib/model.ts';
import { ALERTS, COUNTRY, JISTOTA, LOOKUP_SKIP, SF_STATES, fmtDate, fmtDateTime, parseTs, sfUrl } from '../lib/model.ts';
import { Empty, Pill, StatePill, TONE, stateMeta } from '../ui.tsx';

// ---------- Filters ----------

export type Filters = {
  country: string;
  tier: string;
  contact: string;
  social: string;
  lead: string;
  logins: string;
  categories: string;
  ends: string;
  created: string;
  lookup: string;
  sort: string;
};

export const EMPTY_FILTERS: Filters = {
  country: '', tier: '', contact: '', social: '', lead: '', logins: '', categories: '', ends: '', created: '', lookup: '', sort: 'assigned',
};

type Opt = [value: string, label: string];
const FILTER_DEFS: { key: keyof Filters; label: string; opts: Opt[] }[] = [
  { key: 'country', label: 'Země', opts: [['CZ', 'CZ'], ['SK', 'SK'], ['HU', 'HU']] },
  { key: 'tier', label: 'Sales tier', opts: [['Tier 1', 'Tier 1'], ['Tier 2', 'Tier 2'], ['none', 'Bez tieru']] },
  { key: 'contact', label: 'Kontakt', opts: [['both', 'Telefon + IČO'], ['phone', 'Jen telefon'], ['ico', 'Jen IČO'], ['none', 'Nic']] },
  { key: 'social', label: 'Sociální sítě', opts: [['any', 'FB nebo IG'], ['none', 'Žádné']] },
  { key: 'lead', label: 'Lead v SF', opts: [['yes', 'Má lead'], ['no', 'Bez leadu'], ['opp', 'Má příležitost']] },
  { key: 'logins', label: 'Loginy', opts: [['0', '0'], ['1-2', '1–2'], ['3+', '3 a víc']] },
  { key: 'categories', label: 'Kategorie', opts: [['changed', 'Upravené'], ['demo', 'Demo (neupravené)']] },
  { key: 'ends', label: 'Konec trialu', opts: [['3', 'Do 3 dnů'], ['7', 'Do 7 dnů'], ['later', 'Později']] },
  { key: 'lookup', label: 'Dohledání kontaktu', opts: [['volat', 'Volat'], ['emailing', 'Emailing'], ['preskoceno', 'Přeskočeno'], ['none', 'Neproběhlo']] },
  { key: 'created', label: 'Vznik trialu', opts: [['1', 'Dnes'], ['7', 'Posledních 7 dní'], ['30', 'Posledních 30 dní'], ['old', 'Starší']] },
];

const SORTS: Opt[] = [
  ['assigned', 'Nejnověji přidělené'],
  ['age', 'Nejdéle neodbavené'],
  ['ends', 'Nejdřív končící'],
  ['logins', 'Nejvíc loginů'],
  ['name', 'Podle názvu'],
];

function matches(it: Item, f: Filters, now: number) {
  if (f.country && COUNTRY[it.internal_project ?? ''] !== f.country) return false;
  if (f.tier && (f.tier === 'none' ? !!it.tier : it.tier !== f.tier)) return false;
  if (f.contact) {
    const p = !!it.has_phone, i = !!it.has_ico;
    const c = p && i ? 'both' : p ? 'phone' : i ? 'ico' : 'none';
    if (c !== f.contact) return false;
  }
  if (f.social) {
    const s = !!(it.has_facebook || it.has_instagram);
    if ((f.social === 'any') !== s) return false;
  }
  if (f.lead === 'yes' && !it.lead_id) return false;
  if (f.lead === 'no' && it.lead_id) return false;
  if (f.lead === 'opp' && !it.opp_id) return false;
  if (f.logins) {
    const n = it.login_cnt ?? 0;
    if (f.logins === '0' && n !== 0) return false;
    if (f.logins === '1-2' && (n < 1 || n > 2)) return false;
    if (f.logins === '3+' && n < 3) return false;
  }
  if (f.categories === 'changed' && !it.categories_changed) return false;
  if (f.categories === 'demo' && it.categories_changed) return false;
  if (f.ends) {
    const d = it.daysLeft;
    if (d === null) return false;
    if (f.ends === '3' && d > 3) return false;
    if (f.ends === '7' && d > 7) return false;
    if (f.ends === 'later' && d <= 7) return false;
  }
  if (f.lookup) {
    const l = !it.lookup_status ? 'none' : it.lookup_status === 'preskoceno' ? 'preskoceno' : it.lookup_tabor;
    if (l !== f.lookup) return false;
  }
  if (f.created) {
    const age = it.trialFrom ? (now - it.trialFrom.getTime()) / 86_400_000 : Infinity;
    if (f.created === 'old' ? age < 30 : age >= Number(f.created)) return false;
  }
  return true;
}

function sorter(sort: string) {
  const t = (d: Date | null, dflt: number) => d?.getTime() ?? dflt;
  switch (sort) {
    case 'age': return (a: Item, b: Item) => (b.handled ? -1 : b.ageWorkdays ?? -1) - (a.handled ? -1 : a.ageWorkdays ?? -1);
    case 'ends': return (a: Item, b: Item) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999);
    case 'logins': return (a: Item, b: Item) => (b.login_cnt ?? 0) - (a.login_cnt ?? 0);
    case 'name': return (a: Item, b: Item) => a.domain.localeCompare(b.domain);
    default: return (a: Item, b: Item) => t(b.assigned, 0) - t(a.assigned, 0) || t(b.trialFrom, 0) - t(a.trialFrom, 0);
  }
}

// ---------- View ----------

export function ListView({ items, filters, setFilters, showFilters, search, alert, setAlert, platformFor }: {
  items: Item[];
  /** The artifact-shaped item behind a trial: gives it state buttons. */
  platformFor?: (it: Item) => PlatformItem | undefined;
  filters: Filters;
  setFilters: (f: Filters) => void;
  showFilters: boolean;
  search: string;
  alert: AlertId | '';
  setAlert: (a: AlertId | '') => void;
}) {
  const [state, setState] = useState<SfState | 'handled' | ''>('');
  const [limit, setLimit] = useState(60);

  const base = useMemo(() => {
    const now = Date.now();
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (!matches(it, filters, now)) return false;
      if (!q) return true;
      return [it.domain, it.project_name, it.company_name, it.company_ico, it.lookup_firma, it.lookup_ico, String(it.project_id), it.rep]
        .some((v) => v?.toLowerCase().includes(q));
    });
  }, [items, filters, search]);

  const counts = useMemo(() => {
    const st = new Map<string, number>();
    const al = new Map<string, number>();
    for (const it of base) {
      st.set(it.state, (st.get(it.state) ?? 0) + 1);
      if (it.handled) st.set('handled', (st.get('handled') ?? 0) + 1);
      for (const a of it.alerts) al.set(a, (al.get(a) ?? 0) + 1);
    }
    return { st, al };
  }, [base]);

  const shown = useMemo(() => {
    const list = base.filter((it) => {
      if (state === 'handled' ? !it.handled : state && it.state !== state) return false;
      if (alert && !it.alerts.has(alert)) return false;
      return true;
    });
    return list.sort(sorter(filters.sort));
  }, [base, state, alert, filters.sort]);

  return (
    <div className="flex flex-col gap-3">
      {showFilters && <FilterPanel filters={filters} setFilters={setFilters} />}

      <div className="flex flex-wrap items-center gap-1.5">
        <button className="chip" aria-pressed={!state} onClick={() => setState('')}>Vše <b>{base.length}</b></button>
        {SF_STATES.filter((s) => counts.st.get(s.id)).map((s) => (
          <button key={s.id} className="chip" aria-pressed={state === s.id} onClick={() => setState(state === s.id ? '' : s.id)}>
            <span className={`h-2 w-2 rounded-full ${TONE[s.tone].dot}`} />
            {s.label} <b>{counts.st.get(s.id)}</b>
          </button>
        ))}
        <button className="chip" aria-pressed={state === 'handled'} onClick={() => setState(state === 'handled' ? '' : 'handled')}>
          Odbaveno v SF <b>{counts.st.get('handled') ?? 0}</b>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {ALERTS.filter((a) => counts.al.get(a.id)).map((a) => (
          <button key={a.id} title={a.hint} className="chip" aria-pressed={alert === a.id} onClick={() => setAlert(alert === a.id ? '' : a.id)}>
            <span className="text-rose-600">●</span> {a.label} <b>{counts.al.get(a.id)}</b>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <Empty>Nic tu není – zkus povolit filtry.</Empty>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {shown.slice(0, limit).map((it) => {
              const pi = platformFor?.(it);
              return (
                <div key={it.project_id} className="flex flex-col">
                  <TrialCard it={it} />
                  {pi && <div className="card -mt-px rounded-t-none px-3 pb-2"><ClickBar item={pi} /></div>}
                </div>
              );
            })}
          </div>
          {shown.length > limit && (
            <button className="btn self-center" onClick={() => setLimit(limit + 60)}>
              Zobrazit dalších {Math.min(60, shown.length - limit)} z {shown.length - limit}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function FilterPanel({ filters, setFilters }: { filters: Filters; setFilters: (f: Filters) => void }) {
  return (
    <div className="card grid gap-x-6 gap-y-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
      {FILTER_DEFS.map((d) => (
        <div key={d.key} className="flex flex-col gap-1.5">
          <span className="label">{d.label}</span>
          <div className="flex flex-wrap gap-1">
            {d.opts.map(([v, l]) => (
              <button key={v} className="chip" aria-pressed={filters[d.key] === v} onClick={() => setFilters({ ...filters, [d.key]: filters[d.key] === v ? '' : v })}>
                {l}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex flex-col gap-1.5">
        <span className="label">Řazení</span>
        <select className="btn" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
    </div>
  );
}

// ---------- Card ----------

const PHONE_SOURCE: Record<string, string> = { lead: 'na leadu', web: 'dohledaný na webu', duplicita: 'na starším projektu' };
const ICO_SOURCE: Record<string, string> = { lead: 'na leadu', web: 'dohledané' };
/** ARES legal-form codes (číselník PravniForma) that trial companies actually have. Other codes are not shown. */
const LEGAL_FORM: Record<string, string> = {
  '101': 'OSVČ', '105': 'OSVČ', '107': 'OSVČ', '108': 'OSVČ', '111': 'v.o.s.', '112': 's.r.o.', '113': 'k.s.',
  '121': 'a.s.', '141': 'o.p.s.', '205': 'družstvo', '331': 'příspěvková organizace', '706': 'spolek', '736': 'pobočný spolek',
};
const JISTOTA_TONE = { high: 'green', medium: 'amber', low: 'zinc' } as const;

/** What the contact lookup says about this trial: company, where the phone is, call or e-mail. */
function LookupLine({ it }: { it: Item }) {
  if (!it.lookup_status) return null;
  const checked = parseTs(it.lookup_checked_at);
  if (it.lookup_status === 'preskoceno') {
    return (
      <div className="text-[12.5px] text-muted">
        Dohledání: přeskočeno – {LOOKUP_SKIP[it.lookup_skip_reason ?? ''] ?? it.lookup_skip_reason}
      </div>
    );
  }
  const forma = LEGAL_FORM[it.lookup_pravni_forma ?? ''];
  const firma = [it.lookup_firma, it.lookup_ico && `IČO ${it.lookup_ico}`, forma && !(it.lookup_firma ?? '').toLowerCase().includes(forma.toLowerCase()) && forma].filter(Boolean).join(', ');
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
      <span>Dohledání:</span>
      {it.lookup_tabor === 'volat' && <Pill tone="green">Volat</Pill>}
      {it.lookup_tabor === 'emailing' && <Pill tone="amber">Emailing</Pill>}
      {it.lookup_jistota && (
        <Pill tone={JISTOTA_TONE[it.lookup_jistota]} title="Jak jistě dohledaná firma patří k trialu">jistota {JISTOTA[it.lookup_jistota]}</Pill>
      )}
      {firma ? <span className="text-ink">{firma}</span> : it.lookup_status === 'nenalezeno' && <span>firma ani telefon se nenašly</span>}
      {it.lookup_obor && <span>· {it.lookup_obor}</span>}
      {it.lookup_phone_where && <span>· telefon {it.lookup_phone_where}</span>}
      {!it.lookup_ico && it.lookup_ico_kandidati && <span title={it.lookup_ico_kandidati}>· víc možných IČO</span>}
      {it.lookup_migrace && <span>· {it.lookup_migrace}</span>}
      {checked && <span className="text-muted/70">({fmtDate(checked)})</span>}
    </div>
  );
}

function ageTone(it: Item) {
  if (it.handled || it.ageWorkdays === null) return '';
  if (it.ageWorkdays >= 3) return 'text-rose-600';
  if (it.ageWorkdays >= 2) return 'text-orange-600';
  if (it.ageWorkdays >= 1) return 'text-amber-600';
  return 'text-muted';
}

function Flag({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 text-[12px] ${ok ? 'text-ink' : 'text-muted/60 line-through'}`}>
      {ok ? <Check size={12} className="text-emerald-600" /> : <X size={12} />}
      {children}
    </span>
  );
}

function Link({ href, children }: { href: string | null; children: React.ReactNode }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline">
      {children} <ExternalLink size={11} />
    </a>
  );
}

function TrialCard({ it }: { it: Item }) {
  const [copied, setCopied] = useState(false);
  const meta = stateMeta(it.state);
  const country = COUNTRY[it.internal_project ?? ''] ?? it.internal_project;
  const projectUrl = sfUrl('Project__c', it.sf_project_id);

  const copy = () => {
    const lines = [`*${it.domain}* (${it.project_id})`, it.url, projectUrl && `SF: ${projectUrl}`].filter(Boolean);
    void navigator.clipboard.writeText(lines.join('\n')).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <article className="card flex overflow-hidden">
      <div className={`w-1 shrink-0 ${TONE[meta.tone].bar}`} />

      {/* body */}
      <div className="flex min-w-0 flex-1 flex-col gap-2 px-4 py-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <a href={it.url ?? '#'} target="_blank" rel="noreferrer" className="truncate text-[15px] font-semibold hover:text-accent">
            {it.domain || it.project_name}
          </a>
          <span className="text-[12px] text-muted">#{it.project_id}</span>
          {it.company_name && <span className="truncate text-[12px] text-muted">· {it.company_name}{it.company_ico ? `, IČO ${it.company_ico}` : ''}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {country && <Pill>{country}</Pill>}
          {it.tier && <Pill tone={it.tier === 'Tier 1' ? 'violet' : 'blue'} title={it.sales_relevant_reason ?? undefined}>{it.tier}</Pill>}
          {it.project_category && <Pill tone="zinc">{it.project_category}</Pill>}
          {it.channel_group && <Pill tone="zinc">{it.channel_group}</Pill>}
          {[...it.alerts].map((a) => {
            const d = ALERTS.find((x) => x.id === a)!;
            return <Pill key={a} tone="rose" title={d.hint}>{d.label}</Pill>;
          })}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Flag ok={it.has_phone}><Phone size={11} />Telefon{it.phone_source && it.phone_source !== 'projekt' && <span className="text-muted"> ({PHONE_SOURCE[it.phone_source]})</span>}</Flag>
          <Flag ok={it.has_ico}>IČO{it.ico_source && it.ico_source !== 'projekt' && <span className="text-muted"> ({ICO_SOURCE[it.ico_source]})</span>}</Flag>
          <Flag ok={it.has_facebook}>Facebook</Flag>
          <Flag ok={it.has_instagram}>Instagram</Flag>
          <Flag ok={it.categories_changed}>Vlastní kategorie</Flag>
        </div>

        <LookupLine it={it} />

        <div className="text-[12.5px] text-muted">
          V testu: <b className="text-ink">{it.login_cnt ?? 0}×</b> přihlášení
          {it.last_login && <> (naposledy {fmtDate(new Date(it.last_login))})</>}
          {' · '}<b className="text-ink">{it.categories_count ?? 0}</b> kategorií
          {(it.changed_attributes ?? 0) > 0 && <> · {it.changed_attributes} upravených nastavení</>}
        </div>

        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted">
          <span>Trial {fmtDate(it.trialFrom)} – {fmtDate(it.trialTo)}{it.daysLeft !== null && <> · <b className={it.daysLeft <= 3 ? 'text-rose-600' : 'text-ink'}>zbývá {it.daysLeft} d</b></>}</span>
          {it.assigned && <span>{it.rep_source === 'lead_owner' ? 'Lead založen' : 'Přiděleno'} {fmtDateTime(it.assigned)}</span>}
          {it.firstTouch && <span>První kontakt {fmtDateTime(it.firstTouch)}{it.reactionWorkdays !== null && ` (${it.reactionWorkdays} prac. d)`}</span>}
          {it.sla && !it.handled && <span>SLA {fmtDateTime(it.sla)}</span>}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href={it.url}>E-shop</Link>
          <Link href={it.lookup_phone_url}>Telefon na webu</Link>
          <Link href={it.lookup_web && it.lookup_web !== it.url ? it.lookup_web : null}>Web firmy</Link>
          <Link href={it.crm_url}>CRM</Link>
          <Link href={projectUrl}>SF projekt</Link>
          <Link href={sfUrl('Lead', it.lead_id)}>SF lead</Link>
          <Link href={sfUrl('Opportunity', it.opp_id)}>SF příležitost</Link>
        </div>
      </div>

      {/* side */}
      <aside className="flex w-64 shrink-0 flex-col gap-2 border-l border-line bg-canvas/50 px-4 py-3 text-[12.5px]">
        <div>
          <div className="label">Obchodník</div>
          <div className="font-medium">{it.rep ?? <span className="text-muted">Nepřiřazeno</span>}</div>
          {it.rep_source === 'lead_owner' && <div className="text-[11.5px] text-muted">vlastník leadu, v SF bez Sales Ownera</div>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatePill state={it.state} />
          {it.lead_status && <span className="text-muted">{it.lead_status}</span>}
        </div>
        <div className="text-muted">
          Hovory <b className="text-ink">{it.calls_done}</b> · otevřené úkoly <b className="text-ink">{it.open_tasks}</b>
          {it.next_task_date && <> (další {fmtDate(new Date(it.next_task_date))})</>}
        </div>
        {it.opp_id && (
          <div className="text-muted">
            {it.opp_stage}
            {it.opp_mrr ? <> · <b className="text-ink">{Math.round(it.opp_mrr).toLocaleString('cs-CZ')} {it.opp_currency}</b> MRR</> : null}
          </div>
        )}
        {it.state === 'disq' && (it.disq_category || it.disq_reason) && (
          <div className="text-muted">Důvod: {[it.disq_category, it.disq_reason].filter(Boolean).join(' / ')}</div>
        )}
        {it.sales_outcome && <div className="text-muted">Výsledek: <span className="text-ink">{it.sales_outcome}</span></div>}
        {it.assigned && !it.handled && (
          <div className={`font-medium ${ageTone(it)}`}>Neodbaveno {it.ageWorkdays} prac. d</div>
        )}
        <button className="btn mt-auto justify-center" onClick={copy}>
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Zkopírováno' : 'Kopírovat pro Slack'}
        </button>
      </aside>
    </article>
  );
}
