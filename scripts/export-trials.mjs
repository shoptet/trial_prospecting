// Exports the app's real dataset from Keboola into .cache/trials.json for a local preview,
// using your own signed-in kbagent (no token goes into .env):
//
//   node scripts/export-trials.mjs [--project <kbagent alias of project 3071>] [--workspace <id>]
//
// then set TRIALS_FIXTURE=.cache/trials.json in .env and run the app as usual.
// The file holds company names and IČO of active trials: it stays in .cache/ (gitignored).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TRIALS_SQL } from '../server/trialsSql.ts';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const project = arg('--project', 'data-apps');
const workspace = arg('--workspace', '9295512');

const tmp = mkdtempSync(path.join(tmpdir(), 'trials-'));
const sqlFile = path.join(tmp, 'trials.sql');
writeFileSync(sqlFile, TRIALS_SQL);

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

// kbagent --full returns the result as CSV in the last statement.
const csv = res.data?.statements?.at(-1)?.csv_data;
if (typeof csv !== 'string') {
  console.error('Unexpected kbagent output shape:', Object.keys(res.data ?? {}));
  process.exit(1);
}
const records = parseCsv(csv);

// Same shape as runQuery in the app: lower-case keys, numbers and booleans typed, '' as null.
const NUM = new Set(['project_id', 'login_cnt', 'categories_count', 'changed_attributes', 'opp_mrr', 'calls_done', 'activities_done', 'open_tasks']);
const BOOL = new Set(['has_phone', 'has_ico', 'categories_changed', 'has_facebook', 'has_instagram', 'sales_relevant', 'opp_closed', 'opp_won']);
const rows = records.map((rec) => {
  const o = {};
  for (const [k0, v0] of Object.entries(rec)) {
    const k = k0.toLowerCase();
    let v = v0 === '' || v0 === undefined ? null : v0;
    if (v !== null && NUM.has(k)) v = Number(v);
    else if (v !== null && BOOL.has(k)) v = v === true || v === 1 || /^(true|1)$/i.test(String(v));
    else if (typeof v === 'string' && /^\d{4}-\d\d-\d\d \d/.test(v)) v = v.replace(' ', 'T'); // ISO, like runQuery
    o[k] = v;
  }
  return o;
});

mkdirSync('.cache', { recursive: true });
writeFileSync('.cache/trials.json', JSON.stringify(rows));
console.log(`${rows.length} trials -> .cache/trials.json`);

function parseCsv(text) {
  const out = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); out.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  const [head, ...body] = out;
  return body.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
