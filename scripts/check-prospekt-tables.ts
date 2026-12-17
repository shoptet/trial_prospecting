// Ověří převod tabulek (polozky/udalosti/stav_v_sf) na dokumenty artefaktu na vzorku skutečných položek z artefaktu.
import assert from 'node:assert/strict';
import { toDocs } from '../server/platform.ts';
import { buildPlatform, landingCounts } from '../src/lib/platform.ts';

const polozky = [
  // 816139: v artefaktu stav "odbaveno" (Denis Frimmel), 24. 9. 07:01:57.378Z
  { cast: 'leads', polozka_id: '816139', eshop_id: '816139', firma: 'H3 ateliér s.r.o.', konci_dne: '2026-10-09', prirazeno: 'Denis Frimmel', telefon_ok: true },
  // 816487: v artefaktu "ceka", konciDne 2026-10-11 -> dnes "skončil"
  { cast: 'leads', polozka_id: '816487', eshop_id: '816487', konci_dne: '2026-10-11', prirazeno: 'Marek Cáska' },
  // 816928: vyřazeno "přibyl telefon" -> nepočítá se
  { cast: 'leads', polozka_id: '816928', eshop_id: '816928', konci_dne: '2026-10-14', vyrazeno: 'přibyl telefon' },
  // nová položka bez kliku, trial ještě běží
  { cast: 'distribuce', polozka_id: 'd1', eshop_id: '900001', konci_dne: '2027-01-30' },
  // Tier 1 odkaz na d1 -> sdílí její stav
  { cast: 'tier1', polozka_id: 't1', odkaz_cast: 'distribuce', odkaz_id: 'd1', konci_dne: '2027-01-30' },
];
const udalosti = [
  // Snowflake vrací TIMESTAMP bez "T" a bez zóny
  { cast: 'leads', polozka_id: '816139', stav: 'odbaveno', kdo_email: 'denis@team.blue', at: '2026-09-24 07:01:57.378' },
  { cast: 'distribuce', polozka_id: 'd1', stav: 'rozpracovano', kdo_email: 'x@team.blue', at: '2026-12-17 08:00:00.000' },
];
const sf = [{ datum: '2026-09-25', cast: 'leads', polozka_id: '816139', overeni: 'chybi_aktivita', overeni_pro_stav_at: '2026-09-24T07:01:57.378Z' }];

const p = buildPlatform(toDocs(polozky, udalosti, sf), new Date('2026-12-17T10:00:00Z'));
const st = (part: 'dohledani' | 'telefon' | 'tier1') => p[part].map((i) => `${i.id}:${i.eff}${i.noSfRecord ? ':bezSF' : ''}${i.viaLink ? ':odkaz' : ''}`);
console.log(st('dohledani'), st('telefon'), st('tier1'), landingCounts(p.dohledani));
assert.deepEqual(st('dohledani'), ['816139:odbaveno_tel:bezSF', '816487:skoncil']);
assert.deepEqual(st('telefon'), ['d1:rozpracovano']);
assert.deepEqual(st('tier1'), ['d1:rozpracovano:odkaz']);
console.log('OK');
