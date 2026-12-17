// One-off migration: artifact "Trial prospekt" documents (JSONL dumps) -> CSVs for
// out.c-trial-prospecting.polozky and in.c-trial-prospecting.udalosti (project 3071).
// Usage: node scripts/migrate-artifact.mjs <dir with artifact_<cast>.jsonl> <out dir>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const [src, out] = process.argv.slice(2);
if (!src || !out) throw new Error('usage: migrate-artifact.mjs <src dir> <out dir>');

const PARTS = ['distribuce', 'leads', 'tier1'];
const ALIAS = { odbaveno: 'odbaveno_tel', nedohledano: 'neodpovidajici' };
const now = new Date().toISOString();

// Fields that get their own column (or are the click state) – everything else goes to lookup_json.
const COLUMN_FIELDS = new Set([
  'eshopId', 'projektId', 'leadId', 'firma', 'ico', 'web', 'skupina', 'telefonOk', 'telefonZdroj',
  'prirazeno', 'prideleno', 'zacalDne', 'konciDne', 'top', 'odkaz', 'vyrazeno', 'vyrazenoAt',
  'sfUrl', 'trialUrl', 'pridano', 'stav', 'stavAt', 'stavBy', 'rozpracovanoOd',
]);

const csvCell = (v) => {
  if (v == null) return '';
  const t = typeof v === 'string' ? v : String(v);
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const toCsv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
const ts = (v) => (v ? new Date(v).toISOString() : '');
const eshopFromUrl = (u) => (String(u ?? '').match(/^https?:\/\/(\d+)\.myshoptet\.com/) ?? [])[1] ?? '';

const polozky = [];
const udalosti = [];
const counts = {};

for (const cast of PARTS) {
  const file = join(src, `artifact_${cast}.jsonl`);
  if (!existsSync(file)) { console.error(`skip ${cast}: no ${file}`); continue; }
  const docs = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  counts[cast] = { docs: docs.length, events: 0 };
  for (const { id, data: d, updatedAt } of docs) {
    const extra = Object.fromEntries(Object.entries(d).filter(([k]) => !COLUMN_FIELDS.has(k)));
    const [odkazCast, odkazId] = typeof d.odkaz === 'string' && d.odkaz.includes('/') ? d.odkaz.split('/') : ['', ''];
    polozky.push({
      cast,
      polozka_id: id,
      eshop_id: d.eshopId ?? eshopFromUrl(d.eshopUrl ?? d.trialUrl),
      project_id: d.projektId ?? '',
      lead_id: d.leadId ?? '',
      firma: d.firma ?? '',
      ico: d.ico ?? '',
      web: d.web ?? '',
      skupina: d.skupina ?? d.typ ?? '',
      // "S telefonem" items have a phone by definition; the artifact keeps only where it is (telefonKde).
      telefon_ok: d.telefonOk ?? (cast === 'distribuce' ? true : ''),
      telefon_zdroj: d.telefonZdroj ?? d.telefonKde ?? '',
      prirazeno: d.prirazeno ?? '',
      prirazeno_email: '',
      prideleno_at: ts(d.prideleno),
      zacal_dne: d.zacalDne ?? '',
      konci_dne: d.konciDne ?? '',
      tier1: cast === 'tier1',
      top_priorita: d.top === true,
      odkaz_cast: odkazCast,
      odkaz_id: odkazId,
      vyrazeno: d.vyrazeno === true ? d.vyrazenoDuvod ?? 'ano' : d.vyrazeno ?? '',
      vyrazeno_at: ts(d.vyrazenoAt),
      lookup_json: JSON.stringify(extra),
      sf_url: d.sfUrl ?? '',
      trial_url: d.trialUrl ?? d.eshopUrl ?? '',
      beh_id: 'artifact-migrace',
      pridano_at: ts(d.pridano ?? d.prideleno),
      aktualizovano_at: now,
    });
    // The artifact keeps only the last click; it becomes one event so the app shows the same state.
    const stav = ALIAS[d.stav] ?? d.stav;
    if (stav && stav !== 'ceka') {
      const at = d.stavAt ?? updatedAt;
      udalosti.push({
        event_id: `artifact:${cast}:${id}`,
        cast,
        polozka_id: id,
        stav,
        predtim: '',
        obchodnik: d.prirazeno ?? '',
        kdo_email: '',
        kdo_jmeno: d.stavBy ?? '',
        at: ts(at),
        zdroj: 'artifact',
      });
      counts[cast].events++;
    }
  }
}

const P_COLS = ['cast', 'polozka_id', 'eshop_id', 'project_id', 'lead_id', 'firma', 'ico', 'web', 'skupina', 'telefon_ok', 'telefon_zdroj',
  'prirazeno', 'prirazeno_email', 'prideleno_at', 'zacal_dne', 'konci_dne', 'tier1', 'top_priorita', 'odkaz_cast', 'odkaz_id', 'vyrazeno',
  'vyrazeno_at', 'lookup_json', 'sf_url', 'trial_url', 'beh_id', 'pridano_at', 'aktualizovano_at'];
const U_COLS = ['event_id', 'cast', 'polozka_id', 'stav', 'predtim', 'obchodnik', 'kdo_email', 'kdo_jmeno', 'at', 'zdroj'];
writeFileSync(join(out, 'polozky.csv'), toCsv(P_COLS, polozky));
writeFileSync(join(out, 'udalosti.csv'), toCsv(U_COLS, udalosti));
console.log(JSON.stringify(counts));
