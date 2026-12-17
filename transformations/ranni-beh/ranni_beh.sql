-- Trial prospekt – ranní běh (Snowflake SQL transformation, project 3071).
--
-- Replaces the artifact routines bdr-distribuce-trialu (S telefonem + Tier 1) and the distribution and
-- clean-up part of bdr-trials-denni-v2 (K dohledání). Rules: inbound-rutiny RUTINA.md, tier1.py, METODIKA.md.
--
-- Input mapping
--   in.c-l0-salesforce-selection: "project_c", "lead", "task" (= task_incl_deleted), "user", "recordtype"
--   out.c-trial-prospecting: "polozky", "trial_lookup", "behy"
--   in.c-trial-prospecting:  "udalosti", "nepritomnost"
-- Output mapping (all incremental)
--   "out_polozky"  -> out.c-trial-prospecting.polozky  (PK cast, polozka_id): new items, dropped K dohledání items
--   "out_udalosti" -> in.c-trial-prospecting.udalosti  (PK event_id): S telefonem items closed by an SF activity
--   "out_behy"     -> out.c-trial-prospecting.behy     (PK beh_id, cast): one summary row per part
--
-- No phone numbers, e-mails, person names of customers, company names from SF or lead sources leave this step.
-- Not covered yet: SF meetings (Event is not in Keboola), handing over long-waiting items, the check of handled
-- items against SF and the Tier 1 SLA (stav_v_sf).

-- ---------------------------------------------------------------- constants
CREATE OR REPLACE TABLE "k" AS
SELECT
  CONVERT_TIMEZONE('Europe/Prague', CURRENT_TIMESTAMP)::DATE                    AS dnes,
  CONVERT_TIMEZONE('UTC', CURRENT_TIMESTAMP)::TIMESTAMP_NTZ                     AS ted,
  'ranni-' || TO_CHAR(CONVERT_TIMEZONE('Europe/Prague', CURRENT_TIMESTAMP)::DATE, 'YYYY-MM-DD') AS beh_id;

-- Reps who get items, in the order that breaks ties (RUTINA.md, OSMIČKA). Absence: in.c-trial-prospecting.nepritomnost.
CREATE OR REPLACE TABLE "reps" AS
WITH r(jmeno, poradi) AS (
  SELECT * FROM VALUES ('Lukáš Smékal', 1), ('Denis Frimmel', 2), ('Pavel Drbal', 3), ('Josef Šindelář', 4),
                       ('Petr Thamm', 5), ('Lukáš Kühnel', 6), ('Radek Šup', 7)
),
u AS (
  SELECT "Id", "Name", "Email" FROM "user"
  WHERE "IsActive" = 'true'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "Name" ORDER BY "LastModifiedDate" DESC) = 1
)
SELECT r.jmeno, r.poradi, u."Id" AS sf_user_id, LOWER(u."Email") AS email, COUNT(n."id") = 0 AS dostupny
FROM r
CROSS JOIN "k" k
LEFT JOIN u ON u."Name" = r.jmeno
LEFT JOIN "nepritomnost" n ON LOWER(n."email") = LOWER(u."Email") AND k.dnes BETWEEN n."od" AND n."do"
GROUP BY 1, 2, 3, 4;

-- ---------------------------------------------------------------- Salesforce (latest version of each record)
CREATE OR REPLACE TABLE "p" AS
SELECT "Id", NULLIF("Name", '') AS "Name", NULLIF("Eshop_ID__c", '') AS eshop_id, NULLIF("Project_Url__c", '') AS url,
       NULLIF("Phone__c", '') AS phone, NULLIF("ICO__c", '') AS ico, TRY_TO_DATE(NULLIF("Trial_From__c", '')) AS trial_from,
       TRY_TO_DATE(NULLIF("Trial_To__c", '')) AS trial_to, TRY_TO_NUMBER(NULLIF("Number_of_Logins__c", '')) AS loginy,
       TRY_TO_TIMESTAMP(NULLIF("CreatedDate", '')) AS created, NULLIF("Lead__c", '') AS lead_id,
       NULLIF("Account__c", '') AS account_id, "Mode__c" AS mode, "Active__c" = 'true' AS active,
       "Country__c" AS country, NULLIF("Owner_Email__c", '') AS owner_email
FROM "project_c"
WHERE "IsDeleted" = 'false'
QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1;

CREATE OR REPLACE TABLE "l" AS
SELECT "Id", "OwnerId" AS owner_id, "Status" AS status, "LeadSource" AS source, "CountryCode" AS country,
       "IsConverted" = 'true' AS converted, "RecordTypeId" AS rt, NULLIF("Phone", '') AS phone,
       NULLIF("MobilePhone", '') AS mobile, TRY_TO_TIMESTAMP(NULLIF("CreatedDate", '')) AS created
FROM "lead"
WHERE "IsDeleted" = 'false'
QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1;

CREATE OR REPLACE TABLE "u" AS
SELECT "Id", "Name", "IsActive" = 'true' AS active FROM "user"
QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "LastModifiedDate" DESC) = 1;

CREATE OR REPLACE TABLE "t" AS
SELECT "WhoId" AS who, "OwnerId" AS owner_id, TRY_TO_TIMESTAMP(NULLIF("CreatedDate", '')) AS created,
       TRY_TO_DATE(NULLIF("ActivityDate", '')) AS activity_date, "IsClosed" = 'true' AS closed
FROM "task"
QUALIFY ROW_NUMBER() OVER (PARTITION BY "Id" ORDER BY "SystemModstamp" DESC) = 1
    AND "IsDeleted" = 'false';

-- A person who can act: an active user (not a queue) who still sells (RUTINA.md, UŽ NEPRODÁVAJÍ).
CREATE OR REPLACE TABLE "can_act" AS
SELECT u."Id", u."Name" FROM "u" u
WHERE u."Id" LIKE '005%' AND u.active
  AND u."Name" NOT IN ('Martin Fojtík', 'Jan Vurbs', 'Juraj Durec', 'Aleš Divoký', 'Erik Paynda', 'Samuel Kanuch',
                       'Natalie Palošová', 'Michal Kummer', 'Martin Nachtigal', 'Kateřina Navrátilová');

-- Tasks of people who can act, with the owner's name.
CREATE OR REPLACE TABLE "ta" AS
SELECT t.*, c."Name" AS owner_name FROM "t" t JOIN "can_act" c ON c."Id" = t.owner_id;

-- Leads with an open task (anyone's).
CREATE OR REPLACE TABLE "open_task" AS SELECT DISTINCT who FROM "t" t WHERE NOT closed AND who IS NOT NULL;

-- Valid phone (RUTINA.md, PLATNÝ TELEFON): 9 digits after +420/00420, at least 3 different digits,
-- not an ascending/descending run, not starting 000. Only the flag leaves this table.
CREATE OR REPLACE TABLE "tel" AS
WITH raw AS (
  SELECT "Id" AS id, 'projekt' AS kde, phone AS n FROM "p" p WHERE phone IS NOT NULL
  UNION ALL SELECT "Id", 'lead', phone FROM "l" l WHERE phone IS NOT NULL
  UNION ALL SELECT "Id", 'lead', mobile FROM "l" l WHERE mobile IS NOT NULL
),
c AS (SELECT id, kde, REGEXP_REPLACE(REGEXP_REPLACE(n, '[ ()/.-]', ''), '^(\\+420|00420)', '') AS c FROM raw)
SELECT id, kde, BOOLOR_AGG(
  REGEXP_LIKE(c, '[0-9]{9}') AND LEFT(c, 3) <> '000'
  AND IFF(CONTAINS(c, '0'), 1, 0) + IFF(CONTAINS(c, '1'), 1, 0) + IFF(CONTAINS(c, '2'), 1, 0) + IFF(CONTAINS(c, '3'), 1, 0)
    + IFF(CONTAINS(c, '4'), 1, 0) + IFF(CONTAINS(c, '5'), 1, 0) + IFF(CONTAINS(c, '6'), 1, 0) + IFF(CONTAINS(c, '7'), 1, 0)
    + IFF(CONTAINS(c, '8'), 1, 0) + IFF(CONTAINS(c, '9'), 1, 0) >= 3
  AND NOT CONTAINS('0123456789', c) AND NOT CONTAINS('9876543210', c)) AS platny
FROM c GROUP BY id, kde;

-- Active Czech trials.
CREATE OR REPLACE TABLE "cz" AS
SELECT p.*, CONVERT_TIMEZONE('UTC', 'Europe/Prague', p.created)::DATE AS created_day,
       COALESCE(tp.platny, FALSE) AS tel_ok
FROM "p" p LEFT JOIN "tel" tp ON tp.id = p."Id" AND tp.kde = 'projekt'
WHERE p.mode = 'Trial' AND p.active AND p.country = 'Česká republika';

CREATE OR REPLACE TABLE "sales_core" AS SELECT "Id" FROM "recordtype" WHERE "DeveloperName" = 'Sales_Core';

-- ---------------------------------------------------------------- what the app already has
-- Current state = the item's last click; an item without a click waits ("ceka").
CREATE OR REPLACE TABLE "ex" AS
SELECT x.*, COALESCE(e."stav", 'ceka') AS stav,
       COALESCE(TRY_PARSE_JSON(x."lookup_json"):tvujLead::BOOLEAN, FALSE)
         OR COALESCE(TRY_PARSE_JSON(x."lookup_json"):poznamka::STRING, '') LIKE 'tvůj lead%' AS tvuj
FROM "polozky" x
LEFT JOIN (
  SELECT "cast", "polozka_id", "stav" FROM "udalosti"
  QUALIFY ROW_NUMBER() OVER (PARTITION BY "cast", "polozka_id" ORDER BY "at" DESC, "event_id" DESC) = 1
) e ON e."cast" = x."cast" AND e."polozka_id" = x."polozka_id";

-- Items handed out in the last 7 days per rep, without "tvůj lead" (rotation balance).
CREATE OR REPLACE TABLE "pocty7" AS
SELECT x."prirazeno" AS jmeno,
       COUNT_IF(x."cast" = 'distribuce') AS distribuce,
       COUNT(*) AS distribuce_tier1
FROM "ex" x, "k" k
WHERE x."cast" IN ('distribuce', 'tier1') AND COALESCE(x."odkaz_id", '') = '' AND COALESCE(x."vyrazeno", '') = ''
  AND COALESCE(x."prirazeno", '') <> '' AND NOT x.tvuj AND x."pridano_at" >= DATEADD(day, -7, k.ted)
GROUP BY 1;

-- Slots for even rotation: rep j's m-th new item has load (base_j + m). Taking slots in order of
-- (load, rep order) gives exactly what assigning one item at a time to the least loaded rep gives.
CREATE OR REPLACE TABLE "gen" AS SELECT SEQ4() AS m FROM TABLE(GENERATOR(ROWCOUNT => 2000));

-- ================================================================ K dohledání (cast = leads)
-- Clean-up (METODIKA.md, ÚDRŽBA PŘEHLEDU): a waiting item is dropped when someone else took the lead,
-- a phone appeared in SF, or the lead has an open task.
CREATE OR REPLACE TABLE "leads_uklid" AS
SELECT x.*,
  CASE
    WHEN lo."Id" LIKE '005%' AND lo."Name" <> x."prirazeno" THEN 'lead převzal ' || lo."Name"
    WHEN pr.phone IS NOT NULL OR l.phone IS NOT NULL OR l.mobile IS NOT NULL THEN 'přibyl telefon'
    WHEN ot.who IS NOT NULL THEN 'otevřená aktivita'
  END AS duvod
FROM "ex" x
LEFT JOIN "p" pr ON pr.eshop_id = x."eshop_id"
LEFT JOIN "l" l ON l."Id" = pr.lead_id
LEFT JOIN "u" lo ON lo."Id" = l.owner_id
LEFT JOIN "open_task" ot ON ot.who = l."Id"
WHERE x."cast" = 'leads' AND COALESCE(x."vyrazeno", '') = '' AND x.stav = 'ceka';

-- New items from the contact lookup: trials since the last run (first run: yesterday) and trials that came back
-- to life, still matching the entry filter (METODIKA.md §1: no SF phone, no lead or a queue-owned lead, no open task).
CREATE OR REPLACE TABLE "leads_kand" AS
WITH since AS (
  SELECT COALESCE(MAX(TRY_TO_DATE(b."datum"::STRING)), DATEADD(day, -1, k.dnes)) AS od
  FROM "k" k LEFT JOIN "behy" b ON b."cast" = 'leads' AND b."beh_id" LIKE 'ranni-%' GROUP BY k.dnes
)
SELECT tl.*, pr."Id" AS sf_project_id_now, pr.lead_id, pr.trial_to, pr.trial_from, pr.loginy AS sf_loginy, pr.url,
       IFF(tl."tabor" = 'volat', 0, 1) AS poradi_skupiny
FROM "trial_lookup" tl
CROSS JOIN since
JOIN "p" pr ON pr.eshop_id = tl."eshop_id"
LEFT JOIN "l" l ON l."Id" = pr.lead_id
WHERE tl."tabor" IN ('volat', 'emailing')
  AND (TRY_TO_DATE(tl."created_date"::STRING) >= since.od
       OR (tl."ozivlo" IN ('1', 'true', 'True') AND TRY_TO_DATE(LEFT(tl."checked_at"::STRING, 10)) >= since.od))
  AND NOT EXISTS (SELECT 1 FROM "ex" x WHERE x."cast" = 'leads' AND x."polozka_id" = tl."eshop_id"::STRING)
  AND pr.phone IS NULL
  AND (l."Id" IS NULL OR (l.owner_id LIKE '00G%' AND l.phone IS NULL AND l.mobile IS NULL))
  AND (l."Id" IS NULL OR l."Id" NOT IN (SELECT who FROM "open_task" open_task));

-- Round-robin by open items with a running trial (METODIKA.md §6b), callable ones first.
CREATE OR REPLACE TABLE "leads_new" AS
WITH base AS (
  SELECT r.jmeno, r.poradi,
         COUNT_IF(x."cast" = 'leads' AND COALESCE(x."vyrazeno", '') = '' AND x.stav IN ('ceka', 'rozpracovano')
                  AND (x."konci_dne" IS NULL OR x."konci_dne" >= k.dnes)) AS n
  FROM "reps" r CROSS JOIN "k" k LEFT JOIN "ex" x ON x."prirazeno" = r.jmeno
  WHERE r.dostupny GROUP BY 1, 2
),
slots AS (
  SELECT b.jmeno, ROW_NUMBER() OVER (ORDER BY b.n + g.m, b.poradi) AS rn FROM base b, "gen" g
),
items AS (
  SELECT c.*, ROW_NUMBER() OVER (ORDER BY c.poradi_skupiny, c."created_date", c."eshop_id") AS rn FROM "leads_kand" c
  WHERE (SELECT COUNT(*) FROM "reps" reps WHERE dostupny) >= 1
)
SELECT i.*, s.jmeno AS komu FROM items i JOIN slots s ON s.rn = i.rn;

-- ================================================================ S telefonem (cast = distribuce)
-- IDs already handed out (first 15 characters, like the routine).
CREATE OR REPLACE TABLE "dist_blok" AS
SELECT DISTINCT LEFT(v, 15) AS id15 FROM (
  SELECT "polozka_id" AS v FROM "ex" ex WHERE "cast" = 'distribuce'
  UNION ALL SELECT "lead_id" FROM "ex" ex WHERE "cast" = 'distribuce' AND COALESCE("lead_id", '') <> ''
  UNION ALL SELECT "project_id" FROM "ex" ex WHERE "cast" = 'distribuce' AND COALESCE("project_id", '') <> ''
);

-- Group A (RUTINA.md KROK 3, 3b): unconverted CZ Sales Core leads with a phone, status New Contact or
-- Disqualified, an active Czech trial and no production project; one item per lead with all its trials.
CREATE OR REPLACE TABLE "dist_a" AS
WITH lt AS (
  SELECT l."Id" AS lead_id, l.owner_id, l.status, l.source, l.created AS lead_created,
         c."Id" AS project_id, c."Name", c.eshop_id, c.url, c.ico, c.loginy, c.trial_to, c.tel_ok,
         COALESCE(c.trial_from, c.created_day) AS zacatek, c.created
  FROM "l" l JOIN "cz" c ON c.lead_id = l."Id"
  WHERE NOT l.converted AND l.country = 'CZ' AND l.phone IS NOT NULL
    AND l.status IN ('New Contact', 'Disqualified') AND l.rt IN (SELECT "Id" FROM "sales_core" sales_core)
    AND NOT EXISTS (SELECT 1 FROM "p" pp WHERE pp.lead_id = l."Id" AND pp.mode = 'Production')
),
g AS (
  SELECT lead_id, ANY_VALUE(owner_id) AS owner_id, ANY_VALUE(status) AS status, ANY_VALUE(source) AS source,
         ANY_VALUE(lead_created) AS lead_created, MIN(zacatek) AS zacatek, MAX(trial_to) AS konci, MAX(loginy) AS loginy,
         COUNT(*) AS testovacek, BOOLOR_AGG(tel_ok) AS tel_projekt,
         MIN_BY(project_id, created) AS project_id, MIN_BY("Name", created) AS nazev,
         MIN_BY(eshop_id, created) AS eshop_id, MIN_BY(url, created) AS url,
         MIN_BY(ico, IFF(ico IS NULL, 1, 0) || TO_CHAR(created, 'YYYYMMDDHH24MISS')) AS ico,
         ARRAY_AGG(LEFT(project_id, 15)) AS pids15
  FROM lt GROUP BY lead_id
)
SELECT g.*, COALESCE(tl.platny, FALSE) AS tel_lead,
       g.lead_id IN (SELECT a.who FROM "ta" a JOIN g g2 ON g2.lead_id = a.who, "k" k
                     WHERE CONVERT_TIMEZONE('UTC', 'Europe/Prague', a.created)::DATE >= g2.zacatek
                        OR (NOT a.closed AND a.activity_date >= k.dnes)) AS blok_aktivita,
       LEFT(g.lead_id, 15) IN (SELECT id15 FROM "dist_blok" dist_blok)
         OR g.lead_id IN (SELECT g3.lead_id FROM g g3, LATERAL FLATTEN(g3.pids15) f
                          WHERE f.value::STRING IN (SELECT id15 FROM "dist_blok" dist_blok)) AS blok_rozdano
FROM g LEFT JOIN "tel" tl ON tl.id = g.lead_id AND tl.kde = 'lead';

-- Group B (KROK 4): Czech trial with a valid phone, no lead and no account, created in the last 30 days.
CREATE OR REPLACE TABLE "dist_b" AS
SELECT c.*, LEFT(c."Id", 15) IN (SELECT id15 FROM "dist_blok" dist_blok) AS blok_rozdano
FROM "cz" c, "k" k
WHERE c.lead_id IS NULL AND c.account_id IS NULL AND c.tel_ok AND c.created >= DATEADD(day, -30, k.ted);

CREATE OR REPLACE TABLE "dist_kand" AS
SELECT 'lead' AS typ, a.lead_id AS polozka_id, a.lead_id, a.project_id, a.eshop_id, a.nazev, a.url, a.ico, a.loginy,
       a.zacatek AS zacal, a.konci, a.testovacek,
       CASE WHEN a.tel_lead AND a.tel_projekt THEN 'telefon na leadu i na projektu'
            WHEN a.tel_lead THEN 'telefon na leadu' ELSE 'telefon na projektu' END AS telefon_kde,
       u."Name" AS owner_name, a.source, a.status, a.lead_created, a.lead_created AS poradi_at
FROM "dist_a" a LEFT JOIN "u" u ON u."Id" = a.owner_id
WHERE NOT a.blok_aktivita AND NOT a.blok_rozdano AND (a.tel_lead OR a.tel_projekt)
UNION ALL
SELECT 'bez_leadu', b."Id", NULL, b."Id", b.eshop_id, b."Name", b.url, b.ico, b.loginy,
       COALESCE(b.trial_from, b.created_day), b.trial_to, 1, 'telefon na projektu',
       NULL, NULL, NULL, NULL, b.created
FROM "dist_b" b WHERE NOT b.blok_rozdano;

-- KROK 5: 1) the lead's owner among the available reps, 2) other leads not from an inbound source -> Petr Thamm,
-- 3) the rest by even rotation over the last 7 days (Petr's rule-2 items count into his load).
CREATE OR REPLACE TABLE "dist_new" AS
WITH r AS (SELECT * FROM "reps" reps WHERE dostupny AND (SELECT COUNT(*) FROM "reps" reps WHERE dostupny) >= 2),
pravidlo AS (
  SELECT c.*,
    CASE WHEN c.owner_name IN (SELECT jmeno FROM r) THEN c.owner_name
         WHEN c.typ = 'lead' AND NOT COALESCE(c.source, '') ILIKE '%inbound%' AND 'Petr Thamm' IN (SELECT jmeno FROM r)
           THEN 'Petr Thamm' END AS komu_pravidlo,
    c.owner_name IN (SELECT jmeno FROM r) AS tvuj
  FROM "dist_kand" c WHERE EXISTS (SELECT 1 FROM r)
),
pr2 AS (SELECT komu_pravidlo AS jmeno, COUNT(*) AS n FROM pravidlo WHERE NOT tvuj AND komu_pravidlo IS NOT NULL GROUP BY 1),
base AS (
  SELECT r.jmeno, r.poradi, COALESCE(p7.distribuce, 0) + COALESCE(pr2.n, 0) AS n
  FROM r LEFT JOIN "pocty7" p7 ON p7.jmeno = r.jmeno LEFT JOIN pr2 ON pr2.jmeno = r.jmeno
),
slots AS (SELECT b.jmeno, ROW_NUMBER() OVER (ORDER BY b.n + g.m, b.poradi) AS rn FROM base b, "gen" g),
rot AS (SELECT p.*, ROW_NUMBER() OVER (ORDER BY p.poradi_at, p.polozka_id) AS rn FROM pravidlo p WHERE p.komu_pravidlo IS NULL)
SELECT p.* EXCLUDE (komu_pravidlo), p.komu_pravidlo AS komu FROM pravidlo p WHERE p.komu_pravidlo IS NOT NULL
UNION ALL
SELECT r.* EXCLUDE (komu_pravidlo, rn), s.jmeno FROM rot r JOIN slots s ON s.rn = r.rn;

-- KROK 2a: a waiting S telefonem item is handled when someone who can act logged an activity after it was
-- handed out, or (without a lead) a lead owned by such a person now exists.
CREATE OR REPLACE TABLE "dist_odbaveno" AS
SELECT x."polozka_id", x."prirazeno", MIN_BY(a.owner_name, a.created) AS kdo, 'aktivita v SF' AS jak
FROM "ex" x JOIN "ta" a ON a.who = x."lead_id" AND a.created >= x."pridano_at"
WHERE x."cast" = 'distribuce' AND x.stav = 'ceka' AND COALESCE(x."lead_id", '') <> ''
GROUP BY 1, 2
UNION ALL
SELECT x."polozka_id", x."prirazeno", ca."Name", 'v SF založen lead'
FROM "ex" x JOIN "p" pr ON pr."Id" = x."project_id" JOIN "l" l ON l."Id" = pr.lead_id
JOIN "can_act" ca ON ca."Id" = l.owner_id
WHERE x."cast" = 'distribuce' AND x.stav = 'ceka' AND COALESCE(x."lead_id", '') = '';

-- ================================================================ Tier 1 (cast = tier1)
-- Unowned active Czech trial with a phone or IČO on the project, created in the last 30 days (tier1.py).
CREATE OR REPLACE TABLE "t1_g" AS
SELECT COALESCE(c.lead_id, c."Id") AS klic, c.*
FROM "cz" c, "k" k
WHERE c.owner_email IS NULL AND (c.phone IS NOT NULL OR c.ico IS NOT NULL) AND c.created >= DATEADD(day, -30, k.ted);

-- Where each trial already is: S telefonem (old or new today), K dohledání (old not dropped, or new today), Tier 1.
CREATE OR REPLACE TABLE "t1_kde" AS
WITH dist AS (
  SELECT LEFT(v, 15) AS id15, MIN(polozka_id) AS polozka_id FROM (
    SELECT "polozka_id" AS polozka_id, "polozka_id" AS v FROM "ex" ex WHERE "cast" = 'distribuce'
    UNION ALL SELECT "polozka_id", "lead_id" FROM "ex" ex WHERE "cast" = 'distribuce' AND COALESCE("lead_id", '') <> ''
    UNION ALL SELECT "polozka_id", "project_id" FROM "ex" ex WHERE "cast" = 'distribuce' AND COALESCE("project_id", '') <> ''
    UNION ALL SELECT polozka_id, polozka_id FROM "dist_new" dist_new
    UNION ALL SELECT polozka_id, project_id FROM "dist_new" dist_new
  ) GROUP BY 1
),
dohl AS (
  SELECT "polozka_id" AS eshop_id FROM "ex" ex WHERE "cast" = 'leads' AND COALESCE("vyrazeno", '') = ''
    AND "polozka_id" NOT IN (SELECT "polozka_id" FROM "leads_uklid" leads_uklid WHERE duvod IS NOT NULL)
  UNION SELECT "eshop_id"::STRING FROM "leads_new" leads_new
),
t1 AS (
  SELECT DISTINCT LEFT(v, 15) AS id15 FROM (
    SELECT "polozka_id" AS v FROM "ex" ex WHERE "cast" = 'tier1'
    UNION ALL SELECT "lead_id" FROM "ex" ex WHERE "cast" = 'tier1' AND COALESCE("lead_id", '') <> ''
    UNION ALL SELECT "project_id" FROM "ex" ex WHERE "cast" = 'tier1' AND COALESCE("project_id", '') <> ''
  )
),
-- every key of a group: the lead (or project) id and the ids of its projects
keys AS (
  SELECT klic, LEFT(klic, 15) AS id15, eshop_id FROM "t1_g" t1_g
  UNION SELECT klic, LEFT("Id", 15), eshop_id FROM "t1_g" t1_g
)
SELECT k.klic, MIN(d.polozka_id) AS v_distribuci, MIN(dh.eshop_id) AS v_dohledani, COUNT(t1.id15) > 0 AS v_tier1
FROM keys k
LEFT JOIN dist d ON d.id15 = k.id15
LEFT JOIN dohl dh ON dh.eshop_id = k.eshop_id
LEFT JOIN t1 ON t1.id15 = k.id15
GROUP BY k.klic;

-- One item per lead (or per project without a lead), with the routine's checks.
CREATE OR REPLACE TABLE "t1_kand" AS
WITH g AS (
  SELECT klic, MIN(created) AS prvni, MIN(COALESCE(trial_from, created_day)) AS zacatek, MAX(trial_to) AS konci,
         MAX(loginy) AS loginy, COUNT(*) AS testovacek, BOOLOR_AGG(tel_ok) AS tel, BOOLOR_AGG(ico IS NOT NULL) AS ma_ico,
         BOOLOR_AGG(account_id IS NOT NULL) AS ucet,
         MIN_BY("Id", created) AS project_id, MIN_BY("Name", created) AS nazev, MIN_BY(eshop_id, created) AS eshop_id,
         MIN_BY(url, created) AS url, MIN_BY(ico, IFF(ico IS NULL, 1, 0) || TO_CHAR(created, 'YYYYMMDDHH24MISS')) AS ico,
         ARRAY_AGG("Id") AS projekt_ids
  FROM "t1_g" t1_g GROUP BY klic
)
SELECT g.*, w.v_distribuci, w.v_dohledani, w.v_tier1, l."Id" IS NOT NULL AS je_lead, l.status, l.source, l.created AS lead_created,
       lo."Name" AS owner_name,
  CASE
    WHEN g.klic LIKE '00Q%' AND l."Id" IS NULL THEN 'lead v SF nenalezen'
    WHEN g.klic LIKE '00Q%' AND (l.converted OR l.country <> 'CZ' OR l.rt NOT IN (SELECT "Id" FROM "sales_core" sales_core))
      THEN 'lead převedený / mimo CZ / jiný typ'
    WHEN g.klic LIKE '00Q%' AND l.status NOT IN ('New Contact', 'Disqualified') THEN 'na leadu se už pracuje (status)'
    WHEN g.klic IN (SELECT lead_id FROM "p" p WHERE mode = 'Production' AND lead_id IS NOT NULL)
      THEN 'lead má ostrý projekt'
    WHEN g.klic NOT LIKE '00Q%' AND g.ucet THEN 'projekt má účet'
    WHEN ak.who IS NOT NULL THEN 'po založení trialu už někdo volal / má naplánováno'
  END AS vyrazeno
FROM g JOIN "t1_kde" w ON w.klic = g.klic
LEFT JOIN "l" l ON l."Id" = g.klic
LEFT JOIN "u" lo ON lo."Id" = l.owner_id
LEFT JOIN (
  SELECT DISTINCT a.who FROM "ta" a JOIN (SELECT klic, MIN(COALESCE(trial_from, created_day)) AS zacatek FROM "t1_g" t1_g GROUP BY klic) s
    ON s.klic = a.who, "k" k
  WHERE CONVERT_TIMEZONE('UTC', 'Europe/Prague', a.created)::DATE >= s.zacatek OR (NOT a.closed AND a.activity_date >= k.dnes)
) ak ON ak.who = g.klic;

-- Links to items in the other parts (only once per target), and new own items assigned like S telefonem;
-- the rotation balances S telefonem and Tier 1 together, including today's S telefonem items.
CREATE OR REPLACE TABLE "t1_new" AS
WITH r AS (SELECT * FROM "reps" reps WHERE dostupny AND (SELECT COUNT(*) FROM "reps" reps WHERE dostupny) >= 2),
own AS (
  SELECT c.*,
    CASE WHEN c.owner_name IN (SELECT jmeno FROM r) THEN c.owner_name
         WHEN c.je_lead AND NOT COALESCE(c.source, '') ILIKE '%inbound%' AND 'Petr Thamm' IN (SELECT jmeno FROM r)
           THEN 'Petr Thamm' END AS komu_pravidlo,
    c.owner_name IN (SELECT jmeno FROM r) AS tvuj
  FROM "t1_kand" c
  WHERE c.v_distribuci IS NULL AND c.v_dohledani IS NULL AND NOT c.v_tier1 AND c.vyrazeno IS NULL AND EXISTS (SELECT 1 FROM r)
),
dn AS (SELECT komu AS jmeno, COUNT(*) AS n FROM "dist_new" dist_new WHERE NOT tvuj GROUP BY 1),
pr2 AS (SELECT komu_pravidlo AS jmeno, COUNT(*) AS n FROM own WHERE NOT tvuj AND komu_pravidlo IS NOT NULL GROUP BY 1),
base AS (
  SELECT r.jmeno, r.poradi, COALESCE(p7.distribuce_tier1, 0) + COALESCE(dn.n, 0) + COALESCE(pr2.n, 0) AS n
  FROM r LEFT JOIN "pocty7" p7 ON p7.jmeno = r.jmeno LEFT JOIN dn ON dn.jmeno = r.jmeno LEFT JOIN pr2 ON pr2.jmeno = r.jmeno
),
slots AS (SELECT b.jmeno, ROW_NUMBER() OVER (ORDER BY b.n + g.m, b.poradi) AS rn FROM base b, "gen" g),
rot AS (SELECT o.*, ROW_NUMBER() OVER (ORDER BY o.prvni, o.klic) AS rn FROM own o WHERE o.komu_pravidlo IS NULL)
SELECT o.* EXCLUDE (komu_pravidlo), o.komu_pravidlo AS komu FROM own o WHERE o.komu_pravidlo IS NOT NULL
UNION ALL
SELECT r.* EXCLUDE (komu_pravidlo, rn), s.jmeno FROM rot r JOIN slots s ON s.rn = r.rn;

CREATE OR REPLACE TABLE "t1_odkazy" AS
WITH c AS (
  SELECT c.*, IFF(c.v_distribuci IS NOT NULL, 'distribuce', 'leads') AS odkaz_cast,
         COALESCE(c.v_distribuci, c.v_dohledani::STRING) AS odkaz_id
  FROM "t1_kand" c WHERE c.v_distribuci IS NOT NULL OR c.v_dohledani IS NOT NULL
)
SELECT c.* FROM c
LEFT JOIN "ex" x ON x."cast" = 'tier1' AND x."odkaz_cast" = c.odkaz_cast AND x."odkaz_id" = c.odkaz_id
WHERE x."polozka_id" IS NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY c.odkaz_cast, c.odkaz_id ORDER BY c.prvni) = 1;

-- ================================================================ outputs
CREATE OR REPLACE TABLE "out_polozky" AS
WITH sf AS (SELECT 'https://shoptet.lightning.force.com/lightning/r/' AS u),
nove AS (
  -- K dohledání
  SELECT 'leads' AS "cast", n."eshop_id"::STRING AS "polozka_id", n."eshop_id"::STRING AS "eshop_id",
         n.sf_project_id_now AS "project_id", n.lead_id AS "lead_id", n."firma" AS "firma", n."ico"::STRING AS "ico",
         n."web" AS "web", n."skupina" AS "skupina", n."tabor" = 'volat' AS "telefon_ok", n."telefon_zdroj" AS "telefon_zdroj",
         n.komu AS "prirazeno", n.trial_from AS "zacal_dne", n.trial_to AS "konci_dne", FALSE AS "tier1",
         sf.u || 'Project__c/' || n.sf_project_id_now || '/view' AS "sf_url",
         COALESCE(n.url, 'https://' || n."eshop_id" || '.myshoptet.com/') AS "trial_url",
         NULL AS "odkaz_cast", NULL AS "odkaz_id",
         OBJECT_CONSTRUCT_KEEP_NULL('jistota', n."jistota", 'tabor', n."tabor", 'obor', n."obor", 'prodava', n."prodava",
           'podklady', n."podklady", 'poznamka', n."poznamka", 'migrace', n."migrace", 'vTestu', n."v_testu",
           'loginy', n.sf_loginy, 'ozivly', n."ozivlo" IN ('1', 'true', 'True'), 'lead', IFF(n.lead_id IS NULL, 'bez leadu', 'CZ BDR'))
           AS j
  FROM "leads_new" n, sf
  UNION ALL
  -- S telefonem
  SELECT 'distribuce', d.polozka_id, d.eshop_id, d.project_id, d.lead_id, NULL, d.ico, NULL, d.typ, TRUE, d.telefon_kde,
         d.komu, d.zacal, d.konci, FALSE,
         sf.u || IFF(d.typ = 'lead', 'Lead/', 'Project__c/') || d.polozka_id || '/view',
         IFF(d.url IS NULL, NULL, IFF(d.url ILIKE 'http%', d.url, 'https://' || d.url)), NULL, NULL,
         OBJECT_CONSTRUCT('typ', d.typ, 'nazev', d.nazev, 'loginy', d.loginy, 'testovacek', d.testovacek,
           'tvujLead', IFF(d.tvuj, TRUE, NULL),
           'poznamka', CASE WHEN d.typ = 'bez_leadu' THEN 'bez leadu, založ ho ručně'
                            ELSE IFF(d.tvuj, IFF(DATEDIFF(day, d.lead_created, k.ted) > 14, 'tvůj lead, starší', 'tvůj lead'),
                                     IFF(DATEDIFF(day, d.lead_created, k.ted) > 14, 'starší lead', 'nový trial'))
                                 || IFF(d.status = 'Disqualified', ' · dřív disqualified, teď nový trial', '') END)
  FROM "dist_new" d, sf, "k" k
  UNION ALL
  -- Tier 1, own items
  SELECT 'tier1', t.klic, t.eshop_id, t.project_id, IFF(t.je_lead, t.klic, NULL), NULL, t.ico, NULL, NULL, t.tel,
         IFF(t.tel, 'telefon na projektu', NULL), t.komu, t.zacatek, t.konci, TRUE,
         sf.u || IFF(t.je_lead, 'Lead/', 'Project__c/') || t.klic || '/view',
         IFF(t.url IS NULL, NULL, IFF(t.url ILIKE 'http%', t.url, 'https://' || t.url)), NULL, NULL,
         OBJECT_CONSTRUCT('typ', IFF(t.je_lead, 'lead', 'bez_leadu'), 'nazev', t.nazev, 'loginy', t.loginy,
           'testovacek', t.testovacek, 'tvujLead', IFF(t.tvuj, TRUE, NULL),
           'projektIds', IFF(t.testovacek > 1, t.projekt_ids, NULL),
           'kontakt', ARRAY_CONSTRUCT_COMPACT(IFF(t.ma_ico, 'ico', NULL), IFF(t.tel, 'telefon', NULL)),
           'poznamka', CASE WHEN NOT t.je_lead THEN 'bez leadu, založ ho ručně'
                            ELSE IFF(t.tvuj, IFF(DATEDIFF(day, t.lead_created, k.ted) > 14, 'tvůj lead, starší', 'tvůj lead'),
                                     IFF(DATEDIFF(day, t.lead_created, k.ted) > 14, 'starší lead', 'nový trial'))
                                 || IFF(t.status = 'Disqualified', ' · dřív disqualified, teď nový trial', '') END)
  FROM "t1_new" t, sf, "k" k
  UNION ALL
  -- Tier 1, links to the other parts
  SELECT 'tier1', 'odkaz-' || o.odkaz_cast || '-' || o.odkaz_id, o.eshop_id, o.project_id, IFF(o.je_lead, o.klic, NULL),
         NULL, NULL, NULL, NULL, o.tel, NULL, NULL, NULL, NULL, TRUE, NULL, NULL, o.odkaz_cast, o.odkaz_id,
         OBJECT_CONSTRUCT('nazev', o.nazev,
           'kontakt', ARRAY_CONSTRUCT_COMPACT(IFF(o.ma_ico, 'ico', NULL), IFF(o.tel, 'telefon', NULL)))
  FROM "t1_odkazy" o
)
SELECT n."cast", n."polozka_id", n."eshop_id", n."project_id", n."lead_id", n."firma", n."ico", n."web", n."skupina",
       n."telefon_ok", n."telefon_zdroj", n."prirazeno", LOWER(r.email) AS "prirazeno_email",
       IFF(n."prirazeno" IS NULL, NULL, k.ted) AS "prideleno_at", n."zacal_dne", n."konci_dne", n."tier1",
       FALSE AS "top_priorita", n."odkaz_cast", n."odkaz_id", NULL AS "vyrazeno", NULL::TIMESTAMP_NTZ AS "vyrazeno_at",
       TO_JSON(n.j) AS "lookup_json", n."sf_url", n."trial_url", k.beh_id AS "beh_id", k.ted AS "pridano_at",
       k.ted AS "aktualizovano_at"
FROM nove n CROSS JOIN "k" k LEFT JOIN "reps" r ON r.jmeno = n."prirazeno"
UNION ALL
-- K dohledání items dropped by the clean-up: the same row with vyrazeno set.
SELECT x."cast", x."polozka_id", x."eshop_id", x."project_id", x."lead_id", x."firma", x."ico", x."web", x."skupina",
       x."telefon_ok", x."telefon_zdroj", x."prirazeno", x."prirazeno_email", x."prideleno_at", x."zacal_dne",
       x."konci_dne", x."tier1", x."top_priorita", x."odkaz_cast", x."odkaz_id", x.duvod, k.ted, x."lookup_json",
       x."sf_url", x."trial_url", x."beh_id", x."pridano_at", k.ted
FROM "leads_uklid" x, "k" k WHERE x.duvod IS NOT NULL;

CREATE OR REPLACE TABLE "out_udalosti" AS
SELECT 'sf:distribuce:' || o."polozka_id" || ':' || k.beh_id AS "event_id", 'distribuce' AS "cast",
       o."polozka_id" AS "polozka_id", 'odbaveno_tel' AS "stav", 'ceka' AS "predtim", o."prirazeno" AS "obchodnik",
       NULL AS "kdo_email", o.kdo AS "kdo_jmeno", k.ted AS "at", 'sf: ' || o.jak AS "zdroj"
FROM "dist_odbaveno" o, "k" k
QUALIFY ROW_NUMBER() OVER (PARTITION BY o."polozka_id" ORDER BY o.jak) = 1;

CREATE OR REPLACE TABLE "out_behy" AS
SELECT k.beh_id AS "beh_id", c."cast", k.dnes AS "datum", k.ted AS "start_at", k.ted AS "konec_at",
       c.kandidatu AS "kandidatu", c.vyrazeno AS "vyrazeno", c.dohledano AS "dohledano", c.rozdano AS "rozdano",
       c.uklizeno AS "uklizeno", c.poznamka AS "poznamka"
FROM "k" k, (
  SELECT 'leads' AS "cast", (SELECT COUNT(*) FROM "leads_kand" leads_kand) AS kandidatu, 0 AS vyrazeno,
         (SELECT COUNT(*) FROM "leads_kand" leads_kand WHERE "status" = 'dohledano') AS dohledano,
         (SELECT COUNT(*) FROM "leads_new" leads_new) AS rozdano,
         (SELECT COUNT(*) FROM "leads_uklid" leads_uklid WHERE duvod IS NOT NULL) AS uklizeno,
         'nepřítomní: ' || COALESCE((SELECT LISTAGG(jmeno, ', ') FROM "reps" reps WHERE NOT dostupny), '') AS poznamka
  UNION ALL
  SELECT 'distribuce', (SELECT COUNT(*) FROM "dist_a" dist_a) + (SELECT COUNT(*) FROM "dist_b" dist_b),
         (SELECT COUNT_IF(blok_aktivita) FROM "dist_a" dist_a),
         0, (SELECT COUNT(*) FROM "dist_new" dist_new), (SELECT COUNT(DISTINCT "polozka_id") FROM "dist_odbaveno" dist_odbaveno),
         'vyřazeno = po založení trialu už někdo volal; uklizeno = uzavřeno aktivitou v SF'
  UNION ALL
  SELECT 'tier1', (SELECT COUNT(*) FROM "t1_kand" t1_kand), (SELECT COUNT(*) FROM "t1_kand" t1_kand WHERE vyrazeno IS NOT NULL AND v_distribuci IS NULL AND v_dohledani IS NULL AND NOT v_tier1),
         0, (SELECT COUNT(*) FROM "t1_new" t1_new), 0,
         'odkazů: ' || (SELECT COUNT(*) FROM "t1_odkazy" t1_odkazy)
) c;

-- The live tables are typed with full-length text and NUMBER(38,0); widen the workspace columns to match,
-- otherwise the output mapping refuses to "decrease" the column length.
ALTER TABLE "out_polozky" ALTER COLUMN "cast" SET DATA TYPE VARCHAR, COLUMN "polozka_id" SET DATA TYPE VARCHAR,
  COLUMN "eshop_id" SET DATA TYPE VARCHAR, COLUMN "project_id" SET DATA TYPE VARCHAR, COLUMN "lead_id" SET DATA TYPE VARCHAR,
  COLUMN "firma" SET DATA TYPE VARCHAR, COLUMN "ico" SET DATA TYPE VARCHAR, COLUMN "web" SET DATA TYPE VARCHAR,
  COLUMN "skupina" SET DATA TYPE VARCHAR, COLUMN "telefon_zdroj" SET DATA TYPE VARCHAR, COLUMN "prirazeno" SET DATA TYPE VARCHAR,
  COLUMN "prirazeno_email" SET DATA TYPE VARCHAR, COLUMN "odkaz_cast" SET DATA TYPE VARCHAR, COLUMN "odkaz_id" SET DATA TYPE VARCHAR,
  COLUMN "vyrazeno" SET DATA TYPE VARCHAR, COLUMN "lookup_json" SET DATA TYPE VARCHAR, COLUMN "sf_url" SET DATA TYPE VARCHAR,
  COLUMN "trial_url" SET DATA TYPE VARCHAR, COLUMN "beh_id" SET DATA TYPE VARCHAR;

ALTER TABLE "out_udalosti" ALTER COLUMN "event_id" SET DATA TYPE VARCHAR, COLUMN "cast" SET DATA TYPE VARCHAR,
  COLUMN "polozka_id" SET DATA TYPE VARCHAR, COLUMN "stav" SET DATA TYPE VARCHAR, COLUMN "predtim" SET DATA TYPE VARCHAR,
  COLUMN "obchodnik" SET DATA TYPE VARCHAR, COLUMN "kdo_email" SET DATA TYPE VARCHAR, COLUMN "kdo_jmeno" SET DATA TYPE VARCHAR,
  COLUMN "zdroj" SET DATA TYPE VARCHAR;

ALTER TABLE "out_behy" ALTER COLUMN "beh_id" SET DATA TYPE VARCHAR, COLUMN "cast" SET DATA TYPE VARCHAR,
  COLUMN "poznamka" SET DATA TYPE VARCHAR, COLUMN "kandidatu" SET DATA TYPE NUMBER(38, 0),
  COLUMN "vyrazeno" SET DATA TYPE NUMBER(38, 0), COLUMN "dohledano" SET DATA TYPE NUMBER(38, 0),
  COLUMN "rozdano" SET DATA TYPE NUMBER(38, 0), COLUMN "uklizeno" SET DATA TYPE NUMBER(38, 0);
