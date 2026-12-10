// Runs transformations/lookup/queue.sql against the real Salesforce tables in Keboola, using your own
// signed-in kbagent, and writes the result where the Python step expects its input mapping:
//
//   node scripts/export-lookup-queue.mjs [--project <kbagent alias of project 3071>] [--workspace <id>]
//   -> .cache/lookup/in/tables/lookup_queue.csv, customer_ico.csv
//
// The SQL is the transformation's own: input-mapping names are swapped for the linked tables'
// fully qualified names, and CREATE TABLE ... AS becomes a plain SELECT. The CSV holds company names,
// IČO and e-mail domains of recent trials: it stays in .cache/ (gitignored).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const project = arg('--project', 'data-apps');
const workspace = arg('--workspace', '9295512');

const SRC = '"KBC_EUW3_2010"."in.c-l0-salesforce-selection"';
const dir = '.cache/lookup/in/tables';
mkdirSync(dir, { recursive: true });

// One CSV per CREATE TABLE statement in the transformation.
const source = readFileSync('transformations/lookup/queue.sql', 'utf8');
for (const stmt of source.split(/;\s*\n(?=(?:\s*--[^\n]*\n)*\s*CREATE)/)) {
  const m = /CREATE OR REPLACE TABLE "(\w+)" AS/.exec(stmt);
  if (!m) continue;
  let sql = stmt.replace(m[0], '');
  for (const t of ['project_c', 'lead', 'user']) sql = sql.replaceAll(`FROM "${t}"`, `FROM ${SRC}."${t}"`);
  const csv = runQuery(sql);
  writeFileSync(path.join(dir, `${m[1]}.csv`), csv);
  console.log(`${m[1]}: ${csv.split(/\r?\n/).filter(Boolean).length - 1} rows -> ${dir}/${m[1]}.csv`);
}

function runQuery(sql) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'lookup-'));
  const sqlFile = path.join(tmp, 'q.sql');
  writeFileSync(sqlFile, sql);
  let out;
  try {
    out = execFileSync(
      'kbagent',
      ['--json', 'workspace', 'query', '-p', project, '--workspace-id', workspace, '--sql-file', sqlFile, '--full'],
      { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 },
    );
  } catch (err) {
    out = err.stdout ?? '';
    if (!out) throw err;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const res = JSON.parse(out);
  if (res.status !== 'ok') {
    console.error(`kbagent: ${res.error?.code}: ${res.error?.message}`);
    process.exit(1);
  }
  const csv = res.data?.statements?.at(-1)?.csv_data;
  if (typeof csv !== 'string') {
    console.error('Unexpected kbagent output shape:', Object.keys(res.data ?? {}));
    process.exit(1);
  }
  return csv;
}
