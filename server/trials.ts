import { readFile } from 'node:fs/promises';
import { runQuery } from './kbcQuery.ts';

/**
 * One row per active trial: the trial data layer (TRIAL_INFORMATION, refreshed daily in project 2010)
 * joined with its Salesforce project, lead, latest opportunity and task activity.
 *
 * Contact details (phones, e-mails, owner names) are deliberately not selected: the app only shows
 * whether a phone or IČO exists, like the original artifact did.
 */
const DB = '"KBC_EUW3_2010"';
const SF = `${DB}."in.c-l0-salesforce-selection"`;
const TRIALS = `${DB}."out.c-dm-trials-data-apps"."TRIAL_INFORMATION"`;

const SQL = `
WITH t AS (SELECT * FROM ${TRIALS}),
p AS (
  SELECT * FROM ${SF}."project_c"
  WHERE "IsDeleted" = 'false' AND "Eshop_ID__c" IN (SELECT TO_VARCHAR(PROJECT_ID) FROM t)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Eshop_ID__c" ORDER BY "LastModifiedDate" DESC) = 1
),
u AS (SELECT "Id", "Name" FROM ${SF}."user"),
l AS (SELECT * FROM ${SF}."lead" WHERE "IsDeleted" = 'false' AND "Id" IN (SELECT "Lead__c" FROM p)),
k AS (
  SELECT p."Id" AS pid, NULLIF(p."Lead__c", '') AS lid,
         COALESCE(NULLIF(p."Latest_Opportunity__c", ''), NULLIF(l."ConvertedOpportunityId", '')) AS opp_id
  FROM p LEFT JOIN l ON l."Id" = p."Lead__c"
),
o AS (SELECT * FROM ${SF}."opportunity" WHERE "IsDeleted" = 'false' AND "Id" IN (SELECT opp_id FROM k)),
keys AS (
  SELECT pid, lid AS kid FROM k WHERE lid IS NOT NULL
  UNION SELECT pid, opp_id FROM k WHERE opp_id IS NOT NULL
  UNION SELECT pid, pid FROM k
),
x AS (
  SELECT "Id", "WhoId", "WhatId", "IsClosed", "TaskSubtype", "Type", "CompletedDateTime", "CreatedDate", "ActivityDate"
  FROM ${SF}."task_incl_deleted"
  WHERE "IsDeleted" = 'false' AND TRY_TO_TIMESTAMP("CreatedDate") >= DATEADD(day, -400, CURRENT_DATE())
),
m AS (
  SELECT keys.pid, x.* FROM keys JOIN x ON x."WhoId" = keys.kid
  UNION SELECT keys.pid, x.* FROM keys JOIN x ON x."WhatId" = keys.kid
),
tk AS (
  SELECT pid,
    COUNT_IF("IsClosed" = 'true' AND ("TaskSubtype" = 'Call' OR "Type" = 'Call')) AS calls_done,
    MAX(IFF("IsClosed" = 'true' AND ("TaskSubtype" = 'Call' OR "Type" = 'Call'),
            TRY_TO_TIMESTAMP(COALESCE(NULLIF("CompletedDateTime", ''), "CreatedDate")), NULL)) AS last_call,
    COUNT_IF("IsClosed" = 'true') AS activities_done,
    MAX(IFF("IsClosed" = 'true', TRY_TO_TIMESTAMP(COALESCE(NULLIF("CompletedDateTime", ''), "CreatedDate")), NULL)) AS last_activity,
    COUNT_IF("IsClosed" = 'false') AS open_tasks,
    MIN(IFF("IsClosed" = 'false', TRY_TO_DATE(NULLIF("ActivityDate", '')), NULL)) AS next_task
  FROM m GROUP BY pid
)
SELECT
  t.PROJECT_ID AS project_id,
  t.PROJECT_NAME AS project_name,
  t.URL AS url,
  t.TRIAL_FROM AS trial_from,
  t.TRIAL_TO AS trial_to,
  t.INTERNAL_PROJECT AS internal_project,
  t.PROJECT_CAT_NAME AS project_category,
  t.TRIAL_CHANNEL_GROUP AS channel_group,
  t.OWNERSHIP_CHANNEL AS ownership_channel,
  t.OWNER AS shoptet_owner,
  t.COMPANY_NAME AS company_name,
  t.COMPANY_ICO AS company_ico,
  t.TRIAL_LOGIN_CNT AS login_cnt,
  t.LAST_LOGIN AS last_login,
  t.CATEGORIES_COUNT AS categories_count,
  t.HAS_PHONE_FLG = 1 AS has_phone,
  t.HAS_ICO_FLG = 1 AS has_ico,
  t.CATEGORIES_CHANGED_FLG = 1 AS categories_changed,
  t.HAS_FACEBOOK_FLG = 1 AS has_facebook,
  t.HAS_INSTAGRAM_FLG = 1 AS has_instagram,
  t.FACEBOOK_URL AS facebook_url,
  t.INSTAGRAM_ACCOUNT AS instagram_account,
  t.CHANGED_ATTRIBUTES_COUNT AS changed_attributes,
  t.DATE_VALID AS date_valid,
  p."Id" AS sf_project_id,
  p."CRM_link_c__c" AS crm_url,
  NULLIF(p."Sales_Relevant_Tier__c", '') AS tier,
  p."Is_Sales_Relevant__c" = 'true' AS sales_relevant,
  NULLIF(p."Sales_Relevant_Reason__c", '') AS sales_relevant_reason,
  NULLIF(p."Sales_Relevant_Exclusion__c", '') AS sales_relevant_exclusion,
  so."Name" AS sales_owner,
  TRY_TO_TIMESTAMP(NULLIF(p."Sales_Owner_Assigned_Date__c", '')) AS assigned_at,
  TRY_TO_TIMESTAMP(NULLIF(p."Sales_First_Touch_Date__c", '')) AS first_touch_at,
  NULLIF(p."Sales_Touch_Source__c", '') AS touch_source,
  NULLIF(p."Sales_Outcome__c", '') AS sales_outcome,
  l."Id" AS lead_id,
  l."Status" AS lead_status,
  lo."Name" AS lead_owner,
  TRY_TO_TIMESTAMP(NULLIF(l."CreatedDate", '')) AS lead_created_at,
  NULLIF(l."Disqualified_Category__c", '') AS disq_category,
  NULLIF(l."Disqualified_Reason__c", '') AS disq_reason,
  NULLIF(l."Disqualifed_reason_specification__c", '') AS disq_detail,
  TRY_TO_DATE(NULLIF(l."Disqualified_Date__c", '')) AS disq_date,
  o."Id" AS opp_id,
  o."StageName" AS opp_stage,
  o."IsClosed" = 'true' AS opp_closed,
  o."IsWon" = 'true' AS opp_won,
  TRY_TO_DOUBLE(NULLIF(o."Monthly_Recurring_Revenue__c", '')) AS opp_mrr,
  o."CurrencyIsoCode" AS opp_currency,
  oo."Name" AS opp_owner,
  TRY_TO_TIMESTAMP(NULLIF(o."CreatedDate", '')) AS opp_created_at,
  NULLIF(o."Close_Lost_Category__c", '') AS opp_lost_category,
  NULLIF(o."Closed_Lost_Reason__c", '') AS opp_lost_reason,
  COALESCE(tk.calls_done, 0) AS calls_done,
  tk.last_call AS last_call_at,
  COALESCE(tk.activities_done, 0) AS activities_done,
  tk.last_activity AS last_activity_at,
  COALESCE(tk.open_tasks, 0) AS open_tasks,
  tk.next_task AS next_task_date
FROM t
LEFT JOIN p ON p."Eshop_ID__c" = TO_VARCHAR(t.PROJECT_ID)
LEFT JOIN u so ON so."Id" = NULLIF(p."Sales_Owner__c", '')
LEFT JOIN l ON l."Id" = p."Lead__c"
LEFT JOIN u lo ON lo."Id" = l."OwnerId"
LEFT JOIN k ON k.pid = p."Id"
LEFT JOIN o ON o."Id" = k.opp_id
LEFT JOIN u oo ON oo."Id" = o."OwnerId"
LEFT JOIN tk ON tk.pid = p."Id"
`;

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
    // Local UI work without a token: TRIALS_FIXTURE points to JSON from scripts/fake-trials.mjs.
    const fixture = process.env.TRIALS_FIXTURE;
    const rows = fixture ? (JSON.parse(await readFile(fixture, 'utf8')) as Record<string, unknown>[]) : await runQuery(SQL);
    console.log(`[trials] ${rows.length} rows in ${Date.now() - started} ms`);
    cache = { loadedAt: new Date().toISOString(), rows };
    return cache;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}
