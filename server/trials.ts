import { readFile } from 'node:fs/promises';
import { runQuery } from './kbcQuery.ts';
import { TRIALS_SQL } from './trialsSql.ts';

type Snapshot = { loadedAt: string; rows: Record<string, unknown>[] };

const TTL_MS = 15 * 60_000;
let cache: Snapshot | null = null;
let inflight: Promise<Snapshot> | null = null;

/**
 * The data is refreshed in Keboola once a day, so every viewer shares one snapshot for 15 minutes.
 * The app has no row-level security, so one shared cache gives no one rows they could not see anyway.
 */
export async function getTrials(force = false): Promise<Snapshot> {
  if (!force && cache && Date.now() - Date.parse(cache.loadedAt) < TTL_MS) return cache;
  inflight ??= (async () => {
    const started = Date.now();
    // Local preview: TRIALS_FIXTURE points to JSON from scripts/export-trials.mjs (real data) or scripts/fake-trials.mjs.
    const fixture = process.env.TRIALS_FIXTURE;
    const rows = fixture ? (JSON.parse(await readFile(fixture, 'utf8')) as Record<string, unknown>[]) : await runQuery(TRIALS_SQL);
    console.log(`[trials] ${rows.length} rows in ${Date.now() - started} ms`);
    cache = { loadedAt: new Date().toISOString(), rows };
    return cache;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}
