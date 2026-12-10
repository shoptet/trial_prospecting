/** Row shape of /api/trials (server/trials.ts) and everything the views derive from it. */
export type TrialRow = {
  project_id: number;
  project_name: string | null;
  url: string | null;
  trial_from: string | null;
  trial_to: string | null;
  internal_project: string | null;
  project_category: string | null;
  channel_group: string | null;
  ownership_channel: string | null;
  shoptet_owner: string | null;
  company_name: string | null;
  company_ico: string | null;
  login_cnt: number | null;
  last_login: string | null;
  categories_count: number | null;
  has_phone: boolean | null;
  /** Where the phone is: trial project, SF lead, a public web page (contact lookup), an older project with the same e-mail. */
  phone_source: 'projekt' | 'lead' | 'web' | 'duplicita' | null;
  has_ico: boolean | null;
  ico_source: 'projekt' | 'lead' | 'web' | null;
  categories_changed: boolean | null;
  has_facebook: boolean | null;
  has_instagram: boolean | null;
  facebook_url: string | null;
  instagram_account: string | null;
  changed_attributes: number | null;
  date_valid: string | null;
  sf_project_id: string | null;
  crm_url: string | null;
  tier: string | null;
  sales_relevant: boolean | null;
  sales_relevant_reason: string | null;
  sales_relevant_exclusion: string | null;
  sales_owner: string | null;
  sales_owner_assigned_at: string | null;
  /** Sales Owner, else the lead's owner. */
  rep: string | null;
  rep_source: 'sales_owner' | 'lead_owner' | null;
  /** When the rep got it: Sales Owner assignment, or lead creation for a lead owner. */
  assigned_at: string | null;
  first_touch_at: string | null;
  touch_source: string | null;
  sales_outcome: string | null;
  lead_id: string | null;
  lead_status: string | null;
  lead_owner: string | null;
  lead_created_at: string | null;
  disq_category: string | null;
  disq_reason: string | null;
  disq_detail: string | null;
  disq_date: string | null;
  opp_id: string | null;
  opp_stage: string | null;
  opp_closed: boolean | null;
  opp_won: boolean | null;
  opp_mrr: number | null;
  opp_currency: string | null;
  opp_owner: string | null;
  opp_created_at: string | null;
  opp_lost_category: string | null;
  opp_lost_reason: string | null;
  calls_done: number;
  last_call_at: string | null;
  activities_done: number;
  last_activity_at: string | null;
  open_tasks: number;
  next_task_date: string | null;
  // Contact lookup (transformations/lookup): CZ trials of the last 30 days without an Account, else all null.
  lookup_status: 'dohledano' | 'nenalezeno' | 'preskoceno' | null;
  lookup_skip_reason: string | null;
  lookup_tabor: 'volat' | 'emailing' | 'nic' | null;
  lookup_jistota: 'high' | 'medium' | 'low' | null;
  lookup_firma: string | null;
  lookup_ico: string | null;
  lookup_pravni_forma: string | null;
  lookup_obor: string | null;
  lookup_web: string | null;
  lookup_platforma: string | null;
  lookup_migrace: string | null;
  lookup_ico_kandidati: string | null;
  /** The public page where the lookup found the phone (never the number itself). */
  lookup_phone_url: string | null;
  lookup_phone_where: string | null;
  lookup_checked_at: string | null;
};

export const LOOKUP_SKIP: Record<string, string> = {
  prazdny_test: 'Prázdný test',
  uz_zakaznik: 'Už zákazník (stejné IČO)',
  zahranicni_bez_vazby_na_cr: 'Zahraniční bez vazby na ČR',
  agentura_partner_test: 'Agentura / partner / test',
  studentsky_ucet: 'Studentský účet',
  preklep_v_domene: 'Překlep v doméně e-mailu',
  neplatna_domena: 'Neplatná doména',
  chyba: 'Chyba při dohledání',
};

export const JISTOTA: Record<string, string> = { high: 'vysoká', medium: 'střední', low: 'nízká' };

export type Snapshot = { loadedAt: string; rows: TrialRow[] };

// ---------- Parts (the artifact's three lists) ----------

export type PartId = 'telefon' | 'dohledani' | 'tier1';

export const PARTS: { id: PartId; label: string; hint: string }[] = [
  { id: 'telefon', label: 'S telefonem', hint: 'Telefon v projektu, na SF leadu nebo dohledaný na webu – volat rovnou.' },
  { id: 'dohledani', label: 'K dohledání', hint: 'Bez telefonu v projektu i na leadu; u CZ trialů ani dohledáním na webu.' },
  { id: 'tier1', label: 'Tier 1', hint: 'Sales relevantní Tier 1 podle Salesforce, hlídá se SLA.' },
];

export function partOf(r: TrialRow): PartId {
  if (r.tier === 'Tier 1') return 'tier1';
  return r.has_phone ? 'telefon' : 'dohledani';
}

// ---------- Salesforce state ----------

export type SfState = 'new' | 'contact' | 'opp' | 'won' | 'lost' | 'disq' | 'nolead';

export const SF_STATES: { id: SfState; label: string; tone: Tone }[] = [
  { id: 'new', label: 'Nový', tone: 'slate' },
  { id: 'contact', label: 'Kontaktováno', tone: 'amber' },
  { id: 'opp', label: 'Příležitost', tone: 'blue' },
  { id: 'won', label: 'Vyhráno', tone: 'green' },
  { id: 'lost', label: 'Prohráno', tone: 'rose' },
  { id: 'disq', label: 'Diskvalifikováno', tone: 'rose' },
  { id: 'nolead', label: 'Bez leadu', tone: 'zinc' },
];

export type Tone = 'slate' | 'amber' | 'blue' | 'green' | 'rose' | 'zinc' | 'violet' | 'orange';

const NEW_STATUSES = new Set(['New Contact', 'Lead Received', 'Lead Served', 'New']);

export function sfState(r: TrialRow): SfState {
  if (r.opp_won) return 'won';
  if (r.opp_id && r.opp_closed) return 'lost';
  if (r.opp_id) return 'opp';
  if (!r.lead_id) return 'nolead';
  if (r.lead_status === 'Disqualified') return 'disq';
  if (r.lead_status === 'Converted') return 'opp';
  if (r.lead_status && NEW_STATUSES.has(r.lead_status)) return 'new';
  return 'contact';
}

/** "Odbaveno v SF": the lead left New Contact or an opportunity exists. Tasks or calls alone are not enough. */
export function isHandled(s: SfState) {
  return s !== 'new' && s !== 'nolead';
}

// ---------- Dates and Czech working days ----------

/** Snowflake TIMESTAMP_NTZ from Salesforce carries UTC without a zone: read it as UTC. */
export function parseTs(v: string | null): Date | null {
  if (!v) return null;
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(v) || v.length <= 10 ? v : `${v}Z`;
  const d = new Date(v.length <= 10 ? `${v}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const holidayCache = new Map<number, Set<string>>();

function easterSunday(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(y, month - 1, day);
}

function holidays(y: number) {
  let set = holidayCache.get(y);
  if (set) return set;
  const fixed = ['1-1', '5-1', '5-8', '7-5', '7-6', '9-28', '10-28', '11-17', '12-24', '12-25', '12-26'];
  set = new Set(fixed.map((md) => { const [m, d] = md.split('-').map(Number); return `${y}-${m}-${d}`; }));
  const easter = easterSunday(y);
  for (const off of [-2, 1]) set.add(dayKey(new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + off)));
  holidayCache.set(y, set);
  return set;
}

export function isWorkday(d: Date) {
  const wd = d.getDay();
  return wd !== 0 && wd !== 6 && !holidays(d.getFullYear()).has(dayKey(d));
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Working days strictly after `from`'s day up to and including `to`'s day. */
export function workdaysBetween(from: Date, to: Date) {
  let n = 0;
  const cur = startOfDay(from);
  const end = startOfDay(to);
  while (cur < end) {
    cur.setDate(cur.getDate() + 1);
    if (isWorkday(cur)) n++;
  }
  return n;
}

/** Tier 1 SLA: 12:00 on the 2nd working day after assignment. */
export function slaDeadline(assigned: Date) {
  const d = startOfDay(assigned);
  let left = 2;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    if (isWorkday(d)) left--;
  }
  d.setHours(12, 0, 0, 0);
  return d;
}

export const fmtDate = (d: Date | null) =>
  d ? d.toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric' }) : '–';
export const fmtDateTime = (d: Date | null) =>
  d ? d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';

// ---------- Enriched item ----------

export type AlertId = 't1open' | 'overdue' | 'dueToday' | 'notSwitched' | 'noCall' | 'noActivity' | 'ending' | 'stale';

export const ALERTS: { id: AlertId; label: string; hint: string }[] = [
  { id: 't1open', label: 'Tier 1 neodbaveno', hint: 'Tier 1, lead je pořád nový' },
  { id: 'overdue', label: 'Po termínu SLA', hint: 'Tier 1 neodbavený po 12:00 druhého pracovního dne od přidělení' },
  { id: 'dueToday', label: 'SLA dnes', hint: 'Tier 1, termín vyprší dnes ve 12:00' },
  { id: 'notSwitched', label: 'Nepřepnuto', hint: 'Hovor proběhl, Lead Status je pořád New Contact' },
  { id: 'noCall', label: 'Status bez hovoru', hint: 'Status posunutý, ale žádný dokončený hovor' },
  { id: 'noActivity', label: 'Bez aktivity v SF', hint: 'Přiděleno, v SF žádný úkol ani aktivita' },
  { id: 'ending', label: 'Končí do 3 dnů', hint: 'Trial končí do 3 dnů a není odbaven' },
  { id: 'stale', label: 'Leží 3+ dny', hint: 'Přiděleno před 3+ pracovními dny a není odbaveno' },
];

export type Item = TrialRow & {
  part: PartId;
  state: SfState;
  handled: boolean;
  domain: string;
  assigned: Date | null;
  firstTouch: Date | null;
  trialTo: Date | null;
  trialFrom: Date | null;
  daysLeft: number | null;
  ageWorkdays: number | null;
  reactionWorkdays: number | null;
  sla: Date | null;
  alerts: Set<AlertId>;
};

const DAY = 86_400_000;

export function enrich(rows: TrialRow[], now = new Date()): Item[] {
  const today = startOfDay(now);
  return rows.map((r) => {
    const state = sfState(r);
    const handled = isHandled(state);
    const assigned = parseTs(r.assigned_at);
    const firstTouch = parseTs(r.first_touch_at);
    const trialTo = parseTs(r.trial_to);
    const trialFrom = parseTs(r.trial_from);
    const daysLeft = trialTo ? Math.round((startOfDay(trialTo).getTime() - today.getTime()) / DAY) : null;
    const ageWorkdays = assigned ? workdaysBetween(assigned, now) : null;
    const reactionWorkdays = assigned && firstTouch ? workdaysBetween(assigned, firstTouch) : null;
    const part = partOf(r);
    const sla = part === 'tier1' && assigned ? slaDeadline(assigned) : null;
    const alerts = new Set<AlertId>();
    if (part === 'tier1' && !handled) alerts.add('t1open');
    if (sla && !handled) {
      if (now > sla) alerts.add('overdue');
      else if (startOfDay(sla).getTime() === today.getTime()) alerts.add('dueToday');
    }
    if (r.calls_done > 0 && r.lead_status === 'New Contact') alerts.add('notSwitched');
    if ((state === 'contact' || state === 'disq') && r.calls_done === 0) alerts.add('noCall');
    if (assigned && r.activities_done === 0 && r.open_tasks === 0 && !r.opp_id) alerts.add('noActivity');
    if (!handled && daysLeft !== null && daysLeft >= 0 && daysLeft <= 3) alerts.add('ending');
    if (assigned && !handled && (ageWorkdays ?? 0) >= 3) alerts.add('stale');
    return {
      ...r,
      part,
      state,
      handled,
      domain: (r.url ?? '').replace(/^https?:\/\//, '').replace(/\/$/, ''),
      assigned,
      firstTouch,
      trialTo,
      trialFrom,
      daysLeft,
      ageWorkdays,
      reactionWorkdays,
      sla,
      alerts,
    };
  });
}

export const sfUrl = (object: string, id: string | null) =>
  id ? `https://shoptet.lightning.force.com/lightning/r/${object}/${id}/view` : null;

export const COUNTRY: Record<string, string> = { 'Shoptet.cz': 'CZ', 'Shoptet.sk': 'SK', 'Shoptet.hu': 'HU' };

export function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : '–');
