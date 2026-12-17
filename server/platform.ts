import { readFile } from 'node:fs/promises';
import { runQuery } from './kbcQuery.ts';

/**
 * The "Trial prospekt" items, read from the tables that replace the artifact's database (project 3071):
 * - out.c-trial-prospecting.polozky   – one row per distributed item (filled by the morning flow)
 * - out.c-trial-prospecting.stav_v_sf – the morning check against SF, one row per item and day
 * - in.c-trial-prospecting.udalosti   – every click of a rep; the item's state is its last click
 * - in.c-trial-prospecting.poznamky   – notes
 *
 * They are turned into the artifact's document shape ({collection, id, data}), so src/lib/platform.ts
 * counts exactly as the artifact does. `cast` holds the artifact collection name: distribuce, leads, tier1.
 */
const DB = '"KBC_EUW3_3071"';
export const T = {
  polozky: `${DB}."out.c-trial-prospecting"."polozky"`,
  stavVSf: `${DB}."out.c-trial-prospecting"."stav_v_sf"`,
  udalosti: `${DB}."in.c-trial-prospecting"."udalosti"`,
  poznamky: `${DB}."in.c-trial-prospecting"."poznamky"`,
};

export const PARTS = ['distribuce', 'leads', 'tier1'] as const;
export type Cast = (typeof PARTS)[number];
const CHECK_COLLECTION: Record<Cast, string> = { distribuce: 'distribuce_overeni', leads: 'overeni', tier1: 'tier1_overeni' };

type Row = Record<string, unknown>;
type Doc = { collection: string; id: string; data: Record<string, unknown> };
export type Note = { cast: string; polozkaId: string; text: string; kdo: string; at: string };
type Snapshot = { loadedAt: string; syncedAt: string | null; docs: Doc[]; notes: Note[] };

const s = (v: unknown) => (v == null ? '' : String(v));
/** Timestamps compared as strings (stavAt vs proStavAt) must have one format: ISO with milliseconds, UTC. */
export const iso = (v: unknown) => {
  if (v == null || v === '') return null;
  const d = new Date(String(v).includes('T') || /Z|[+-]\d\d:?\d\d$/.test(String(v)) ? String(v) : `${String(v).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
};
const day = (v: unknown) => (v == null || v === '' ? '' : s(v).slice(0, 10));
const bool = (v: unknown) => v === true || v === 'true' || v === '1' || v === 1;

const SQL = {
  polozky: `SELECT * FROM ${T.polozky}`,
  // Last click per item; rozpracovanoOd = time of that click when it is "rozpracovano".
  stav: `SELECT "cast", "polozka_id", "stav", "kdo_email", "at" FROM ${T.udalosti}
         QUALIFY ROW_NUMBER() OVER (PARTITION BY "cast", "polozka_id" ORDER BY "at" DESC, "event_id" DESC) = 1`,
  // Latest morning check per item.
  sf: `SELECT * FROM ${T.stavVSf}
       QUALIFY ROW_NUMBER() OVER (PARTITION BY "cast", "polozka_id" ORDER BY "datum" DESC) = 1`,
  poznamky: `SELECT "cast", "polozka_id", "text", "kdo_email", "at" FROM ${T.poznamky} ORDER BY "at"`,
};

/** Builds the artifact-shaped documents from table rows (pure, also used by scripts and tests). */
export function toDocs(polozky: Row[], stav: Row[], sf: Row[]): Doc[] {
  const key = (r: Row) => `${s(r.cast)}/${s(r.polozka_id)}`;
  const last = new Map(stav.map((r) => [key(r), r]));
  const docs: Doc[] = [];
  for (const p of polozky) {
    const cast = s(p.cast);
    let extra: Record<string, unknown> = {};
    try {
      extra = p.lookup_json ? (JSON.parse(s(p.lookup_json)) as Record<string, unknown>) : {};
    } catch {
      extra = {};
    }
    const click = last.get(key(p));
    const data: Record<string, unknown> = {
      ...extra,
      eshopId: s(p.eshop_id) || undefined,
      projectId: s(p.project_id) || undefined,
      leadId: s(p.lead_id) || undefined,
      firma: s(p.firma),
      ico: s(p.ico),
      web: s(p.web),
      skupina: s(p.skupina) || undefined,
      telefonOk: bool(p.telefon_ok),
      telefonZdroj: s(p.telefon_zdroj),
      prirazeno: s(p.prirazeno),
      prirazenoEmail: s(p.prirazeno_email) || undefined,
      prideleno: iso(p.prideleno_at),
      zacalDne: day(p.zacal_dne),
      konciDne: day(p.konci_dne),
      top: bool(p.top_priorita) || undefined,
      odkaz: s(p.odkaz_id) ? `${s(p.odkaz_cast)}/${s(p.odkaz_id)}` : undefined,
      vyrazeno: s(p.vyrazeno) || undefined,
      vyrazenoAt: iso(p.vyrazeno_at),
      sfUrl: s(p.sf_url),
      trialUrl: s(p.trial_url),
      stav: click ? s(click.stav) : 'ceka',
      stavAt: click ? iso(click.at) : null,
      stavBy: click ? s(click.kdo_email) : null,
      rozpracovanoOd: click && s(click.stav) === 'rozpracovano' ? iso(click.at) : null,
    };
    docs.push({ collection: cast, id: s(p.polozka_id), data });
  }
  for (const r of sf) {
    const cast = s(r.cast) as Cast;
    if (!CHECK_COLLECTION[cast] || !s(r.overeni)) continue;
    docs.push({
      collection: CHECK_COLLECTION[cast],
      id: s(r.polozka_id),
      data: { vysledek: s(r.overeni), proStavAt: iso(r.overeni_pro_stav_at), datum: day(r.datum) },
    });
  }
  return docs;
}

const TTL_MS = 5 * 60_000;
let cache: Snapshot | null = null;
let inflight: Promise<Snapshot> | null = null;

export function invalidatePlatform() {
  cache = null;
}

export async function getPlatform(force = false): Promise<Snapshot> {
  if (!force && cache && Date.now() - Date.parse(cache.loadedAt) < TTL_MS) return cache;
  inflight ??= (async () => {
    // Local preview: PLATFORM_FIXTURE points to {polozky:[], udalosti:[], stav_v_sf:[], poznamky:[]} rows.
    const fixture = process.env.PLATFORM_FIXTURE;
    const raw = fixture
      ? (JSON.parse(await readFile(fixture, 'utf8')) as Record<string, Row[]>)
      : Object.fromEntries(
          await Promise.all(
            ([['polozky', SQL.polozky], ['udalosti', SQL.stav], ['stav_v_sf', SQL.sf], ['poznamky', SQL.poznamky]] as const).map(
              async ([k, sql]) => [k, await runQuery(sql)] as const,
            ),
          ),
        );
    const polozky = raw.polozky ?? [];
    const docs = toDocs(polozky, raw.udalosti ?? [], raw.stav_v_sf ?? []);
    const notes = (raw.poznamky ?? []).map((r) => ({ cast: s(r.cast), polozkaId: s(r.polozka_id), text: s(r.text), kdo: s(r.kdo_email), at: iso(r.at) ?? '' }));
    const syncedAt = polozky.reduce<string | null>((m, r) => {
      const t = iso(r.aktualizovano_at);
      return t && (!m || t > m) ? t : m;
    }, null);
    cache = { loadedAt: new Date().toISOString(), syncedAt, docs, notes };
    return cache;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}
