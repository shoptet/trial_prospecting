/**
 * One row per active trial: the trial data layer (TRIAL_INFORMATION, refreshed daily in project 2010)
 * joined with its Salesforce project, lead, latest opportunity and task activity.
 *
 * Contact details (phones, e-mails, owner names) are deliberately not selected: the app only shows
 * whether a phone or IČO exists and where (trial project or SF lead), like the original artifact did.
 *
 * No imports here: scripts/export-trials.mjs reads this file too.
 */
const DB = '"KBC_EUW3_2010"';
const SF = `${DB}."in.c-l0-salesforce-selection"`;
const TRIALS = `${DB}."out.c-dm-trials-data-apps"."TRIAL_INFORMATION"`;
/** Output of the "Trial lookup – dohledání" transformation in this project (transformations/lookup/). */
const LOOKUP = `"KBC_EUW3_3071"."out.c-trial-prospecting"."trial_lookup"`;
/** Phone sources of the lookup that are a public web page (the trial or the company's site), not Salesforce. */
const WEB_PHONE = `(lk."telefon_url" <> '' AND REGEXP_LIKE(lk."telefon_zdroj", '.*(na webu firmy|v testovací verzi).*'))`;

export const TRIALS_SQL = `
-- TRIAL_INFORMATION is untyped: every column is text, '' for empty, so everything is cast here.
WITH t AS (SELECT * FROM ${TRIALS}),
p AS (
  SELECT * FROM ${SF}."project_c"
  WHERE "IsDeleted" = 'false' AND "Eshop_ID__c" IN (SELECT PROJECT_ID FROM t)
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
  TRY_TO_NUMBER(t.PROJECT_ID) AS project_id,
  NULLIF(t.PROJECT_NAME, '') AS project_name,
  NULLIF(t.URL, '') AS url,
  TRY_TO_DATE(NULLIF(t.TRIAL_FROM, '')) AS trial_from,
  TRY_TO_DATE(NULLIF(t.TRIAL_TO, '')) AS trial_to,
  NULLIF(t.INTERNAL_PROJECT, '') AS internal_project,
  NULLIF(t.PROJECT_CAT_NAME, '') AS project_category,
  NULLIF(t.TRIAL_CHANNEL_GROUP, '') AS channel_group,
  NULLIF(t.OWNERSHIP_CHANNEL, '') AS ownership_channel,
  NULLIF(t.OWNER, '') AS shoptet_owner,
  NULLIF(t.COMPANY_NAME, '') AS company_name,
  NULLIF(t.COMPANY_ICO, '') AS company_ico,
  TRY_TO_NUMBER(t.TRIAL_LOGIN_CNT) AS login_cnt,
  TRY_TO_TIMESTAMP(NULLIF(t.LAST_LOGIN, '')) AS last_login,
  TRY_TO_NUMBER(t.CATEGORIES_COUNT) AS categories_count,
  -- Phone / IČO: in the trial project, or on the SF lead (where the distribution routine also looks).
  -- Phone / IČO: in the trial project, on the SF lead, then what the contact lookup found (web page or an older
  -- project with the same e-mail). Only the fact and the public page are selected, never the number itself.
  COALESCE(TRY_TO_NUMBER(t.HAS_PHONE_FLG) = 1, FALSE)
    OR NULLIF(l."Phone", '') IS NOT NULL OR NULLIF(l."MobilePhone", '') IS NOT NULL
    OR COALESCE(${WEB_PHONE}, FALSE)
    OR COALESCE(lk."telefon_zdroj" LIKE '%na starším projektu%', FALSE) AS has_phone,
  CASE WHEN TRY_TO_NUMBER(t.HAS_PHONE_FLG) = 1 THEN 'projekt'
       WHEN NULLIF(l."Phone", '') IS NOT NULL OR NULLIF(l."MobilePhone", '') IS NOT NULL THEN 'lead'
       WHEN ${WEB_PHONE} THEN 'web'
       WHEN lk."telefon_zdroj" LIKE '%na starším projektu%' THEN 'duplicita' END AS phone_source,
  COALESCE(TRY_TO_NUMBER(t.HAS_ICO_FLG) = 1, FALSE) OR NULLIF(l."ICO__c", '') IS NOT NULL
    OR COALESCE(lk."ico" <> '', FALSE) AS has_ico,
  CASE WHEN TRY_TO_NUMBER(t.HAS_ICO_FLG) = 1 THEN 'projekt' WHEN NULLIF(l."ICO__c", '') IS NOT NULL THEN 'lead'
       WHEN lk."ico" <> '' THEN 'web' END AS ico_source,
  TRY_TO_NUMBER(t.CATEGORIES_CHANGED_FLG) = 1 AS categories_changed,
  TRY_TO_NUMBER(t.HAS_FACEBOOK_FLG) = 1 AS has_facebook,
  TRY_TO_NUMBER(t.HAS_INSTAGRAM_FLG) = 1 AS has_instagram,
  NULLIF(t.FACEBOOK_URL, '') AS facebook_url,
  NULLIF(t.INSTAGRAM_ACCOUNT, '') AS instagram_account,
  TRY_TO_NUMBER(t.CHANGED_ATTRIBUTES_COUNT) AS changed_attributes,
  TRY_TO_DATE(NULLIF(t.DATE_VALID, '')) AS date_valid,
  p."Id" AS sf_project_id,
  p."CRM_link_c__c" AS crm_url,
  NULLIF(p."Sales_Relevant_Tier__c", '') AS tier,
  p."Is_Sales_Relevant__c" = 'true' AS sales_relevant,
  NULLIF(p."Sales_Relevant_Reason__c", '') AS sales_relevant_reason,
  NULLIF(p."Sales_Relevant_Exclusion__c", '') AS sales_relevant_exclusion,
  so."Name" AS sales_owner,
  TRY_TO_TIMESTAMP(NULLIF(p."Sales_Owner_Assigned_Date__c", '')) AS sales_owner_assigned_at,
  -- Rep: SF Sales Owner (filled once someone touches the lead), else the lead's owner ("tvůj lead").
  COALESCE(so."Name", lo."Name") AS rep,
  CASE WHEN so."Name" IS NOT NULL THEN 'sales_owner' WHEN lo."Name" IS NOT NULL THEN 'lead_owner' END AS rep_source,
  CASE WHEN so."Name" IS NOT NULL THEN TRY_TO_TIMESTAMP(NULLIF(p."Sales_Owner_Assigned_Date__c", ''))
       WHEN lo."Name" IS NOT NULL THEN TRY_TO_TIMESTAMP(NULLIF(l."CreatedDate", '')) END AS assigned_at,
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
  tk.next_task AS next_task_date,
  -- Contact lookup (CZ trials of the last 30 days without an Account).
  NULLIF(lk."status", '') AS lookup_status,
  NULLIF(lk."skip_reason", '') AS lookup_skip_reason,
  NULLIF(lk."tabor", '') AS lookup_tabor,
  NULLIF(lk."jistota", '') AS lookup_jistota,
  NULLIF(lk."firma", '') AS lookup_firma,
  NULLIF(lk."ico", '') AS lookup_ico,
  NULLIF(lk."pravni_forma", '') AS lookup_pravni_forma,
  NULLIF(lk."obor", '') AS lookup_obor,
  NULLIF(lk."web", '') AS lookup_web,
  NULLIF(lk."platforma", '') AS lookup_platforma,
  NULLIF(lk."migrace", '') AS lookup_migrace,
  NULLIF(lk."ico_kandidati", '') AS lookup_ico_kandidati,
  IFF(${WEB_PHONE}, lk."telefon_url", NULL) AS lookup_phone_url,
  IFF(${WEB_PHONE}, REGEXP_SUBSTR(lk."telefon_zdroj", '(na webu firmy[^·]*|v testovací verzi[^·]*)'), NULL) AS lookup_phone_where,
  TRY_TO_TIMESTAMP(NULLIF(lk."checked_at", '')) AS lookup_checked_at
FROM t
LEFT JOIN p ON p."Eshop_ID__c" = t.PROJECT_ID
LEFT JOIN u so ON so."Id" = NULLIF(p."Sales_Owner__c", '')
LEFT JOIN l ON l."Id" = p."Lead__c"
LEFT JOIN u lo ON lo."Id" = l."OwnerId"
LEFT JOIN k ON k.pid = p."Id"
LEFT JOIN o ON o."Id" = k.opp_id
LEFT JOIN u oo ON oo."Id" = o."OwnerId"
LEFT JOIN tk ON tk.pid = p."Id"
LEFT JOIN ${LOOKUP} lk ON lk."eshop_id" = t.PROJECT_ID
`;
