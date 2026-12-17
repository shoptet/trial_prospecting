/**
 * The original artifact's ("Trial prospekt" platform) calculation, ported 1:1 so the data app counts the same way.
 * The artifact is the source of truth: who got which trial, what was dropped (vyřazeno), what the rep clicked
 * and what the check routine found in SF exist only in its database. They reach Keboola through
 * scripts/push-platform-items.mjs as the table platform_items (one row per artifact document).
 *
 * No imports from the app here: scripts/check-platform.mjs runs this file under plain Node too.
 */

export type PlatformDoc = { collection: string; id: string; data: Record<string, unknown> };

export type PartId = 'telefon' | 'dohledani' | 'tier1';

/** Artifact collection of each part. Tier 1 also takes items of other parts through `odkaz` ("distribuce/<id>"). */
export const PART_COLLECTION: Record<PartId, string> = { telefon: 'distribuce', dohledani: 'leads', tier1: 'tier1' };
/** The check routine's results, keyed by the item's id. */
export const CHECK_COLLECTION: Record<string, string> = { distribuce: 'distribuce_overeni', leads: 'overeni', tier1: 'tier1_overeni' };

export const STATES = ['ceka', 'rozpracovano', 'odbaveno_tel', 'odbaveno_mail', 'neodpovidajici', 'duplicita', 'nerelevantni', 'nejde'] as const;
export type PlatformState = (typeof STATES)[number];
export type EffState = PlatformState | 'skoncil';

/** Old state names the artifact still reads. */
const ALIAS: Record<string, PlatformState> = { nedohledano: 'neodpovidajici', odbaveno: 'odbaveno_tel' };
/** States that mean "handled" and get checked against SF. */
export const ODBAVENO = new Set<PlatformState>(['odbaveno_tel', 'odbaveno_mail']);

export type PlatformItem = {
  part: PartId;
  /** The document the state lives in (for a Tier 1 link: the linked item). */
  collection: string;
  id: string;
  data: Record<string, unknown>;
  viaLink: boolean;
  state: PlatformState;
  eff: EffState;
  /** Rep marked it handled, but the check routine found no matching record in SF for that very click. */
  noSfRecord: boolean;
};

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** grp(): the stored state, aliases resolved; anything unknown or missing counts as "čeká". */
export function stateOf(data: Record<string, unknown>): PlatformState {
  const s = str(data.stav);
  if (ALIAS[s]) return ALIAS[s];
  return (STATES as readonly string[]).includes(s) ? (s as PlatformState) : 'ceka';
}

/** Local calendar day as YYYY-MM-DD (konciDne is a plain date). */
export const dayOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** eff(): an open item whose trial already ended counts as "skončil", not as čeká / rozpracováno. */
export function effOf(data: Record<string, unknown>, today: string): EffState {
  const s = stateOf(data);
  const end = str(data.konciDne);
  if (end && end < today && (s === 'ceka' || s === 'rozpracovano')) return 'skoncil';
  return s;
}

const isDropped = (data: Record<string, unknown>) => !!data.vyrazeno;

export function buildPlatform(docs: PlatformDoc[], now = new Date()): Record<PartId, PlatformItem[]> {
  const today = dayOf(now);
  const byKey = new Map<string, PlatformDoc>();
  for (const d of docs) byKey.set(`${d.collection}/${d.id}`, d);

  const noSfRecord = (collection: string, id: string, data: Record<string, unknown>, state: PlatformState) => {
    if (!ODBAVENO.has(state) || !data.stavBy) return false;
    const check = byKey.get(`${CHECK_COLLECTION[collection]}/${id}`)?.data;
    return !!check && str(check.proStavAt) === str(data.stavAt) && str(check.vysledek) !== 'ok';
  };

  const item = (part: PartId, d: PlatformDoc, viaLink: boolean): PlatformItem => {
    const state = stateOf(d.data);
    return {
      part,
      collection: d.collection,
      id: d.id,
      data: d.data,
      viaLink,
      state,
      eff: effOf(d.data, today),
      noSfRecord: noSfRecord(d.collection, d.id, d.data, state),
    };
  };

  const out: Record<PartId, PlatformItem[]> = { telefon: [], dohledani: [], tier1: [] };
  for (const part of ['telefon', 'dohledani'] as const) {
    for (const d of docs) if (d.collection === PART_COLLECTION[part] && !isDropped(d.data)) out[part].push(item(part, d, false));
  }
  for (const d of docs) {
    if (d.collection !== 'tier1' || isDropped(d.data)) continue;
    const link = str(d.data.odkaz);
    if (!link) {
      out.tier1.push(item('tier1', d, false));
      continue;
    }
    // A link shares the linked item's state: a click in either part shows in both.
    const target = byKey.get(link);
    if (target && !isDropped(target.data)) out.tier1.push(item('tier1', target, true));
  }
  return out;
}

export type LandingCounts = { ceka: number; rozpracovano: number; noSfRecord: number; total: number };

/** The artifact's landing tiles: čeká celkem / rozpracováno / odbaveno bez záznamu v SF. */
export function landingCounts(items: PlatformItem[]): LandingCounts {
  return {
    ceka: items.filter((i) => i.eff === 'ceka').length,
    rozpracovano: items.filter((i) => i.eff === 'rozpracovano').length,
    noSfRecord: items.filter((i) => i.noSfRecord).length,
    total: items.length,
  };
}
